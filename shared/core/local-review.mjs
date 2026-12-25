/**
 * NBA v4.2 统一口径四维纯算法裁判引擎（基于 NBA 2K26 统一能力画像）
 *
 * 二轮审计封板核心特性：
 * 1. 严格单一真实数据源：球队七维能力、化学反应、攻防相克与五位对位全部源自 `player.profile`
 * 2. 消除化学反应重复计分：团队战力仅聚合 7 项篮球攻防技能（不含 `fit`），八维雷达保留 `fit` 展示
 * 3. 全程浮点平滑计算：组织（峰值主控加权）、空间、护框、篮板、持球负荷（含历史估算）与无空间中锋
 *    均采用连续平滑曲线，仅最终展示取整，彻底消除单点 +1 跨边界跳变
 * 4. 真实非线性攻防相克：攻框/投射/组织/护框/篮板交互 + 针对无合格主控阵容的外线压迫交互
 * 5. 严格主客队反对称：交换主客队后，胜率、净分差与四维归因精确镜像翻转
 * 6. 严谨三态数值守卫：摘要、优势、短板与分工绝不反向描述、绝不推荐同一球员兼任一二号组织者
 */

import { lineupFit } from '../../src/engine/lineup-fit.mjs';
import { buildPlayerProfile, effectiveLoad, slotMismatchDetail } from './player-profile.mjs';
import { teamFit } from './team-fit.mjs';

const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const smooth = (x, lo, hi) => (finite(x) ? clamp((x - lo) / (hi - lo), 0, 1) : 0);
const diminish = (sum, knee) => (sum <= 0 ? 0 : sum / (sum + knee));

const POS_ZH = ['控球后卫', '得分后卫', '小前锋', '大前锋', '中锋'];
const POS_SHORT = ['PG', 'SG', 'SF', 'PF', 'C'];
const SKILL_KEYS = ['creation', 'spacing', 'rim', 'perimeter', 'playmaking', 'rebounding', 'efficiency'];
const ALL_KEYS = [...SKILL_KEYS, 'fit'];

const DIM_META = {
  creation: { label: '持球创造', evidence: ['creation2k', 'points'], strong: '持球攻坚与自主创造火力突出，阵地战硬解稳定', weak: '缺少强持球攻坚核心，关键回合自主得分偏薄' },
  spacing: { label: '外线空间', evidence: ['outside2k', 'threePct'], strong: '外线投射点分布充分，能有效拉开半场空间', weak: '外线投射威胁偏薄，禁区空间易被对手收缩' },
  rim: { label: '篮下防守', evidence: ['interiorDef2k', 'blocks'], strong: '内线护框威慑在线，能有效限制对手禁区终结', weak: '篮下护框与协防威慑偏弱，面对冲击型内线承压' },
  perimeter: { label: '外线防守', evidence: ['perimeterDef2k', 'steals'], strong: '外线领防压迫与换防弹性出色，能干扰对手发起', weak: '外线领防与横移资源偏薄，面对持球后卫易被点名' },
  playmaking: { label: '组织串联', evidence: ['playmaking2k', 'assists'], strong: '传球视野与持球组织在线，球队半场传导流畅', weak: '持球组织点偏少，核心遭夹击时出球压力增大' },
  rebounding: { label: '篮板保护', evidence: ['rebounding2k', 'rebounds'], strong: '前后场篮板保护扎实，能稳住二次进攻与转换起点', weak: '篮板卡位与后场板资源偏紧，易丢失二次进攻回合' },
  efficiency: { label: '进攻效率', evidence: ['efficiency2k', 'ts'], strong: '整体终结与投篮把握度出众，半场进攻效率高', weak: '整体终结把握度偏低，阵地战容易陷入低效单打' },
  fit: { label: '阵容适配', evidence: ['fit2k', 'spacing2k'], strong: '球权分配、外线空间、护框与五位置结构互补度高', weak: '球权负荷重叠、空间拥堵或位置错位偏重，需磨合分工' },
};

// Fixed scale calibration factors so 30 / 30 / 25 / 15 nominal weights align with effective variance
const DIM_SCALE = {
  matchup: 1.0,
  teamDims: 0.9,
  chemistry: 0.42,
  clash: 0.72,
};

