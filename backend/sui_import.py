"""Lossless migration of Sui's six-sheet legacy XLS export, without fuzzy deduplication."""
from decimal import Decimal

import xlrd

from backend.entry_kinds import ENTRY_KINDS, IMPORT_KINDS

SHEETS = {"收入", "支出", "转账", "余额变更", "负债变更", "债权变更"}


def parse_sui(content):
    book = xlrd.open_workbook(file_contents=content)
    records = []
    for sheet in book.sheets():
        if not sheet.nrows:
            continue
        if sheet.name not in SHEETS:
            raise ValueError(f"不支持的工作表：{sheet.name}，未导入任何数据")
        headers = sheet.row_values(0)
        for index in range(1, sheet.nrows):
            raw = dict(zip(headers, sheet.row_values(index), strict=True))
            if not any(str(v).strip() for v in raw.values()):
                continue
            records.append(normalize(sheet.name, index + 1, raw))
    if not records:
        raise ValueError("文件中没有账目")
    return records


def normalize(sheet, row, raw):
    amount = Decimal(str(raw["金额"])) * 100
    if not amount.is_finite() or amount != amount.to_integral_value() or amount == 0:
        raise ValueError(f"{sheet} 第 {row} 行金额无效")
    signed = int(amount)
    if sheet in {"收入", "支出", "转账"} and signed < 0:
        raise ValueError(f"{sheet} 第 {row} 行出现负金额，需要人工核对")
    account_key = {"收入": "收入账户", "支出": "支出账户", "转账": "转出账户"}.get(sheet, "账户1")
    account = str(raw[account_key]).strip()
    target = str(raw.get("转入账户", "")).strip()
    if not account or (sheet == "转账" and (not target or account == target)):
        raise ValueError(f"{sheet} 第 {row} 行账户无效")
    kind = IMPORT_KINDS.get(sheet)
    if kind is None:
        signed *= -1 if sheet == "负债变更" else 1
        kind = "balance_in" if signed > 0 else "balance_out"
    category = "/".join(str(raw.get(k, "")).strip() for k in ["一级分类", "二级分类"] if raw.get(k))
    details = [str(raw.get("备注", "")).strip(), f"随手记：{sheet} 第{row}行；时间 {raw['日期']}"]
    details += [f"{k}：{raw[k]}" for k in ["成员", "项目"] if raw.get(k)]
    return dict(sheet=sheet, row=row, raw=raw, account=account, target=target, entry=dict(
        date=str(raw["日期"]).split(" ")[0], kind=kind, amount_cents=abs(signed),
        category=category or ("未分类" if ENTRY_KINDS[kind].category_required else sheet),
        merchant=str(raw.get("商家", "")), memo="；".join(filter(None, details)),
    ))
