"""Bounded cooperative native kernel host with transactional record migration.

The record is owned by this host, not arbitrary native application heap memory.
Kernels retain the existing scalar ABI. Commands run at synchronous safe points.
"""
import ctypes as c
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
import tempfile

MAX_INT = (1 << 53) - 1  # JSON-safe exact integers
MAX_FIELDS = 32
MAX_VERSIONS = 32
MAX_SOURCE_BYTES = 1 << 20
MAX_COMMAND_BYTES = 1 << 16
TYPES = {"Int": c.c_int64, "Bool": c.c_bool}
NAME = re.compile(r"[A-Za-z][A-Za-z0-9_]{0,63}\Z")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def keys(obj, required=(), allowed=()):
    require(type(obj) is dict, "Expected an object")
    require(set(required) <= obj.keys() <= set(required) | set(allowed),
            "Unexpected or missing object fields")
    return obj


def no_duplicates(pairs):
    result = {}
    for k, v in pairs:
        require(k not in result, "Duplicate JSON key")
        result[k] = v
    return result


def fieldname(name):
    require(type(name) is str and NAME.fullmatch(name) and not hasattr(c.Structure, name),
            "Invalid native record field name")
    return name


def validate(kind, value):
    require(kind in TYPES, "Unsupported field type")
    if kind == "Int":
        require(type(value) is int and -MAX_INT <= value <= MAX_INT,
                "Int field outside exact JSON integer range")
    else:
        require(type(value) is bool, "Bool field must be true or false")
    return value


def allocate(schema, values):
    require(0 < len(schema) <= MAX_FIELDS and schema.keys() == values.keys(),
            "Invalid or overlarge record schema")
    for name in schema:
        fieldname(name)
        validate(schema[name], values[name])
    record_type = type("IronRecord", (c.Structure,),
                       {"_fields_": [(k, TYPES[v]) for k, v in schema.items()]})
    record = record_type()
    for name in schema:
        setattr(record, name, values[name])
    return record