function getProfile(p, isMixed) {
  return p.profile || buildPlayerProfile(p, { isMixed });
}

function teamMismatchPenalty(team) {
  let raw = 0;
  let severeCount = 0;
  team.forEach((p, i) => {
    const d = slotMismatchDetail(p, i);
    raw += d.cost;
    if (d.severe) severeCount += 1;
  });
  return { rawPenalty: raw * 0.75, raw: Number(raw.toFixed(1)), severeCount };
}

/** Float team rating aggregation (rounding deferred to display layer to prevent cliff jumps) */
function aggregateTeamRatingFloat(profiles, ratingKey, specialistWeight = 0.35) {
  const vals = profiles.map((pr) => pr.ratings[ratingKey]).filter(finite).sort((a, b) => b - a);
  if (!vals.length) return 58;
  const meanAll = vals.reduce((a, b) => a + b, 0) / vals.length;
  const top2 = vals.slice(0, Math.min(2, vals.length));
  const meanTop = top2.reduce((a, b) => a + b, 0) / top2.length;
  return clamp(meanAll * (1 - specialistWeight) + meanTop * specialistWeight, 28, 98);
}

/**
 * 连续平滑化学反应评分（全程浮点，无阈值悬崖；峰值主控加权防止无后卫锋线堆叠刷分）
 */
