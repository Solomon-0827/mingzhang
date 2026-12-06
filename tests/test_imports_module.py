import json
from uuid import UUID

import pytest
from fastapi import HTTPException

from backend import imports
from backend.db import connect, initialize
from backend.importing import fingerprint
from backend.mutations import ledger_version
from tests.test_sui_import import sui_records as sui_records

CSV = (
    "日期,类型,金额,账户,转入账户,备注,附言\n"
    "2026-01-15,转账,10.00,现金,储蓄,原备注,转入储蓄\n"
    "2026-01-16,收入,20.10,新钱包,,原备注,工资\n"
    "2026-01-16,收入,20.10,新钱包,,原备注,工资\n"
    "2026-01-17,支出,abc,现金,,原备注,无效\n"
    "2026-01-18,收入,30.00,未选账户,,原备注,未选\n"
).encode()


@pytest.fixture
def import_ledger(ledger_path):
    initialize()
    return ledger_path


def revision():
    with connect() as db:
        return ledger_version(db)[1]


def test_csv_create_preview_and_commit_selected_rows(import_ledger):
    with connect() as db:
        db.execute("INSERT INTO accounts(id,name,kind,opening_cents) VALUES ('cash','现金','cash',0)")
    original_revision = revision()

    with connect() as db:
        uploaded = imports.create_batch(db, "old.csv", CSV)
    assert uploaded["count"] == 5
    assert len(uploaded["sample"]) == 3
    bid = uploaded["id"]
    assert revision() == original_revision + 1

    mapping = {**uploaded["mapping"], "memo": "附言"}
    with connect() as db:
        statements = []
        db.set_trace_callback(statements.append)
        preview = imports.preview_batch(db, bid, mapping)
    assert statements[0] == "BEGIN IMMEDIATE"
    assert [row["duplicate"] for row in preview["rows"]] == [False, False, True, False, False]
    assert preview["rows"][3]["error"]
    assert set(preview["new_accounts"]) == {"储蓄", "新钱包", "未选账户"}
    assert revision() == original_revision + 1
    with connect() as db:
        batch = imports.get_batch(db, bid)
        assert batch["status"] == "preview"
        assert json.loads(batch["payload"])["mapping"] == mapping

    with connect() as db:
        assert imports.commit_batch(db, bid, [3, 2, 2]) == {"count": 2}
    assert revision() == original_revision + 2

    with connect() as db:
        assert imports.get_batch(db, bid)["status"] == "committed"
        accounts = {row["name"]: dict(row) for row in db.execute("SELECT * FROM accounts")}
        assert {name: row["kind"] for name, row in accounts.items()} == {"现金": "cash", "储蓄": "bank", "新钱包": "bank"}
        assert UUID(accounts["储蓄"]["id"]).version == UUID(accounts["新钱包"]["id"]).version == 4
        transfer, income = map(dict, db.execute("SELECT * FROM entries ORDER BY date"))
        assert (transfer["account_id"], transfer["to_account_id"], transfer["memo"]) == (
            "cash", accounts["储蓄"]["id"], "转入储蓄",
        )
        assert (income["account_id"], income["amount_cents"], income["memo"]) == (
            accounts["新钱包"]["id"], 2010, "工资",
        )
        for entry in (transfer, income):
            assert entry["batch_id"] == bid
            assert entry["fingerprint"] == fingerprint(entry)
        actions = list(db.execute("SELECT action,payload FROM audit ORDER BY id"))
        assert [row["action"] for row in actions] == ["entry.create", "entry.create", "import.commit"]
        assert json.loads(actions[-1]["payload"]) == {"id": bid, "count": 2}

    with pytest.raises(HTTPException) as error, connect() as db:
        imports.commit_batch(db, bid, [2])
    assert (error.value.status_code, error.value.detail) == (409, "该批次已经处理，未重复导入")
    with pytest.raises(HTTPException) as error, connect() as db:
        imports.preview_batch(db, bid, uploaded["mapping"])
    assert (error.value.status_code, error.value.detail) == (400, "该批次已经处理")
    assert revision() == original_revision + 2


