import argparse
import fcntl
import getpass
import os
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

from backend.auth import hash_password, verify_password
from backend.db import backup, connect, db_path, initialize
from backend.mutations import restore_history

parser = argparse.ArgumentParser()
parser.add_argument("command", choices=["init", "password", "backup", "restore"])
parser.add_argument("--file")
args = parser.parse_args()
if args.command == "init":
    initialize()
    with connect() as db:
        if db.execute("SELECT 1 FROM settings WHERE key='password'").fetchone():
            print("账本已初始化，未改动密码。")
            raise SystemExit(0)
        password = os.environ.get("LEDGER_INITIAL_PASSWORD") or getpass.getpass("设置账本密码（至少 12 位）：")
        if len(password) < 12:
            raise SystemExit("密码至少 12 位")
        db.execute("INSERT INTO settings VALUES ('password',?)", (hash_password(password),))
    os.chmod(db_path(), 0o600)
    print("账本已初始化。")
elif args.command == "password":
    with connect() as db:
        row = db.execute("SELECT value FROM settings WHERE key='password'").fetchone()
    if not row:
        raise SystemExit("账本尚未初始化，请先运行 init。")
    previous = row[0]
    if not verify_password(getpass.getpass("当前密码："), previous):
        raise SystemExit("当前密码不正确，未修改。")
    password = getpass.getpass("新密码（至少 12 位）：")
    if len(password) < 12:
        raise SystemExit("密码至少 12 位，未修改。")
    if password != getpass.getpass("再次输入新密码："):
        raise SystemExit("两次密码不一致，未修改。")
    encoded = hash_password(password)
    with connect() as db:
        db.execute('BEGIN IMMEDIATE')
        updated = db.execute("UPDATE settings SET value=? WHERE key='password' AND value=?", (encoded, previous))
        if updated.rowcount != 1:
            raise SystemExit("密码已在别处修改，请重新运行。")
        db.execute("DELETE FROM sessions")
        db.execute("INSERT INTO audit(action,payload) VALUES ('password.change','{}')")
    print("密码已更换，所有设备需用新密码重新登录。")
elif args.command == "backup":
    if not args.file:
        raise SystemExit("请指定 --file")
    print(backup(args.file))
else:
    if not args.file:
        raise SystemExit("先停止服务器，再指定 --file 备份文件")
    lock_path = Path(str(db_path()) + ".lock")
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    restore_lock = lock_path.open("a")
    try:
        fcntl.flock(restore_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        raise SystemExit("账本服务仍在运行；先停止服务，再恢复备份。") from None
    source = Path(args.file).resolve()
    target = db_path().resolve()
    if source == target:
        raise SystemExit("源文件不能等于当前数据库")
    with tempfile.TemporaryDirectory(dir=target.parent) as directory:
        staged = Path(directory) / target.name
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as db, closing(sqlite3.connect(staged)) as out:
            db.backup(out)
        with closing(sqlite3.connect(staged)) as db:
            db.execute("PRAGMA journal_mode=DELETE")
            assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
            for table in ["settings", "accounts", "entries", "imports", "audit", "sessions"]:
                db.execute(f"SELECT 1 FROM {table} LIMIT 1")
            previous = backup(str(target) + ".before-restore") if target.exists() else None
            with db:
                restore_history(db, previous)
        os.chmod(staged, 0o600)
        for suffix in ["-wal", "-shm"]:
            Path(str(target) + suffix).unlink(missing_ok=True)
        staged.replace(target)
    print("恢复完成，旧账本保存在 .before-restore 文件；请重新登录。")
