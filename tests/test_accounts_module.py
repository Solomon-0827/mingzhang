import json
from typing import get_args
from uuid import uuid4

import pytest
from fastapi import HTTPException

from backend import accounts
from backend.account_kinds import ACCOUNT_KINDS
from backend.db import connect, initialize
from backend.ledger import Account, AccountUpdate, Entry, save_entry, set_deleted, snapshot, today
from backend.main import Version


@pytest.fixture
def db(ledger_path):
    initialize()
    with connect() as connection:
        yield connection


def test_group_name_collision_and_revival(db):
    body = accounts.AccountGroup(name="  备用  ", kind="bank")
    gid = accounts.create_group(db, body)["id"]
    with pytest.raises(HTTPException) as error:
        accounts.create_group(db, body)
    assert (error.value.status_code, error.value.detail) == (400, "账户类型名称已存在")

    assert accounts.delete_group(db, gid) == {"ok": True}
    with pytest.raises(HTTPException) as error:
        accounts.create_group(db, accounts.AccountGroup(name="备用", kind="cash"))
    assert (error.value.status_code, error.value.detail) == (400, "账户类型名称已存在")
    assert db.execute("SELECT deleted FROM account_groups WHERE id=?", (gid,)).fetchone()[0] == 1

    assert accounts.create_group(db, body) == {"id": gid}
    assert tuple(db.execute("SELECT name,kind,deleted FROM account_groups WHERE id=?", (gid,)).fetchone()) == (
        "备用", "bank", 0,
    )
    assert [(row["action"], json.loads(row["payload"])) for row in db.execute("SELECT * FROM audit ORDER BY id")] == [
        ("account_group.create", body.model_dump(mode="json")),
        ("account_group.delete", {"id": gid}),
        ("account_group.create", body.model_dump(mode="json")),
    ]


def test_rename_group_rejects_stale_name(db):
    body = accounts.AccountGroupRename(name="储蓄账户", expected_name="旧名称")
    with pytest.raises(HTTPException) as error:
        accounts.rename_group(db, "bank", body)
    assert (error.value.status_code, error.value.detail) == (409, "账户类型已被修改，请刷新后重试")


def test_delete_group_refuses_legacy_account_without_group_id(db):
    db.execute("INSERT INTO accounts(id,name,kind,opening_cents) VALUES ('legacy','旧现金','cash',0)")
    with pytest.raises(HTTPException) as error:
        accounts.delete_group(db, "cash")
    assert (error.value.status_code, error.value.detail) == (400, "请先移走或删除该类型下的账户")


def test_create_account_in_deleted_explicit_group(db):
    accounts.delete_group(db, "cash")
    body = Account(name="新现金", kind="cash", group_id="cash")
    with pytest.raises(HTTPException) as error:
        accounts.create_account(db, body)
    assert (error.value.status_code, error.value.detail) == (400, "账户类型不存在，请刷新")
    assert "cash" not in {group["id"] for group in snapshot(db)["account_groups"]}

    db.execute("INSERT INTO accounts(id,name,kind,opening_cents) VALUES ('legacy','旧现金','cash',0)")
    assert next(group for group in snapshot(db)["account_groups"] if group["id"] == "cash")["deleted"] == 1
    aid = accounts.create_account(db, body)["id"]
    assert db.execute("SELECT group_id FROM accounts WHERE id=?", (aid,)).fetchone()[0] == "cash"
    assert db.execute("SELECT deleted FROM account_groups WHERE id='cash'").fetchone()[0] == 0


def test_create_account_name_collision(db):
    accounts.create_account(db, Account(name="同名账户"))
    with pytest.raises(HTTPException) as error:
        accounts.create_account(db, Account(name="同名账户", kind="cash"))
    assert (error.value.status_code, error.value.detail) == (400, "账户名称已存在")


def test_update_account_rejects_stale_version(db):
    aid = accounts.create_account(db, Account(name="账户"))["id"]
    assert accounts.update_account(db, aid, AccountUpdate(name="新名称")) == {"ok": True}
    with pytest.raises(HTTPException) as error:
        accounts.update_account(db, aid, AccountUpdate(name="旧端修改", version=1))
    assert (error.value.status_code, error.value.detail) == (409, "账户已被修改，请刷新")


