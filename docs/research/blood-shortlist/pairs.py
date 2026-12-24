import json
import statistics
import subprocess

pairs = []
for i in range(12):
    pair = {}
    for side in (["blood", "rust"] if i % 2 else ["rust", "blood"]):
        ns, digest = subprocess.check_output(["./v2-" + side], text=True).split()
        if pair.setdefault("hash", digest) != digest:
            raise RuntimeError("Result hashes differ")
        pair[side] = float(ns)
    pairs.append(pair)

print(json.dumps(pairs, indent=2))
for side in ("blood", "rust"):
    print(side, "median ns/query", statistics.median(p[side] for p in pairs))
print("Blood faster in", sum(p["blood"] < p["rust"] for p in pairs), "of 12 pairs")
