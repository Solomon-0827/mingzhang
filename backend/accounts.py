import sqlite3
from uuid import UUID, uuid4

from pydantic import BaseModel, Field

from backend.account_kinds import ACCOUNT_KINDS
from backend.db import ACCOUNT_GROUP_ID_SQL
from backend.ledger import Entry, audit, fail, save_entry, snapshot, today


class AccountGroup(BaseModel):
    id: UUID | None = None
    name: str = Field(min_length=1, max_length=60)
    kind: str


class AccountGroupRename(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    expected_name: str


def group_in_use(db, gid):
    return db.execute(f"SELECT 1 FROM accounts WHERE {ACCOUNT_GROUP_ID_SQL}=?", (gid,)).fetchone() is not None


def create_group(db, body):
    name = body.name.strip()
    if not name or body.kind not in ACCOUNT_KINDS:
        fail("请填写类型名称并选择账户性质")
    existing = db.execute("SELECT * FROM account_groups WHERE name=?", (name,)).fetchone()
    if existing:
        if not existing["deleted"] or existing["kind"] != body.kind:
            fail("账户类型名称已存在")
        gid = str(body.id) if body.id else existing["id"]
        if gid == existing["id"]:
            db.execute("UPDATE account_groups SET deleted=0 WHERE id=?", (gid,))
        else:
            db.execute("DELETE FROM account_groups WHERE id=?", (existing["id"],))
            db.execute("INSERT INTO account_groups(id,name,kind) VALUES (?,?,?)", (gid, name, body.kind))
    else:
        gid = str(body.id or uuid4())
        db.execute("INSERT INTO account_groups(id,name,kind) VALUES (?,?,?)", (gid, name, body.kind))
    audit(db, "account_group.create", body.model_dump(mode="json"))
    return {"id": gid}


def rename_group(db, gid, body):
    name = body.name.strip()
    if not name:
        fail("账户类型名称不能为空")
    group = db.execute("SELECT * FROM account_groups WHERE id=?", (gid,)).fetchone()
    if not group:
        fail("账户类型不存在", 404)
    if group["name"] != body.expected_name:
        fail("账户类型已被修改，请刷新后重试", 409)
    if group["deleted"] and not group_in_use(db, gid):
        fail("账户类型已删除，请刷新", 409)
    try:
        db.execute("UPDATE account_groups SET name=? WHERE id=?", (name, gid))
    except sqlite3.IntegrityError:
        fail("账户类型名称已存在")
    audit(db, "account_group.rename", {"id": gid, "name": name})
    return {"ok": True}


def delete_group(db, gid):
    if not db.execute("SELECT 1 FROM account_groups WHERE id=? AND deleted=0", (gid,)).fetchone():
        fail("账户类型不存在", 404)
    if group_in_use(db, gid):
        fail("请先移走或删除该类型下的账户")
    db.execute("UPDATE account_groups SET deleted=1 WHERE id=?", (gid,))
    audit(db, "account_group.delete", {"id": gid})
    return {"ok": True}


def resolve_group(db, body):
    gid = body.group_id or body.kind
    group = db.execute("SELECT * FROM account_groups WHERE id=?", (gid,)).fetchone()
    if not group or (group["deleted"] and body.group_id and not group_in_use(db, gid)):
        fail("账户类型不存在，请刷新")
    if group["kind"] != body.kind:
        fail("账户性质与所属类型不一致")
    db.execute("UPDATE account_groups SET deleted=0 WHERE id=?", (gid,))
    return gid


def create_account(db, body):
    aid = str(body.id or uuid4())
    gid = resolve_group(db, body)
    try:
        db.execute(
            "INSERT INTO accounts(id,name,kind,opening_cents,group_id) VALUES (?,?,?,?,?)",
            (aid, body.name, body.kind, body.opening_cents, gid),
        )
    except sqlite3.IntegrityError:
        fail("账户名称已存在")
    audit(db, "account.create", body.model_dump(mode="json"))
    return {"id": aid}


def update_account(db, aid, body):
    row = db.execute("SELECT * FROM accounts WHERE id=?", (aid,)).fetchone()
    if not row:
        fail("账户不存在", 404)
    if row["version"] != body.version:
        fail("账户已被修改，请刷新", 409)
    gid = resolve_group(db, body)
    if body.target_balance_cents is not None:
        current = next(a["balance_cents"] for a in snapshot(db)["accounts"] if a["id"] == aid)
        if body.expected_balance_cents != current:
            fail("账户余额已变化，请刷新后重新调整", 409)
        if body.opening_cents != row["opening_cents"]:
            fail("调整当前余额时不能同时修改期初余额")
        difference = body.target_balance_cents - current
        if abs(difference) > 10**12:
            fail("单次余额调整差额过大")
        if difference:
            save_entry(db, Entry(
                id=body.adjustment_id or uuid4(),
                date=today(), kind="balance_in" if difference > 0 else "balance_out",
                amount_cents=abs(difference), account_id=aid, memo="账户余额调整",
            ))
    try:
        db.execute(
            "UPDATE accounts SET name=?,kind=?,opening_cents=?,group_id=?,version=version+1 WHERE id=?",
            (body.name, body.kind, body.opening_cents, gid, aid),
        )
    except sqlite3.IntegrityError:
        fail("账户名称已存在")
    audit(db, "account.update", body.model_dump(mode="json"))
    return {"ok": True}


def delete_account(db, aid, body):
    row = db.execute("SELECT * FROM accounts WHERE id=?", (aid,)).fetchone()
    if not row:
        fail("账户不存在", 404)
    if row["version"] != body.version:
        fail("账户已被修改，请刷新", 409)
    if db.execute("SELECT 1 FROM entries WHERE account_id=? OR to_account_id=?", (aid, aid)).fetchone():
        fail("账户有历史流水，不能删除；可修改名称或所属类型")
    if row["opening_cents"]:
        fail("账户余额不为零，不能删除")
    db.execute("DELETE FROM accounts WHERE id=?", (aid,))
    audit(db, "account.delete", dict(row))
    return {"ok": True}
