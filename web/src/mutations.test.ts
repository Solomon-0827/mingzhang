// @vitest-environment node
import { expect, it } from "vitest";
import { entryRecoveryChange } from "./blocked-sync";
import {
  accountCreate, accountDelete, accountGroupCreate, accountGroupDelete, accountGroupRename, accountUpdate,
  categoryChange, entryCreate, entryDelete, entryRestore, entryUpdate, mutationTarget, orderUpdate,
  type NewMutation,
} from "./mutations";
import { applyMutation, type OfflineMutation } from "./offline-mutations";
import type { Account, AccountGroup, CategoryChange, DisplayOrder, Entry, State } from "./types";

const cash: Account = { id: "cash", name: "Cash", kind: "cash", opening_cents: 1000, balance_cents: 1000, version: 1 };
const bank: Account = { id: "bank", name: "Bank", kind: "bank", group_id: "bank", opening_cents: 500, balance_cents: 500, version: 1 };
const cashGroup: AccountGroup = { id: "cash", name: "Cash accounts", kind: "cash" };
const bankGroup: AccountGroup = { id: "bank", name: "Bank accounts", kind: "bank" };
const entry: Entry = {
  id: "meal", date: "2026-01-01", kind: "expense", amount_cents: 100, account_id: "cash",
  to_account_id: null, category: "Food/Meals", merchant: "", memo: "", counterparty: "",
  reference_id: null, version: 1, deleted: 0, remaining_cents: 100,
};
const edited = { ...entry, amount_cents: 250 };
const adjusted = { ...cash, name: "Wallet", target_balance_cents: 1100, expected_balance_cents: 1000, adjustment_id: "adjustment" };
const category: CategoryChange = { action: "add", level: "child", path: "Food/Snacks", kind: "expense", version: 2 };
const order: DisplayOrder = {
  accounts: ["bank", "cash"], account_groups: ["bank", "cash"], categories: ["Food/Meals"],
  favorites: ["Food/Meals"], version: 4,
};
const state: State = {
  accounts: [cash], entries: [], account_groups: [cashGroup],
  category_catalog: { items: { "Food/Meals": ["expense"] }, hidden: [], version: 2 },
  demo: false, assets: 1000, liabilities: 0, net_assets: 1000, receivable: 0, payable: 0, imports: [],
  backup_date: null, server_time: "",
};
const withEntry = { ...state, entries: [entry], accounts: [{ ...cash, balance_cents: 900 }], assets: 900, net_assets: 900 };
const deleted = { ...entry, deleted: 1, version: 2 };
const createdAt = Date.parse("2026-01-01T00:00:00Z");

const changes = [
  [entryCreate(entry), { type: "entry.create", path: "/entries", method: "POST", body: entry }],
  [entryUpdate(edited), { type: "entry.update", path: "/entries/meal", method: "PUT", body: edited }],
  [entryDelete(entry), { type: "entry.delete", path: "/entries/meal/delete", method: "POST", body: { version: 1 } }],
  [entryRestore(deleted), { type: "entry.restore", path: "/entries/meal/restore", method: "POST", body: { version: 2 } }],
  [accountCreate(bank), { type: "account.create", path: "/accounts", method: "POST", body: bank }],
  [accountUpdate(adjusted), { type: "account.update", path: "/accounts/cash", method: "PUT", body: adjusted }],
  [accountDelete(cash), { type: "account.delete", path: "/accounts/cash/delete", method: "POST", body: { version: 1 } }],
  [accountGroupCreate(bankGroup), { type: "account-group.create", path: "/account-groups", method: "POST", body: bankGroup }],
  [accountGroupRename("cash", "Wallets", cashGroup.name),
    { type: "account-group.rename", path: "/account-groups/cash", method: "PUT", body: { name: "Wallets", expected_name: "Cash accounts" } }],
  [accountGroupDelete("cash"), { type: "account-group.delete", path: "/account-groups/cash/delete", method: "POST", body: {} }],
  [categoryChange(category), { type: "category.change", path: "/categories", method: "POST", body: category }],
  [orderUpdate(order), { type: "order.update", path: "/display-order", method: "PUT", body: order }],
] satisfies [NewMutation, NewMutation][];

it.each(changes)("builds the exact queued request for %o", (change, expected) => {
  expect(change).toStrictEqual(expected);
  expect(JSON.stringify(change)).toBe(JSON.stringify(expected));
});

