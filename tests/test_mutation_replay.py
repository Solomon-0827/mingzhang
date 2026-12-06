import json
import os

import pytest

from tests.mutation_replay import FIXTURES, read_state, send_mutations


@pytest.mark.parametrize("path", sorted(FIXTURES.glob("*.json")), ids=lambda path: path.stem)
def test_mutation_replay(client, path):
    case = json.loads(path.read_text(encoding="utf-8"))
    refresh = os.environ.get("UPDATE_MUTATION_REPLAY_FIXTURES") == "1"

    send_mutations(client, case.get("setup", []), "setup")
    initial = read_state(client)
    if not refresh:
        assert initial == case["initial"], case["name"]

    send_mutations(client, case["mutations"], "replay")
    final = read_state(client)
    if refresh:
        path.write_text(json.dumps(
            case | {"initial": initial, "expected": final}, indent=2, ensure_ascii=False,
        ) + "\n", encoding="utf-8")
    else:
        # Expected is the server snapshot, so known client differences still have to pass here.
        assert final == case["expected"], case["name"]
