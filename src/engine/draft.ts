import { slotMismatchDetail } from '../../shared/core/player-profile.mjs';

export type Side='blue'|'red';
export const NBA_STEPS:Side[]=['blue','red','red','blue','blue','red','red','blue','blue','red'];
export function pick(home:number[],away:number[],side:Side,id:number){const step=home.length+away.length;if(NBA_STEPS[step]!==side||home.includes(id)||away.includes(id)||(side==='blue'?home:away).length>=5)return false;(side==='blue'?home:away).push(id);return true}
export const isComplete=(home:number[],away:number[])=>home.length===5&&away.length===5;
export type DraftAction={side:Side,kind:'ban'|'pick'};
export const BP_STEPS:DraftAction[]=[
 ...(['blue','red','blue','red'] as Side[]).map(side=>({side,kind:'ban' as const})),
 ...(['blue','red','red','blue','blue','red'] as Side[]).map(side=>({side,kind:'pick' as const})),
 ...(['blue','red','red','blue','blue','red'] as Side[]).map(side=>({side,kind:'ban' as const})),
 ...(['blue','red','red','blue'] as Side[]).map(side=>({side,kind:'pick' as const}))];
export type DraftRecord=DraftAction&{playerId:number};
export function applyBpAction(history:DraftRecord[],home:number[],away:number[],side:Side,kind:'ban'|'pick',playerId:number):boolean{const expected=BP_STEPS[history.length];if(!expected||expected.side!==side||expected.kind!==kind||!Number.isInteger(playerId)||history.some(x=>x.playerId===playerId)||home.includes(playerId)||away.includes(playerId))return false;if(kind==='pick'){const team=side==='blue'?home:away;if(team.length>=5)return false;team.push(playerId)}history.push({side,kind,playerId});return true}
export function undoDraft(history:DraftRecord[],home:number[],away:number[],humanSide:Side|null):DraftRecord[]{const end=history.length;if(!end)return [];let start=end-1;if(humanSide!==null){while(start>=0&&history[start].side!==humanSide)start--;if(start<0)return []}const removed=history.slice(start);for(const action of [...removed].reverse())if(action.kind==='pick'){const roster=action.side==='blue'?home:away;const i=roster.indexOf(action.playerId);if(i>=0)roster.splice(i,1)}history.splice(start);return removed}

export type BanCandidate={
 id:number;
 name?:string;
 value:number|null;
 position:string;
 ast:number;
 heightCm:number;
 tpPct?:number;
 per36?:{tpa?:number,load?:number,reb?:number,blk?:number};
 ratings2k?:{pos1?:string|null,pos2?:string|null,playmaking?:number,outside?:number,creation?:number,interiorDef?:number,perimeterDef?:number,rebounding?:number}|null;
 profile?:{pos5?:string,pos2?:string|null,ovr?:number,ratings?:Record<string,number|null>,traits?:{isHighLoad?:boolean,isCreator?:boolean,isShooter?:boolean,isRimAnchor?:boolean,isRebounder?:boolean,isNonSpacingCenter?:boolean}}|null;
};

export function estimatedRole(p:BanCandidate){
 if(p.profile?.pos5)return p.profile.pos5;
 if(p.ratings2k?.pos1)return p.ratings2k.pos1;
 return p.position==='C'?'C':p.position==='G'?(p.ast>=4?'PG':'SG'):(p.heightCm>=205?'PF':'SF');
}

export type ArrangeCandidate=BanCandidate&{ovr?:number,reb?:number,pts?:number};

function slotRoleBonus(p:ArrangeCandidate,slot:number):number{
 const r=p.profile?.ratings||p.ratings2k;
 const h=p.heightCm||200;
 const pm=r?.playmaking??(p.ast??3)*8;
 const out=r?.outside??65;
 const idef=r?.interiorDef??60;
 const pdef=r?.perimeterDef??65;
 const reb=r?.rebounding??(p.reb??5)*7;
 if(slot===0)return pm*0.12+(205-h)*0.12;
 if(slot===1)return out*0.09+pdef*0.06+(205-h)*0.05;
 if(slot===2)return pdef*0.08+out*0.04-Math.abs(h-202)*0.15;
 if(slot===3)return reb*0.07+idef*0.04+(h-198)*0.12;
 return idef*0.10+reb*0.08+(h-204)*0.18;
}

/**
 * 与裁判引擎共享 `slotMismatchDetail` 的自动排阵：
 * 1. 优先最小化最大单人跨位距离（彻底杜绝宁愿让纯中锋打控卫 dist=4 也不愿两次 dist=2）
 * 2. 其次最小化极端跨位人数（dist >= 3）
 * 3. 再次最小化总错位代价（与裁判扣分完全一致）
 * 4. 再次最大化主位置匹配数与位置专项能力
 * 5. 同分时按稳定 ID 顺序打破平局
 */
