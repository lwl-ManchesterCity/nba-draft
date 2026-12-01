import {expect,it} from 'vitest';
import {relativeTs,leagueTs} from '../src/engine/league-ts.mjs';
import {mixedAbsoluteScore} from '../src/engine/position-metrics';
import data from '../src/data/nba-players-mixed.json';
it('covers every mixed season and uses each season’s league baseline',()=>{
 for(const p of data.players) expect(leagueTs[p.seasons[0].season]).toBeTypeOf('number');
 expect(leagueTs['1961-62']).toBe(.479);
 const p={position:'C',ts:.52,seasons:[{season:'1961-62'}]};
 expect(relativeTs(p)).toBeCloseTo(.041);
 expect(mixedAbsoluteScore(p,'efficiency').value).toBe(67);
 expect(mixedAbsoluteScore({...p,seasons:[{season:'2025-26'}]},'efficiency').value).toBe(25);
 expect(mixedAbsoluteScore({...p,seasons:[{season:'1900-01'}]},'efficiency').value).toBeNull();
});
it('uses role scales for comparable raw volume and retains missing values',()=>{
 const p={ast:6,position:'G'};expect(mixedAbsoluteScore(p,'peakAssist').value).toBe(50);
 expect(mixedAbsoluteScore({...p,position:'C'},'peakAssist').value).toBe(67);
 expect(mixedAbsoluteScore({...p,position:'?'},'peakAssist').value).toBeNull();
});
it('keeps high production distinguishable without making missing data look observed',()=>{
 const find=(name:string)=>data.players.find(p=>p.name===name)!;
 const wilt=find('Wilt Chamberlain'), magic=find('Magic Johnson');
 expect(mixedAbsoluteScore(wilt,'boards').value).toBeLessThan(100);
 expect(mixedAbsoluteScore(magic,'peakAssist').value).toBeLessThan(100);
 expect(mixedAbsoluteScore(wilt,'blocks').value).toBeNull();
 expect(mixedAbsoluteScore(wilt,'blocks').reason).toContain('没有完整官方统计');
 expect(mixedAbsoluteScore(wilt,'shooting').reason).toContain('1970–71');
});

it('calibrates rebounds by missed field goals while retaining missing splits',async()=>{
 const {adjustedRebounds,leagueMisses}=await import('../src/engine/league-misses.mjs');
 for(const p of data.players) expect(leagueMisses[p.seasons[0].season]).toBeGreaterThan(0);
 const wilt=data.players.find(p=>p.name==='Wilt Chamberlain')!;
 expect(adjustedRebounds(wilt)).toBeCloseTo(wilt.per36.reb*47.545122/61.836111,5);
 expect(adjustedRebounds(wilt,'oreb')).toBeNull();
 expect(adjustedRebounds({...wilt,seasons:[{season:'1900-01'}]})).toBeNull();
});