@pytest.mark.parametrize(
    ("rows", "message"),
    [([4], "发现重复记录，请重新预览并取消重复行"), ([5], "请选择至少一条有效记录")],
)
def test_csv_refuses_duplicate_and_invalid_rows(import_ledger, rows, message):
    with connect() as db:
        bid = imports.create_batch(db, "old.csv", CSV)["id"]
    original_revision = revision()

    with pytest.raises(HTTPException) as error, connect() as db:
        imports.commit_batch(db, bid, rows)
    assert (error.value.status_code, error.value.detail) == (400, message)
    assert revision() == original_revision
    with connect() as db:
        assert imports.get_batch(db, bid)["status"] == "preview"
        assert db.execute("SELECT COUNT(*) FROM accounts").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM entries").fetchone()[0] == 0
        assert db.execute("SELECT COUNT(*) FROM audit").fetchone()[0] == 0


def test_rollback_requires_committed_batch_and_soft_deletes_entries(import_ledger):
    with connect() as db:
        bid = imports.create_batch(db, "old.csv", CSV)["id"]
    original_revision = revision()
    with pytest.raises(HTTPException) as error, connect() as db:
        imports.rollback_batch(db, bid)
    assert (error.value.status_code, error.value.detail) == (400, "仅已导入批次可撤销")
    assert revision() == original_revision

    with connect() as db:
        imports.commit_batch(db, bid, [2, 3])
        before = [dict(row) for row in db.execute("SELECT * FROM entries ORDER BY date")]
    committed_revision = revision()
    with connect() as db:
        assert imports.rollback_batch(db, bid) == {"ok": True}
    assert revision() == committed_revision + 1
    with connect() as db:
        assert imports.get_batch(db, bid)["status"] == "rolled_back"
        assert [dict(row) for row in db.execute("SELECT * FROM entries ORDER BY date")] == [
            {**row, "deleted": 1, "version": row["version"] + 1} for row in before
        ]
        deletions = db.execute("SELECT payload FROM audit WHERE action='entry.delete' ORDER BY id")
        assert [json.loads(row["payload"]) for row in deletions] == before

    with pytest.raises(HTTPException) as error, connect() as db:
        imports.rollback_batch(db, bid)
    assert (error.value.status_code, error.value.detail) == (400, "仅已导入批次可撤销")
    assert revision() == committed_revision + 1


@pytest.mark.parametrize(
    ("operation", "args"),
    [(imports.get_batch, ()), (imports.preview_batch, ({},)), (imports.commit_batch, ([2],)),
     (imports.rollback_batch, ())],
)
def test_unknown_batch_returns_404(import_ledger, operation, args):
    original_revision = revision()
    with pytest.raises(HTTPException) as error, connect() as db:
        operation(db, "unknown", *args)
    assert (error.value.status_code, error.value.detail) == (404, "导入批次不存在")
    assert revision() == original_revision


def test_sui_repeat_leaves_ledger_untouched(import_ledger, sui_records):
    original_revision = revision()
    with connect() as db:
        statements = []
        db.set_trace_callback(statements.append)
        result = imports.import_sui(db, b"synthetic", "test.xls")
    assert statements[0] == "BEGIN IMMEDIATE"
    assert result["records"] == len(sui_records)
    assert revision() == original_revision + 1

    with connect() as db:
        assert imports.get_batch(db, result["batch_id"])["status"] == "committed"
    with pytest.raises(ValueError, match="^该文件已导入，未重复写入$"), connect() as db:
        changes = db.total_changes
        try:
            imports.import_sui(db, b"synthetic", "renamed.xls")
        finally:
            assert db.total_changes == changes
    assert revision() == original_revision + 1
