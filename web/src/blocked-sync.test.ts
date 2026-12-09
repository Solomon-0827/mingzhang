// @vitest-environment node
import { describe, expect, it } from "vitest";
import { summarizeQueued } from "./blocked-sync";
import { accountUpdate, categoryChange, entryCreate, entryDelete, orderUpdate, type NewMutation } from "./mutations";
import type { Entry, State } from "./types";

const entry: Entry = {
  id: "entry-1", date: "2026-12-08", amount_cents: 1250, version: 1, kind: "expense", category: "日常/餐饮",
  account_id: "cash", to_account_id: null, merchant: "", memo: "", counterparty: "", reference_id: null,
  deleted: 0, remaining_cents: 0,
};
const account = { id: "cash", name: "现金", kind: "cash", opening_cents: 10000, balance_cents: 10000, version: 1 };
const state: State = {
  accounts: [account], entries: [entry], account_groups: [], demo: false, assets: 10000, liabilities: 0,
  net_assets: 10000, receivable: 0, payable: 0, imports: [], backup_date: null, server_time: "",
};

function queued(change: NewMutation) {
  return { ...change, id: "queued-1", createdAt: 1 };
}

describe("summarizeQueued", () => {
  it("shows the date, amount and category for a new entry, skipping missing values", () => {
    expect(summarizeQueued(queued(entryCreate(entry)), null)).toBe("2026-12-08 · ¥12.50 · 日常/餐饮");
    expect(summarizeQueued(queued(entryCreate({ ...entry, category: "" })), null)).toBe("2026-12-08 · ¥12.50");
  });

  it("looks up a deleted entry in the server snapshot and falls back to its ID", () => {
    const item = queued(entryDelete(entry));
    expect(summarizeQueued(item, state)).toBe("2026-12-08 · ¥12.50 · 日常/餐饮");
    expect(summarizeQueued(item, null)).toBe(entry.id);
  });

  it("shows the category path for a deletion", () => {
    const item = queued(categoryChange({ action: "delete", level: "child", path: "日常/餐饮", version: 1 }));
    expect(summarizeQueued(item, state)).toBe("日常/餐饮");
  });

  it("shows the category path and new name for a rename", () => {
    const item = queued(categoryChange({ action: "rename", level: "child", path: "日常/餐饮", name: "外出就餐", version: 1 }));
    expect(summarizeQueued(item, state)).toBe("日常/餐饮 → 外出就餐");
  });

  it("summarizes account updates by account name", () => {
    expect(summarizeQueued(queued(accountUpdate({ ...account, target_balance_cents: 12000 })), state)).toBe("现金");
  });

  it("uses a short description for ordering changes", () => {
    const item = queued(orderUpdate({ accounts: [account.id], categories: [entry.category], version: 1 }));
    expect(summarizeQueued(item, state)).toBe("显示顺序和常用分类");
  });

  it("keeps long values whole and collapses whitespace", () => {
    const name = "餐".repeat(58) + "🍜  饮食";
    const item = queued(accountUpdate({ ...account, name }));
    expect(summarizeQueued(item, null)).toBe("餐".repeat(58) + "🍜 饮食");
  });
});
