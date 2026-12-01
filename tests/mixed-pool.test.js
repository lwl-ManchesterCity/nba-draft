import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import app from '../server/index.mjs';
let server,url;
beforeAll(async()=>{await new Promise(resolve=>{server=app.listen(0,'127.0.0.1',resolve)});url=`http://127.0.0.1:${server.address().port}`});
afterAll(()=>new Promise(resolve=>server.close(resolve)));
describe('player pool isolation',()=>{
 it('defaults to current, rejects unknown modes and keeps peak seasons separate',async()=>{
  const current=await (await fetch(`${url}/api/players`)).json();const mixed=await (await fetch(`${url}/api/players?mode=mixed`)).json();
  expect(current.players.length).toBe(401);expect(mixed.players.length).toBeGreaterThan(100);
  expect(new Set(mixed.players.map(p=>p.id)).size).toBe(mixed.players.length);
  const lebron=mixed.players.find(p=>p.name==='LeBron James');expect(lebron.seasons.map(s=>s.season)).toEqual(['2012-13']);
  expect(current.players.find(p=>p.id===lebron.id).seasons.length).toBe(2);
  expect(mixed.players.find(p=>p.name==='Michael Jordan').seasons[0].points).toBe(2868);
  expect(mixed.players.find(p=>p.name==='Ron Artest').id).toBe(25);
  expect((await fetch(`${url}/api/players?mode=unknown`)).status).toBe(400);
 });
});
