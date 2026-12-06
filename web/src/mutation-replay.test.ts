/// <reference types="vite/client" />

import { expect, it } from "vitest";
import type { NewMutation } from "./mutations";
import { applyMutations } from "./offline-mutations";
import type { Account, AccountGroup, CategoryCatalog, State } from "./types";

type ReplayState = Omit<State, "accounts" | "account_groups" | "category_catalog" | "ordering"> & {
  accounts: (Account & { order?: number | null })[];
  account_groups: (AccountGroup & { order?: number | null })[];
  category_catalog: CategoryCatalog & { order?: string[] };
  ordering: NonNullable<State["ordering"]>;
};

// Keep in sync with tests/mutation_replay.py and the fixture README.
function normalizeState(state: State) {
  const { accounts, account_groups, category_catalog: catalog, ordering, entries } = state as ReplayState;
  return {
    accounts: accounts.map(({ id, name, kind, group_id, opening_cents, balance_cents, order }) =>
      ({ id, name, kind, group_id: group_id ?? null, opening_cents, balance_cents, order: order ?? null })),
    account_groups: account_groups.map(({ id, name, kind, order }) => ({ id, name, kind, order: order ?? null })),
    category_catalog: {
      items: catalog.items,
      hidden: [...catalog.hidden].sort(),
      retired: [...(catalog.retired ?? [])].sort(),
      order: catalog.order ?? [],
    },
    ordering: {
      accounts: ordering.accounts,
      account_groups: ordering.account_groups ?? [],
      categories: ordering.categories,
      favorites: ordering.favorites ?? [],
    },
    entries: [...entries].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).map(({
      id, kind, amount_cents, account_id, to_account_id, category, deleted, remaining_cents,
    }) => ({ id, kind, amount_cents, account_id, to_account_id, category, deleted, remaining_cents })),
  };
}

type Snapshot = ReturnType<typeof normalizeState>;
type Fixture = {
  name: string;
  initial: Snapshot;
  mutations: NewMutation[];
  expected: Snapshot;
  known_difference?: string;
};

const replayTime = Date.parse("2026-01-02T04:00:00Z");

function loadState(initial: Snapshot): ReplayState {
  return {
    ...initial,
    accounts: initial.accounts.map(account => ({ ...account, version: 1 })),
    category_catalog: { ...initial.category_catalog, version: 0 },
    ordering: { ...initial.ordering, version: 0 },
    entries: initial.entries.map(entry => ({
      date: "2026-01-01", merchant: "", memo: "", counterparty: "", reference_id: null, version: 1, ...entry,
    })),
    assets: 0, liabilities: 0, net_assets: 0, receivable: 0, payable: 0,
    demo: false, imports: [], backup_date: null, server_time: "",
  };
}

const fixtures = import.meta.glob<Fixture>("../../tests/fixtures/mutation-replay/*.json", {
  eager: true,
  import: "default",
});

for (const { name, initial, mutations, expected, known_difference } of Object.values(fixtures)) {
  const test = known_difference ? it.fails : it;
  test(known_difference ? `${name} (${known_difference})` : name, () => {
    const replay = applyMutations(loadState(initial), mutations.map((mutation, index) => ({
      ...mutation, id: `replay-${index}`, createdAt: replayTime + index,
    })));
    expect(normalizeState(replay)).toEqual(expected);
  });
}
