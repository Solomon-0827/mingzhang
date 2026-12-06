// @vitest-environment node
import { describe, expect, it } from "vitest";
import fixture from "../../tests/fixtures/entry-rules/editors.json";
import { entryRecoveryChange } from "./blocked-sync";
import { afterInlineSave, blankEntry, copyDraft, settlementDraft, submitBulkDrafts, submitDraft } from "./entry-draft";
import { initializeEntryDraft } from "./entry-kinds";
import { today, type Entry } from "./types";

const state = {
  accounts: fixture.accounts.map(account => ({ ...account, opening_cents: 0, balance_cents: 0, version: 1 })),
  account_groups: fixture.accounts.map(({ name, kind }) => ({ id: kind, name, kind })),
  category_catalog: fixture.catalog,
  entries: fixture.originals.map(entry => ({ ...fixture.defaults, ...entry }) as Entry),
};

it("starts a blank entry with the standard expense defaults", () => {
  expect(blankEntry()).toEqual({
    id: expect.stringMatching(/^[\da-f-]{36}$/),
    date: today(),
    kind: "expense",
    amount_cents: 0,
    account_id: "",
    to_account_id: null,
    category: "日常/餐饮",
    merchant: "",
    memo: "",
    counterparty: "",
    reference_id: null,
    version: 1,
    deleted: 0,
    remaining_cents: 0,
  });
  expect(blankEntry("bank").account_id).toBe("bank");
});

it.each(["日常/已删除", "日常/旧名称", "未登记分类"])("copies an entry with a fresh identity and replaces unavailable category %s", category => {
  const original = { ...blankEntry("cash"), category, date: "2026-01-01", version: 5, memo: "原备注" };
  const copied = copyDraft(original, state);
  expect(copied.id).not.toBe(original.id);
  expect(copied).toEqual({ ...original, id: copied.id, date: today(), version: 1, category: "日常/餐饮" });
});

it("lets the copy dialog apply the catalog from its opening snapshot", () => {
  const original = { ...blankEntry("cash"), category: "日常/已删除" };
  const initial = copyDraft(original);
  expect(initial.category).toBe(original.category);
  expect(initializeEntryDraft(initial, state, "copy"))
    .toEqual({ ...initial, category: "日常/餐饮" });
});

it.each([["lent", "collect", 1000], ["borrowed", "repay", 600]] as const)(
  "prefills a settlement for %s",
  (id, kind, remaining) => {
    const outstanding = state.entries.find(entry => entry.id === id)!;
    const draft = settlementDraft(outstanding);
    expect(draft.id).not.toBe(id);
    expect(draft).toEqual({
      ...blankEntry("cash"), id: draft.id,
      kind, reference_id: id, amount_cents: remaining, counterparty: "李女士", category: "",
    });
  },
);

it("resets the inline editor and carries forward only account, kind, category and date", () => {
  const saved: Entry = {
    ...blankEntry("bank"), kind: "income", category: "收入/工资", date: "2026-01-01", amount_cents: 1250,
    to_account_id: "cash", reference_id: "original", merchant: "商家", memo: "备注", counterparty: "往来对象",
    version: 3, deleted: 1, remaining_cents: 500, created_at: "2026-01-02", sort_order: 10,
  };
  const next = afterInlineSave(saved);
  expect(next.id).not.toBe(saved.id);
  expect(next).toEqual({
    ...blankEntry("bank"), id: next.id, kind: "income", category: "收入/工资", date: "2026-01-01",
  });
});

describe("submitDraft", () => {
  const expense = () => ({ ...blankEntry("cash"), date: "2026-01-01" });

  it.each([
    ["12.345", "金额最多两位小数"],
    ["90071992547410", "金额超出范围"],
  ])("returns only the original parse error for %s", (amountText, error) => {
    expect(submitDraft({ draft: expense(), amountText, state, mode: "new" })).toEqual({ error });
  });

  it("uses the entered cents and preserves the other draft fields", () => {
    const draft = expense();
    expect(submitDraft({ draft, amountText: "12.34", state, mode: "new" }))
      .toEqual({ entry: { ...draft, amount_cents: 1234 } });
  });

  it("keeps the existing cents when editing a different field", () => {
    const draft = { ...expense(), amount_cents: 1234 };
    expect(submitDraft({ draft, state, mode: "edit" })).toEqual({ entry: draft });
  });

  it("surfaces the entry rule reason from the shared fixture", () => {
    const example = fixture.cases.find(item => item.name === "same transfer account")!;
    const draft = { ...expense(), ...fixture.defaults, ...example.entry } as Entry;
    expect(submitDraft({ draft, amountText: "1.00", state, mode: "new" })).toEqual({ error: example.reason });
  });

  it("re-initializes a copy against the catalog used for validation", () => {
    const draft = copyDraft(expense(), state);
    const updatedState = {
      ...state,
      category_catalog: { ...state.category_catalog, hidden: ["日常/餐饮"] },
    };
    expect(submitDraft({ draft, amountText: "12.34", state: updatedState, mode: "copy" }))
      .toEqual({ entry: { ...draft, amount_cents: 1234, category: "未分类" } });
  });
});

it("validates bulk drafts in queue order and preserves amounts when the amount edit is disabled", () => {
  const purchase = state.entries.find(entry => entry.id === "purchase")!;
  const refund = state.entries.find(entry => entry.id === "refund")!;
  const resizedPurchase = { ...purchase, amount_cents: 300 };
  const resizedRefund = { ...refund, amount_cents: 200 };
  expect(submitBulkDrafts([resizedPurchase, resizedRefund], undefined, state))
    .toEqual({ error: "修改会使已关联交易的金额或日期无效" });
  expect(submitBulkDrafts([resizedRefund, resizedPurchase], undefined, state))
    .toEqual({ entries: [resizedRefund, resizedPurchase] });
  expect(submitBulkDrafts([resizedRefund, resizedPurchase], "2.50", state))
    .toEqual({ entries: [{ ...resizedRefund, amount_cents: 250 }, { ...resizedPurchase, amount_cents: 250 }] });
  expect(submitBulkDrafts([resizedRefund, resizedPurchase], "2.500", state))
    .toEqual({ error: "金额最多两位小数" });
});

it.each([false, true])("preserves the recovery request body's values and key order (editing: %s)", editing => {
  const initial = { ...blankEntry("cash"), id: "original", version: 7 };
  const edited: Entry = {
    ...blankEntry("bank"), date: "2026-01-01", kind: "collect", amount_cents: 1234, to_account_id: "asset",
    category: "分类", merchant: "商家", memo: "备注", counterparty: "往来对象", reference_id: "linked",
    created_at: "2026-01-02", sort_order: 5,
  };
  const expected = {
    id: "original", version: 7, date: "2026-01-01", kind: "collect", amount_cents: 1234,
    account_id: "bank", to_account_id: "asset", category: "分类", merchant: "商家", memo: "备注",
    counterparty: "往来对象", reference_id: "linked",
  };
  const { body } = entryRecoveryChange(initial, editing, edited);
  expect(body).toStrictEqual(expected);
  expect(Object.keys(body)).toEqual(Object.keys(expected));
});