function analyzeChemistry(team, profiles, fit, isMixed) {
  const highLoadNames = team.filter((_, i) => profiles[i].traits.isHighLoad).map((p) => p.name);
  const shooterNames = team.filter((_, i) => profiles[i].traits.isShooter).map((p) => p.name);
  const creatorNames = team.filter((_, i) => profiles[i].traits.isCreator).map((p) => p.name);
  const rimNames = team.filter((_, i) => profiles[i].traits.isRimAnchor).map((p) => p.name);
  const reboundNames = team.filter((_, i) => profiles[i].traits.isRebounder).map((p) => p.name);
  const nonSpacingCenters = team.filter((_, i) => profiles[i].traits.isNonSpacingCenter).map((p) => p.name);

  // Unified effective load (fills missing pre-1978 historical loads cleanly)
  const loadInfos = team.map((p) => effectiveLoad(p));
  const totalLoad = Math.round(loadInfos.reduce((a, b) => a + b.value, 0));
  const estimatedLoadCount = loadInfos.filter((x) => x.estimated).length;

  const heights = team.map((p) => p.heightCm).filter(finite);
  const avgHeightCm = heights.length ? Math.round(heights.reduce((a, b) => a + b, 0) / heights.length) : null;
  const avgOvr = Math.round(profiles.reduce((s, pr) => s + pr.ovr, 0) / profiles.length);
  const mismatchInfo = teamMismatchPenalty(team);

  // Peak-weighted playmaking supply: prevents 5 mediocre-passing bigs from impersonating a true PG
  const pmSorted = profiles
    .map((pr) => (finite(pr.ratings.playmaking) ? pr.ratings.playmaking : 55))
    .sort((a, b) => b - a);
  const maxPlaymaking = pmSorted[0] ?? 55;
  const primaryHandlerScore = smooth(maxPlaymaking, 68, 92);
  const secondaryHandlerScore = smooth(pmSorted[1] ?? 55, 65, 88);
  const teamPassDepth = pmSorted.reduce((s, v) => s + smooth(v, 68, 92), 0);
  const playmakingPts = 9.0 * primaryHandlerScore + 3.0 * secondaryHandlerScore + 2.5 * diminish(teamPassDepth, 1.5);

  const spacingSupply = profiles.reduce((s, pr) => s + smooth(pr.ratings.outside, 68, 92), 0);
  const rimSupply = profiles.reduce((s, pr) => {
    const isBig = pr.pos5 === 'C' || pr.pos5 === 'PF' || pr.pos2 === 'C' || pr.pos2 === 'PF';
    return s + (isBig ? 1.0 : 0.3) * smooth(pr.ratings.interiorDef, 64, 90);
  }, 0);
  const rebSupply = profiles.reduce((s, pr) => s + smooth(pr.ratings.rebounding, 64, 92), 0);

  const spacingPts = 16.5 * diminish(spacingSupply, 1.35);
  const rimPts = 11.5 * diminish(rimSupply, 0.55);
  const rebPts = 9.5 * diminish(rebSupply, 0.9);

  // Continuous usage-overload penalty (combines high-load count intensity + totalLoad excess)
  const cutoff = isMixed ? 27.5 : 24.5;
  const loadIntensity = loadInfos.reduce((s, info) => s + smooth(info.value, cutoff - 2.5, cutoff + 5.5), 0);
  const overloadByCount = Math.max(0, loadIntensity - 1.75) * 4.5;
  const totalLoadBaseline = isMixed ? 124 : 114;
  const overloadByTotal = Math.max(0, totalLoad - totalLoadBaseline) * 0.22;
  const spacingRelief = 1 - 0.15 * clamp(spacingSupply / 4.0, 0, 1);
  const overloadPenalty = Math.min(14, (overloadByCount + overloadByTotal) * spacingRelief);

  // Continuous non-spacing bigs congestion penalty (strictly ignores isShooter bigs)
  const nonSpaceBigIntensity = profiles.reduce((s, pr) => {
    if (pr.pos5 !== 'C' || pr.traits.isShooter) return s;
    return s + smooth(74 - (pr.ratings.outside ?? 65), 0, 28);
  }, 0);
  const congestionPenalty = nonSpaceBigIntensity > 1.05 ? Math.min(14, (nonSpaceBigIntensity - 1.05) * 6.5) : 0;

  // Height balance micro-penalty for ultra-small lineups (e.g. 5 guards)
  const sizePenalty = avgHeightCm !== null && avgHeightCm < 194 ? Math.min(8, (194 - avgHeightCm) * 0.85) : 0;

  // Exact effective mismatch deduction matches displayed `mismatchPenalty` even when floored at 28
  const baseBeforeMismatch = 50 + playmakingPts + spacingPts + rimPts + rebPts - overloadPenalty - congestionPenalty - sizePenalty;
  const fitBeforeMismatch = clamp(baseBeforeMismatch, 28, 96);
  const rawFit = clamp(baseBeforeMismatch - mismatchInfo.rawPenalty, 28, 96);
  const fitScore = Math.round(rawFit);
  const effectiveMismatchPenalty = Math.max(0, Math.round(fitBeforeMismatch - rawFit));

  const spacingGrade =
    shooterNames.length >= 4
      ? '五外拉开'
      : shooterNames.length === 3
        ? '空间充裕'
        : shooterNames.length === 2
          ? '空间均衡'
          : shooterNames.length === 1
            ? '空间偏紧'
            : '空间拥堵';

  const flags = [];
  if (highLoadNames.length >= 3) flags.push(`${highLoadNames.length} 名持球大核，球权递减风险`);
  if (nonSpacingCenters.length >= 2) flags.push(`${nonSpacingCenters.length} 名无三分中锋，禁区拥堵`);
  if (effectiveMismatchPenalty >= 8) flags.push('首发位置错位较明显');
  if (creatorNames.length === 0) flags.push('缺少合格持球主控');
  if (shooterNames.length >= 3 && rimNames.length >= 1 && creatorNames.length >= 1 && effectiveMismatchPenalty <= 4) {
    flags.push('空间、组织与护框闭环');
  }

  return {
    fitScore,
    rawFit,
    avgOvr,
    totalLoad,
    estimatedLoadCount,
    avgHeightCm,
    maxPlaymaking,
    mismatchPenalty: effectiveMismatchPenalty,
    rawMismatchPenalty: Math.round(mismatchInfo.rawPenalty),
    severeMismatchCount: mismatchInfo.severeCount,
    spacingGrade,
    highLoadCount: highLoadNames.length,
    highLoadNames,
    shooterCount: shooterNames.length,
    shooterNames,
    creatorCount: creatorNames.length,
    creatorNames,
    rimCount: rimNames.length,
    rimNames,
    reboundCount: reboundNames.length,
    nonSpacingCenters,
    subScores: {
      spacing: Math.round(spacingPts),
      playmaking: Math.round(playmakingPts),
      rim: Math.round(rimPts),
      rebounding: Math.round(rebPts),
      overloadPenalty: Math.round(overloadPenalty),
      congestionPenalty: Math.round(congestionPenalty),
      mismatchPenalty: effectiveMismatchPenalty,
    },
    flags,
    fit,
  };
}

