import {it,expect} from 'vitest';import {lineupFit} from '../src/engine/lineup-fit.mjs';
it('identifies ball demand and separates missing off-ball evidence',()=>{const p=(name,load,spot)=>({name,position:'G',ast:5,astRatio:.2,per36:{load,tpa:5,reb:4,blk:.2},tpPct:.37,spotPpp:spot});const result=lineupFit([p('A',35,1.1),p('B',32,undefined),p('C',30,1.0)]);expect(result.high).toEqual(['A','B','C']);expect(result.needs.some(s=>s.includes('球权分工'))).toBe(true);expect(result.offball).toEqual(['A','C']);expect(result.missingOffball).toEqual(['B']);});
it('flags new ball demand and does not mistake missing organization for a candidate conflict',async()=>{const {candidateFit}=await import('../src/engine/lineup-fit.mjs');const p=(name,load)=>({name,position:'G',ast:3,astRatio:.12,per36:{load,tpa:1,reb:3,blk:.2},tpPct:.3});const result=candidateFit([p('A',32),p('B',31)],p('C',30));expect(result.risks).toEqual(['多名高负荷球员，需考虑球权分工']);expect(result.added).toEqual([])});

it('uses era-adjusted rebounds for mixed lineups',()=>{
 const player={name:'Historic center',position:'C',seasons:[{season:'1961-62'}],per36:{reb:11}};
 expect(lineupFit([player]).rebounders).toContain('Historic center');
 expect(lineupFit([player],true).rebounders).not.toContain('Historic center');
});
