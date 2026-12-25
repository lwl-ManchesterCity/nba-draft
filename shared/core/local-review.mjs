/**
 * NBA 纯算法赛后裁判引擎（零外部 API、毫秒级、确定性、对称可解释）
 *
 * 四维综合裁判公式：
 * 1. 个人战力与五位置逐位对位（30%）
 * 2. 团队八维综合能力（30%）
 * 3. 阵容化学反应与结构适配（25%）
 * 4. 攻防风格相克与错位优势（15%）
 */

import { lineupFit } from '../../src/engine/lineup-fit.mjs';
import { adjustedRebounds } from '../../src/engine/league-misses.mjs';
import { relativeTs } from '../../src/engine/league-ts.mjs';
import { dims } from './synergy.mjs';
import { teamFit } from './team-fit.mjs';

const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const POS_ZH = ['控球后卫', '得分后卫', '小前锋', '大前锋', '中锋'];

const DIM_META = {
  creation: { label: '持球创造', evidence: ['points', 'assists'], strong: '持球核心创造力突出，阵地战单打与挡拆发起稳定', weak: '缺少强持球攻坚核心，关键回合自主得分偏薄' },
  spacing: { label: '外线空间', evidence: ['threeAttempts', 'threePct'], strong: '外线投射点分布充分，能有效拉开半场空间', weak: '外线三分产量与命中率偏低，禁区空间易被收缩' },
  rim: { label: '篮下防守', evidence: ['blocks', 'rebounds'], strong: '护框身高与盖帽威慑在线，限制对手篮下终结', weak: '篮下护框与协防威慑偏弱，面对冲击型内线承压' },
  perimeter: { label: '外线防守', evidence: ['steals'], strong: '外线体型与抢断压迫力较强，具备不错换防弹性', weak: '外线领防与换防资源偏薄，面对双能卫易被点名' },
  playmaking: { label: '组织串联', evidence: ['assists', 'turnovers'], strong: '传球视野与助失比占优，球队传导流畅', weak: '二次组织点偏少，核心被夹击时出球压力增大' },
  rebounding: { label: '篮板保护', evidence: ['rebounds'], strong: '前后场篮板保护扎实，能稳住二次进攻与退防转换', weak: '篮板卡位与后场板资源偏紧，易丢失二次进攻回合' },
  efficiency: { label: '进攻效率', evidence: ['ts', 'points'], strong: '整体真实命中率与终结效率出众，得分把握度高', weak: '整体出手效率相对偏低，阵地战容易陷入低效单打' },
  fit: { label: '阵容适配', evidence: ['assists', 'threePct'], strong: '球权分配、外线空间与内外角色互补度较高', weak: '高持球负荷重叠或位置结构不够均衡，需磨合无球职责' },
};

function estimatedPos5(p) {
  return p.position === 'C' ? 'C' : p.position === 'G' ? ((p.ast ?? 0) >= 4 ? 'PG' : 'SG') : ((p.heightCm ?? 200) >= 205 ? 'PF' : 'SF');
}

function slotMismatchPenalty(team) {
  const expected = ['PG', 'SG', 'SF', 'PF', 'C'];
  const rank = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4 };
  let penalty = 0;
  team.forEach((p, i) => {
    const dist = Math.abs(rank[estimatedPos5(p)] - rank[expected[i]]);
    if (dist >= 2) penalty += dist * 3;
    else if (dist === 1) penalty += 1;
  });
  return penalty;
}

function computeFitScore(team, fit, isMixed) {
  let score = 60;
  if (team.some((p) => (p.ast ?? 0) >= 4)) score += 10;
  else score -= 10;
  if (fit.shooters.length >= 3) score += 14;
  else if (fit.shooters.length === 2) score += 9;
  else if (fit.shooters.length === 1) score -= 2;
  else if (!isMixed || team.every((p) => finite(p.per36?.tpa))) score -= 12;

  if (fit.rebounders.length >= 2) score += 8;
  else if (fit.rebounders.length === 1) score += 4;
  else score -= 6;

  if (fit.rim.length >= 1) score += 6;
  else if (!isMixed || team.every((p) => finite(p.per36?.blk))) score -= 6;

  if (fit.high.length >= 3) score -= 12;
  else if (fit.high.length === 2) score -= 5;

  if (fit.inside.length >= 2) score -= 12;
  score -= slotMismatchPenalty(team) * 0.8;
  return Math.round(clamp(score, 26, 97));
}

function computeTeamDimensions(team, diag, fit, engine, isMixed) {
  const scores = {};
  for (const d of dims) {
    const az = diag.avgZ[d];
    if (finite(az)) {
      scores[d] = Math.round(clamp(56 + az * 19, 24, 98));
    } else {
      const vals = team.map((p) => engine.measure(p).z[d]).filter(finite);
      scores[d] = vals.length ? Math.round(clamp(56 + (vals.reduce((a, b) => a + b, 0) / vals.length) * 18, 28, 95)) : 55;
    }
  }
  scores.fit = computeFitScore(team, fit, isMixed);
  return scores;
}

