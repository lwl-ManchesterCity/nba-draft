/**
 * NBA v4.0 统一口径四维纯算法裁判引擎（基于 2K 风格 player.profile）
 *
 * 唯一真实数据源（Single Source of Truth）：
 * - 所有球队八维评分、四维胜率归因、阵容化学反应与五位对位均源自 `player.profile`
 * - 严格反对称：交换主客队后，胜率与各项分差精确镜像翻转
 *
 * 四维综合裁判公式：
 * 1. 个人战力与五位对位（30%）
 * 2. 团队八维综合能力（30%）
 * 3. 阵容化学反应与结构适配（25%）
 * 4. 攻防风格相克与错位优势（15%）
 */

import { lineupFit } from '../../src/engine/lineup-fit.mjs';
import { buildPlayerProfile, estimatedPos5 } from './player-profile.mjs';
import { teamFit } from './team-fit.mjs';

const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const POS_ZH = ['控球后卫', '得分后卫', '小前锋', '大前锋', '中锋'];
const ALL_KEYS = ['creation', 'spacing', 'rim', 'perimeter', 'playmaking', 'rebounding', 'efficiency', 'fit'];

const DIM_META = {
  creation: { label: '持球创造', evidence: ['points', 'assists'], strong: '持球核心创造力与突破火力突出，阵地战硬解稳定', weak: '缺少强持球攻坚核心，关键回合自主得分偏薄' },
  spacing: { label: '外线空间', evidence: ['threeAttempts', 'threePct'], strong: '外线投射点分布充分，能有效拉开半场空间', weak: '外线三分产量与命中率偏低，禁区空间易被收缩' },
  rim: { label: '篮下防守', evidence: ['blocks', 'rebounds'], strong: '护框威慑与防篮下效率在线，限制对手禁区终结', weak: '篮下护框与协防威慑偏弱，面对冲击型内线承压' },
  perimeter: { label: '外线防守', evidence: ['steals'], strong: '外线领防压迫与干扰投篮表现出色，换防弹性好', weak: '外线领防与防三分资源偏薄，面对双能卫易被点名' },
  playmaking: { label: '组织串联', evidence: ['assists', 'turnovers'], strong: '传球视野、潜在助攻与助失比占优，球队传导流畅', weak: '二次组织点偏少，核心被夹击时出球压力增大' },
  rebounding: { label: '篮板保护', evidence: ['rebounds'], strong: '前后场篮板保护扎实，能稳住二次进攻与退防转换', weak: '篮板卡位与后场板资源偏紧，易丢失二次进攻回合' },
  efficiency: { label: '进攻效率', evidence: ['ts', 'points'], strong: '整体真实命中率与终结效率出众，得分把握度高', weak: '整体出手效率相对偏低，阵地战容易陷入低效单打' },
  fit: { label: '阵容适配', evidence: ['assists', 'threePct'], strong: '球权分配、外线空间、护框与五位置结构互补度高', weak: '高持球负荷重叠、空间拥堵或位置错位偏重，需磨合分工' },
};

function getProfile(p, isMixed) {
  return p.profile || buildPlayerProfile(p, { isMixed });
}

function slotMismatchPenalty(team) {
  const expected = ['PG', 'SG', 'SF', 'PF', 'C'];
  const rank = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4 };
  let penalty = 0;
  team.forEach((p, i) => {
    const pos = p.profile?.pos5 || estimatedPos5(p);
    const dist = Math.abs(rank[pos] - rank[expected[i]]);
    if (dist >= 2) penalty += dist * 4;
    else if (dist === 1) penalty += 1.5;
  });
  return Math.round(penalty);
}

/** Top-weighted team rating: balances full 5-man floor with role specialists */
function aggregateTeamRating(profiles, ratingKey, specialistWeight = 0.35) {
  const vals = profiles.map((pr) => pr.ratings[ratingKey]).filter(finite).sort((a, b) => b - a);
  if (!vals.length) return 58;
  const meanAll = vals.reduce((a, b) => a + b, 0) / vals.length;
  const top2 = vals.slice(0, Math.min(2, vals.length));
  const meanTop = top2.reduce((a, b) => a + b, 0) / top2.length;
  return Math.round(clamp(meanAll * (1 - specialistWeight) + meanTop * specialistWeight, 28, 98));
}