function computeTeamDimensionsFloat(profiles, chem) {
  return {
    creation: aggregateTeamRatingFloat(profiles, 'creation', 0.45),
    spacing: aggregateTeamRatingFloat(profiles, 'outside', 0.25),
    rim: aggregateTeamRatingFloat(profiles, 'interiorDef', 0.55),
    perimeter: aggregateTeamRatingFloat(profiles, 'perimeterDef', 0.30),
    playmaking: aggregateTeamRatingFloat(profiles, 'playmaking', 0.48),
    rebounding: aggregateTeamRatingFloat(profiles, 'rebounding', 0.40),
    efficiency: aggregateTeamRatingFloat(profiles, 'efficiency', 0.25),
    fit: chem.rawFit,
  };
}

function roundDimensions(rawScores) {
  const out = {};
  for (const k of ALL_KEYS) out[k] = Math.round(rawScores[k]);
  return out;
}

/**
 * 真实非线性攻防相克交互项（攻击强项 × 对手防守薄弱度 + 无主控外线压迫交互）
 */
function computeStyleExploit(attScores, defScores, defChem) {
  const driveAttack = smooth((attScores.creation + attScores.efficiency) / 2, 66, 95);
  const rimVulnerability = smooth(84 - defScores.rim, 0, 32);

  const spacingAttack = smooth(attScores.spacing, 68, 95);
  const perimeterVulnerability = smooth(84 - defScores.perimeter, 0, 30);

  const playmakingAttack = smooth(attScores.playmaking, 68, 95);
  const overallDefVulnerability = smooth(83 - (defScores.perimeter + defScores.rim) / 2, 0, 28);

  const glassMismatch = smooth(attScores.rebounding - defScores.rebounding, 2, 20) * smooth(attScores.rebounding, 68, 92);

  // Ball-pressure interaction: strong perimeter defense punishes opponents lacking a true primary handler
  const ballPressureAttack = smooth(attScores.perimeter, 70, 92);
  const handlerVulnerability = smooth(82 - (defChem?.maxPlaymaking ?? 75), 0, 22);

  return (
    14.5 * driveAttack * rimVulnerability +
    12.5 * spacingAttack * perimeterVulnerability +
    8.5 * playmakingAttack * overallDefVulnerability +
    7.0 * glassMismatch +
    8.5 * ballPressureAttack * handlerVulnerability
  );
}

function slotProfileScore(pr, slotIdx) {
  const r = pr.ratings;
  const g = (k) => (finite(r[k]) ? r[k] : 60);
  if (slotIdx === 0) return pr.ovr * 0.40 + g('playmaking') * 0.22 + g('creation') * 0.16 + g('outside') * 0.12 + g('perimeterDef') * 0.10;
  if (slotIdx === 1) return pr.ovr * 0.40 + g('creation') * 0.20 + g('outside') * 0.18 + g('efficiency') * 0.12 + g('perimeterDef') * 0.10;
  if (slotIdx === 2) return pr.ovr * 0.40 + g('creation') * 0.16 + g('outside') * 0.14 + g('perimeterDef') * 0.15 + g('rebounding') * 0.15;
  if (slotIdx === 3) return pr.ovr * 0.40 + g('rebounding') * 0.18 + g('interiorDef') * 0.16 + g('efficiency') * 0.14 + g('outside') * 0.12;
  return pr.ovr * 0.40 + g('interiorDef') * 0.22 + g('rebounding') * 0.20 + g('efficiency') * 0.12 + g('playmaking') * 0.06;
}

const MATCHUP_ADV_THRESHOLD = 3.5;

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
    slotDelta >= MATCHUP_ADV_THRESHOLD
      ? `该${posName}对位主队整体占优，客队需依靠协防轮转限制其发挥。`
      : slotDelta <= -MATCHUP_ADV_THRESHOLD
        ? `该${posName}对位客队冲击力更强，主队需注意防线保护与错位应对。`
        : `双方在${posName}位置势均力敌，走势取决于临场手感与战术倾斜。`;

  return `${hText}，而${aText}。${verdict}`;
}

