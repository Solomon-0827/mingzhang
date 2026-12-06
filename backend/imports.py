"""Import batch lifecycle. The caller's connection context commits or rolls back each operation."""
import hashlib
import json
from uuid import NAMESPACE_URL, uuid4, uuid5

from backend import importing, sui_import
from backend.db import advance_ledger_revision
from backend.ledger import Account, Entry, audit, fail, save_entry, set_deleted

PREVIEW = "preview"
COMMITTED = "committed"
ROLLED_BACK = "rolled_back"


def get_batch(db, bid):
    batch = db.execute("SELECT * FROM imports WHERE id=?", (bid,)).fetchone()
    if not batch:
        fail("导入批次不存在", 404)
    return batch


def _require_status(batch, expected, message, code=400):
    if batch["status"] != expected:
        fail(message, code)


def _insert_batch(db, bid, name, payload, status, *, ensure_ascii=True):
    db.execute(
        "INSERT INTO imports(id,name,payload,status) VALUES (?,?,?,?)",
        (bid, name, json.dumps(payload, ensure_ascii=ensure_ascii), status),
    )


def _set_status(db, bid, status):
    db.execute("UPDATE imports SET status=? WHERE id=?", (status, bid))


def _insert_import_account(db, aid, name, kind):
    db.execute("INSERT INTO accounts(id,name,kind,opening_cents) VALUES (?,?,?,0)", (aid, name, kind))


def create_batch(db, filename, content) -> dict:
    headers, rows, mapping = importing.read_file(content, filename)
    bid = str(uuid4())
    db.execute("BEGIN IMMEDIATE")
    _insert_batch(db, bid, filename[:200], dict(headers=headers, rows=rows, mapping=mapping), PREVIEW)
    advance_ledger_revision(db)
    return dict(id=bid, headers=headers, mapping=mapping, sample=rows[:3], count=len(rows))


def preview_batch(db, bid, mapping) -> dict:
    db.execute("BEGIN IMMEDIATE")
    batch = get_batch(db, bid)
    _require_status(batch, PREVIEW, "该批次已经处理")
    payload = json.loads(batch["payload"])
    payload["mapping"] = mapping
    db.execute("UPDATE imports SET payload=? WHERE id=?", (json.dumps(payload), bid))
    # Saving the mapping does not change the ledger, so the revision stays put.
    return importing.preview(db, payload["rows"], payload["headers"], mapping)


def commit_batch(db, bid, rows) -> dict:
    db.execute("BEGIN IMMEDIATE")
    batch = get_batch(db, bid)
    _require_status(batch, PREVIEW, "该批次已经处理，未重复导入", 409)
    payload = json.loads(batch["payload"])
    preview_data = importing.preview(db, payload["rows"], payload["headers"], payload["mapping"])
    selection = set(rows)
    chosen = [row for row in preview_data["rows"] if row["row"] in selection]
    if not chosen or any(row["error"] for row in chosen):
        fail("请选择至少一条有效记录")
    if any(row["duplicate"] for row in chosen):
        fail("发现重复记录，请重新预览并取消重复行")
    used = {row["entry"][field] for row in chosen for field in ("account_id", "to_account_id")}
    for name, aid in preview_data["new_accounts"].items():
        if aid in used:
            _insert_import_account(db, aid, name, "bank")
    for row in chosen:
        save_entry(db, Entry(**row["entry"]), batch_id=bid, fingerprint=row["fingerprint"])
    _set_status(db, bid, COMMITTED)
    count = len(chosen)
    audit(db, "import.commit", {"id": bid, "count": count})
    advance_ledger_revision(db)
    return {"count": count}


def rollback_batch(db, bid) -> dict:
    db.execute("BEGIN IMMEDIATE")
    batch = get_batch(db, bid)
    _require_status(batch, COMMITTED, "仅已导入批次可撤销")
    rows = list(db.execute("SELECT * FROM entries WHERE batch_id=? AND deleted=0", (bid,)))
    for row in rows:
        set_deleted(db, row["id"], row["version"], True)
    _set_status(db, bid, ROLLED_BACK)
    advance_ledger_revision(db)
    return {"ok": True}


def import_sui(db, content, name, account_kinds=None, calibrations=None) -> dict:
    digest = hashlib.sha256(content).hexdigest()
    batch_id = str(uuid5(NAMESPACE_URL, "sui-xls:" + digest))
    # Parsing reads no ledger data, so it runs before taking the write lock.
    records = sui_import.parse_sui(content)
    db.execute("BEGIN IMMEDIATE")
    if db.execute("SELECT 1 FROM imports WHERE id=?", (batch_id,)).fetchone():
        raise ValueError("该文件已导入，未重复写入")
    account_kinds = account_kinds or {}
    names = sorted({r[k] for r in records for k in ["account", "target"] if r[k]})
    accounts = {}
    for name_ in names:
        existing = db.execute("SELECT id FROM accounts WHERE name=?", (name_,)).fetchone()
        if existing:
            accounts[name_] = existing[0]
        else:
            account = Account(name=name_, kind=account_kinds.get(name_, "bank"))
            aid = str(uuid5(NAMESPACE_URL, "sui-account:" + name_))
            _insert_import_account(db, aid, account.name, account.kind)
            accounts[name_] = aid
    for record in records:
        eid = str(uuid5(NAMESPACE_URL, f"{digest}:{record['sheet']}:{record['row']}"))
        entry = Entry(**record["entry"], id=eid, account_id=accounts[record["account"]],
                      to_account_id=accounts[record["target"]] if record["target"] else None)
        save_entry(db, entry, batch_id=batch_id, fingerprint=eid)
    for index, adjustment in enumerate(calibrations or []):
        delta = adjustment["delta_cents"]
        entry = Entry(id=uuid5(NAMESPACE_URL, f"{digest}:calibration:{index}"),
                      date=adjustment["date"], kind="balance_in" if delta > 0 else "balance_out",
                      amount_cents=abs(delta), account_id=accounts[adjustment["account"]],
                      category="迁移余额校准", memo=adjustment["reason"])
        save_entry(db, entry, batch_id=batch_id)
    payload = dict(source_sha256=digest, records=records, calibrations=calibrations or [])
    _insert_batch(db, batch_id, name, payload, COMMITTED, ensure_ascii=False)
    audit(db, "import.sui", dict(batch_id=batch_id, records=len(records), sha256=digest))
    advance_ledger_revision(db)
    return dict(batch_id=batch_id, records=len(records), accounts=len(accounts), sha256=digest)
