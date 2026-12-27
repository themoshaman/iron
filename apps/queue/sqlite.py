"""Only this fixture owns the temporary database. No user-supplied SQL."""
import ctypes as c, ctypes.util, os, sys, sqlite3
path=sys.argv[2]
if sys.argv[1]=='seed':
    with sqlite3.connect(path) as db:
        db.execute('create table jobs (completed integer not null)')
        db.executemany('insert into jobs values (?)',[(1,)]*int(sys.argv[3]))
    db.close()
else:
    lib=c.CDLL(ctypes.util.find_library('sqlite3') or 'sqlite3')
    ptr=c.c_void_p
    text=c.c_char_p
    strings=c.POINTER(text)
    callback=c.CFUNCTYPE(c.c_int,ptr,c.c_int,strings,strings)
    db=ptr()
    lib.sqlite3_open_v2.argtypes=[text,c.POINTER(ptr),c.c_int,text]
    lib.sqlite3_exec.argtypes=[ptr,text,callback,ptr,c.POINTER(text)]
    lib.sqlite3_close.argtypes=[ptr]
    values=[]
    @callback
    def collect(_,n,columns,names):
        if n!=1 or not columns[0]:return 1
        values.append(columns[0])
        return 0
    try:
        if lib.sqlite3_open_v2(os.fsencode(path),c.byref(db),1,None):raise ValueError('read-only open failed')
        if lib.sqlite3_exec(db,b'select count(*) from jobs where completed=1',collect,None,None):
            raise ValueError('count failed')
        if len(values)!=1:raise ValueError('unexpected count')
        print(int(values[0]))
    finally:
        if db:lib.sqlite3_close(db)
