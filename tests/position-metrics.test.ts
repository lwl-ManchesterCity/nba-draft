import {expect,it} from 'vitest';import {metricsForPosition,metricValue} from '../src/engine/position-metrics';
it('assigns eight position-specific metrics and leaves unavailable tracking data empty',()=>{for(let i=0;i<5;i++)expect(metricsForPosition(i)).toHaveLength(8);expect(metricsForPosition(0).map(x=>x.key)).toContain('control');expect(metricsForPosition(4).map(x=>x.key)).toEqual(['scoring','offBoards','defBoards','rimDefense','blocks','screen','centerPassing','efficiency']);expect(metricValue({},'screen',[])).toBeNull();expect(metricValue({hustle_screen_assists:18,hustle_screen_ast_pts:36},'screen',Array.from({length:20},(_,i)=>({hustle_screen_assists:i,hustle_screen_ast_pts:i*2})))).toBeGreaterThan(50);expect(metricValue({},'insideFinish',[])).toBeNull();expect(metricValue({rimDifferential:0.05},'rimDefense',Array.from({length:20},(_,i)=>({rimDifferential:i/100-0.1})))).toBeGreaterThan(metricValue({rimDifferential:-0.05},'rimDefense',Array.from({length:20},(_,i)=>({rimDifferential:i/100-0.1})))!);expect(metricValue({},'offBoards',[])).toBeNull()});

it('preserves unavailable historical defensive and rebounding splits',async()=>{
 const {default:data}=await import('../src/data/nba-players-mixed.json');
 const {mixedAbsoluteScore}=await import('../src/engine/position-metrics');
 const wilt=data.players.find(p=>p.name==='Wilt Chamberlain')!;
 for(const key of ['blocks','steals','offBoards','defBoards'] as const)expect(mixedAbsoluteScore(wilt,key).value).toBeNull();
 expect(mixedAbsoluteScore(wilt,'boards').value).not.toBeNull();
});

it('uses real shooting stats without 2K overrides and keeps pre-1979 subjective estimates',async()=>{
 const {mixedAbsoluteScore}=await import('../src/engine/position-metrics');
 const jordan={name:'Michael Jordan',seasons:[{season:'1987-88',tpm:7,tpa:53}],tpShrunk:0.186};
 expect(mixedAbsoluteScore(jordan,'shooting').estimated).toBe(false);
 expect(mixedAbsoluteScore(jordan,'shooting').value).toBeLessThan(30);
 const wilt={name:'Wilt Chamberlain',seasons:[{season:'1961-62'}]};
 expect(mixedAbsoluteScore(wilt,'shooting').estimated).toBe(true);
 expect(mixedAbsoluteScore(wilt,'shooting').value).toBe(25);
});