function playerSlotScore(p, slotIdx, engine, isMixed) {
  const baseVal = engine.measure(p).value;
  const val = finite(baseVal) ? baseVal : 0;
  const pts = finite(p.pts) ? p.pts : 15;
  const ast = finite(p.ast) ? p.ast : 3;
  const reb = isMixed ? (adjustedRebounds(p) ?? p.reb ?? 5) : (p.per36?.reb ?? p.reb ?? 5);
  const tsEdge = isMixed ? (relativeTs(p) ?? 0) * 100 : ((p.ts ?? 0.57) - 0.57) * 100;
  const blk = finite(p.per36?.blk) ? p.per36.blk : 0.6;
  const stl = finite(p.per36?.stl) ? p.per36.stl : 1.0;
  const tpa = finite(p.per36?.tpa) ? p.per36.tpa : 3.0;
  const tp = finite(p.tpPct) ? p.tpPct : 0.35;

  // Position-specific emphasis
  if (slotIdx === 0) return val * 8 + pts * 0.45 + ast * 1.6 + tsEdge * 0.55 + stl * 1.8;
  if (slotIdx === 1) return val * 8 + pts * 0.55 + tpa * tp * 2.2 + tsEdge * 0.65 + stl * 1.5;
  if (slotIdx === 2) return val * 8 + pts * 0.50 + reb * 0.55 + ast * 0.7 + tsEdge * 0.55 + stl * 1.6;
  if (slotIdx === 3) return val * 8 + pts * 0.45 + reb * 0.95 + blk * 2.2 + tsEdge * 0.55 + tpa * tp * 1.2;
  return val * 8 + pts * 0.42 + reb * 1.15 + blk * 2.8 + ast * 0.65 + tsEdge * 0.6;
}

function buildMatchupAnalysis(hp, ap, slotIdx, isMixed) {
  const posName = POS_ZH[slotIdx];
  const traits = [];
  const compare = (label, hv, av, threshold) => {
    if (!finite(hv) || !finite(av)) return;
    const diff = hv - av;
    if (Math.abs(diff) >= threshold) {
      traits.push({ label, winner: diff > 0 ? hp.name : ap.name, loser: diff > 0 ? ap.name : hp.name, side: diff > 0 ? 'home' : 'away', mag: Math.abs(diff) / threshold });
    }
  };
  compare('得分火力', hp.pts, ap.pts, 3.0);
  compare('组织串联', hp.ast, ap.ast, 1.8);
  compare('篮板控制', isMixed ? adjustedRebounds(hp) : hp.per36?.reb, isMixed ? adjustedRebounds(ap) : ap.per36?.reb, 1.8);
  compare('进攻效率', isMixed ? relativeTs(hp) : hp.ts, isMixed ? relativeTs(ap) : ap.ts, 0.025);
  compare('外线投射', (hp.per36?.tpa ?? 0) * (hp.tpPct ?? 0), (ap.per36?.tpa ?? 0) * (ap.tpPct ?? 0), 0.7);
  compare('护框威慑', hp.per36?.blk, ap.per36?.blk, 0.6);
  compare('外线抢断压迫', hp.per36?.stl, ap.per36?.stl, 0.45);

  const homeWins = traits.filter((t) => t.side === 'home').sort((a, b) => b.mag - a.mag);
  const awayWins = traits.filter((t) => t.side === 'away').sort((a, b) => b.mag - a.mag);

  const hText = homeWins.length
    ? `${hp.name}在${homeWins.slice(0, 2).map((t) => t.label).join('与')}上占优`
    : `${hp.name}攻防输出较为均衡`;
  const aText = awayWins.length
    ? `${ap.name}在${awayWins.slice(0, 2).map((t) => t.label).join('与')}上更具威胁`
    : `${ap.name}整体表现稳健`;

  const swing =
    homeWins.length > awayWins.length + 1
      ? `该${posName}对位主队账面占优，客队需依靠协防轮转限制其发挥。`
      : awayWins.length > homeWins.length + 1
        ? `该${posName}对位客队冲击力更强，主队需注意防线保护与错位应对。`
        : `双方在${posName}位置各具特点，对位走势取决于临场手感与球队战术倾斜。`;

  return `${hText}，而${aText}。${swing}`;
}