function analyzeChemistry(team, profiles, fit, isMixed) {
  const highLoadNames = team.filter((_, i) => profiles[i].traits.isHighLoad).map((p) => p.name);
  const shooterNames = team.filter((_, i) => profiles[i].traits.isShooter).map((p) => p.name);
  const creatorNames = team.filter((_, i) => profiles[i].traits.isCreator).map((p) => p.name);
  const rimNames = team.filter((_, i) => profiles[i].traits.isRimAnchor).map((p) => p.name);
  const reboundNames = team.filter((_, i) => profiles[i].traits.isRebounder).map((p) => p.name);
  const nonSpacingCenters = team.filter((_, i) => profiles[i].traits.isNonSpacingCenter).map((p) => p.name);

  const loads = team.map((p) => p.per36?.load).filter(finite);
  const totalLoad = loads.length ? Math.round(loads.reduce((a, b) => a + b, 0)) : null;
  const heights = team.map((p) => p.heightCm).filter(finite);
  const avgHeightCm = heights.length ? Math.round(heights.reduce((a, b) => a + b, 0) / heights.length) : null;
  const avgOvr = Math.round(profiles.reduce((s, pr) => s + pr.ovr, 0) / profiles.length);
  const mismatchPenalty = slotMismatchPenalty(team);

  let fitScore = 62;
  if (creatorNames.length >= 2) fitScore += 10;
  else if (creatorNames.length === 1) fitScore += 6;
  else fitScore -= 12;

  if (shooterNames.length >= 4) fitScore += 16;
  else if (shooterNames.length === 3) fitScore += 12;
  else if (shooterNames.length === 2) fitScore += 6;
  else if (shooterNames.length === 1) fitScore -= 5;
  else if (!isMixed || team.every((p) => finite(p.per36?.tpa))) fitScore -= 15;

  if (reboundNames.length >= 2) fitScore += 7;
  else if (reboundNames.length === 1) fitScore += 3;
  else fitScore -= 7;

  if (rimNames.length >= 1) fitScore += 7;
  else if (!isMixed || team.every((p) => finite(p.per36?.blk))) fitScore -= 8;

  // Usage overload & non-spacing center penalties
  if (highLoadNames.length >= 4) fitScore -= 16;
  else if (highLoadNames.length === 3) fitScore -= 10;
  else if (highLoadNames.length === 2 && shooterNames.length < 2) fitScore -= 6;

  if (nonSpacingCenters.length >= 3) fitScore -= 18;
  else if (nonSpacingCenters.length === 2) fitScore -= 11;

  fitScore -= mismatchPenalty * 0.9;
  fitScore = Math.round(clamp(fitScore, 25, 97));

  const spacingGrade =
    shooterNames.length >= 4 ? '五外拉开' : shooterNames.length === 3 ? '空间充裕' : shooterNames.length === 2 ? '空间均衡' : shooterNames.length === 1 ? '空间偏紧' : '空间拥堵';

  const flags = [];
  if (highLoadNames.length >= 3) flags.push(`${highLoadNames.length} 名持球大核，球权递减风险`);
  if (nonSpacingCenters.length >= 2) flags.push(`${nonSpacingCenters.length} 名无三分中锋，禁区拥堵`);
  if (mismatchPenalty >= 10) flags.push('首发位置错位较明显');
  if (shooterNames.length >= 3 && rimNames.length >= 1 && creatorNames.length >= 1) flags.push('空间、组织与护框闭环');

  return {
    fitScore,
    avgOvr,
    totalLoad,
    avgHeightCm,
    mismatchPenalty,
    spacingGrade,
    highLoadCount: highLoadNames.length,
    highLoadNames,
    shooterCount: shooterNames.length,
    shooterNames,
    creatorCount: creatorNames.length,
    rimCount: rimNames.length,
    rimNames,
    reboundCount: reboundNames.length,
    nonSpacingCenters,
    flags,
    fit,
  };
}

function computeTeamDimensions(profiles, chem) {
  return {
    creation: aggregateTeamRating(profiles, 'creation', 0.45),
    spacing: aggregateTeamRating(profiles, 'outside', 0.25),
    rim: aggregateTeamRating(profiles, 'interiorDef', 0.55),
    perimeter: aggregateTeamRating(profiles, 'perimeterDef', 0.30),
    playmaking: aggregateTeamRating(profiles, 'playmaking', 0.48),
    rebounding: aggregateTeamRating(profiles, 'rebounding', 0.40),
    efficiency: aggregateTeamRating(profiles, 'efficiency', 0.25),
    fit: chem.fitScore,
  };
}

