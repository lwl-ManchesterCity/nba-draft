import {adjustedRebounds} from './league-misses.mjs';
import {leagueTs,relativeTs,roleScale} from './league-ts.mjs';
export type MetricKey='passing'|'ballhandler'|'control'|'scoring'|'shooting'|'efficiency'|'disrupt'|'spot'|'selfcreate'|'offball'|'secondary'|'boards'|'transition'|'perimeterDefense'|'activity'|'insideFinish'|'offBoards'|'defBoards'|'rimDefense'|'contests'|'roll'|'post'|'screen'|'centerPassing'|'steals'|'blocks'|'peakAssist'|'peakPer'|'peakTurnover';
type Component={key:string,weight:number,invert?:boolean};
export type Metric={key:MetricKey,label:string,description:string,components:Component[]};
const one=(key:MetricKey,label:string,description:string,field:string,invert=false):Metric=>({key,label,description,components:[{key:field,weight:1,invert}]});
const none=(key:MetricKey,label:string,description:string):Metric=>({key,label,description,components:[]});
const M:Record<MetricKey,Metric>={
passing:one('passing','组织创造（间接）','当前仅有助攻率；潜在助攻追踪暂缺，无法完整衡量创造机会。','astRatio'),
ballhandler:one('ballhandler','持球挡拆','Synergy 挡拆持球每回合得分；每赛季至少30回合。仅有部分赛季时按可用赛季计算。','ballhandlerPpp'),
control:{key:'control',label:'球权控制',description:'助失比60% + 失误率代理反向40%；不能直接衡量节奏控制。',components:[{key:'astTo',weight:.6},{key:'turnoverRatio',weight:.4,invert:true}]},
scoring:one('scoring','得分产量','所选赛季口径的场均得分，受上场时间影响。','pts'),
shooting:{key:'shooting',label:'外线投射',description:'每36分钟三分出手55% + 收缩后三分命中率45%；持球和接球投篮目前未分开。',components:[{key:'tpa',weight:.55},{key:'tpShrunk',weight:.45}]},
efficiency:one('efficiency','进攻效率','所选赛季口径的真实命中率 TS%。','ts'),
disrupt:{key:'disrupt',label:'外线防守干扰',description:'每36分钟传球干扰50% + 三分干扰出手50%；统计动作次数，不等于防守效果。',components:[{key:'hustle_deflections',weight:.5},{key:'hustle_contested_shots_3_pt',weight:.5}]},
spot:one('spot','定点进攻','Synergy 定点进攻每回合得分；每赛季至少30回合，不能单独代表接球三分能力。','spotPpp'),
selfcreate:one('selfcreate','持球得分','单打与持球挡拆合并得分除以回合数；每赛季至少30回合，受战术角色影响。','isoPnrPpp'),
offball:one('offball','动态无球','绕掩护、手递手与空切合计每回合得分；每赛季至少30回合。','offballPpp'),
secondary:one('secondary','次级组织（间接）','当前仅有助攻率；潜在助攻追踪暂缺。','astRatio'),
boards:one('boards','篮板参与','每36分钟篮板；未按篮板机会调整。','reb36'),
transition:one('transition','无球终结','空切与转换进攻合计每回合得分；每赛季至少30回合，转换进攻未必全是无球。','cutTransitionPpp'),
perimeterDefense:one('perimeterDefense','抢断产量','每36分钟抢断次数，只反映抢断产量，不代表整体侧翼防守能力。','stl36'),
steals:one('steals','抢断产量','每36分钟抢断次数，不代表整体防守能力。','stl36'),
blocks:one('blocks','盖帽产量','每36分钟盖帽次数，不等于完整的护框能力。','blk36'),
activity:{key:'activity',label:'防守活跃度',description:'每36分钟传球干扰50% + 争抢球50%；反映动作次数，不等于整体防守。',components:[{key:'hustle_deflections',weight:.5},{key:'hustle_loose_balls_recovered',weight:.5}]},
insideFinish:none('insideFinish','篮下终结','缺少篮下区域出手和命中数据，暂不评分；顺下不等于篮下投篮。'),
offBoards:one('offBoards','进攻篮板','所选赛季口径的每36分钟进攻篮板数量，未按篮板机会调整。','oreb36'),
defBoards:one('defBoards','防守篮板','所选赛季口径的每36分钟防守篮板数量，未按篮板机会调整。','dreb36'),
rimDefense:one('rimDefense','篮下防守','篮下常态命中率减实际命中率；每赛季至少20场及50次防守出手，不区分协防与对位。','rimDifferential'),
contests:{key:'contests',label:'防守干扰',description:'每36分钟干扰投篮60% + 传球干扰40%；统计动作次数，不等于防守效果。',components:[{key:'hustle_contested_shots',weight:.6},{key:'hustle_deflections',weight:.4}]},
roll:one('roll','挡拆顺下','Synergy 挡拆顺下每回合得分；每赛季至少30回合。','rollPpp'),
post:one('post','低位进攻','Synergy 低位进攻每回合得分；每赛季至少30回合。','postPpp'),
screen:{key:'screen',label:'掩护贡献',description:'每36分钟掩护助攻50% + 掩护助攻得分50%；没有全部掩护次数，受队友投篮和战术影响。',components:[{key:'hustle_screen_assists',weight:.5},{key:'hustle_screen_ast_pts',weight:.5}]},
centerPassing:one('centerPassing','中锋策应（间接）','当前仅有助攻率；潜在助攻追踪暂缺。','astRatio'),
peakAssist:one('peakAssist','助攻产量','场均助攻。','ast'),
peakPer:one('peakPer','球员效率 PER','代表赛季 PER。','per'),
peakTurnover:one('peakTurnover','失误控制','每36分钟失误，越少越高。','tov36',true)};
M.peakAssist=one('peakAssist','助攻产量','场均助攻，反映传球产量。','ast');
M.peakPer=one('peakPer','球员效率 PER','代表赛季 PER，缺失时不评分。','per');
M.peakTurnover=one('peakTurnover','失误控制','每36分钟失误，越少分数越高；受球权角色影响。','tov36',true);
const mixedConfigs:MetricKey[][]=[['scoring','peakAssist','control','shooting','efficiency','steals','boards','peakPer'],['scoring','peakAssist','shooting','efficiency','steals','boards','peakTurnover','peakPer'],['scoring','peakAssist','shooting','efficiency','steals','boards','blocks','peakPer'],['scoring','shooting','offBoards','defBoards','blocks','steals','efficiency','peakPer'],['scoring','peakAssist','offBoards','defBoards','blocks','boards','efficiency','peakPer']];
const configs:MetricKey[][]=[['passing','ballhandler','control','scoring','shooting','efficiency','disrupt','spot'],['scoring','selfcreate','spot','offball','secondary','efficiency','disrupt','boards'],['scoring','selfcreate','shooting','transition','secondary','perimeterDefense','activity','boards'],['scoring','shooting','offBoards','defBoards','rimDefense','contests','secondary','efficiency'],['scoring','offBoards','defBoards','rimDefense','blocks','screen','centerPassing','efficiency']];
export function metricsForPosition(index:number,mixed=false):Metric[]{const options=mixed?mixedConfigs:configs;return (options[index]??options[0]).map(k=>M[k])}
function raw(p:any,key:string):number|null {if(!p)return null;let x:number|undefined;switch(key){case 'tov36':x=typeof p.tov==='number'&&p.mpg>0?p.tov*36/p.mpg:undefined;break;case 'tpa':x=p.per36?.tpa;break;case 'reb36':x=p.per36?.reb;break;case 'stl36':x=p.per36?.stl;break;case 'blk36':x=p.per36?.blk;break;case 'turnoverRatio':{const load=p.per36?.load;x=load>0?p.tov*36/p.mpg/load:undefined;break}default:x=p[key]}return typeof x==='number'&&Number.isFinite(x)?x:null}
export function metricValue(p:any,key:MetricKey,pool:any[]):number|null{const parts=M[key].components;if(!parts.length)return null;let result=0;for(const part of parts){const val=raw(p,part.key),values=pool.map(q=>raw(q,part.key)).filter((x):x is number=>x!==null);if(val===null||values.length<20)return null;const below=values.filter(x=>x<val).length,equal=values.filter(x=>x===val).length,percent=(below+equal*.5)/values.length*100;result+=part.weight*(part.invert?100-percent:percent)}return result}

