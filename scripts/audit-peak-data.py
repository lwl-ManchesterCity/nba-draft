#!/usr/bin/env python3
"""Audit proposed peak seasons against a local historical CSV; never invent missing values."""
import csv, json, re, sys, unicodedata
from pathlib import Path

root = Path(__file__).resolve().parent.parent
source = Path(sys.argv[1] if len(sys.argv) > 1 else '/tmp/nba-history-complete.csv')
manifest = json.loads((root / 'planning/peak-roster-manifest.json').read_text())['players']
supplement = json.loads((root / 'planning/peak-espn-supplement.json').read_text())['players']
supplement_index = {(p['name'], str(p['seasonEnd'])): p for p in supplement}
if len(supplement_index) != len(supplement):
    raise ValueError('Duplicate ESPN supplement name and season')
def normalize(text):
    return re.sub(r'[^a-z0-9]', '', unicodedata.normalize('NFKD', text.lower().replace('*', '')).encode('ascii', 'ignore').decode())
with source.open(encoding='utf-8-sig', newline='') as f:
    rows = list(csv.DictReader(f))
index = {}
for row in rows:
    index.setdefault((normalize(row['PlayerName']), row['SeasonStart']), []).append(row)
output = []
for player in manifest:
    year = str(int(player['season'][:4]) + 1)
    matches = index.get((normalize(player['name']), year), [])
    totals = [r for r in matches if r['Tm'] in ('TOT', '2TM', '3TM', '4TM')]
    selected = totals if totals else matches if len(matches) == 1 else []
    record = {'name': player['name'], 'nameZh': player['nameZh'], 'season': player['season'],
              'match': 'matched' if len(selected) == 1 else 'ambiguous' if matches else 'missing',
              'sourceRow': selected[0] if len(selected) == 1 else None}
    extra = supplement_index.get((player['name'], year))
    if extra and not matches:
        record.update(match='supplemented', espnStats=extra['stats'], espnId=extra['id'])
    output.append(record)
path = root / 'planning/peak-data-audit.json'
path.write_text(json.dumps({'source': 'https://github.com/peasant98/TheNBACSV', 'players': output}, ensure_ascii=False, indent=2) + '\n')
for status in ('matched', 'supplemented', 'ambiguous', 'missing'):
    print(status, sum(p['match'] == status for p in output))