function slotProfileScore(pr, slotIdx) {
  const r = pr.ratings;
  const g = (k) => (finite(r[k]) ? r[k] : 60);
  // Position-weighted blend of OVR + role-critical profile ratings
  if (slotIdx === 0) return pr.ovr * 0.40 + g('playmaking') * 0.22 + g('creation') * 0.16 + g('outside') * 0.12 + g('perimeterDef') * 0.10;
  if (slotIdx === 1) return pr.ovr * 0.40 + g('creation') * 0.20 + g('outside') * 0.18 + g('efficiency') * 0.12 + g('perimeterDef') * 0.10;
  if (slotIdx === 2) return pr.ovr * 0.40 + g('creation') * 0.16 + g('outside') * 0.14 + g('perimeterDef') * 0.15 + g('rebounding') * 0.15;
  if (slotIdx === 3) return pr.ovr * 0.40 + g('rebounding') * 0.18 + g('interiorDef') * 0.16 + g('efficiency') * 0.14 + g('outside') * 0.12;
  return pr.ovr * 0.40 + g('interiorDef') * 0.22 + g('rebounding') * 0.20 + g('efficiency') * 0.12 + g('playmaking') * 0.06;
}

function buildMatchupAnalysis(hp, ap, hPr, aPr, slotIdx) {
  const posName = POS_ZH[slotIdx];
  const checks = [
    ['持球创造', 'creation'],
    ['外线投射', 'outside'],
    ['组织串联', 'playmaking'],
    ['终结效率', 'efficiency'],
    ['内线护框', 'interiorDef'],
    ['外线防守', 'perimeterDef'],
    ['篮板保护', 'rebounding'],
  ];
  const diffs = checks
    .map(([label, key]) => {
      const hv = hPr.ratings[key];
      const av = aPr.ratings[key];
      return finite(hv) && finite(av) ? { label, diff: hv - av } : null;
    })
    .filter(Boolean);

  const homeWins = diffs.filter((x) => x.diff >= 6).sort((a, b) => b.diff - a.diff);
  const awayWins = diffs.filter((x) => x.diff <= -6).sort((a, b) => a.diff - b.diff);

  const hText = homeWins.length
    ? `${hp.name}在${homeWins.slice(0, 2).map((x) => x.label).join('与')}上占优`
    : `${hp.name}各项能力均衡`;
  const aText = awayWins.length
    ? `${ap.name}在${awayWins.slice(0, 2).map((x) => x.label).join('与')}上更具威胁`
    : `${ap.name}表现稳健`;

  const slotDelta = slotProfileScore(hPr, slotIdx) - slotProfileScore(aPr, slotIdx);
  const verdict =
    slotDelta >= 5
      ? `该${posName}对位主队整体占优，客队需依靠协防轮转限制其发挥。`
      : slotDelta <= -5
        ? `该${posName}对位客队冲击力更强，主队需注意防线保护与错位应对。`
        : `双方在${posName}位置势均力敌，走势取决于临场手感与战术倾斜。`;

  return `${hText}，而${aText}。${verdict}`;
}

