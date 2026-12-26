/**
 * COURTSIDE / DRAFT · 多模型 AI 教练竞技场天梯跑分脚本（v5.0）
 *
 * 用法：
 *   npm run arena                             # 全部注册教练 × 现役/混合 × 10手蛇形/20手BP 双边循环赛
 *   npm run arena -- --mode=current           # 仅跑现役池
 *   npm run arena -- --mode=mixed             # 仅跑混合巅峰池
 *   npm run arena -- --format=bp              # 仅跑 20 手 BP 禁选
 *   npm run arena -- --format=snake           # 仅跑 10 手蛇形选秀
 *   npm run arena -- --coaches=gpt-6,builtin  # 指定参赛教练
 *   npm run arena -- --verbose                # 输出每场详细首发阵容与禁用名单
 *
 * 公平性保证：
 * - 所有参赛教练均通过 runLocalCoachTurn 接收深度冻结隔离快照；
 * - 双方选满 5 人后统一调用冻结版 v4.2 `autoArrangeLineup` 与 `runLocalReview` 裁决。
 */

import { getPoolPlayers, listCoaches, runLocalCoachTurn, runLocalReview } from '../src/engine/local-ai.ts';
import { autoArrangeLineup, BP_STEPS, NBA_STEPS, applyBpAction, pick } from '../src/engine/draft.ts';

function getArg(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=')[1] || fallback : fallback;
}

const hasFlag = (name) => process.argv.includes(`--${name}`);

const modeArg = getArg('mode', 'all');
const formatArg = getArg('format', 'all');
const coachFilter = getArg('coaches', '');
const verbose = hasFlag('verbose');

const modes = modeArg === 'current' ? ['current'] : modeArg === 'mixed' ? ['mixed'] : ['current', 'mixed'];
const formats = formatArg === 'snake' ? ['snake'] : formatArg === 'bp' ? ['bp'] : ['snake', 'bp'];

const allCoaches = listCoaches();
const coaches = coachFilter
  ? allCoaches.filter((c) => coachFilter.split(',').map((s) => s.trim()).includes(c.id))
  : allCoaches;

if (!coaches.length) {
  console.error('未找到匹配的参赛教练，当前已注册：', allCoaches.map((c) => c.id).join(', '));
  process.exit(1);
}

const stats = new Map();
for (const c of coaches) {
  stats.set(c.id, {
    id: c.id,
    name: c.name,
    games: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    winRateSum: 0,
    netEdgeSum: 0,
    fitSum: 0,
    totalMs: 0,
    maxMs: 0,
    turns: 0,
    illegalCount: 0,
    slowCount: 0,
    byBucket: {},
  });
}

function recordSide(st, bucket, winRate, oppWinRate, netEdge, fit) {
  st.games += 1;
  if (winRate > oppWinRate) st.wins += 1;
  else if (winRate < oppWinRate) st.losses += 1;
  else st.draws += 1;
  st.winRateSum += winRate;
  st.netEdgeSum += netEdge;
  st.fitSum += fit;

  if (!st.byBucket[bucket]) {
    st.byBucket[bucket] = { games: 0, wins: 0, draws: 0, losses: 0, netSum: 0 };
  }
  const b = st.byBucket[bucket];
  b.games += 1;
  if (winRate > oppWinRate) b.wins += 1;
  else if (winRate < oppWinRate) b.losses += 1;
  else b.draws += 1;
  b.netSum += netEdge;
}

function playMatch(mode, format, homeId, awayId) {
  const players = getPoolPlayers(mode);
  const byId = new Map(players.map((p) => [p.id, p]));
  const lookup = (id) => byId.get(id);
  const isBp = format === 'bp';
  const steps = isBp ? BP_STEPS : NBA_STEPS.map((side) => ({ side, kind: 'pick' }));

  const home = [];
  const away = [];
  const history = [];
  const bans = [];
  const used = new Set();
  const seed = `arena-${mode}-${format}-${homeId}-vs-${awayId}`;

  for (let turn = 0; turn < steps.length; turn++) {
    const step = steps[turn];
    const actingCoachId = step.side === 'blue' ? homeId : awayId;
    const st = stats.get(actingCoachId);
    const available = players.filter((p) => !used.has(p.id)).map((p) => p.id);

    const t0 = performance.now();
    let dec = null;
    try {
      dec = runLocalCoachTurn(
        { mode, kind: step.kind, side: step.side, home, away, available, turn, bans, seed },
        actingCoachId,
      );
    } catch {
      dec = null;
    }
    const dt = performance.now() - t0;
    st.turns += 1;
    st.totalMs += dt;
    if (dt > st.maxMs) st.maxMs = dt;
    if (dt > 120) st.slowCount += 1;

    const chosenId = dec && available.includes(dec.playerId) ? dec.playerId : available[0];
    if (!dec || !dec.legal) st.illegalCount += 1;

    if (isBp) {
      applyBpAction(history, home, away, step.side, step.kind, chosenId);
      if (step.kind === 'ban') bans.push(chosenId);
    } else {
      pick(home, away, step.side, chosenId);
    }
    used.add(chosenId);
  }

  const arrangedHome = autoArrangeLineup(home, lookup);
  const arrangedAway = autoArrangeLineup(away, lookup);
  const rev = runLocalReview({ mode, home: arrangedHome, away: arrangedAway });

  const bucket = `${mode}-${format}`;
  const hStat = stats.get(homeId);
  const aStat = stats.get(awayId);
  recordSide(hStat, bucket, rev.verdict.blueWinRate, rev.verdict.redWinRate, rev.verdict.rawNetEdge, rev.chemistry.home.fitScore);
  recordSide(aStat, bucket, rev.verdict.redWinRate, rev.verdict.blueWinRate, -rev.verdict.rawNetEdge, rev.chemistry.away.fitScore);

  return {
    mode,
    format,
    homeId,
    awayId,
    homeWin: rev.verdict.blueWinRate,
    awayWin: rev.verdict.redWinRate,
    netEdge: rev.verdict.rawNetEdge,
    homeFit: rev.chemistry.home.fitScore,
    awayFit: rev.chemistry.away.fitScore,
    homeNames: arrangedHome.map((id) => lookup(id).name),
    awayNames: arrangedAway.map((id) => lookup(id).name),
    banNames: bans.map((id) => lookup(id).name),
  };
}