def test_update_account_rejects_changed_expected_balance(db):
    aid = accounts.create_account(db, Account(name="账户", opening_cents=100))["id"]
    save_entry(db, Entry(date=today(), kind="balance_in", amount_cents=50, account_id=aid))
    body = AccountUpdate(name="账户", opening_cents=100, expected_balance_cents=100, target_balance_cents=300)
    with pytest.raises(HTTPException) as error:
        accounts.update_account(db, aid, body)
    assert (error.value.status_code, error.value.detail) == (409, "账户余额已变化，请刷新后重新调整")
    assert db.execute("SELECT COUNT(*) FROM entries").fetchone()[0] == 1


@pytest.mark.parametrize(("target", "kind", "amount"), [(175, "balance_in", 75), (-25, "balance_out", 125)])
def test_update_account_records_adjustment(db, target, kind, amount):
    aid = accounts.create_account(db, Account(name="账户", opening_cents=100))["id"]
    adjustment_id = uuid4()
    body = AccountUpdate(
        name="账户", opening_cents=100, expected_balance_cents=100,
        target_balance_cents=target, adjustment_id=adjustment_id,
    )
    assert accounts.update_account(db, aid, body) == {"ok": True}
    entry = db.execute("SELECT id,kind,amount_cents,account_id,memo FROM entries").fetchone()
    assert tuple(entry) == (str(adjustment_id), kind, amount, aid, "账户余额调整")
    account = snapshot(db)["accounts"][0]
    assert (account["opening_cents"], account["balance_cents"], account["version"]) == (100, target, 2)
    audit_rows = list(db.execute("SELECT action,payload FROM audit ORDER BY id"))
    assert [row["action"] for row in audit_rows] == ["account.create", "entry.create", "account.update"]
    assert json.loads(audit_rows[-1]["payload"]) == body.model_dump(mode="json")


def test_update_account_skips_adjustment_when_balance_matches(db):
    aid = accounts.create_account(db, Account(name="账户", opening_cents=100))["id"]
    body = AccountUpdate(
        name="账户", opening_cents=100, expected_balance_cents=100, target_balance_cents=100, adjustment_id=uuid4(),
    )
    assert accounts.update_account(db, aid, body) == {"ok": True}
    assert db.execute("SELECT COUNT(*) FROM entries").fetchone()[0] == 0
    assert db.execute("SELECT version FROM accounts WHERE id=?", (aid,)).fetchone()[0] == 2


def test_delete_account_refuses_history_even_for_deleted_incoming_transfer(db):
    source = accounts.create_account(db, Account(name="转出账户"))["id"]
    aid = accounts.create_account(db, Account(name="转入账户"))["id"]
    transfer = save_entry(db, Entry(date=today(), kind="transfer", amount_cents=1, account_id=source, to_account_id=aid))
    set_deleted(db, transfer["id"], transfer["version"], True)
    with pytest.raises(HTTPException) as error:
        accounts.delete_account(db, aid, Version(version=1))
    assert (error.value.status_code, error.value.detail) == (400, "账户有历史流水，不能删除；可修改名称或所属类型")


def test_delete_account_refuses_nonzero_opening_balance(db):
    aid = accounts.create_account(db, Account(name="账户", opening_cents=-100))["id"]
    with pytest.raises(HTTPException) as error:
        accounts.delete_account(db, aid, Version(version=1))
    assert (error.value.status_code, error.value.detail) == (400, "账户余额不为零，不能删除")


def test_account_kind_vocabulary_matches_models_and_seed_groups(db):
    expected_kinds = tuple(ACCOUNT_KINDS)
    assert get_args(Account.model_fields["kind"].annotation) == expected_kinds
    assert get_args(AccountUpdate.model_fields["kind"].annotation) == expected_kinds
    groups = db.execute("SELECT id,name,kind,deleted FROM account_groups ORDER BY rowid")
    assert [tuple(group) for group in groups] == [(kind, name, kind, 0) for kind, name in ACCOUNT_KINDS.items()]
