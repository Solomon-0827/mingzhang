# Settings mutation replay fixtures

Each JSON file is one case. `initial` is a normalized snapshot from a fresh
authenticated ledger after the optional `setup` API requests. `mutations`
contains the queued wire requests, with paths relative to `/api`. Both suites
replay those requests in order. `expected` records the server snapshot after
the sequence. UUIDs in requests are fixed, including adjustment entry IDs.

`known_difference` gives the reason for a strict expected failure in Vitest.
Pytest checks both snapshots normally in every case because they come from
the server. An unexpected client pass fails the Vitest suite.

## Known differences

- `category-restore-favorite` — The server keeps hidden favorites in its stored
  display order, but snapshots expose only active favorites. Offline replay
  therefore restores the category without its hidden favorite. The next server
  snapshot corrects this.

## Normalization

`tests/mutation_replay.py` and `web/src/mutation-replay.test.ts` select the
same fields. They preserve account and group row order, any explicit row
`order`, catalog items and any explicit catalog `order`, all four display
order lists, and entry IDs, kinds, amounts, account links, categories,
deletion flags, and remaining amounts. Account opening and projected balances
are compared in cents, and group assignments are compared by ID. Missing row
order and account group IDs use `null`. Missing optional order lists use `[]`.
Hidden and retired paths are sorted, and entries are sorted by stable ID.
The order of category kinds is preserved.

- `server_time` and entry `created_at` depend on the clock. Entry `date` is
  also excluded because balance adjustments use the server day when sent and
  the local day when queued.
- `ledger_epoch` identifies the disposable database. `revision` tracks
  server transactions. Row, catalog, and display order `version` counters
  are concurrency metadata. Request bodies retain their original versions.
- `backup_date` and `demo` describe the server environment.
- Entry `sort_order` comes from a SQLite row ID on the server and a queue
  timestamp offline. Entry chronology is outside this comparison.
- Imports, ledger-wide totals, and entry details such as merchant, memo,
  counterparty, reference and import metadata are outside the settings
  projection. Group `deleted` is represented by visible group membership.
  Catalog `authoritative` and `removed_kinds` are backing metadata.
  Restore sequences replay their own delete so the client builds the
  removed-kind history they need.

## Refresh snapshots locally

Edit the setup and mutation requests, then run this from the repository root.

```sh
UPDATE_MUTATION_REPLAY_FIXTURES=1 uv run pytest -q tests/test_mutation_replay.py
```

The opt-in generator updates `initial` and `expected` through the same
logged-in TestClient used by pytest. Pass `-k <case>` to refresh one fixture.
Review the JSON diff and run both suites in normal mode. CI reads the static
JSON.
