import {describe,it,expect} from 'vitest';
import {makeMixedEngine} from '../shared/core/mixed-engine.mjs';
describe('mixed season engine',()=>{
 it('excludes missing values from population statistics and marks incomplete dimensions',()=>{
  const pool=Array.from({length:24},(_,i)=>({position:'G',seasons:[{season:'2024-25'}],pts:10+i,ast:2+i/10,per:12+i/3,ts:.5+i/1000,mpg:25+i/5,heightCm:190+i,astRatio:.1+i/1000,astTo:1+i/20,tpShrunk:.3+i/1000,per36:{reb:3+i/3,blk:i/20,stl:i/30,tpa:i/4,load:10+i}}));
  pool[0].per36.blk=null; const engine=makeMixedEngine(pool);
  expect(engine.measure(pool[0]).z.rim).toBeNull();
  expect(engine.analyze(pool.slice(0,5)).coverage.rim).toBe(4);
  expect(Number.isFinite(engine.analyze(pool.slice(0,5)).counts.rim)).toBe(true);
  expect(engine.analyze(pool.slice(0,2)).counts.rim).toBeNull();
  expect(Number.isFinite(engine.measure(pool[1]).z.rim)).toBe(true);
  expect(engine.rank([],pool).length).toBe(24);
 });
});