const fieldLabels:Record<string,string>={hustle_deflections:'每36分钟传球干扰',hustle_contested_shots_3_pt:'每36分钟三分干扰出手',hustle_contested_shots:'每36分钟干扰出手',hustle_loose_balls_recovered:'每36分钟争抢球',hustle_screen_assists:'每36分钟掩护助攻',hustle_screen_ast_pts:'每36分钟掩护助攻得分',ast:'场均助攻',per:'球员效率 PER',tov36:'每36分钟失误',astRatio:'助攻率',astTo:'助失比',turnoverRatio:'失误率估计',pts:'场均得分',tpa:'每36分钟三分出手',tpShrunk:'收缩后三分命中率',ts:'真实命中率',reb36:'每36分钟篮板',oreb36:'每36分钟进攻篮板',dreb36:'每36分钟防守篮板',stl36:'每36分钟抢断',blk36:'每36分钟盖帽',ballhandlerPpp:'挡拆持球每回合得分',isoPnrPpp:'单打与持球挡拆每回合得分',spotPpp:'定点进攻每回合得分',offballPpp:'动态无球每回合得分',cutTransitionPpp:'空切与转换每回合得分',rollPpp:'挡拆顺下每回合得分',postPpp:'低位进攻每回合得分',rimDifferential:'篮下命中率差'};
export function metricSources(p:any,metric:Metric){return metric.components.map(c=>({key:c.key,label:fieldLabels[c.key]??c.key,value:raw(p,c.key),samples:p?.[c.key.startsWith('hustle_')?'hustleSamples':c.key==='rimDifferential'?'rimSamples':c.key.replace(/Ppp$/,'Samples')]}))}

