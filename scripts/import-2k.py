#!/usr/bin/env python3
"""Import NBA 2K26 current, classic & all-time player ratings into src/data/ratings-2k26.json."""
import json
import re
import unicodedata
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NBA2K26_URL = "https://raw.githubusercontent.com/wkoverfield/nba2kapi/main/nba2k-all-players.json"

ALIASES = {
    "ron artest": "metta world peace",
    "alex sarr": "alexandre sarr",
    "ronald holland": "ron holland",
    "kj martin": "kenyon martin",
    "brandon boston": "brandon boston",
    "nicolas claxton": "nic claxton",
    "cameron thomas": "cam thomas",
    "cameron johnson": "cam johnson",
    "herb jones": "herbert jones",
    "carlton carrington": "bub carrington",
    "gg jackson": "gregory jackson",
    "nahshon hyland": "bones hyland",
    "cj mccollum": "c j mccollum",
    "rj barrett": "r j barrett",
}


def norm(name: str) -> str:
    s = unicodedata.normalize("NFKD", str(name)).encode("ascii", "ignore").decode("ascii").lower()
    # Remove apostrophes & periods directly so D'Angelo / De'Aaron / C.J. match cleanly
    s = re.sub(r"['’`\.]+", "", s)
    s = re.sub(r"[^a-z0-9]+", " ", s)
    parts = [w for w in s.split() if w not in ("jr", "sr", "ii", "iii", "iv")]
    key = " ".join(parts)
    return ALIASES.get(key, key)


def num(d: dict, key: str):
    val = d.get(key)
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def blend(pairs):
    total = 0.0
    weight = 0.0
    for val, w in pairs:
        if val is not None:
            total += val * w
            weight += w
    return round(total / weight) if weight > 0 else None


def to_ratings2k(entry: dict) -> dict:
    a = entry.get("attributes") or {}
    ovr = num(entry, "overall")
    positions = entry.get("positions") or []
    return {
        "ovr": round(ovr) if ovr is not None else None,
        "pos1": positions[0] if len(positions) > 0 else None,
        "pos2": positions[1] if len(positions) > 1 else None,
        "archetype": entry.get("build") or None,
        "team2k": entry.get("team") or None,
        "creation": blend([
            (num(a, "ballHandle"), 0.20),
            (num(a, "speedWithBall"), 0.15),
            (num(a, "layup"), 0.18),
            (num(a, "drivingDunk"), 0.12),
            (num(a, "midRangeShot"), 0.15),
            (num(a, "closeShot"), 0.10),
            (num(a, "drawFoul"), 0.10),
        ]),
        "outside": blend([
            (num(a, "threePointShot"), 0.70),
            (num(a, "midRangeShot"), 0.20),
            (num(a, "freeThrow"), 0.10),
        ]),
        "playmaking": blend([
            (num(a, "passAccuracy"), 0.35),
            (num(a, "passVision"), 0.30),
            (num(a, "passIQ"), 0.20),
            (num(a, "ballHandle"), 0.15),
        ]),
        "efficiency": blend([
            (num(a, "shotIQ"), 0.40),
            (num(a, "offensiveConsistency"), 0.35),
            (num(a, "closeShot"), 0.25),
        ]),
        "interiorDef": blend([
            (num(a, "interiorDefense"), 0.55),
            (num(a, "block"), 0.30),
            (num(a, "helpDefenseIQ"), 0.15),
        ]),
        "perimeterDef": blend([
            (num(a, "perimeterDefense"), 0.55),
            (num(a, "steal"), 0.25),
            (num(a, "passPerception"), 0.20),
        ]),
        "rebounding": blend([
            (num(a, "defensiveRebound"), 0.65),
            (num(a, "offensiveRebound"), 0.35),
        ]),
    }


def main():
    req = urllib.request.Request(NBA2K26_URL, headers={"User-Agent": "nba-draft-2k26-importer"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        raw = json.loads(resp.read().decode("utf-8", errors="replace"))

    players_2k = raw.get("players") or []
    curr_idx = {}
    peak_idx = {}

    for entry in players_2k:
        key = norm(entry.get("name", ""))
        if not key or num(entry, "overall") is None:
            continue
        ovr = num(entry, "overall") or 0
        if entry.get("teamType") == "curr":
            if key not in curr_idx or ovr > (num(curr_idx[key], "overall") or 0):
                curr_idx[key] = entry
        if key not in peak_idx or ovr > (num(peak_idx[key], "overall") or 0):
            peak_idx[key] = entry

    our_cur = json.loads((ROOT / "src/data/nba-players.json").read_text())["players"]
    our_mix = json.loads((ROOT / "src/data/nba-players-mixed.json").read_text())["players"]

    current_out = {}
    for p in our_cur:
        entry = curr_idx.get(norm(p["name"]))
        if entry:
            current_out[str(p["id"])] = to_ratings2k(entry)

    mixed_out = {}
    for p in our_mix:
        entry = peak_idx.get(norm(p["name"]))
        if entry:
            mixed_out[str(p["id"])] = to_ratings2k(entry)

    payload = {
        "meta": {
            "edition": "NBA 2K26",
            "source": "wkoverfield/nba2kapi",
            "scrapedAt": (raw.get("metadata") or {}).get("scrapedAt"),
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "matchedCurrent": len(current_out),
            "totalCurrent": len(our_cur),
            "matchedMixed": len(mixed_out),
            "totalMixed": len(our_mix),
        },
        "current": current_out,
        "mixed": mixed_out,
    }
    out_path = ROOT / "src/data/ratings-2k26.json"
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    print(f"Wrote {out_path}")
    print(f"Current matched: {len(current_out)}/{len(our_cur)}")
    print(f"Mixed matched:   {len(mixed_out)}/{len(our_mix)}")


if __name__ == "__main__":
    main()
