"""Private cooperative transaction worker. Only its parent coordinator owns stdin/stdout."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile

# -I excludes untrusted import search paths. Load our fixed sibling explicitly.
spec = importlib.util.spec_from_file_location("iron_schema_live", Path(__file__).resolve().parent / "schema_live.py")
schema = importlib.util.module_from_spec(spec)
spec.loader.exec_module(schema)
Host, require, keys, no_duplicates = schema.Host, schema.require, schema.keys, schema.no_duplicates
emit = schema.emit
TOKEN = re.compile(r"[0-9a-f]{32}\Z")


class Worker:
    def __init__(self, host, allow_faults=False):
        self.host = host
        self.epoch = 0
        self.pending = None
        self.allow_faults = allow_faults

    def snapshot(self, event, **details):
        tx = self.pending
        return {"event": event, "epoch": self.epoch,
                "phase": tx["phase"] if tx else "idle",
                "snapshot": self.host.snapshot("private"), **details}

    def validate_token(self, command, required=(), allowed=()):
        keys(command, ("token", "expectEpoch", *required), ("fault", *allowed))
        require(type(command["token"]) is str and TOKEN.fullmatch(command["token"]), "Invalid transaction token")
        require(type(command["expectEpoch"]) is int and command["expectEpoch"] >= 0, "Invalid transaction epoch")

    def fault(self, command):
        if "fault" not in command:
            return
        kind = command["fault"]
        require(self.allow_faults and kind in ("reject", "crash"), "Test faults disabled or invalid")
        if kind == "crash":
            # Deliberate private test-worker crash only. Never affects another process.
            os._exit(86)
        raise ValueError("Injected worker rejection")

    def prepare(self, command):
        self.validate_token(command, ("operation",))
        require(command["expectEpoch"] == self.epoch, "Stale transaction epoch")
        if self.pending and self.pending["phase"] == "finalized":
            # The coordinator released the previous aggregate before requesting
            # a new epoch. Discard its internal abort token.
            self.pending = None
        require(self.pending is None, "Worker has an unresolved transaction")
        self.fault(command)
        operation = command["operation"]
        require(type(operation) is dict and len(operation) == 1, "Expected one staged operation")
        op, payload = next(iter(operation.items()))
        require(op in ("tick", "set", "migrate", "rollback") and type(payload) is dict and "expect" not in payload,
                "Unsupported staged operation")
        base = self.host
        shadow = copy.copy(base)
        # The shared list retains loaded native libraries. Every mutation of
        # Host creates/replaces an owned record; no field of base.record changes.
        try:
            outcome = shadow.command({op: {**payload, "expect": base.revision}})
        finally:
            # Failed staging attempts still consume the bounded native budget.
            base.stage_attempts = max(base.stage_attempts, shadow.stage_attempts)
        require(shadow.revision == base.revision + 1, "Staging did not produce one revision")
        self.pending = {"token": command["token"], "epoch": self.epoch, "phase": "prepared",
                        "base": base, "shadow": shadow, "outcome": outcome}
        return self.snapshot("prepared", token=command["token"], candidate=outcome)

    def matching(self, command, phase):
        self.validate_token(command)
        tx = self.pending
        require(tx is not None and tx["token"] == command["token"] and
                tx["epoch"] == command["expectEpoch"] and tx["phase"] == phase,
                "Stale token, epoch or transaction phase")
        return tx

    def commit(self, command):
        tx = self.matching(command, "prepared")
        self.fault(command)
        self.host = tx["shadow"]
        tx["phase"] = "committed"
        # Epoch still unpublished; retain original host for compensation.
        return self.snapshot("committed", token=tx["token"])

    def finalize(self, command):
        tx = self.matching(command, "committed")
        self.fault(command)
        self.epoch = tx["epoch"] + 1
        tx["phase"] = "finalized"
        # Retain the original record/kernel until the next epoch starts.
        # Coordinator may abort even after this private acknowledgment.
        return self.snapshot("finalized", token=tx["token"])

    def abort(self, command):
        self.validate_token(command)
        require("fault" not in command, "Fault injection is not allowed during compensation")
        tx = self.pending
        if tx is None:
            require(self.epoch == command["expectEpoch"], "Stale abort epoch")
        elif tx["phase"] == "finalized" and tx["epoch"] + 1 == self.epoch == command["expectEpoch"]:
            # This worker never staged the new transaction (e.g. validation
            # failed before opening it). Prior finalization belongs to old epoch.
            self.pending = None
        else:
            require(tx["token"] == command["token"] and tx["epoch"] == command["expectEpoch"],
                    "Stale abort token or epoch")
            self.host = tx["base"]
            self.epoch = tx["epoch"]
            self.pending = None
        return self.snapshot("aborted", token=command["token"])

    def command(self, command):
        require(type(command) is dict and len(command) == 1, "Use one worker operation")
        op, value = next(iter(command.items()))
        if op == "status":
            require(value is True, "Use true for status")
            return self.snapshot("status")
        for name in ("prepare", "commit", "finalize", "abort"):
            if op == name:
                return getattr(self, name)(value)
        raise ValueError("Unknown worker operation")


def main(args):
    if len(args) not in (2, 3) or (len(args) == 3 and args[2] != "--allow-test-faults"):
        emit({"event": "error", "message": "Invalid private worker arguments"})
        return 2
    worker = None
    with tempfile.TemporaryDirectory(prefix="iron-cluster-worker-") as temp:
        try:
            worker = Worker(Host(args[0], Path(temp), args[1]), len(args) == 3)
            emit(worker.snapshot("loaded"))
            while True:
                line = sys.stdin.buffer.readline(schema.MAX_COMMAND_BYTES + 1)
                if not line:
                    break
                try:
                    if len(line) > schema.MAX_COMMAND_BYTES:
                        while line and not line.endswith(b"\n"):
                            line = sys.stdin.buffer.readline(schema.MAX_COMMAND_BYTES + 1)
                        raise ValueError("Worker command too large")
                    command = json.loads(line, object_pairs_hook=no_duplicates)
                    emit(worker.command(command))
                except Exception as exc:
                    emit(worker.snapshot("rejected", message=str(exc)[:300]))
        except Exception as exc:
            emit({"event": "error", "message": str(exc)[:400]})
            return 2
        finally:
            if worker:
                worker.host.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