function buildSideReport(teamName, oppName, team, scores, oppScores, fit) {
  const allKeys = [...dims, 'fit'];
  const sortedDesc = [...allKeys].sort((a, b) => scores[b] - scores[a]);
  const sortedAsc = [...allKeys].sort((a, b) => scores[a] - scores[b]);

  const strengths = sortedDesc.slice(0, 2).map((k) => {
    const meta = DIM_META[k];
    if (k === 'spacing' && fit.shooters.length >= 2) {
      return { text: `${fit.shooters.slice(0, 2).join('、')}领衔外线投射，${meta.strong}`, metrics: meta.evidence };
    }
    if (k === 'creation' && fit.creators.length) {
      return { text: `由${fit.creators[0]}主导发起，${meta.strong}`, metrics: meta.evidence };
    }
    if (k === 'rim' && fit.rim.length) {
      return { text: `${fit.rim[0]}坐镇内线，${meta.strong}`, metrics: meta.evidence };
    }
    return { text: meta.strong, metrics: meta.evidence };
  });

  const weaknesses = [];
  if (fit.high.length >= 2) {
    weaknesses.push({
      text: `${fit.high.slice(0, 2).join('、')}均为高持球负荷核心，需明确无球分工`,
      metrics: ['assists', 'turnovers'],
    });
  }
  if (fit.inside.length >= 2) {
    weaknesses.push({
      text: `${fit.inside.slice(0, 2).join('、')}外线出手偏少，双塔同场易压缩篮下空间`,
      metrics: ['threeAttempts'],
    });
  }
  for (const k of sortedAsc) {
    if (weaknesses.length >= 2) break;
    const meta = DIM_META[k];
    weaknesses.push({ text: meta.weak, metrics: meta.evidence });
  }

  const bestKey = sortedDesc[0];
  const oppWeakKey = [...allKeys].sort((a, b) => oppScores[a] - oppScores[b])[0];
  let gameplan = '';
  if (oppWeakKey === 'rim' && (scores.creation >= 65 || scores.efficiency >= 65)) {
    gameplan = `针对${oppName}护框偏薄的短板，坚持由${fit.creators[0] || team[0].name}打挡拆攻框与顺下终结，持续施压禁区。`;
  } else if (bestKey === 'spacing' || scores.spacing >= 75) {
    gameplan = `发挥外线投射与空间牵制优势，多用五外拉开与高位手递手，把${oppName}内线调离禁区创造错位。`;
  } else if (bestKey === 'rim' || bestKey === 'rebounding') {
    gameplan = `立足内线护框与后场篮板保护，压缩${oppName}禁区出手效率，通过稳健防守带动转换反击。`;
  } else if (bestKey === 'perimeter') {
    gameplan = `依托外线换防与抢断压迫打乱${oppName}组织节奏，迫使对手陷入低效单打并抢占反击回合。`;
  } else {
    gameplan = `围绕${fit.creators[0] || team[0].name}保持球权流畅转移，针对${oppName}${DIM_META[oppWeakKey].label}薄弱环节持续制造错位机会。`;
  }

  const primary = fit.creators[0] || team[0].name;
  const secondary = fit.creators[1] || team[1].name;
  const adaptation =
    fit.high.length >= 2
      ? `建议由${primary}主控发起、${secondary}分担次级组织与弱侧接应；多名高负荷核心同场时，需观察无球跑位与接球投篮的衔接效果。`
      : `由${primary}承担主要持球发起，${secondary}负责衔接策应，其余队友围绕空间拉扯与内线终结落位，分工相对清晰。`;

  const extreme =
    scores.spacing < 58
      ? `若外线投射持续失准，${oppName}收缩禁区将直接放大${primary}的突破与出球失误风险。`
      : scores.rim < 58
        ? `若内线护框遭遇犯规困扰，${teamName}禁区防守与后场板保护将明显承压。`
        : `若${primary}被对手高强度夹击限制，需观察${secondary}能否稳定接管组织并保持半场效率。`;

  return {
    strengths: strengths.map((s) => s.text),
    weaknesses: weaknesses.map((w) => w.text),
    evidence: {
      strengths: strengths.map((s) => s.metrics),
      weaknesses: weaknesses.map((w) => w.metrics),
    },
    gameplan,
    adaptation,
    extreme,
  };
}