/** Fixed, illustrative scales; estimates are not observed statistics. */
export function mixedAbsoluteScore(p:any,key:MetricKey):{value:number|null,estimated:boolean,reason:string}{
 const bounds:Partial<Record<MetricKey,[string,number,number,boolean?]>>={scoring:['pts',0,35],peakAssist:['ast',0,12],boards:['reb36',0,16],offBoards:['oreb36',0,6],defBoards:['dreb36',0,12],steals:['stl36',0,3],blocks:['blk36',0,4],efficiency:['ts',.4,.7],peakPer:['per',5,35],peakTurnover:['tov36',0,5,true],shooting:['tpShrunk',.2,.45],control:['astTo',0,4]};
 const config=bounds[key];if(!config)return {value:null,estimated:false,reason:'没有适用的固定刻度'};
 const [field,min,max,invert]=config;let n=raw(p,field),estimated=false,reason='赛季数据';
 // Game attributes describe separate roster versions, never the observed season.
 if(key==='shooting'){
  const reference:Record<string,{season:string,score:number,version:string}>={
   'Michael Jordan':{season:'1987-88',score:70,version:'2K27 1988–89 公牛'},
   'Chris Webber':{season:'2000-01',score:70,version:'2K27 2001–02 国王'},
   'Karl Malone':{season:'1996-97',score:80,version:'2K27 爵士历史最佳阵容'},
   'Isaiah Hartenstein':{season:'2024-25',score:55,version:'2K27 雷霆现役阵容'},
   'Wilt Chamberlain':{season:'1961-62',score:25,version:'2K27 1970–71 湖人'},
   'Stephen Curry':{season:'2015-16',score:99,version:'2K27 2015–16 勇士'}
  };
  const ref=reference[p?.name];if(ref && p?.seasons?.[0]?.season===ref.season)return {value:ref.score,estimated:true,reason:`参考 ${ref.version} 的游戏三分能力，并非所选赛季的实测数据`};
 }
 // Explicit subjective gameplay rating; the NBA had no three-point line in his season.
 if(n===null && key==='shooting'){
  const subjective:Record<string,number>={'Wilt Chamberlain':25,'Bill Russell':25,'Kareem Abdul-Jabbar':40,'Oscar Robertson':65,'Jerry West':78};
  const value=subjective[p?.name];if(value!==undefined)return {value,estimated:true,reason:'历史球员主观模拟评分，非实测三分数据'};
 }
 if(n===null && (key==='control'||key==='peakTurnover')){const ast=raw(p,'ast'),minutes=raw(p,'mpg');if(ast!==null&&minutes!==null&&minutes>0){const a36=ast*36/minutes;n=key==='control'?Math.max(.8,Math.min(3.5,1.1+a36*.15)):Math.max(1,Math.min(5,1.3+a36*.3));estimated=true;reason='按助攻产量模拟，非实测失误数据'}}
 if(n===null){const season=Number(String(p?.seasons?.[0]?.season??'').slice(0,4));
  if(key==='shooting' && season<1979)return {value:null,estimated:false,reason:'该赛季尚未设立 NBA 三分线'};
  if((key==='blocks'||key==='steals'||key==='offBoards'||key==='defBoards') && season<1973)return {value:null,estimated:false,reason:'该赛季没有完整官方统计，不能按零或身高推算'};
  if(key==='control' && season<1977)return {value:null,estimated:false,reason:'该赛季未记录官方失误'};
  return {value:null,estimated:false,reason:'缺少数据，无法可靠估算'};
 }
 let lo=min,hi=max;
 // Rebounding has different baseline volumes by listed role; this is a heuristic, not a 2K rating.
 if(key==='boards'){const ceiling=roleScale(p,'reb');if(ceiling===null)return {value:null,estimated:false,reason:'缺少登记位置，无法使用位置刻度'};hi=ceiling;reason='每36分钟篮板，按登记位置使用平滑模拟刻度；未按赛季篮板机会调整'}
 if(key==='peakAssist'||key==='steals'||key==='blocks'){const role=p?.position;if(!['G','F','C'].includes(role))return {value:null,estimated:false,reason:'缺少登记位置，无法使用位置刻度'};hi=roleScale(p,key==='peakAssist'?'ast':key==='steals'?'stl':'blk')!;reason=estimated ? reason+'；按登记位置换算' : '按球员登记位置的固定模拟刻度换算，不代表实际能力'}
 if(key==='boards'||key==='offBoards'||key==='defBoards'){
  const adjusted=adjustedRebounds(p,key==='boards'?'reb':key==='offBoards'?'oreb':'dreb');
  if(adjusted===null)return {value:null,estimated:false,reason:'缺少篮板数据或赛季投篮机会基准'};
  n=adjusted;reason='每36分钟篮板，按本赛季联盟未命中投篮数校准至 2024–25；是机会代理，不含罚球及球队篮板';
 }
 // Turnovers per possession-ending action include shooting and fouls: an indirect workload adjustment.
 if(key==='peakTurnover' && !estimated){const load=p?.per36?.load;if(typeof load==='number'&&Number.isFinite(load)&&load>0){n=n/load;lo=0;hi=.22;reason='每36分钟失误除以持球负荷代理，反向换算；非官方失误率'} }
 // Historical league baselines must be verified before adjusting TS across eras.
 if(key==='efficiency'){const relative=relativeTs(p);if(relative===null)return {value:null,estimated:false,reason:'缺少该赛季的联盟基准或真实命中率'};const season=p.seasons[0].season;n=relative;lo=-.12;hi=.12;reason=`真实命中率与 ${season} 联盟均值 ${(leagueTs[season]*100).toFixed(1)}% 的差，按 ±12 个百分点映射，属于模拟刻度`}
 if(n===null)return {value:null,estimated:false,reason:'缺少数据，无法可靠估算'};
 let score=Math.max(0,Math.min(100,(n-lo)/(hi-lo)*100));
 if(['scoring','peakAssist','boards','offBoards','defBoards','steals','blocks'].includes(key)&&n>=0)score=100*n/(n+hi/2);
 if(invert)score=100-score;return {value:Math.round(score),estimated,reason};
}
