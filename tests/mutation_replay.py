"""State projection shared with web/src/mutation-replay.test.ts."""

from pathlib import Path

FIXTURES = Path(__file__).with_name("fixtures") / "mutation-replay"


def normalize_state(state):
    catalog = state["category_catalog"]
    ordering = state["ordering"]
    return {
        "accounts": [
            {key: account.get(key) for key in ("id", "name", "kind", "group_id", "opening_cents", "balance_cents", "order")}
            for account in state["accounts"]
        ],
        "account_groups": [
            {key: group.get(key) for key in ("id", "name", "kind", "order")}
            for group in state["account_groups"]
        ],
        "category_catalog": {
            "items": catalog["items"],
            # Match JavaScript's UTF-16 ordering for set-like lists.
            "hidden": sorted(catalog["hidden"], key=lambda name: name.encode("utf-16-be")),
            "retired": sorted(catalog.get("retired", []), key=lambda name: name.encode("utf-16-be")),
            "order": catalog.get("order", []),
        },
        "ordering": {
            "accounts": ordering["accounts"],
            "account_groups": ordering.get("account_groups", []),
            "categories": ordering["categories"],
            "favorites": ordering.get("favorites", []),
        },
        "entries": [
            {key: entry[key] for key in (
                "id", "kind", "amount_cents", "account_id", "to_account_id", "category", "deleted", "remaining_cents",
            )}
            for entry in sorted(state["entries"], key=lambda entry: entry["id"])
        ],
    }


def send_mutations(client, mutations, phase):
    for index, mutation in enumerate(mutations):
        response = client.request(
            mutation["method"], "/api" + mutation["path"], json=mutation["body"],
            headers={"X-Mingzhang-Mutation": f"{phase}-{index}"},
        )
        assert response.status_code == 200, (phase, index, mutation, response.text)


def read_state(client):
    response = client.get("/api/state")
    assert response.status_code == 200, response.text
    return normalize_state(response.json())
