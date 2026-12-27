"""Orbit's synthetic SQLite data ingress and result store. No external data."""
import json
import os
from pathlib import Path
import sqlite3
import sys

COUNT = 2049
QUERY = "SELECT id, shard, input FROM rows ORDER BY id"

def require(ok, message):
    if not ok:
        raise ValueError(message)

def load(conn):
    require(conn.execute("PRAGMA integrity_check").fetchall() == [("ok",)], "SQLite integrity check failed")
    raw = conn.execute(QUERY).fetchall()
    require(len(raw) == COUNT, "Unexpected row count")
    expected = [(i+1, i%3, ((i*1024)%COUNT)-1024) for i in range(COUNT)]
    require(raw == expected, "Synthetic SQLite fixture differs")
    return {"sqliteVersion": sqlite3.sqlite_version, "query": QUERY,
            "rows":[{"id":i, "shard":shard, "input":x} for i,shard,x in raw]}

def create(db):
    fd=os.open(db, os.O_WRONLY|os.O_CREAT|os.O_EXCL, 0o600)
    os.close(fd)
    with sqlite3.connect(db) as conn:
        conn.execute("CREATE TABLE rows(id INTEGER PRIMARY KEY, shard INTEGER NOT NULL CHECK(shard BETWEEN 0 AND 2), input INTEGER NOT NULL UNIQUE CHECK(input BETWEEN -1024 AND 1024))")
        conn.executemany("INSERT INTO rows(id,shard,input) VALUES (?,?,?)",
                         ((i+1,i%3,((i*1024)%COUNT)-1024) for i in range(COUNT)))
        result = load(conn)
    conn.close()
    return result

def read(db):
    with sqlite3.connect(Path(db).resolve().as_uri()+"?mode=ro",uri=True) as conn:
        result=load(conn)
    conn.close()
    return result

def inspect_scores(conn,before,scores):
    rows=conn.execute("SELECT r.id,s.score,s.reviewed FROM rows r JOIN scores s ON r.id=s.row_id ORDER BY r.id").fetchall()
    require(rows==[(r["id"],y,1) for r,y in zip(before["rows"],scores)], "Stored scores differ")
    groups=conn.execute("SELECT r.shard,COUNT(*),SUM(s.score) FROM rows r JOIN scores s ON r.id=s.row_id GROUP BY r.shard ORDER BY r.shard").fetchall()
    # The exception review queue consists of negative scores. The valid
    # sample has no exceptions, exposing the real empty-queue divide-by-zero.
    passed,total=conn.execute("SELECT COALESCE(SUM(reviewed),0),COUNT(*) FROM scores WHERE score<0").fetchone()
    require(conn.execute("PRAGMA integrity_check").fetchall()==[("ok",)],"Output DB integrity failure")
    return {"sourceRows":COUNT,"scoredRows":len(rows),
            "groups":[{"shard":s,"count":n,"scoreSum":totalScore} for s,n,totalScore in groups],
            "emptyExceptionQueue":{"passed":passed,"total":total,
             "sql":"SELECT COALESCE(SUM(reviewed),0),COUNT(*) FROM scores WHERE score<0"}}

def audit(db,scores):
    with sqlite3.connect(Path(db).resolve().as_uri()+"?mode=ro",uri=True) as conn:
        before=load(conn)
        result=inspect_scores(conn,before,scores)
    conn.close()
    return result

def apply(db, scores):
    require(type(scores) is list and len(scores)==COUNT and all(type(y) is int and 3<=y<=1048579 for y in scores), "Invalid scores")
    with sqlite3.connect(db) as conn:
        before=load(conn)
        require(all(y==r["input"]*r["input"]+3 for r,y in zip(before["rows"],scores)), "Score differs from independent SQLite-stage reference")
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("CREATE TABLE scores(row_id INTEGER PRIMARY KEY REFERENCES rows(id), score INTEGER NOT NULL, reviewed INTEGER NOT NULL CHECK(reviewed IN(0,1)))")
        conn.executemany("INSERT INTO scores(row_id,score,reviewed) VALUES (?,?,1)",
                         ((row["id"],score) for row,score in zip(before["rows"],scores)))
        result=inspect_scores(conn,before,scores)
    conn.close()
    return result

def main():
    mode,db=sys.argv[1:]
    if mode=="create": result=create(db)
    elif mode=="read": result=read(db)
    elif mode=="apply": result=apply(db,json.load(sys.stdin))
    elif mode=="audit": result=audit(db,json.load(sys.stdin))
    else: raise ValueError("unknown SQLite stage")
    print(json.dumps(result,separators=(",",":")))

if __name__=="__main__": main()