/** 唯一排序后的组织发起人列表（保证 primary 与 secondary 绝对不同人） */
function orderedCreators(team, profiles) {
  const indexed = team.map((p, i) => ({
    name: p.name,
    isCreator: !!profiles[i].traits.isCreator,
    pm: finite(profiles[i].ratings.playmaking) ? profiles[i].ratings.playmaking : 50,
    load: effectiveLoad(p).value,
  }));
  indexed.sort((a, b) => {
    if (a.isCreator !== b.isCreator) return a.isCreator ? -1 : 1;
    return b.pm + b.load * 0.25 - (a.pm + a.load * 0.25);
  });
  return indexed;
}

function buildSideReport(teamName, oppName, team, profiles, scores, oppScores, chem) {
  const sortedDesc = [...ALL_KEYS].sort((a, b) => scores[b] - scores[a]);
  const sortedAsc = [...SKILL_KEYS].sort((a, b) => scores[a] - scores[b]);
  const rankedCreators = orderedCreators(team, profiles);
  const primary = rankedCreators[0]?.name || team[0].name;
  const secondary = rankedCreators[1]?.name || team.find((p) => p.name !== primary)?.name || team[1].name;

  const strengths = sortedDesc.slice(0, 2).map((k) => {
    const meta = DIM_META[k];
    if (k === 'spacing' && chem.shooterNames.length >= 2) {
      return { text: `${chem.shooterNames.slice(0, 2).join('、')}领衔外线投射，${meta.strong}`, metrics: meta.evidence };
    }
    if (k === 'creation' && chem.creatorNames.length) {
      return { text: `由${primary}主导发起，${meta.strong}`, metrics: meta.evidence };
    }
    if (k === 'rim' && chem.rimNames.length) {
      return { text: `${chem.rimNames[0]}坐镇内线，${meta.strong}`, metrics: meta.evidence };
    }
    return { text: meta.strong, metrics: meta.evidence };
  });

  // Fact-guarded weaknesses
  const weaknesses = [];
  if (chem.highLoadCount >= 3) {
    weaknesses.push({
      text: `${chem.highLoadNames.slice(0, 2).join('、')}等 ${chem.highLoadCount} 名持球大核同场，球权递减与无球衔接需警惕`,
      metrics: ['playmaking2k', 'fit2k'],
    });
  }
  if (chem.nonSpacingCenters.length >= 2) {
    weaknesses.push({
      text: `${chem.nonSpacingCenters.slice(0, 2).join('、')}缺少外线牵制，双塔同场易压缩篮下空间`,
      metrics: ['outside2k'],
    });
  }
  if (chem.mismatchPenalty >= 8) {
    weaknesses.push({
      text: `首发存在明显跨位排布（错位扣 ${chem.mismatchPenalty} 分），攻防轮转与对位吃亏`,
      metrics: ['fit2k'],
    });
  }
  for (const k of sortedAsc) {
    if (weaknesses.length >= 2) break;
    const meta = DIM_META[k];
    const score = scores[k];
    const trail = oppScores[k] - score;
    if (score < 76) {
      weaknesses.push({ text: meta.weak, metrics: meta.evidence });
    } else if (trail >= 5) {
      weaknesses.push({
        text: `${meta.label}（${score}）虽具水准，但相比${oppName}（${oppScores[k]}）处于下风，易成为针对点`,
        metrics: meta.evidence,
      });
    } else {
      weaknesses.push({
        text: `整体无明显硬伤，${meta.label}（${score}）为队内相对最薄环节，临场需防对手重点施压`,
        metrics: meta.evidence,
      });
    }
  }

  const bestKey = sortedDesc[0];
  const oppWeakKey = [...SKILL_KEYS].sort((a, b) => oppScores[a] - oppScores[b])[0];

  let gameplan = '';
  if (oppWeakKey === 'rim' && scores.creation >= 74) {
    gameplan = `针对${oppName}护框偏薄的短板，坚持由${primary}打挡拆攻框与顺下终结，持续施压禁区。`;
  } else if (scores.spacing >= 80 && chem.shooterCount >= 3) {
    gameplan = `发挥外线投射与空间牵制优势，多用五外拉开与高位手递手，把${oppName}内线调离禁区创造错位。`;
  } else if (bestKey === 'rim' || bestKey === 'rebounding') {
    gameplan = `立足内线护框与后场篮板保护，压缩${oppName}禁区出手效率，通过稳健防守带动转换反击。`;
  } else if (bestKey === 'perimeter') {
    gameplan = `依托外线领防与干扰压迫打乱${oppName}组织节奏，迫使对手陷入低效单打并抢占反击回合。`;
  } else {
    gameplan = `围绕${primary}保持球权流畅转移，针对${oppName}${DIM_META[oppWeakKey].label}相对薄弱的环节持续制造错位机会。`;
  }

  // Fact-guarded adaptation (primary !== secondary guaranteed)
  let adaptation = '';
  if (chem.creatorCount === 0) {
    adaptation = `阵容缺少合格持球组织者（组织串联仅 ${scores.playmaking}），阵地战传导与破夹击存在明显隐患，被迫由${primary}客串发起并依赖防守转换弥补。`;
  } else if (chem.highLoadCount >= 3) {
    adaptation = `建议由${primary}主控发起、${secondary}分担次级组织与弱侧接应；多名高持球核心同场时，必须明确无球跑位与定点投射分工。`;
  } else if (chem.mismatchPenalty >= 8) {
    adaptation = `由${primary}承担主要发起、${secondary}辅助衔接，但当前首发位置错位较重，建议在选秀大厅微调位置或依靠联防掩盖对位短板。`;
  } else {
    adaptation = `由${primary}承担主要持球发起，${secondary}负责衔接策应，其余队友围绕空间拉扯与内线终结落位，结构相对清晰。`;
  }

  const extreme =
    scores.spacing < 68
      ? `若外线投射持续失准，${oppName}收缩禁区将直接放大${primary}的突破与出球失误风险。`
      : scores.rim < 68
        ? `若内线护框遭遇犯规困扰，${teamName}禁区防守与后场板保护将明显承压。`
        : `若${primary}被对手高强度夹击限制，需观察${secondary}能否稳定接管组织并维持半场效率。`;

  return {
    primary,
    secondary,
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

function buildChemNote(hChem, aChem, chemDelta) {
  if (Math.abs(chemDelta) < 2) {
    return `两队空间（${hChem.shooterCount} vs ${aChem.shooterCount} 射手）与阵容结构接近`;
  }
  const winner = chemDelta > 0 ? '主队' : '客队';
  const wChem = chemDelta > 0 ? hChem : aChem;
  const lChem = chemDelta > 0 ? aChem : hChem;
  const reasons = [];
  if (lChem.mismatchPenalty - wChem.mismatchPenalty >= 4) reasons.push('位置落位更合理');
  if (wChem.subScores.spacing - lChem.subScores.spacing >= 2) reasons.push(`空间更开阔（${wChem.spacingGrade}）`);
  if (wChem.subScores.rim - lChem.subScores.rim >= 2) reasons.push('内线护框更稳');
  if (wChem.subScores.playmaking - lChem.subScores.playmaking >= 2) reasons.push('主控组织更稳健');
  if (lChem.subScores.overloadPenalty - wChem.subScores.overloadPenalty >= 2) reasons.push('球权分配更均衡');
  if (lChem.subScores.congestionPenalty - wChem.subScores.congestionPenalty >= 2) reasons.push('禁区不拥堵');
  return reasons.length ? `${winner}${reasons.slice(0, 2).join('且')}` : `${winner}整体结构互补度更高`;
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

  // Full float precision for internal referee calculations (eliminates multi-rounding cliffs!)
  const hRawScores = computeTeamDimensionsFloat(hProfiles, hChem);
  const aRawScores = computeTeamDimensionsFloat(aProfiles, aChem);
  const hScores = roundDimensions(hRawScores);
  const aScores = roundDimensions(aRawScores);

  // Dimension 1: Personal Talent & Positional Matchup (30%)
  const hSlotScores = [0, 1, 2, 3, 4].map((i) => slotProfileScore(hProfiles[i], i));
  const aSlotScores = [0, 1, 2, 3, 4].map((i) => slotProfileScore(aProfiles[i], i));
  const hMatchupRaw = hSlotScores.reduce((a, b) => a + b, 0) / 5;
  const aMatchupRaw = aSlotScores.reduce((a, b) => a + b, 0) / 5;
  const matchupDeltaRaw = hMatchupRaw - aMatchupRaw;

  // Dimension 2: Team 7-Skill Power (30%) — excludes `fit`
  const hDimRaw = SKILL_KEYS.reduce((s, k) => s + hRawScores[k], 0) / SKILL_KEYS.length;
  const aDimRaw = SKILL_KEYS.reduce((s, k) => s + aRawScores[k], 0) / SKILL_KEYS.length;
  const dimDeltaRaw = hDimRaw - aDimRaw;

  // Dimension 3: Chemistry & Structure (25%)
  const chemDeltaRaw = hChem.rawFit - aChem.rawFit;

  // Dimension 4: Nonlinear Style Clash & Mismatch (15%)
  const hClashRaw = clamp(68 + computeStyleExploit(hRawScores, aRawScores, aChem), 50, 96);
  const aClashRaw = clamp(68 + computeStyleExploit(aRawScores, hRawScores, hChem), 50, 96);
  const clashDeltaRaw = hClashRaw - aClashRaw;

  // Scale-calibrated float net edge -> Smooth antisymmetric S-curve [15, 85]
  const wMatchup = matchupDeltaRaw * DIM_SCALE.matchup * 0.30;
  const wDims = dimDeltaRaw * DIM_SCALE.teamDims * 0.30;
  const wChem = chemDeltaRaw * DIM_SCALE.chemistry * 0.25;
  const wClash = clashDeltaRaw * DIM_SCALE.clash * 0.15;
  const netEdge = wMatchup + wDims + wChem + wClash;

  const rawWinRate = 100 / (1 + Math.exp(-netEdge / 5.2));
  const blueWinRate = Math.round(clamp(rawWinRate, 15, 85));
  const redWinRate = 100 - blueWinRate;

  // Display rounded integers
  const hMatchupAvg = Math.round(hMatchupRaw);
  const aMatchupAvg = Math.round(aMatchupRaw);
  const matchupDelta = hMatchupAvg - aMatchupAvg;

  const hDimAvg = Math.round(hDimRaw);
  const aDimAvg = Math.round(aDimRaw);
  const dimDelta = hDimAvg - aDimAvg;

  const chemDelta = hChem.fitScore - aChem.fitScore;

  const hClash = Math.round(hClashRaw);
  const aClash = Math.round(aClashRaw);
  const clashDelta = hClash - aClash;

  const homeWonSlots = [0, 1, 2, 3, 4].filter((i) => hSlotScores[i] - aSlotScores[i] >= MATCHUP_ADV_THRESHOLD).map((i) => POS_SHORT[i]);
  const awayWonSlots = [0, 1, 2, 3, 4].filter((i) => aSlotScores[i] - hSlotScores[i] >= MATCHUP_ADV_THRESHOLD).map((i) => POS_SHORT[i]);
  const matchupNote =
    matchupDelta >= 2
      ? `主队均 OVR ${hChem.avgOvr}${homeWonSlots.length ? `，在 ${homeWonSlots.slice(0, 2).join(' / ')} 对位占优` : ''}`
      : matchupDelta <= -2
        ? `客队均 OVR ${aChem.avgOvr}${awayWonSlots.length ? `，在 ${awayWonSlots.slice(0, 2).join(' / ')} 对位占优` : ''}`
        : `双方五位对位综合接近（均 OVR ${hChem.avgOvr} vs ${aChem.avgOvr}），整体难分伯仲`;

  const dimSorted = [...SKILL_KEYS].map((k) => ({ label: DIM_META[k].label, diff: hScores[k] - aScores[k] })).sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  const dimNote =
    Math.abs(dimDelta) < 2
      ? `双方七项攻防均衡，最大差异在${dimSorted[0].label}`
      : dimDelta > 0
        ? `主队在${dimSorted.filter((x) => x.diff > 0).slice(0, 2).map((x) => x.label).join('、')}更强`
        : `客队在${dimSorted.filter((x) => x.diff < 0).slice(0, 2).map((x) => x.label).join('、')}更强`;

  const chemNote = buildChemNote(hChem, aChem, chemDelta);

  const clashNote =
    Math.abs(clashDelta) < 2
      ? '双方攻防克制互相抵消，无明显阵地错位'
      : clashDelta > 0
        ? '主队进攻强项更精准命中客队防守薄弱点'
        : '客队进攻强项更精准命中主队防守薄弱点';

  const attribution = [
    { key: 'matchup', label: '个人战力与五位对位', weight: 30, homeScore: hMatchupAvg, awayScore: aMatchupAvg, delta: matchupDelta, weightedDelta: Number(wMatchup.toFixed(2)), note: matchupNote },
    { key: 'teamDims', label: '团队七维攻防能力', weight: 30, homeScore: hDimAvg, awayScore: aDimAvg, delta: dimDelta, weightedDelta: Number(wDims.toFixed(2)), note: dimNote },
    { key: 'chemistry', label: '阵容化学反应与适配', weight: 25, homeScore: hChem.fitScore, awayScore: aChem.fitScore, delta: chemDelta, weightedDelta: Number(wChem.toFixed(2)), note: chemNote },
    { key: 'clash', label: '攻防风格相克与错位', weight: 15, homeScore: hClash, awayScore: aClash, delta: clashDelta, weightedDelta: Number(wClash.toFixed(2)), note: clashNote },
  ];

  const hReport = buildSideReport('主队', '客队', home, hProfiles, hScores, aScores, hChem);
  const aReport = buildSideReport('客队', '主队', away, aProfiles, aScores, hScores, aChem);

  const hBest = [...SKILL_KEYS].sort((a, b) => hScores[b] - hScores[a]).slice(0, 2).map((k) => DIM_META[k].label);
  const aBest = [...SKILL_KEYS].sort((a, b) => aScores[b] - aScores[a]).slice(0, 2).map((k) => DIM_META[k].label);

  // Strict 3-state summary guard (eliminates false "即便适配略处下风" when chemistry is tied or ahead)
  const leadSide = blueWinRate >= redWinRate ? '主队' : '客队';
  const leadRate = Math.max(blueWinRate, redWinRate);
  const leadSign = blueWinRate >= redWinRate ? 1 : -1;

  const matchupLead = wMatchup * leadSign > 0.25;
  const dimsLead = wDims * leadSign > 0.25;
  const talentLead = matchupLead || dimsLead;
  const chemLead = chemDelta * leadSign >= 2;
  const chemTrail = chemDelta * leadSign <= -2;

  let verdictTone = '双方纸面战力与结构非常接近，胜负高度取决于临场执行。';
  if (leadRate >= 57) {
    if (matchupLead && chemLead) {
      verdictTone = `${leadSide}在个人对位与阵容适配上双双占优，整体胜面更大。`;
    } else if (dimsLead && chemLead) {
      verdictTone = `${leadSide}在团队攻防实力与阵容适配上同步占优，整体胜面更大。`;
    } else if (talentLead && chemTrail) {
      verdictTone = `${leadSide}凭借更高的战力与攻防天赋确立优势（即便阵容适配略处下风）。`;
    } else if (talentLead) {
      verdictTone = `${leadSide}在阵容适配相当的基础上，凭借更高的攻防战力确立优势。`;
    } else if (chemLead) {
      verdictTone = `${leadSide}依靠更合理的空间、位置与化学反应建立整体优势。`;
    } else {
      verdictTone = `${leadSide}在综合四维评估中占据更明显优势。`;
    }
  } else if (leadRate > 50) {
    verdictTone = `双方整体接近，${leadSide}在综合评估中略占微弱上风。`;
  }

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

  // Unify creators in fit output so Tab 2 collapsible detail matches main report 100%
  const hFitUnified = { ...hFit, creators: [hReport.primary, hReport.secondary], qualifiedCreators: hChem.creatorNames };
  const aFitUnified = { ...aFit, creators: [aReport.primary, aReport.secondary], qualifiedCreators: aChem.creatorNames };

  return {
    mode: 'algorithm',
    engine: 'local-referee-v4.2',
    textValidation: 'algorithmic',
    droppedItems: 0,
    verdict: {
      blueWinRate,
      redWinRate,
      rawWinRate: Number(rawWinRate.toFixed(2)),
      rawNetEdge: Number(netEdge.toFixed(3)),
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
        fit: hFitUnified,
        adaptation: hReport.adaptation,
        extreme: hReport.extreme,
      },
      away: {
        ...teamFit(away, home, isMixed),
        fit: aFitUnified,
        adaptation: aReport.adaptation,
        extreme: aReport.extreme,
      },
    },
    matchups,
    keyFactors,
  };
}
