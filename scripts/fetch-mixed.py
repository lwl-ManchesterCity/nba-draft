#!/usr/bin/env python3
"""Build mixed roster from ESPN regular-season records. Network access required."""
import concurrent.futures, hashlib, json, re, time, unicodedata, urllib.parse, urllib.request, urllib.error
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent
BASE='https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba'
def get(url):
    cache=Path('/tmp/nba-mixed-cache'); cache.mkdir(exist_ok=True)
    path=cache/(hashlib.sha256(url.encode()).hexdigest()+'.json')
    if path.exists(): return json.loads(path.read_text())
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=25) as r: data=json.load(r)
            path.write_text(json.dumps(data)); return data
        except Exception:
            if attempt==2: raise
            time.sleep(0.5*(attempt+1))
def norm(s): return re.sub(r'[^a-z0-9]','',unicodedata.normalize('NFKD',s.lower()).encode('ascii','ignore').decode())
def finite(v):
    return v if isinstance(v,(float,int)) and v==v else None
def main():
    hist=json.loads((ROOT/'planning/peak-roster-manifest.json').read_text())['players']
    draft=(ROOT/'planning/peak-roster-draft.md').read_text().split('## 现役候选：待核实名单')[1].split('## 数据可行性')[0]
    names=[n for n in re.findall(r'（([A-Za-z][A-Za-z .\'’\-]+)）',draft) if ' ' in n]
    active=json.loads((ROOT/'src/data/nba-players.json').read_text())['players']
    byname={norm(p['name']):p for p in active}
    audit={p['name']:p for p in json.loads((ROOT/'planning/peak-data-audit.json').read_text())['players']}
    jobs=[{'name':p['name'],'nameZh':p['nameZh'],'year':int(p['season'][:4])+1,'id':p.get('espnId')} for p in hist]
    seen={norm(x['name']) for x in jobs}
    for name in names:
        if norm(name) in seen: continue
        seen.add(norm(name)); p=byname.get(norm(name)); jobs.append({'name':name,'id':p['id'] if p else None})
    def fetch(j):
        name=j['name']; ident=j.get('id') or {'Michael Jordan':1035,'Jimmy Butler':6430}.get(name)
        if not ident:
            q=urllib.parse.urlencode({'query':name,'type':'player','limit':25})
            result=get('https://site.web.api.espn.com/apis/search/v2?'+q)
            hits=[x for group in result.get('results',[]) for x in group.get('contents',[]) if x.get('defaultLeagueSlug')=='nba' and norm(x['displayName'])==norm(name)]
            hits=list({x['link']['web'].split('/id/')[1].split('/')[0]:x for x in hits}.values())
            if len(hits)!=1: raise ValueError(f'{name}: exact ESPN identity matches {len(hits)}')
            ident=int(re.search(r'/id/(\d+)',hits[0]['link']['web']).group(1))
        athlete=get(f'{BASE}/athletes/{ident}')
        if norm(athlete['fullName'])!=norm(name) and name not in ('Ron Artest','Jimmy Butler'): raise ValueError(f'{name}: identity differs from {athlete["fullName"]}')
        try:
            career=get(f'https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/{ident}/stats')
        except urllib.error.HTTPError as e:
            if e.code!=404 or 'year' not in j: raise
            career={'categories':[{'name':'averages','statistics':[]}], 'teams':{}}
        rows=next(c['statistics'] for c in career['categories'] if c['name']=='averages')
        if 'year' in j: year=j['year']
        else:
            eligible=[r for r in rows if r.get('season',{}).get('year',9999)<=2026 and r.get('teamId') and int(r['stats'][0])>=40 and float(r['stats'][2])>=15]
            if not eligible: raise ValueError(f'{name}: no eligible season')
            # Compare production across complete regular seasons; low-game outliers excluded.
            def score(r):
                s=r['stats']; return float(s[17])+1.2*float(s[11])+1.5*float(s[12])+2*(float(s[13])+float(s[14]))-float(s[16])
            best=max(eligible,key=score); year=best['season']['year']; best_score=score(best)
            # Career pages are capped at 14 seasons; query earlier years from the core endpoint.
            oldest=min(r['season']['year'] for r in rows if r.get('season',{}).get('year'))
            for previous in range(athlete.get('debutYear',oldest-1)+1,oldest):
                try:
                    earlier=get(f'{BASE}/seasons/{previous}/types/2/athletes/{ident}/statistics')
                except urllib.error.HTTPError as e:
                    if e.code==404: continue
                    raise
                old={x['name']:finite(x.get('value')) for c in earlier['splits']['categories'] for x in c['stats']}
                games=old.get('gamesPlayed') or 0; minutes=old.get('minutes') or 0
                keys=('points','rebounds','assists','blocks','steals','turnovers')
                if games<40 or minutes/games<15 or any(old.get(k) is None for k in keys): continue
                value=(old['points']+1.2*old['rebounds']+1.5*old['assists']+2*(old['blocks']+old['steals'])-old['turnovers'])/games
                if value>best_score: best_score=value; year=previous
        source=f'{BASE}/seasons/{year}/types/2/athletes/{ident}/statistics'
        try:
            raw=get(source)
            stats={x['name']:finite(x.get('value')) for c in raw['splits']['categories'] for x in c['stats']}
        except urllib.error.HTTPError as e:
            if e.code!=404 or name not in audit or audit[name]['match']!='matched': raise
            row=audit[name]['sourceRow']
            def number(key):
                try: return float(row[key])
                except (KeyError,ValueError,TypeError): return None
            mapping={'gamesPlayed':'G','minutes':'MP','points':'PTS','rebounds':'TRB','assists':'AST','steals':'STL','blocks':'BLK','turnovers':'TOV','offensiveRebounds':'ORB','defensiveRebounds':'DRB','fieldGoalsAttempted':'FGA','freeThrowsAttempted':'FTA','threePointFieldGoalsAttempted':'3PA','threePointFieldGoalsMade':'3P','PER':'PER'}
            stats={k:number(v) for k,v in mapping.items()}; source='https://github.com/peasant98/TheNBACSV (audit row; ESPN season endpoint unavailable)'

        gp=stats.get('gamesPlayed'); minutes=stats.get('minutes')
        if not gp or not minutes: raise ValueError(f'{name} {year}: no games/minutes')
        def n(k): return stats.get(k)
        def pg(k): return n(k)/gp if n(k) is not None else None
        def p36(k): return n(k)*36/minutes if n(k) is not None else None
        # ESPN returns zero placeholders for statistics before they were recorded.
        def era(k): return None if (year<1974 and k in ('steals','blocks','offensiveRebounds','defensiveRebounds')) or (year<1978 and k=='turnovers') or (year<1980 and k.startswith('threePoint')) else n(k)
        for k in ('steals','blocks','offensiveRebounds','defensiveRebounds','turnovers','threePointFieldGoalsAttempted','threePointFieldGoalsMade'): stats[k]=era(k)
        pts=pg('points'); reb=pg('rebounds'); ast=pg('assists'); fga=n('fieldGoalsAttempted'); fta=n('freeThrowsAttempted'); tpa=n('threePointFieldGoalsAttempted'); tpm=n('threePointFieldGoalsMade'); tov=n('turnovers')
        season=f'{year-1}-{str(year)[-2:]}'
        matching=[r for r in rows if r.get('season',{}).get('year')==year]
        # Core statistics are season totals, even for traded players; label all teams from career rows.
        teams=list(dict.fromkeys(career.get('teams',{}).get(r.get('teamSlug'),{}).get('abbreviation','—') for r in matching))
        if len(teams)>1 and '—' in teams: teams.remove('—')
        if (not teams or teams==['—']) and name in audit and audit[name].get('sourceRow'): teams=[audit[name]['sourceRow']['Tm']]
        h=re.search(r"(\d+)'\s*(\d+)",athlete.get('displayHeight',''))
        height=round(int(h[1])*30.48+int(h[2])*2.54) if h else None
        per=n('PER'); per=per if per and per>0 else None
        # Use the audited historical PER only when identity, season, games and points agree.
        per_source=None
        row=audit.get(name,{}).get('sourceRow') or {}
        try:
            if per is None and int(row.get('SeasonStart',0))==year and int(row.get('G',-1))==gp and int(row.get('PTS',-1))==n('points') and float(row.get('PER',0))>0:
                per=float(row['PER']); per_source='https://github.com/peasant98/TheNBACSV'
        except (TypeError,ValueError): pass
        ar=n('assistRatio'); ar=ar/100 if ar and ar>0 else None
        ts=n('points')/(2*(fga+.44*fta)) if n('points') is not None and fga is not None and fta is not None and fga+.44*fta>0 else None
        seas={'season':season,'gp':gp,'mpg':minutes/gp,'pts':pts,'reb':reb,'ast':ast,'stl':pg('steals'),'blk':pg('blocks'),'tov':pg('turnovers'),'per':per,'points':n('points'),'fga':fga,'fta':fta,'tpa':tpa,'tpm':tpm}
        pos=athlete.get('position',{}).get('abbreviation','—')
        if pos not in ('G','F','C'):
            rawpos=(audit.get(name,{}).get('sourceRow') or {}).get('Pos',pos)
            pos='G' if rawpos.startswith(('PG','SG','G')) else 'F' if rawpos.startswith(('SF','PF','F')) else 'C' if rawpos.startswith('C') else '—'
        return {'id':ident,'name':name,'nameZh':j.get('nameZh'),'team':' / '.join(teams) or '—','position':pos,'heightCm':height,'weightKg':round(athlete['weight']*.45359237,1) if athlete.get('weight') else None,'gp':gp,'mpg':minutes/gp,'pts':pts,'reb':reb,'ast':ast,'stl':pg('steals'),'blk':pg('blocks'),'tov':pg('turnovers'),'ts':ts,'tpPct':tpm/tpa if tpa else None,'tpShrunk':(tpm+6.6)/(tpa+20) if tpa is not None and tpm is not None else None,'astRatio':ar,'astTo':n('assists')/tov if tov else None,'per':per,'perSource':per_source,'nbaRating':None,'oreb36':p36('offensiveRebounds'),'dreb36':p36('defensiveRebounds'),'per36':{'reb':p36('rebounds'),'blk':p36('blocks'),'stl':p36('steals'),'tpa':p36('threePointFieldGoalsAttempted'),'load':(fga+.44*fta+tov)*36/minutes if all(v is not None for v in (fga,fta,tov)) else None},'seasons':[seas],'weights':[{'season':year,'weight':1}],'source':source}
    players=[]; errors=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        futures={ex.submit(fetch,j):j for j in jobs}
        for f in concurrent.futures.as_completed(futures):
            try: players.append(f.result())
            except Exception as e: errors.append(f'{futures[f]["name"]}: {e}'); print('ERROR',errors[-1],flush=True)
    ids=[p['id'] for p in players]
    if len(ids)!=len(set(ids)): errors.append('Duplicate ESPN identity')
    print(f'Candidates {len(jobs)}, fetched {len(players)}, errors {len(errors)}',flush=True)
    if errors: (ROOT/'planning/mixed-fetch-errors.json').write_text(json.dumps(errors,ensure_ascii=False,indent=2)+'\n'); raise SystemExit('Incomplete: snapshot not written')
    players.sort(key=lambda p:p['name']); output={'season':'各球员代表赛季','source':'ESPN regular-season statistics; TheNBACSV fallback for nine historical seasons','fetchedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'selection':'历史名单指定赛季；现役候选从 ESPN 生涯页面及较早赛季接口的已完成赛季中，选择至少40场且场均15分钟、基础产量得分最高的赛季；接口缺失的赛季无法比较','players':players}
    (ROOT/'src/data/nba-players-mixed.json').write_text(json.dumps(output,ensure_ascii=False,indent=2)+'\n')
if __name__=='__main__': main()
