"""Run Python ALNS while the JavaScript simulator owns the layout state."""

import json
import sys
from dataclasses import dataclass

try:
    from alns import ALNS
    from alns.accept import SimulatedAnnealing
    from alns.select import RouletteWheel
    from alns.stop import MaxIterations
    from numpy.random import default_rng
except ModuleNotFoundError as error:
    raise SystemExit(
        "缺少 Python ALNS 依赖。请用当前解释器执行 "
        "python -m pip install -r battle-calculator/requirements.txt。"
    ) from error


@dataclass(frozen=True)
class Layout:
    id: int
    value: float

    def objective(self):
        return self.value


def read_message():
    line = sys.stdin.readline()
    if not line:
        raise EOFError("Node ended the ALNS request.")
    return json.loads(line)


def send_message(message):
    print(json.dumps(message, ensure_ascii=False, allow_nan=False), flush=True)


def search(rng, operators, run_index, initial, iterations):
    alns = ALNS(rng)
    for index, name in enumerate(operators):
        def choose_operator(state, _rng, operator=index):
            return state.id, operator

        alns.add_destroy_operator(choose_operator, name=name)

    iteration = 0

    def repair(proposal, _rng):
        nonlocal iteration
        layout_id, operator = proposal
        send_message({
            "type": "propose",
            "id": layout_id,
            "operator": operator,
            "run": run_index,
            "iteration": iteration,
        })
        iteration += 1
        return Layout(**read_message())

    alns.add_repair_operator(repair)
    selection = RouletteWheel([5, 3, 1, 0], decay=0.85, num_destroy=len(operators), num_repair=1)
    acceptance = SimulatedAnnealing(0.11, 0.012, (0.11 - 0.012) / max(1, iterations), method="linear")
    return alns.iterate(initial, selection, acceptance, MaxIterations(iterations)).best_state


def main():
    request = read_message()
    rng = default_rng(request["seed"])
    results = []
    for index, run in enumerate(request["runs"]):
        initial = Layout(run["id"], run["value"])
        best = search(rng, request["operators"], index, initial, run["iterations"])
        results.append({"id": best.id, "value": best.value})
    send_message({"type": "result", "runs": results})


if __name__ == "__main__":
    main()