const pairs = [];
if (coaches.length === 1) {
  pairs.push([coaches[0].id, coaches[0].id]);
} else {
  for (let i = 0; i < coaches.length; i++) {
    for (let j = 0; j < coaches.length; j++) {
      if (i !== j) pairs.push([coaches[i].id, coaches[j].id]);
    }
  }
}

console.log('========================================================================');
console.log('  COURTSIDE / DRAFT · NBA 多模型 AI 教练竞技场（统一裁判引擎 v4.2）');
console.log('========================================================================');
console.log(`参赛教练 (${coaches.length}): ${coaches.map((c) => `${c.name} [${c.id}]`).join(' | ')}`);
console.log(`赛程配置: 球员池=${modes.join('/')} · 赛制=${formats.join('/')} · 共 ${pairs.length * modes.length * formats.length} 场\n`);

for (const mode of modes) {
  for (const format of formats) {
    for (const [hId, aId] of pairs) {
      const res = playMatch(mode, format, hId, aId);
      const tag = `${mode === 'current' ? '现役' : '混合'}·${format === 'bp' ? 'BP20' : '蛇形10'}`;
      const sign = res.netEdge > 0 ? `+${res.netEdge.toFixed(2)}` : res.netEdge.toFixed(2);
      console.log(
        `[${tag}] 主 ${res.homeId.padEnd(10)} ${String(res.homeWin).padStart(2)}% : ${String(res.awayWin).padStart(2)}% ${res.awayId.padEnd(10)} 客 | netEdge ${sign.padStart(6)} | 适配 ${res.homeFit}:${res.awayFit}`,
      );
      if (verbose) {
        if (res.banNames.length) console.log(`    BAN : ${res.banNames.join(' / ')}`);
        console.log(`    主阵: ${res.homeNames.join(' | ')}`);
        console.log(`    客阵: ${res.awayNames.join(' | ')}`);
      }
    }
  }
}

const ranking = [...stats.values()].sort((a, b) => {
  const ptsA = a.wins + a.draws * 0.5;
  const ptsB = b.wins + b.draws * 0.5;
  if (ptsB !== ptsA) return ptsB - ptsA;
  return b.netEdgeSum / Math.max(1, b.games) - a.netEdgeSum / Math.max(1, a.games);
});

console.log('\n----------------------------- 天梯总排行榜 -----------------------------');
console.log('排名 | 教练                 | 战绩(胜-平-负) | 局胜率 | 均评胜率 | 均净优势 | 均适配 | 均耗时/最慢 | 违规');
console.log('-----|----------------------|----------------|--------|----------|----------|--------|-------------|-----');
ranking.forEach((r, idx) => {
  const g = Math.max(1, r.games);
  const scorePct = (((r.wins + r.draws * 0.5) / g) * 100).toFixed(1) + '%';
  const avgWin = (r.winRateSum / g).toFixed(1) + '%';
  const avgNet = (r.netEdgeSum / g >= 0 ? '+' : '') + (r.netEdgeSum / g).toFixed(2);
  const avgFit = (r.fitSum / g).toFixed(1);
  const avgMs = (r.totalMs / Math.max(1, r.turns)).toFixed(1);
  const maxMs = r.maxMs.toFixed(1);
  const warn = `${r.illegalCount}错/${r.slowCount}慢`;
  console.log(
    ` #${String(idx + 1).padEnd(2)} | ${(r.name + ` (${r.id})`).padEnd(20)} | ${`${r.wins}-${r.draws}-${r.losses}`.padEnd(14)} | ${scorePct.padStart(6)} | ${avgWin.padStart(8)} | ${avgNet.padStart(8)} | ${avgFit.padStart(6)} | ${`${avgMs}/${maxMs}ms`.padStart(11)} | ${warn}`,
  );
});
console.log('========================================================================\n');
