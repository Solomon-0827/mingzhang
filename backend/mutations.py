"""Manage mutation receipts and ledger history in a caller-managed SQLite connection context.

Callers validate supplied IDs before executing, looking up or cancelling mutations.
The apply(db) callback returns a JSON-serialisable dict and must not commit.
Its exceptions (including HTTPException raised via fail) propagate to roll back the transaction.
"""

import json
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypedDict
from uuid import uuid4

from backend.db import advance_ledger_revision

type Result = dict[str, Any]


@dataclass(frozen=True)
class Committed:
    result: Result
    epoch: str


@dataclass(frozen=True)
class Duplicate:
    result: Result
    epoch: str


@dataclass(frozen=True)
class Cancelled:
    epoch: str


@dataclass(frozen=True)
class Restored:
    was_cancelled: bool
    epoch: str


type Outcome = Committed | Duplicate | Cancelled | Restored


@dataclass(frozen=True)
class EpochChanged:
    epoch: str


class ReceiptStatus(TypedDict):
    ledger_epoch: str
    committed: bool
    result: Result | None


class InvalidMutationId(ValueError):
    pass


def validate_id(mutation_id: str) -> None:
    if len(mutation_id) > 100 or not mutation_id.replace("-", "").isalnum():
        raise InvalidMutationId("同步任务编号无效")


def _ledger_epoch(db: sqlite3.Connection) -> str:
    return db.execute("SELECT value FROM settings WHERE key='ledger_epoch'").fetchone()[0]


def ledger_version(db: sqlite3.Connection) -> tuple[str, int]:
    """Read the epoch and revision within the caller's ledger snapshot."""
    epoch = _ledger_epoch(db)
    revision = db.execute("SELECT revision FROM ledger_revision WHERE id=1").fetchone()[0]
    return epoch, revision


def _find_receipt(db: sqlite3.Connection, mutation_id: str):
    return db.execute("SELECT result FROM mutation_receipts WHERE id=?", (mutation_id,)).fetchone()


def _receipt_result(row) -> Result:
    return json.loads(row[0]) if row[0] is not None else {"ok": True, "duplicate": True}


def _receipt_status(epoch: str, row) -> ReceiptStatus:
    return {"ledger_epoch": epoch, "committed": row is not None,
            "result": _receipt_result(row) if row is not None else None}


def execute(db: sqlite3.Connection, mutation_id: str | None, apply: Callable[[sqlite3.Connection], Result]) -> Outcome:
    # Replay, cancellation and commit all acquire the same SQLite write lock.
    db.execute("BEGIN IMMEDIATE")
    epoch = _ledger_epoch(db)
    if mutation_id:
        row = _find_receipt(db, mutation_id)
        if row is not None:
            return Duplicate(_receipt_result(row), epoch)
        if db.execute("SELECT 1 FROM cancelled_mutations WHERE id=?", (mutation_id,)).fetchone():
            return Cancelled(epoch)
        restored = db.execute("SELECT cancelled FROM restored_mutations WHERE id=?", (mutation_id,)).fetchone()
        if restored is not None:
            return Restored(was_cancelled=bool(restored[0]), epoch=epoch)
    result = apply(db)
    advance_ledger_revision(db)
    if mutation_id:
        db.execute("INSERT INTO mutation_receipts(id,result) VALUES (?,?)", (mutation_id, json.dumps(result)))
    return Committed(result, epoch)


def receipt(db: sqlite3.Connection, mutation_id: str) -> ReceiptStatus:
    # Check after any writer already committing this receipt has finished.
    db.execute("BEGIN IMMEDIATE")
    row = _find_receipt(db, mutation_id)
    return _receipt_status(_ledger_epoch(db), row)


def cancel(db: sqlite3.Connection, mutation_id: str, expected_epoch: str | None) -> ReceiptStatus | EpochChanged:
    db.execute("BEGIN IMMEDIATE")
    epoch = _ledger_epoch(db)
    if expected_epoch is not None and expected_epoch != epoch:
        return EpochChanged(epoch)
    row = _find_receipt(db, mutation_id)
    if row is None:
        db.execute("INSERT OR IGNORE INTO cancelled_mutations(id) VALUES (?)", (mutation_id,))
    return _receipt_status(epoch, row)


def committed_ids(db: sqlite3.Connection, ids: list[str]) -> list[str]:
    """Call inside the existing read transaction that also reads the ledger snapshot."""
    # A restored mutation can be covered by the snapshot without a current-epoch receipt.
    return [row[0] for row in db.execute(
        """WITH requested(id) AS (SELECT value FROM json_each(?))
           SELECT id FROM mutation_receipts WHERE id IN requested
           UNION
           SELECT id FROM restored_mutations WHERE cancelled = 0 AND id IN requested""",
        (json.dumps(ids),),
    )]


def restore_history(db: sqlite3.Connection, previous: str | Path | None) -> None:
    """Reset history on the staged restore database within the caller's connection context."""
    db.execute("INSERT OR REPLACE INTO settings VALUES ('ledger_epoch', ?)", (str(uuid4()),))
    db.execute("DELETE FROM sessions")
    db.execute("CREATE TABLE IF NOT EXISTS restored_mutations(id TEXT PRIMARY KEY, cancelled INTEGER NOT NULL)")
    tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if "mutation_receipts" in tables:
        db.execute("INSERT OR IGNORE INTO restored_mutations SELECT id, 0 FROM mutation_receipts")
        db.execute("DELETE FROM mutation_receipts")
    if "cancelled_mutations" in tables:
        db.execute("INSERT OR REPLACE INTO restored_mutations SELECT id, 1 FROM cancelled_mutations")
        db.execute("DELETE FROM cancelled_mutations")
    if previous is not None:
        # A discard made after the backup still bars a delayed replay of that ID.
        db.execute("ATTACH DATABASE ? AS previous", (str(previous),))
        tables = {row[0] for row in db.execute("SELECT name FROM previous.sqlite_master WHERE type='table'")}
        if "cancelled_mutations" in tables:
            db.execute("INSERT OR REPLACE INTO restored_mutations SELECT id, 1 FROM previous.cancelled_mutations")
        if "restored_mutations" in tables:
            db.execute("INSERT OR REPLACE INTO restored_mutations SELECT id, 1 FROM previous.restored_mutations WHERE cancelled")
