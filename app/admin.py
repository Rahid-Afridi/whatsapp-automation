import argparse
import getpass
import json
import os
import re
import sqlite3
from pathlib import Path

from .auth import password_hash
from .db import Store


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("hash-password")
    audit = commands.add_parser("verify-audit")
    audit.add_argument("database", type=Path)
    audit.add_argument("checkpoint", nargs="?", type=Path)
    args = parser.parse_args()
    if args.command == "hash-password":
        password = getpass.getpass("Workspace password: ")
        if not 14 <= len(password) <= 256:
            parser.error("Use a password of 14 to 256 characters.")
        print(password_hash(password))
        return
    key = os.getenv("INTEGRITY_KEY")
    if key and not re.fullmatch(r"[a-f0-9]{64}", key):
        parser.error("INTEGRITY_KEY must be 32 bytes encoded in lowercase hex.")
    checkpoint = json.loads(args.checkpoint.read_text()) if args.checkpoint else {}
    if not isinstance(checkpoint, dict) or any(not isinstance(value, str) or
            not re.fullmatch(r"(?:h1:)?[a-f0-9]{64}", value) for value in checkpoint.values()):
        parser.error("Invalid audit checkpoint JSON.")
    store = Store(args.database, bytes.fromhex(key) if key else None)
    connection = sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    try:
        print(json.dumps(store.verify(connection, checkpoint), indent=2))
    except ValueError as error:
        parser.error(str(error))
    finally:
        connection.close()


if __name__ == "__main__":
    main()