const replayCases = [
  [entryCreate(entry), state, {
    accounts: [{ ...cash, balance_cents: 900 }],
    entries: [{ ...entry, created_at: "2026-01-01T00:00:00.000Z", sort_order: createdAt }],
  }],
  [entryUpdate(edited), withEntry, {
    accounts: [{ ...cash, balance_cents: 750 }],
    entries: [{ ...edited, version: 2, remaining_cents: 250 }],
  }],
  [entryDelete(entry), withEntry, { accounts: [cash], entries: [deleted] }],
  [entryRestore(deleted), { ...state, entries: [deleted] }, {
    accounts: [{ ...cash, balance_cents: 900 }], entries: [{ ...entry, version: 3 }],
  }],
  [accountCreate(bank), state, { accounts: [cash, bank], assets: 1500 }],
  [accountUpdate(adjusted), state, {
    accounts: [{ ...adjusted, version: 2, balance_cents: 1100 }],
    entries: [{ id: "adjustment", kind: "balance_in", account_id: "cash", amount_cents: 100 }],
  }],
  [accountDelete(cash), state, { accounts: [], assets: 0 }],
  [accountGroupCreate(bankGroup), state, { account_groups: [cashGroup, bankGroup] }],
  [accountGroupRename("cash", "Wallets", cashGroup.name), state, { account_groups: [{ ...cashGroup, name: "Wallets" }] }],
  [accountGroupDelete("cash"), state, { account_groups: [] }],
  [categoryChange(category), state, {
    category_catalog: { items: { "Food/Meals": ["expense"], "Food/Snacks": ["expense"] }, hidden: [], version: 3 },
  }],
  [orderUpdate(order), { ...state, accounts: [cash, bank], account_groups: [cashGroup, bankGroup] }, {
    accounts: [bank, cash], account_groups: [bankGroup, cashGroup], ordering: { ...order, version: 5 },
  }],
] satisfies [NewMutation, State, unknown][];

it.each(replayCases)("replays %o", (change, initial, expected) => {
  expect(applyMutation(initial, { ...change, id: "queued-change", createdAt })).toMatchObject(expected);
});

it("replays a legacy JSON item with the same target and serialized shape", () => {
  const saved = '{"type":"entry.delete","path":"/entries/meal/delete","method":"POST","body":{"version":1},"id":"legacy","createdAt":1}';
  const legacy: OfflineMutation = JSON.parse(saved);
  const current = { ...entryDelete(entry), id: "legacy", createdAt: 1 };

  expect(JSON.stringify(current)).toBe(saved);
  expect(mutationTarget(legacy)).toBe("meal");
  expect(mutationTarget(legacy)).toBe(mutationTarget(current));
  expect(applyMutation(withEntry, legacy)).toStrictEqual(applyMutation(withEntry, current));
});

it("keeps the recovery request body and replay compatible with older queued edits", () => {
  const saved = '{"type":"entry.update","path":"/entries/meal","method":"PUT","body":{"id":"meal","version":1,"date":"2026-01-01","kind":"expense","amount_cents":250,"account_id":"cash","to_account_id":null,"category":"Food/Meals","merchant":"","memo":"","counterparty":"","reference_id":null},"id":"recovery","createdAt":1}';
  const legacy: OfflineMutation = JSON.parse(saved);
  const current = { ...entryRecoveryChange(entry, true, edited), id: "recovery", createdAt: 1 };

  expect(JSON.stringify(current)).toBe(saved);
  expect(applyMutation(withEntry, current)).toStrictEqual(applyMutation(withEntry, legacy));
  const [replayed] = applyMutation(withEntry, current).entries;
  expect(replayed).toMatchObject({ amount_cents: 250, remaining_cents: 250, version: 2 });
  expect(replayed.deleted).toBe(entry.deleted);
});

it("defaults deleted on entry creation and preserves it on update when omitted", () => {
  const { deleted: _deleted, ...body } = edited;
  const created = applyMutation(state, { ...entryCreate(body), id: "queued-create", createdAt });
  expect(created.entries[0].deleted).toBe(0);

  const updated = applyMutation({ ...state, entries: [deleted] }, {
    ...entryUpdate({ ...body, version: deleted.version }), id: "queued-update", createdAt,
  });
  expect(updated.entries[0].deleted).toBe(deleted.deleted);
});

it.each(["/entries", "/categories", "/display-order"])("returns no target for %s", path => {
  expect(mutationTarget({ path })).toBeNull();
});
