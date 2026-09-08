import datetime, json, urllib.request, sys
from concurrent.futures import ThreadPoolExecutor
# Strictly PAST puzzles only. Never today, never the future -- the solver must
# not be able to see an answer it is supposed to work out.
today = datetime.date.today()
start = datetime.date(2021, 6, 19)          # Wordle #1
days = [start + datetime.timedelta(days=i) for i in range((today - start).days)]
assert all(d < today for d in days), "refusing to fetch today or later"
def get(d):
    for _ in range(3):
        try:
            with urllib.request.urlopen(
                f"https://www.nytimes.com/svc/wordle/v2/{d}.json", timeout=25) as r:
                j = json.load(r)
                s = j.get("solution")
                return (d, s) if s else None
        except Exception:
            pass
    return None
out = []
with ThreadPoolExecutor(24) as ex:
    for r in ex.map(get, days):
        if r: out.append(r)
out.sort()
with open(sys.argv[1], "w") as f:
    for d, s in out: f.write(f"{d} {s}\n")
print(f"fetched {len(out)} of {len(days)} past puzzles, {out[0][0]} .. {out[-1][0]}")
