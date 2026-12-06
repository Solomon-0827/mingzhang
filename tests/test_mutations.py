from contextlib import closing
from sqlite3 import connect as sqlite_connect

import pytest

from backend import mutations
from backend.db import connect, initialize


@pytest.fixture(autouse=True)
def initialized_ledger(ledger_path):
    initialize()


def unexpected_apply(db):
    pytest.fail("A mutation already in history must not execute again")


def test_replay_returns_stored_result_without_bumping_revision():
    result = {"id": "account-1"}
    with connect() as db:
        db.execute("BEGIN")
        epoch, revision = mutations.ledger_version(db)
    with connect() as db:
        assert mutations.execute(db, "saved", lambda db: result) == mutations.Committed(result, epoch)
    with connect() as db:
        assert mutations.execute(db, "saved", unexpected_apply) == mutations.Duplicate(result, epoch)
        assert mutations.ledger_version(db) == (epoch, revision + 1)


def test_null_receipt_result_uses_legacy_fallback():
    with connect() as db:
        db.execute("INSERT INTO mutation_receipts(id) VALUES (?)", ("legacy",))
    with connect() as db:
        status = mutations.receipt(db, "legacy")
    result = {"ok": True, "duplicate": True}
    assert status["committed"] is True
    assert status["result"] == result
    with connect() as db:
        assert mutations.execute(db, "legacy", unexpected_apply) == mutations.Duplicate(result, status["ledger_epoch"])


def test_cancel_before_execute_blocks_apply():
    with connect() as db:
        status = mutations.cancel(db, "discarded", expected_epoch=None)
    assert status["committed"] is False
    assert status["result"] is None
    with connect() as db:
        assert mutations.execute(db, "discarded", unexpected_apply) == mutations.Cancelled(status["ledger_epoch"])


def test_execute_before_cancel_keeps_receipt_without_writing_tombstone():
    result = {"ok": True}
    with connect() as db:
        committed = mutations.execute(db, "saved", lambda db: result)
    with connect() as db:
        assert mutations.cancel(db, "saved", expected_epoch=committed.epoch) == {
            "ledger_epoch": committed.epoch, "committed": True, "result": result,
        }
        assert db.execute("SELECT id FROM cancelled_mutations").fetchall() == []


def test_cancel_with_stale_epoch_does_not_cancel():
    with connect() as db:
        epoch = mutations.receipt(db, "pending")["ledger_epoch"]
    with connect() as db:
        assert mutations.cancel(db, "pending", expected_epoch="stale") == mutations.EpochChanged(epoch)
        assert db.execute("SELECT id FROM cancelled_mutations").fetchall() == []


def test_restore_covers_saved_ids_and_preserves_cancellations(tmp_path):
    previous = tmp_path / "previous.sqlite3"
    with closing(sqlite_connect(previous)) as db, db:
        db.execute("CREATE TABLE cancelled_mutations(id TEXT PRIMARY KEY)")
        db.execute("INSERT INTO cancelled_mutations VALUES ('discarded-after-backup')")

    with connect() as db:
        committed = mutations.execute(db, "saved", lambda db: {"ok": True})
    with connect() as db:
        mutations.cancel(db, "discarded", expected_epoch=committed.epoch)
    with connect() as db:
        mutations.restore_history(db, previous)
    with connect() as db:
        db.execute("BEGIN")
        epoch, revision = mutations.ledger_version(db)
        assert epoch != committed.epoch
        assert revision == 1
        assert mutations.committed_ids(db, ["saved", "discarded", "discarded-after-backup"]) == ["saved"]

    for mutation_id, was_cancelled in [("saved", False), ("discarded", True), ("discarded-after-backup", True)]:
        with connect() as db:
            assert mutations.execute(db, mutation_id, unexpected_apply) == mutations.Restored(was_cancelled, epoch)


def test_apply_exception_rolls_back_changes_without_receipt_or_revision_bump():
    with connect() as db:
        db.execute("BEGIN")
        before = mutations.ledger_version(db)

    def apply(db):
        db.execute("INSERT INTO settings VALUES ('test-change', 'uncommitted')")
        raise RuntimeError("apply failed")

    with pytest.raises(RuntimeError, match="apply failed"), connect() as db:
        mutations.execute(db, "failed", apply)

    with connect() as db:
        assert mutations.receipt(db, "failed") == {"ledger_epoch": before[0], "committed": False, "result": None}
        assert mutations.ledger_version(db) == before
        assert db.execute("SELECT value FROM settings WHERE key='test-change'").fetchone() is None
