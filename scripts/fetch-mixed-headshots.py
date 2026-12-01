#!/usr/bin/env python3
"""Download available ESPN headshots for the mixed roster without overwriting files."""
import concurrent.futures, json, urllib.error, urllib.request
from pathlib import Path
root=Path(__file__).resolve().parent.parent
players=json.loads((root/'src/data/nba-players-mixed.json').read_text())['players']
def fetch(p):
    path=root/'public/headshots'/f"{p['id']}.png"
    if path.exists(): return 'existing',p['name']
    url=f"https://a.espncdn.com/i/headshots/nba/players/full/{p['id']}.png"
    try:
        with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=20) as response:
            content=response.read()
            if response.headers.get_content_type()!='image/png' or not content.startswith(b'\x89PNG\r\n\x1a\n') or len(content)<20000: return 'invalid',p['name']
        path.write_bytes(content)
        return 'downloaded',p['name']
    except (urllib.error.URLError,TimeoutError,OSError) as error:
        return 'unavailable',f"{p['name']}: {error}"
with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
    results=list(pool.map(fetch,players))
for status in ('existing','downloaded','invalid','unavailable'):
    names=[name for result,name in results if result==status]
    print(f'{status}: {len(names)}')
    if status in ('invalid','unavailable'):
        for name in names: print(' ',name)
# NBA IDs are separate from ESPN IDs; mappings are exact names from nba_api's
# NBA player index. Patrick Ewing (121) is the Hall of Fame center, not his son.
nba_ids={'Allen Iverson':947,'Alonzo Mourning':297,'Bill Russell':78049,'Charles Barkley':787,'Chris Webber':185,'Clyde Drexler':17,'David Robinson':764,'Dennis Rodman':23,'Dikembe Mutombo':87,'Dominique Wilkins':1122,'Gary Payton':56,'George Gervin':76804,'Hakeem Olajuwon':165,'Isiah Thomas':78318,'Jerry West':78497,'John Stockton':304,'Julius Erving':76681,'Kareem Abdul-Jabbar':76003,'Karl Malone':252,'Larry Bird':1449,'Magic Johnson':77142,'Michael Jordan':893,'Moses Malone':77449,'Oscar Robertson':600015,'Patrick Ewing':121,'Reggie Miller':397,'Shawn Kemp':431,'Stephon Marbury':950,'Steve Francis':1883,'Wilt Chamberlain':76375}
def nba_fetch(p):
    path=root/'public/headshots'/f"{p['id']}.png"
    if path.exists() or p['name'] not in nba_ids: return 'skipped',p['name']
    url=f"https://cdn.nba.com/headshots/nba/latest/1040x760/{nba_ids[p['name']]}.png"
    try:
        with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=20) as response:
            content=response.read()
            if response.headers.get_content_type()!='image/png' or not content.startswith(b'\x89PNG\r\n\x1a\n') or len(content)<20000: return 'invalid',p['name']
        path.write_bytes(content)
        return 'downloaded',p['name']
    except (urllib.error.URLError,TimeoutError,OSError) as error: return 'unavailable',f"{p['name']}: {error}"
with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool: nba_results=list(pool.map(nba_fetch,players))
for status in ('downloaded','invalid','unavailable'):
    names=[name for result,name in nba_results if result==status]
    print(f'NBA {status}: {len(names)}')
    for name in names: print(' ',name)