class Host:
    def __init__(self, node, root, initial):
        self.node = node
        self.root = root
        self.stage = Path(__file__).resolve().parent / "stage.js"
        self.target = {"linux": "linux", "win32": "windows", "darwin": "macos"}.get(sys.platform)
        require(self.target is not None, "Unsupported native host OS")
        expected_arch = ("aarch64", "arm64") if self.target == "macos" else ("x86_64", "amd64")
        require(platform.machine().lower() in expected_arch,
                "Host architecture unsupported by native backend")
        self.ext = {"linux": ".so", "windows": ".dll", "macos": ".dylib"}[self.target]
        self.libraries = []
        self.stage_attempts = 0
        self.revision = 0
        self.generation = 0
        self.previous = None
        self.schema = {"calls": "Int", "total": "Int"}
        self.roles = {"calls": "calls", "total": "total"}
        self.record = allocate(self.schema, {"calls": 0, "total": 0})
        try:
            self.kernel = self.prepare(initial)
        except Exception:
            self.close()
            raise

    def prepare(self, filename, signature=None):
        require(type(filename) is str and 0 < len(filename) <= 4096, "Expected a kernel file")
        require(self.stage_attempts < MAX_VERSIONS, "Native staging attempt limit reached")
        source = Path(filename)
        require(source.is_file(), "Kernel source is not a file")
        with source.open("rb") as f:
            data = f.read(MAX_SOURCE_BYTES + 1)
        require(len(data) <= MAX_SOURCE_BYTES, "Kernel source too large")
        # Compile the exact hashed bytes, never the caller's mutable file.
        serial = self.stage_attempts
        self.stage_attempts += 1
        private_source = self.root / ("source%d.iron" % serial)
        private_source.write_bytes(data)
        dest = self.root / ("kernel%d%s" % (serial, self.ext))
        result = subprocess.run([self.node, str(self.stage), str(private_source), str(dest), self.target],
                                capture_output=True, text=True, timeout=40)
        require(result.returncode == 0, "Kernel stage rejected: " + result.stderr[:300])
        proof = json.loads(result.stdout)
        ident = (proof["name"], proof["lo"], proof["hi"])
        require(signature is None or signature == ident, "Kernel symbol or input bounds changed")
        lo, hi = ident[1:]
        require(type(lo) is int and type(hi) is int and 0 < hi - lo + 1 <= 16384,
                "Unsupported kernel input domain")
        lib = c.CDLL(str(dest))
        self.libraries.append(lib)  # Hold all loaded versions until host exit.
        fn = getattr(lib, ident[0])
        fn.argtypes, fn.restype = [c.c_int32], c.c_int32
        rows = proof["rows"]
        require(len(rows) == hi - lo + 1, "Incomplete exhaustive native reference")
        expected = {}
        for n, row in enumerate(rows, lo):
            require(row.get("args") == [n] and type(row.get("value")) is int and
                    fn(n) == row["value"], "Native kernel differs from reference")
            expected[n] = row["value"]
        return {"fn": fn, "signature": ident, "cases": len(rows), "expected": expected,
                "sourceSha256": hashlib.sha256(data).hexdigest(),
                "binarySha256": hashlib.sha256(dest.read_bytes()).hexdigest()}

    def values(self):
        return {name: getattr(self.record, name) for name in self.schema}

    def check_revision(self, expected):
        require(type(expected) is int and expected == self.revision, "Stale or invalid revision")

    def snapshot(self, event, **extra):
        layout = [{"name": name, "type": kind,
                   "offset": getattr(type(self.record), name).offset,
                   "bytes": c.sizeof(TYPES[kind])}
                  for name, kind in self.schema.items()]
        values = self.values()
        record_bytes = c.string_at(c.addressof(self.record), c.sizeof(self.record))
        state_bytes = json.dumps([layout, values, self.roles], sort_keys=True,
                                 separators=(",", ":")).encode("utf8")
        return {"event": event, "pid": os.getpid(), "revision": self.revision,
                "schemaGeneration": self.generation, "recordBytes": c.sizeof(self.record),
                "layout": layout, "state": values, "roles": self.roles,
                "stateSha256": hashlib.sha256(state_bytes).hexdigest(),
                "recordSha256": hashlib.sha256(record_bytes).hexdigest(),
                "kernel": {k: v for k, v in self.kernel.items() if k not in ("fn", "expected")},
                "rollbackAvailable": self.previous is not None and self.previous["commit"] == self.revision,
                **extra}

    def tick(self, command):
        keys(command, ("expect", "input"))
        self.check_revision(command["expect"])
        x = command["input"]
        lo, hi = self.kernel["signature"][1:]
        require(type(x) is int and lo <= x <= hi, "Outside kernel input bounds")
        result = self.kernel["fn"](x)
        require(result == self.kernel["expected"][x], "Native tick differs from reference")
        candidate = self.values()
        candidate[self.roles["calls"]] += 1
        candidate[self.roles["total"]] += result
        record = allocate(self.schema, candidate)
        self.record = record
        self.revision += 1
        self.previous = None
        return self.snapshot("tick", value=result)

    def set_fields(self, command):
        keys(command, ("expect", "values"))
        self.check_revision(command["expect"])
        values = command["values"]
        require(type(values) is dict and 0 < len(values) <= MAX_FIELDS, "Expected nonempty values object")
        candidate = self.values()
        for name, value in values.items():
            require(name in self.schema and name not in self.roles.values(),
                    "Unknown or host-managed field")
            candidate[name] = validate(self.schema[name], value)
        record = allocate(self.schema, candidate)
        self.record = record
        self.revision += 1
        self.previous = None
        return self.snapshot("set")

    def migrate(self, command):
        keys(command, ("expect",), ("rename", "add", "kernel"))
        self.check_revision(command["expect"])
        rename, add = command.get("rename", {}), command.get("add", {})
        require(type(rename) is dict and type(add) is dict, "Expected rename/add objects")
        require(rename or add or "kernel" in command, "Empty migration")
        require(len(self.schema) + len(add) <= MAX_FIELDS, "Record field limit reached")
        renamed = set()
        for old, new in rename.items():
            fieldname(new)
            require(old in self.schema and new not in self.schema and new not in renamed,
                    "Unknown source or colliding rename target")
            renamed.add(new)
        candidate_schema = {rename.get(k, k): kind for k, kind in self.schema.items()}
        candidate_values = {rename.get(k, k): v for k, v in self.values().items()}
        candidate_roles = {role: rename.get(name, name) for role, name in self.roles.items()}
        for name, spec in add.items():
            fieldname(name)
            require(name not in candidate_schema and name not in self.schema, "Colliding added field")
            keys(spec, ("type", "default"))
            kind = spec["type"]
            require(type(kind) is str and kind in TYPES, "Unsupported field type")
            candidate_schema[name] = kind
            candidate_values[name] = validate(kind, spec["default"])
        candidate_record = allocate(candidate_schema, candidate_values)
        # Stage and verify code after all pure schema checks but before any state commit.
        candidate_kernel = (self.prepare(command["kernel"], self.kernel["signature"])
                            if "kernel" in command else self.kernel)
        previous = {"schema": self.schema, "roles": self.roles, "record": self.record,
                    "kernel": self.kernel, "commit": self.revision + 1}
        # One cooperative safe point, no active tick. The old record is kept intact.
        self.schema, self.roles, self.record, self.kernel = (
            candidate_schema, candidate_roles, candidate_record, candidate_kernel)
        self.previous = previous
        self.revision += 1
        self.generation += 1
        return self.snapshot("migrated")

    def rollback(self, command):
        keys(command, ("expect",))
        self.check_revision(command["expect"])
        previous = self.previous
        require(previous is not None and previous["commit"] == self.revision,
                "No immediate rollback; state changed or history unavailable")
        self.schema, self.roles, self.record, self.kernel = (
            previous["schema"], previous["roles"], previous["record"], previous["kernel"])
        self.previous = None
        self.revision += 1  # Monotonic even after rollback; invalidates stale requests.
        self.generation += 1
        return self.snapshot("rollback")

    def command(self, command):
        require(type(command) is dict and len(command) == 1, "Use one operation")
        op, value = next(iter(command.items()))
        if op == "status":
            require(value is True, "Use true for status")
            return self.snapshot("status")
        if op == "tick":
            return self.tick(value)
        if op == "set":
            return self.set_fields(value)
        if op == "migrate":
            return self.migrate(value)
        if op == "rollback":
            return self.rollback(value)
        raise ValueError("Unknown operation")

    def close(self):
        if self.target == "windows":
            import _ctypes
            for lib in self.libraries:
                _ctypes.FreeLibrary(lib._handle)


def emit(record):
    print(json.dumps(record, ensure_ascii=True, separators=(",", ":")), flush=True)


def main(args):
    if len(args) != 2:
        emit({"event": "error", "message": "Usage: schema_live.py NODE KERNEL.iron"})
        return 2
    with tempfile.TemporaryDirectory(prefix="iron-schema-live-") as path:
        host = None
        try:
            host = Host(args[0], Path(path), args[1])
            emit(host.snapshot("loaded"))
            while True:
                line = sys.stdin.buffer.readline(MAX_COMMAND_BYTES + 1)
                if not line:
                    break
                try:
                    if len(line) > MAX_COMMAND_BYTES:
                        # Consume the rest of the oversized command without unbounded allocation.
                        while line and not line.endswith(b"\n"):
                            line = sys.stdin.buffer.readline(MAX_COMMAND_BYTES + 1)
                        raise ValueError("Command too large")
                    command = json.loads(line, object_pairs_hook=no_duplicates)
                    emit(host.command(command))
                except Exception as exc:
                    emit(host.snapshot("rejected", message=str(exc)[:300]))
        except Exception as exc:
            emit({"event": "error", "message": str(exc)[:400]})
            return 2
        finally:
            if host is not None:
                host.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
