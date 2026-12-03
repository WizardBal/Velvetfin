"""Deterministic pairwise configurations for the disposable Velvetfin rig.

Generation and validation are separate: a configuration list is accepted only
when every pair in the declared dimensions occurs in an actual configuration.
"""
import argparse
from itertools import combinations, product
import json
from pathlib import Path
import random

DIMENSIONS = {
    "server": ["12.0", "12.1", "12.2"],
    "layout": ["desktop", "mobile", "tv", "legacy"],
    "engine": ["chromium", "firefox", "webkit"],
    "viewport": ["360x740", "768x1024", "1366x768", "1920x1080", "3840x2160"],
    "person": ["admin", "adult", "new-adult", "child", "one-library", "arabic"],
    "featured": ["auto", "latest", "favorites", "random", "collection", "tag"],
    "hidden": ["none", "admin-default", "personal", "all"],
    "tier": ["empty", "small", "medium", "large"],
    "look": ["default", "darkest", "lightest", "high-accent"],
    "motion": ["normal", "reduced"],
    "base_url": ["", "/jellyfin"],
    "network": ["lan", "slow-3g", "offline-mid-run"],
}
_registry = Path(__file__).resolve().parent / 'rig/runtime-registry.json'
if _registry.is_file():
    DIMENSIONS['server'] = [row['minor'] for row in json.loads(_registry.read_text(encoding='utf-8'))['servers']
                            if row['channel']=='stable' and row['required']]


def all_pairs(dimensions):
    """The full declared denominator, including unavailable environments."""
    return {(a, x, b, y) for a, b in combinations(dimensions, 2)
            for x, y in product(dimensions[a], dimensions[b])}


def row_pairs(row, dimensions):
    return {(a, row[a], b, row[b]) for a, b in combinations(dimensions, 2)}


def validate(rows, dimensions):
    covered = set()
    for row in rows:
        if set(row) != set(dimensions):
            raise ValueError("Configuration dimensions differ from the declared matrix")
        for name, value in row.items():
            if value not in dimensions[name]:
                raise ValueError(f"Unknown {name} value: {value!r}")
        covered.update(row_pairs(row, dimensions))
    return all_pairs(dimensions) - covered


def generate(dimensions, seed=20, candidates=256):
    """Greedy covering array with deterministic improvement and exact verification."""
    if any(not values for values in dimensions.values()):
        raise ValueError("Every dimension needs at least one value")
    rng = random.Random(seed)
    uncovered = all_pairs(dimensions)
    rows = []
    while uncovered:
        # Always include a missing pair, so each iteration makes progress.
        pair = rng.choice(sorted(uncovered))
        best, best_score = None, -1
        for _ in range(candidates):
            row = {name: rng.choice(values) for name, values in dimensions.items()}
            row[pair[0]], row[pair[2]] = pair[1], pair[3]
            for name in rng.sample(list(dimensions), len(dimensions)):
                choices = []
                for value in dimensions[name]:
                    row[name] = value
                    choices.append((len(row_pairs(row, dimensions) & uncovered), value))
                score = max(n for n, _ in choices)
                row[name] = rng.choice([v for n, v in choices if n == score])
            score = len(row_pairs(row, dimensions) & uncovered)
            if score > best_score:
                best, best_score = row.copy(), score
        rows.append(best)
        uncovered.difference_update(row_pairs(best, dimensions))
    # Remove redundant configurations without changing the denominator.
    for i in range(len(rows) - 1, -1, -1):
        remainder = rows[:i] + rows[i + 1:]
        if not validate(remainder, dimensions):
            rows = remainder
    assert not validate(rows, dimensions)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(".test-results/pairwise.json"))
    parser.add_argument("--seed", type=int, default=20)
    parser.add_argument("--validate", type=Path)
    args = parser.parse_args()
    if args.validate:
        document = json.loads(args.validate.read_text(encoding="utf-8"))
        missing = validate(document["configurations"], document["dimensions"])
        print(f"Missing pairs: {len(missing)}")
        return bool(missing)
    rows = generate(DIMENSIONS, args.seed)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({"seed": args.seed, "dimensions": DIMENSIONS,
        "configurations": rows, "pairs": len(all_pairs(DIMENSIONS)),
        "journeys": ["J-01", "J-08", "J-11"],
        "execution": "pending: configuration generation is not journey evidence"}, indent=2) + "\n",
        encoding="utf-8", newline="\n")
    print(f"Generated {len(rows)} configurations covering {len(all_pairs(DIMENSIONS))} pairs: {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