function buildSideReport(teamName, oppName, team, scores, oppScores, chem) {
  const sortedDesc = [...ALL_KEYS].sort((a, b) => scores[b] - scores[a]);
  const sortedAsc = [...ALL_KEYS].sort((a, b) => scores[a] - scores[b]);

  const strengths = sortedDesc.slice(0, 2).map((k) => {
    const meta = DIM_META[k];
    if (k === 'spacing' && chem.shooterNames.length >= 2) {
      return { text: `${chem.shooterNames.slice(0, 2).join('、')}领衔外线投射，${meta.strong}`, metrics: meta.evidence };
    }
    if (k === 'creation' && chem.fit.creators.length) {
      return { text: `由${chem.fit.creators[0]}主导发起，${meta.strong}`, metrics: meta.evidence };
    }
    if (k === 'rim' && chem.rimNames.length) {
      return { text: `${chem.rimNames[0]}坐镇内线，${meta.strong}`, metrics: meta.evidence };
    }
    return { text: meta.strong, metrics: meta.evidence };
  });

  const weaknesses = [];
  if (chem.highLoadCount >= 3) {
    weaknesses.push({
      text: `${chem.highLoadNames.slice(0, 2).join('、')}等 ${chem.highLoadCount} 名持球大核同场，球权递减与无球衔接需警惕`,
      metrics: ['assists', 'turnovers'],
    });
  }
  if (chem.nonSpacingCenters.length >= 2) {
    weaknesses.push({
      text: `${chem.nonSpacingCenters.slice(0, 2).join('、')}缺少三分牵制，双塔同场易压缩篮下空间`,
      metrics: ['threeAttempts'],
    });
  }
  for (const k of sortedAsc) {
    if (weaknesses.length >= 2) break;
    const meta = DIM_META[k];
    weaknesses.push({ text: meta.weak, metrics: meta.evidence });
  }

  const bestKey = sortedDesc[0];
  const oppWeakKey = [...ALL_KEYS].sort((a, b) => oppScores[a] - oppScores[b])[0];
  const primary = chem.fit.creators[0] || team[0].name;
  const secondary = chem.fit.creators[1] || team[1].name;

  let gameplan = '';
  if (oppWeakKey === 'rim' && (scores.creation >= 72 || scores.efficiency >= 72)) {
    gameplan = `针对${oppName}护框偏薄的短板，坚持由${primary}打挡拆攻框与顺下终结，持续施压禁区。`;
  } else if (bestKey === 'spacing' || scores.spacing >= 78) {
    gameplan = `发挥外线投射与空间牵制优势，多用五外拉开与高位手递手，把${oppName}内线调离禁区创造错位。`;
  } else if (bestKey === 'rim' || bestKey === 'rebounding') {
    gameplan = `立足内线护框与后场篮板保护，压缩${oppName}禁区出手效率，通过稳健防守带动转换反击。`;
  } else if (bestKey === 'perimeter') {
    gameplan = `依托外线领防与干扰压迫打乱${oppName}组织节奏，迫使对手陷入低效单打并抢占反击回合。`;
  } else {
    gameplan = `围绕${primary}保持球权流畅转移，针对${oppName}${DIM_META[oppWeakKey].label}薄弱环节持续制造错位机会。`;
  }

  const adaptation =
    chem.highLoadCount >= 3
      ? `建议由${primary}主控发起、${secondary}分担次级组织与弱侧接应；多名高持球核心同场时，必须明确无球跑位与定点投射分工。`
      : `由${primary}承担主要持球发起，${secondary}负责衔接策应，其余队友围绕空间拉扯与内线终结落位，结构相对清晰。`;

  const extreme =
    scores.spacing < 62
      ? `若外线投射持续失准，${oppName}收缩禁区将直接放大${primary}的突破与出球失误风险。`
      : scores.rim < 62
        ? `若内线护框遭遇犯规困扰，${teamName}禁区防守与后场板保护将明显承压。`
        : `若${primary}被对手高强度夹击限制，需观察${secondary}能否稳定接管组织并维持半场效率。`;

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

  const hProfiles = home.map((p) => getProfile(p, isMixed));
  const aProfiles = away.map((p) => getProfile(p, isMixed));

  const hChem = analyzeChemistry(home, hProfiles, hFit, isMixed);
  const aChem = analyzeChemistry(away, aProfiles, aFit, isMixed);

  const hScores = computeTeamDimensions(hProfiles, hChem);
  const aScores = computeTeamDimensions(aProfiles, aChem);

  // Dimension 1: Personal Talent & Positional Matchup (30%)
  const hSlotScores = [0, 1, 2, 3, 4].map((i) => slotProfileScore(hProfiles[i], i));
  const aSlotScores = [0, 1, 2, 3, 4].map((i) => slotProfileScore(aProfiles[i], i));
  const hMatchupAvg = Math.round(hSlotScores.reduce((a, b) => a + b, 0) / 5);
  const aMatchupAvg = Math.round(aSlotScores.reduce((a, b) => a + b, 0) / 5);
  const matchupDelta = hMatchupAvg - aMatchupAvg;

  // Dimension 2: Team 8-Dimension Power (30%)
  const hDimAvg = Math.round(ALL_KEYS.reduce((s, k) => s + hScores[k], 0) / ALL_KEYS.length);
  const aDimAvg = Math.round(ALL_KEYS.reduce((s, k) => s + aScores[k], 0) / ALL_KEYS.length);
  const dimDelta = hDimAvg - aDimAvg;

  // Dimension 3: Chemistry & Structure (25%)
  const chemDelta = hChem.fitScore - aChem.fitScore;

  // Dimension 4: Style Clash & Mismatch (15%)
  const hClash = Math.round(
    clamp(
      50 + ((hScores.creation + hScores.efficiency) / 2 - aScores.rim) * 0.55 + (hScores.spacing - aScores.perimeter) * 0.45,
      20,
      95,
    ),
  );
  const aClash = Math.round(
    clamp(
      50 + ((aScores.creation + aScores.efficiency) / 2 - hScores.rim) * 0.55 + (aScores.spacing - hScores.perimeter) * 0.45,
      20,
      95,
    ),
  );
  const clashDelta = hClash - aClash;

  // Weighted net edge -> Smooth antisymmetric S-curve [28, 72]
  const netEdge = matchupDelta * 0.30 + dimDelta * 0.30 + chemDelta * 0.25 + clashDelta * 0.15;
  const rawWin = 100 / (1 + Math.exp(-netEdge / 9.5));
  const blueWinRate = Math.round(clamp(rawWin, 28, 72));
  const redWinRate = 100 - blueWinRate;

  const attribution = [
    { key: 'matchup', label: '个人战力与五位对位', weight: 30, homeScore: hMatchupAvg, awayScore: aMatchupAvg, delta: matchupDelta },
    { key: 'teamDims', label: '团队八维攻防能力', weight: 30, homeScore: hDimAvg, awayScore: aDimAvg, delta: dimDelta },
    { key: 'chemistry', label: '阵容化学反应与适配', weight: 25, homeScore: hChem.fitScore, awayScore: aChem.fitScore, delta: chemDelta },
    { key: 'clash', label: '攻防风格相克与错位', weight: 15, homeScore: hClash, awayScore: aClash, delta: clashDelta },
  ];

  const hReport = buildSideReport('主队', '客队', home, hScores, aScores, hChem);
  const aReport = buildSideReport('客队', '主队', away, aScores, hScores, aChem);

  const hBest = [...ALL_KEYS].sort((a, b) => hScores[b] - hScores[a]).slice(0, 2).map((k) => DIM_META[k].label);
  const aBest = [...ALL_KEYS].sort((a, b) => aScores[b] - aScores[a]).slice(0, 2).map((k) => DIM_META[k].label);
  const verdictTone =
    blueWinRate >= 57
      ? '综合战力与阵容适配度主队明显占优。'
      : redWinRate >= 57
        ? '综合战力与阵容适配度客队明显占优。'
        : blueWinRate > redWinRate
          ? '双方整体势均力敌，主队在细节结构上略占上风。'
          : redWinRate > blueWinRate
            ? '双方整体势均力敌，客队在细节结构上略占上风。'
            : '双方纸面战力与结构非常接近，胜负高度取决于临场执行。';

  const summary = `主队在${hBest.join('与')}方面更具优势，客队则在${aBest.join('与')}上表现突出。${verdictTone}`;

  const matchups = POS_ZH.map((position, i) => ({
    title: `${position} · ${home[i].name} vs ${away[i].name}`,
    analysis: buildMatchupAnalysis(home[i], away[i], hProfiles[i], aProfiles[i], i),
  }));

  const dimGaps = [...ALL_KEYS]
    .map((k) => ({ k, diff: hScores[k] - aScores[k] }))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  const slotDiffs = [0, 1, 2, 3, 4].map((i) => ({ i, diff: hSlotScores[i] - aSlotScores[i] })).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));

  const keyFactors = [
    `${DIM_META[dimGaps[0].k].label}分差最大，${dimGaps[0].diff >= 0 ? '主队' : '客队'}在该维度具备稳定先手优势`,
    `${POS_ZH[slotDiffs[0].i]}对位（${home[slotDiffs[0].i].name} vs ${away[slotDiffs[0].i].name}）是全场最关键的攻防胜负手`,
    `${DIM_META[dimGaps[1].k].label}与双方球权空间衔接，将直接决定关键回合的进攻上限`,
  ];

  return {
    mode: 'algorithm',
    engine: 'local-referee-v4',
    textValidation: 'algorithmic',
    droppedItems: 0,
    verdict: {
      blueWinRate,
      redWinRate,
      summary,
    },
    attribution,
    chemistry: {
      home: hChem,
      away: aChem,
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
