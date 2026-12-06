import type { Account, AccountGroup, CategoryChange, DisplayOrder, Entry } from "./types";

type Version = Pick<Entry, "version">;
type VersionedTarget = Pick<Entry, "id" | "version">;
// Normal saves also send local fields that the server ignores. Keep them
// when present for wire compatibility with existing clients and queued items.
type EntryBody = Pick<Entry, "id" | "version" | "date" | "kind" | "amount_cents" | "account_id" |
  "to_account_id" | "category" | "merchant" | "memo" | "counterparty" | "reference_id"> &
  Partial<Pick<Entry, "deleted" | "remaining_cents" | "created_at" | "sort_order">>;
type AccountBody = Pick<Account, "id" | "name" | "kind" | "group_id" | "opening_cents" | "version"> &
  Partial<Pick<Account, "balance_cents">>;

export type MutationBodies = {
  "entry.create": EntryBody;
  "entry.update": EntryBody;
  "entry.delete": Version;
  "entry.restore": Version;
  "account.create": AccountBody;
  "account.update": AccountBody & Pick<Account, "target_balance_cents" | "expected_balance_cents" | "adjustment_id">;
  "account.delete": Version;
  "account-group.create": Pick<AccountGroup, "id" | "name" | "kind">;
  "account-group.rename": Pick<AccountGroup, "name"> & { expected_name: string };
  "account-group.delete": Record<string, never>;
  "category.change": CategoryChange;
  "order.update": DisplayOrder;
};

type MutationType = keyof MutationBodies;
export type NewMutation = {
  [Type in MutationType]: { type: Type; path: string; method: "POST" | "PUT"; body: MutationBodies[Type] };
}[MutationType];
export type OfflineMutation = NewMutation & { id: string; createdAt: number };
type Change<Type extends MutationType> = Extract<NewMutation, { type: Type }>;

export function entryCreate(body: MutationBodies["entry.create"]): Change<"entry.create"> {
  return { type: "entry.create", path: "/entries", method: "POST", body };
}

export function entryUpdate(body: MutationBodies["entry.update"]): Change<"entry.update"> {
  return { type: "entry.update", path: `/entries/${body.id}`, method: "PUT", body };
}

export function entryDelete(entry: VersionedTarget): Change<"entry.delete"> {
  return { type: "entry.delete", path: `/entries/${entry.id}/delete`, method: "POST", body: { version: entry.version } };
}

export function entryRestore(entry: VersionedTarget): Change<"entry.restore"> {
  return { type: "entry.restore", path: `/entries/${entry.id}/restore`, method: "POST", body: { version: entry.version } };
}

export function accountCreate(body: MutationBodies["account.create"]): Change<"account.create"> {
  return { type: "account.create", path: "/accounts", method: "POST", body };
}

export function accountUpdate(body: MutationBodies["account.update"]): Change<"account.update"> {
  return { type: "account.update", path: `/accounts/${body.id}`, method: "PUT", body };
}

export function accountDelete(account: VersionedTarget): Change<"account.delete"> {
  return { type: "account.delete", path: `/accounts/${account.id}/delete`, method: "POST", body: { version: account.version } };
}

export function accountGroupCreate(body: MutationBodies["account-group.create"]): Change<"account-group.create"> {
  return { type: "account-group.create", path: "/account-groups", method: "POST", body };
}

export function accountGroupRename(id: string, name: AccountGroup["name"], expectedName: AccountGroup["name"]): Change<"account-group.rename"> {
  return { type: "account-group.rename", path: `/account-groups/${id}`, method: "PUT", body: { name, expected_name: expectedName } };
}

export function accountGroupDelete(id: string): Change<"account-group.delete"> {
  return { type: "account-group.delete", path: `/account-groups/${id}/delete`, method: "POST", body: {} };
}

export function categoryChange(body: MutationBodies["category.change"]): Change<"category.change"> {
  return { type: "category.change", path: "/categories", method: "POST", body };
}

export function orderUpdate(body: MutationBodies["order.update"]): Change<"order.update"> {
  return { type: "order.update", path: "/display-order", method: "PUT", body };
}

export function mutationTarget(mutation: Pick<OfflineMutation, "path">): string | null {
  return mutation.path.split("/")[2] || null;
}