export function autoArrangeLineup<T extends ArrangeCandidate>(ids:number[],lookup:(id:number)=>T|undefined):number[]{
 if(ids.length<2)return [...ids];
 const players=ids.map(lookup);
 if(players.some(p=>!p))return [...ids];
 const n=ids.length;
 const perm=(arr:number[]):number[][]=>{
  if(arr.length<=1)return [arr];
  const out:number[][]=[];
  for(let i=0;i<arr.length;i++){
   const rest=arr.slice(0,i).concat(arr.slice(i+1));
   for(const sub of perm(rest))out.push([arr[i],...sub]);
  }
  return out;
 };
 const indices=Array.from({length:n},(_,i)=>i);
 let bestOrder=indices;
 let bestKey:[number,number,number,number,number,string]=[Infinity,Infinity,Infinity,-Infinity,-Infinity,''];

 for(const order of perm(indices)){
  let maxDist=0;
  let extremeCount=0;
  let totalCost=0;
  let primaryHits=0;
  let roleBonus=0;
  for(let slot=0;slot<n;slot++){
   const p=players[order[slot]]!;
   const detail=slotMismatchDetail(p,slot);
   if(detail.dist>maxDist)maxDist=detail.dist;
   if(detail.dist>=3)extremeCount++;
   totalCost+=detail.cost;
   if(detail.primaryMatch)primaryHits++;
   roleBonus+=slotRoleBonus(p,slot);
  }
  const tieId=order.map(i=>ids[i]).join(',');
  const better=
   maxDist<bestKey[0] ||
   (maxDist===bestKey[0] && extremeCount<bestKey[1]) ||
   (maxDist===bestKey[0] && extremeCount===bestKey[1] && totalCost<bestKey[2]-1e-6) ||
   (maxDist===bestKey[0] && extremeCount===bestKey[1] && Math.abs(totalCost-bestKey[2])<=1e-6 && primaryHits>bestKey[3]) ||
   (maxDist===bestKey[0] && extremeCount===bestKey[1] && Math.abs(totalCost-bestKey[2])<=1e-6 && primaryHits===bestKey[3] && roleBonus>bestKey[4]+1e-6) ||
   (maxDist===bestKey[0] && extremeCount===bestKey[1] && Math.abs(totalCost-bestKey[2])<=1e-6 && primaryHits===bestKey[3] && Math.abs(roleBonus-bestKey[4])<=1e-6 && tieId<bestKey[5]);
  if(better){
   bestKey=[maxDist,extremeCount,totalCost,primaryHits,roleBonus,tieId];
   bestOrder=order;
  }
 }
 return bestOrder.map(i=>ids[i]);
}

export function playerTraits(p:BanCandidate){
 if(p.profile?.traits){
  const tr=p.profile.traits;
  const out:string[]=[];
  if(tr.isCreator)out.push('组织');
  if(tr.isShooter)out.push('外线投射');
  if(tr.isHighLoad)out.push('高持球负荷');
  if(tr.isRebounder)out.push('篮板');
  if(tr.isRimAnchor)out.push('护框');
  return out;
 }
 const t:string[]=[];
 if(p.ast>=4)t.push('组织');
 if((p.per36?.tpa??0)>=4&&(p.tpPct??0)>=.34)t.push('外线投射');
 if((p.per36?.load??0)>=24.5)t.push('高持球负荷');
 if((p.per36?.reb??0)>=9)t.push('篮板');
 if((p.per36?.blk??0)>=1.2)t.push('护框');
 return t;
}

export function rankBans<T extends BanCandidate>(candidates:T[],opponent:T[],phase:number,own:T[]=[]):{player:T,score:number,reason:string,alternatives:T[]}[]{
 const used=new Set(opponent.map(estimatedRole)),oppTraits=opponent.flatMap(playerTraits),ownTraits=own.flatMap(playerTraits);
 return candidates.map(player=>{
  const role=estimatedRole(player),traits=playerTraits(player),missing=phase>=10&&opponent.length>0&&!used.has(role),spacing=opponent.length>0&&oppTraits.filter(x=>x==='外线投射').length<2&&traits.includes('外线投射'),creator=opponent.length>0&&!oppTraits.includes('组织')&&traits.includes('组织'),overlap=oppTraits.filter(x=>x==='高持球负荷').length>=2&&traits.includes('高持球负荷'),ownNeed=own.length>0&&((!ownTraits.includes('组织')&&traits.includes('组织'))||(!ownTraits.includes('外线投射')&&traits.includes('外线投射'))),same=candidates.filter(p=>p.id!==player.id&&estimatedRole(p)===role).sort((a,b)=>(b.value??-Infinity)-(a.value??-Infinity));
  const rarity=same.length>=3?0:.2;
  const score=(Number.isFinite(player.value)?player.value!:0)+(missing?.35:0)+(spacing?.25:0)+(creator?.25:0)-(overlap?.2:0)-(ownNeed?.12:0)+rarity;
  const reasons=[missing?'对手该估算位置尚缺':null,spacing?'可补对手投射':null,creator?'可补对手组织':null,overlap?'但可能增加对手持球重叠':null,ownNeed?'己方也可能需要该能力':null].filter(Boolean);
  return {player,score,reason:reasons.length?reasons.join('；'):'考虑球员综合价值与可用替代',alternatives:same.slice(0,2)};
 }).sort((a,b)=>b.score-a.score);
}