export function runRefereeReview({ home, away, engine, isMixed = false }) {
  const hDiag = engine.analyze(home);
  const aDiag = engine.analyze(away);
  const hFit = lineupFit(home, isMixed);
  const aFit = lineupFit(away, isMixed);

  const hScores = computeTeamDimensions(home, hDiag, hFit, engine, isMixed);
  const aScores = computeTeamDimensions(away, aDiag, aFit, engine, isMixed);

  // 1. Personal Talent + Positional Matchup (30%)
  const slotDiffs = [0, 1, 2, 3, 4].map((i) => playerSlotScore(home[i], i, engine, isMixed) - playerSlotScore(away[i], i, engine, isMixed));
  const matchupEdge = slotDiffs.reduce((a, b) => a + b, 0) / 5;

  // 2. Team 8-Dimension Power (30%)
  const allKeys = [...dims, 'fit'];
  const dimEdge = allKeys.reduce((s, k) => s + (hScores[k] - aScores[k]), 0) / allKeys.length;

  // 3. Chemistry & Structure (25%)
  const chemEdge = hScores.fit - aScores.fit;

  // 4. Style Clash & Mismatch (15%)
  const hPaintAttack = (hScores.creation + hScores.efficiency) / 2 - aScores.rim;
  const aPaintAttack = (aScores.creation + aScores.efficiency) / 2 - hScores.rim;
  const hSpaceStretch = hScores.spacing - aScores.perimeter;
  const aSpaceStretch = aScores.spacing - hScores.perimeter;
  const clashEdge = (hPaintAttack - aPaintAttack) * 0.55 + (hSpaceStretch - aSpaceStretch) * 0.45;

  // Weighted net edge (strictly antisymmetric: swapping home & away negates netEdge!)
  const netEdge = matchupEdge * 0.30 + dimEdge * 0.30 + chemEdge * 0.25 + clashEdge * 0.15;
  const rawWin = 100 / (1 + Math.exp(-netEdge / 13));
  const blueWinRate = Math.round(clamp(rawWin, 28, 72));
  const redWinRate = 100 - blueWinRate;

  const hReport = buildSideReport('主队', '客队', home, hScores, aScores, hFit);
  const aReport = buildSideReport('客队', '主队', away, aScores, hScores, aFit);

  const hBest = [...allKeys].sort((a, b) => hScores[b] - hScores[a]).slice(0, 2).map((k) => DIM_META[k].label);
  const aBest = [...allKeys].sort((a, b) => aScores[b] - aScores[a]).slice(0, 2).map((k) => DIM_META[k].label);
  const verdictTone =
    blueWinRate >= 57
      ? '综合战力与阵容适配度主队占优。'
      : redWinRate >= 57
        ? '综合战力与阵容适配度客队占优。'
        : blueWinRate > redWinRate
          ? '双方整体势均力敌，主队在细节结构上略占上风。'
          : redWinRate > blueWinRate
            ? '双方整体势均力敌，客队在细节结构上略占上风。'
            : '双方纸面实力与结构非常接近，胜负高度取决于临场执行。';

  const summary = `主队在${hBest.join('与')}方面更具优势，客队则在${aBest.join('与')}上表现突出。${verdictTone}`;

  const matchups = POS_ZH.map((position, i) => ({
    title: `${position} · ${home[i].name} vs ${away[i].name}`,
    analysis: buildMatchupAnalysis(home[i], away[i], i, isMixed),
  }));

  // 3 Key Factors
  const dimGaps = [...allKeys]
    .map((k) => ({ k, diff: hScores[k] - aScores[k] }))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  const biggestSlot = slotDiffs
    .map((d, i) => ({ i, d }))
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))[0];

  const keyFactors = [
    `${DIM_META[dimGaps[0].k].label}差距明显，${dimGaps[0].diff >= 0 ? '主队' : '客队'}在该维度具备稳定先手优势`,
    `${POS_ZH[biggestSlot.i]}对位（${home[biggestSlot.i].name} vs ${away[biggestSlot.i].name}）是全场最关键的攻防胜负手`,
    `${DIM_META[dimGaps[1].k].label}与双方球权空间衔接，将直接影响关键回合的进攻上限`,
  ];

  return {
    mode: 'algorithm',
    engine: 'local-referee-v3',
    textValidation: 'algorithmic',
    droppedItems: 0,
    verdict: {
      blueWinRate,
      redWinRate,
      summary,
    },
    dimensionScores: {
      home: hScores,
      away: aScores,
    },
    home: {
      strengths: hReport.strengths,
      weaknesses: hReport.weaknesses,
      evidence: hReport.evidence,
      gameplan: hReport.gameplan,
      keyTiming: '关注核心持球体能与衔接段空间维持。',
    },
    away: {
      strengths: aReport.strengths,
      weaknesses: aReport.weaknesses,
      evidence: aReport.evidence,
      gameplan: aReport.gameplan,
      keyTiming: '关注核心持球体能与衔接段空间维持。',
    },
    diagnostics: {
      home: hDiag,
      away: aDiag,
    },
    teamAnalysis: {
      home: {
        ...teamFit(home, away, isMixed),
        fit: hFit,
        adaptation: hReport.adaptation,
        extreme: hReport.extreme,
      },
      away: {
        ...teamFit(away, home, isMixed),
        fit: aFit,
        adaptation: aReport.adaptation,
        extreme: aReport.extreme,
      },
    },
    matchups,
    keyFactors,
  };
}
