/**
 * Gemini Neon 战术教练（COURTSIDE / DRAFT 独立单文件 AI 教练模块）
 *
 * 【一、核心 BP 执教哲学】
 * 1. 全局终局导向：一切早中期的选人与禁人，最终都折算到「5v5 完整首发在四维评判下的预期净胜分」。
 *    不迷信纯 OVR 堆砌，动态校准现役池（402人，头部断层大）与混合巅峰池（142人，结构与相克定胜负）。
 * 2. 强弱木桶兼顾：组织串联、篮下护框、自主创造追求顶配上限（Strong-Link）；外线空间、外线防守、
 *    进攻效率严防短板被点名（Weak-Link）；控制高持球负荷核心数量（1–2 大核 + 顶级低负荷 3D/护框拼图）。
 * 3. 双位置弹性与稀缺卡位：优先识别双位置摇摆人带来的多套零错位排阵空间；结合未来对手偷人与二轮禁人风险，
 *    动态评估位置稀缺性（VORP）与争抢紧迫度。
 *
 * 【二、位置匹配算法】
 * - 5 人首发严格按「最小化最大跨位距离 maxDist -> 最小化总错位距离 totalDist -> 优先主位置 pos5 ->
 *   最大化五位置专精契合度」求精确全局最优（零错位路径仅约 10–30 次位运算，极端情况回退全 120 排列）。
 * - 1–4 人残阵通过 5-bit 位置状态集合计算所有最优空位掩码，精确识别「必补锁定位置」与双位置弹性。
 *
 * 【三、Pick 评分与前瞻搜索模型】
 * - 四维统一连续平滑评估：30% 个人战力与五位专精 + 30% 七维强弱木桶攻防 + 25% 连续化学反应
 *   （主控峰值、平滑射手数、双无三分中锋拥堵、护框篮板与平均身高、高负荷球权递减）+ 15% 五轴非线性相克。
 * - 早中期选人：融合「对手消耗与二轮禁人折扣后的最优 5 人补齐推演」与「完整蛇形/BP 推演至 5v5 的对局模拟」。
 * - 双连选窗口（普通 1-2/3-4/5-6/7-8、BP 5-6/7-8/17-18）：对候选对 (A, B) 执行联合最优组合搜索。
 * - 残局阶段（普通 7–9 手、BP 16–19 手）：基于预计算 5 人阵容表执行精确多步 Minimax 博弈求解。
 *
 * 【四、两阶段 Ban 博弈逻辑】
 * - 一轮禁（0–3 手）：对头部高价值候选构建 9-bit 状态记忆化 Alpha-Beta 极小极大搜索，区分先手（保王牌、
 *   切对手 5–6 双连选断层）与后手（拆独一档超巨与稀缺核心），并融合对稳健/贪心对手的鲁棒权重。
 * - 二轮禁（10–15 手）：预计算双方 3+2 全部优质 5 人补齐方案，直接模拟 16–19 手二轮选均衡结果；
 *   13–15 手执行精确多步 Minimax，10–12 手融合均衡收益、多禁断崖卡喉（Chokepoint Cliff）与零误伤保护。
 */

const POS_LIST = ['PG', 'SG', 'SF', 'PF', 'C'];
const POS_INDEX = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4 };
const POS_CN = ['控卫', '分卫', '小前', '大前', '中锋'];
const DEFAULT_HEIGHT = [190, 196, 201, 206, 212];

const SNAKE_10 = [
  { side: 'blue', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'blue', kind: 'pick' },
  { side: 'blue', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'blue', kind: 'pick' },
  { side: 'blue', kind: 'pick' },
  { side: 'red', kind: 'pick' },
];

const BP_20 = [
  { side: 'blue', kind: 'ban' },
  { side: 'red', kind: 'ban' },
  { side: 'blue', kind: 'ban' },
  { side: 'red', kind: 'ban' },
  { side: 'blue', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'blue', kind: 'pick' },
  { side: 'blue', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'blue', kind: 'ban' },
  { side: 'red', kind: 'ban' },
  { side: 'red', kind: 'ban' },
  { side: 'blue', kind: 'ban' },
  { side: 'blue', kind: 'ban' },
  { side: 'red', kind: 'ban' },
  { side: 'blue', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'red', kind: 'pick' },
  { side: 'blue', kind: 'pick' },
];

// Precompute all 120 permutations of [0, 1, 2, 3, 4] once at module load
const PERMS_5 = (function buildPerms5() {
  const out = [];
  const cur = [0, 0, 0, 0, 0];
  const used = [false, false, false, false, false];
  function dfs(depth) {
    if (depth === 5) {
      out.push([cur[0], cur[1], cur[2], cur[3], cur[4]]);
      return;
    }
    for (let i = 0; i < 5; i++) {
      if (!used[i]) {
        used[i] = true;
        cur[depth] = i;
        dfs(depth + 1);
        used[i] = false;
      }
    }
  }
  dfs(0);
  return out;
})();

// ---------- Pure Math & Deterministic Hashing ----------

function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

function num(v, fallback) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function sigmoid(x) {
  if (x >= 18) return 1;
  if (x <= -18) return 0;
  return 1 / (1 + Math.exp(-x));
}

function softplus(x) {
  if (x > 20) return x;
  if (x < -20) return 0;
  return Math.log(1 + Math.exp(x));
}

function smoothStep(edge0, edge1, x) {
  if (edge0 === edge1) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function tanhApprox(x) {
  if (x >= 10) return 1;
  if (x <= -10) return -1;
  const e2 = Math.exp(2 * x);
  return (e2 - 1) / (e2 + 1);
}

function hash32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function tieJitter(stateKey, id) {
  return (hash32(stateKey + ':' + id) / 4294967295) * 1e-4;
}

function sortDesc5(a, b, c, d, e) {
  const arr = [a, b, c, d, e];
  for (let i = 1; i < 5; i++) {
    const v = arr[i];
    let j = i - 1;
    while (j >= 0 && arr[j] < v) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = v;
  }
  return arr;
}

// ---------- Player Normalization & Pool Calibration ----------

function inferPos5(p) {
  const raw1 = p && p.profile && p.profile.pos5;
  if (raw1 && POS_INDEX[raw1] !== undefined) return POS_INDEX[raw1];
  const r2k1 = p && p.ratings2k && p.ratings2k.pos1;
  if (r2k1 && POS_INDEX[r2k1] !== undefined) return POS_INDEX[r2k1];
  const h = num(p && p.heightCm, 200);
  const coarse = p && p.position;
  if (coarse === 'C') return 4;
  if (coarse === 'F') return h >= 205 ? 3 : 2;
  if (coarse === 'G') return h >= 195 ? 1 : 0;
  if (h >= 209) return 4;
  if (h >= 204) return 3;
  if (h >= 199) return 2;
  if (h >= 194) return 1;
  return 0;
}

function inferPos2(p, pos5Idx) {
  const raw2 = p && p.profile && p.profile.pos2;
  if (raw2 && POS_INDEX[raw2] !== undefined && POS_INDEX[raw2] !== pos5Idx) {
    return POS_INDEX[raw2];
  }
  const r2k2 = p && p.ratings2k && p.ratings2k.pos2;
  if (r2k2 && POS_INDEX[r2k2] !== undefined && POS_INDEX[r2k2] !== pos5Idx) {
    return POS_INDEX[r2k2];
  }
  return -1;
}

function normalizePlayer(p, isMixed) {
  const pos5 = inferPos5(p);
  const pos2 = inferPos2(p, pos5);
  const heightCm = num(p && p.heightCm, DEFAULT_HEIGHT[pos5]);
  const ovr = clamp(num(p && p.profile && p.profile.ovr, num(p && p.ovr, 76)), 55, 99);
  const pts = num(p && p.pts, 12);
  const rebStat = num(p && p.reb, 4.5);
  const ast = num(p && p.ast, 3);
  const stl = num(p && p.stl, 0.9);
  const blk = num(p && p.blk, 0.5);
  const rawTs = num(p && p.ts, 0.56);
  const ts = rawTs > 2 ? rawTs / 100 : rawTs;

  const p36 = (p && p.per36) || null;
  const load = (p36 && typeof p36.load === 'number' && Number.isFinite(p36.load))
    ? p36.load
    : clamp(3.91 + 0.7722 * pts + 0.1468 * ast, 14, 36);

  const highLoadCutoff = num(
    p && p.profile && p.profile.highLoadCutoff,
    isMixed ? 27.5 : 24.5
  );

  const r = (p && p.profile && p.profile.ratings) || {};
  const cr = clamp(num(r.creation, 46 + 1.5 * pts + 0.8 * ast + (ovr - 80) * 0.4), 30, 99);
  const out = clamp(num(r.outside, 52 + 4.0 * num(p36 && p36.tpa, 3.0) + (ts - 0.55) * 40), 30, 99);
  const pm = clamp(num(r.playmaking, 42 + 4.8 * ast + (pos5 === 0 ? 8 : 0)), 30, 99);
  const eff = clamp(num(r.efficiency, 52 + (ts - 0.53) * 180 + (ovr - 78) * 0.35), 35, 99);
  const idf = clamp(num(r.interiorDef, 42 + 12 * num(p36 && p36.blk, blk) + (heightCm - 196) * 0.8), 30, 99);
  const pdf = clamp(num(r.perimeterDef, 50 + 13 * num(p36 && p36.stl, stl) + (pos5 <= 2 ? 7 : -4)), 30, 99);
  const reb = clamp(num(r.rebounding, 38 + 3.6 * num(p36 && p36.reb, rebStat) + (heightCm - 198) * 0.45), 30, 99);

  const tr = (p && p.profile && p.profile.traits) || {};
  const isBig = pos5 >= 3 || pos2 >= 3 || heightCm >= 204;
  const isCenter = pos5 === 4;
  const isHighLoad = typeof tr.isHighLoad === 'boolean' ? tr.isHighLoad : load >= highLoadCutoff;
  const isCreator = typeof tr.isCreator === 'boolean' ? tr.isCreator : pm >= 78;
  const isShooter = typeof tr.isShooter === 'boolean' ? tr.isShooter : out >= 80;
  const isRimAnchor = typeof tr.isRimAnchor === 'boolean' ? tr.isRimAnchor : (isBig && idf >= 78);
  const isRebounder = typeof tr.isRebounder === 'boolean' ? tr.isRebounder : reb >= 78;
  const isNonSpacingCenter = typeof tr.isNonSpacingCenter === 'boolean'
    ? tr.isNonSpacingCenter
    : (isCenter && !isShooter && out < 72);

  // Positional specialization scores for PG, SG, SF, PF, C
  const slotSpec = [
    0.34 * pm + 0.24 * cr + 0.18 * out + 0.12 * eff + 0.12 * pdf,
    0.26 * cr + 0.26 * out + 0.20 * eff + 0.18 * pdf + 0.10 * pm,
    0.24 * pdf + 0.18 * reb + 0.18 * cr + 0.18 * out + 0.12 * eff + 0.10 * idf,
    0.24 * reb + 0.24 * idf + 0.18 * eff + 0.14 * out + 0.10 * pdf + 0.10 * cr,
    0.32 * idf + 0.30 * reb + 0.20 * eff + 0.08 * out + 0.06 * cr + 0.04 * pm,
  ];

  // Cross-position distance and mismatch cost per slot
  const slotDist = [0, 0, 0, 0, 0];
  const slotSkill = [0, 0, 0, 0, 0];
  for (let s = 0; s < 5; s++) {
    const d1 = Math.abs(s - pos5);
    const d2 = pos2 >= 0 ? Math.abs(s - pos2) : 9;
    const d = d1 < d2 ? d1 : d2;
    slotDist[s] = d;
    let pen = 0;
    if (d === 1) {
      const hDiff = Math.abs(heightCm - DEFAULT_HEIGHT[s]);
      pen = 5.2 + clamp((hDiff - 4) * 0.18, -0.8, 1.8);
    } else if (d === 2) {
      pen = 16.0;
    } else if (d >= 3) {
      pen = 28.0;
    }
    slotSkill[s] = 0.60 * ovr + 0.40 * slotSpec[s] - pen;
  }

  // Smooth continuous trait degrees (no brittle step-function arbitrage)
  const shootDeg = sigmoid((out - 77.5) / 4.2);
  const hlDeg = sigmoid((load - highLoadCutoff) / 1.8);
  const nonSpaceBigDeg = isCenter
    ? smoothStep(76, 64, out)
    : (pos5 === 3 || pos2 === 4)
      ? 0.72 * smoothStep(74, 62, out)
      : 0.22 * smoothStep(70, 58, out);
  const nonSpaceCDeg = isCenter ? smoothStep(75, 65, out) : 0;
  const effIdf = idf + clamp((heightCm - 200) * 0.25, -3.5, 3.5);

  const bestNaturalSkill = pos2 >= 0
    ? Math.max(slotSkill[pos5], slotSkill[pos2])
    : slotSkill[pos5];

  // Standalone basketball impact (prior to team context)
  const twoWayBalance =
    0.16 * cr + 0.16 * out + 0.15 * idf + 0.14 * pdf + 0.15 * pm + 0.12 * reb + 0.12 * eff;
  const lowLoadBonus = Math.max(0, (highLoadCutoff - load)) * 0.05;
  const dualBonus = pos2 >= 0 ? 0.45 : 0;
  const baseValue = 0.62 * ovr + 0.24 * bestNaturalSkill + 0.14 * twoWayBalance + lowLoadBonus + dualBonus;

  return {
    id: p.id,
    name: p.name || String(p.id),
    pos5,
    pos2,
    isDual: pos2 >= 0,
    posMask: (1 << pos5) | (pos2 >= 0 ? (1 << pos2) : 0),
    heightCm,
    ovr,
    load,
    highLoadCutoff,
    cr,
    out,
    pm,
    eff,
    idf,
    effIdf,
    pdf,
    reb,
    isBig,
    isCenter,
    isHighLoad,
    isCreator,
    isShooter,
    isRimAnchor,
    isRebounder,
    isNonSpacingCenter,
    shootDeg,
    hlDeg,
    nonSpaceBigDeg,
    nonSpaceCDeg,
    slotSpec,
    slotDist,
    slotSkill,
    bestNaturalSkill,
    baseValue,
  };
}

function buildPoolContext(pool, mode) {
  const isMixed = Boolean((pool && pool.isMixed) || mode === 'mixed');
  const rawPlayers = (pool && pool.players) || [];
  const normPlayers = new Array(rawPlayers.length);
  const byId = new Map();

  for (let i = 0; i < rawPlayers.length; i++) {
    const np = normalizePlayer(rawPlayers[i], isMixed);
    normPlayers[i] = np;
    byId.set(np.id, np);
  }

  // Calibrate pool baselines from top tier of the active pool
  const sortedByOvr = normPlayers.slice().sort((a, b) => b.ovr - a.ovr || b.baseValue - a.baseValue);
  const topN = Math.min(28, sortedByOvr.length);
  let sumOff = 0;
  let sumReb = 0;
  for (let i = 0; i < topN; i++) {
    const x = sortedByOvr[i];
    sumOff += 0.35 * x.cr + 0.35 * x.out + 0.30 * x.eff;
    sumReb += x.reb;
  }
  const poolOff = topN > 0 ? sumOff / topN : (isMixed ? 89 : 84);
  const poolReb = topN > 0 ? sumReb / topN : (isMixed ? 82 : 76);

  const bigs = sortedByOvr.filter((x) => x.isBig).slice(0, 14);
  const poolRim = bigs.length > 0
    ? bigs.reduce((acc, x) => acc + x.effIdf, 0) / bigs.length
    : (isMixed ? 88 : 82);

  const perims = sortedByOvr.filter((x) => x.pos5 <= 2).slice(0, 18);
  const poolPerim = perims.length > 0
    ? perims.reduce((acc, x) => acc + x.pdf, 0) / perims.length
    : (isMixed ? 86 : 80);

  const pgs = sortedByOvr.filter((x) => x.pos5 === 0 || x.pos2 === 0).slice(0, 10);
  const poolTopPM = pgs.length > 0
    ? pgs.reduce((acc, x) => acc + x.pm, 0) / pgs.length
    : (isMixed ? 91 : 86);

  const highLoadCutoff = normPlayers.length > 0
    ? normPlayers[0].highLoadCutoff
    : (isMixed ? 27.5 : 24.5);

  const stats = {
    isMixed,
    highLoadCutoff,
    idealTotalLoad: isMixed ? 131.0 : 120.0,
    maxHealthyTotalLoad: isMixed ? 139.0 : 128.0,
    minHealthyTotalLoad: isMixed ? 105.0 : 90.0,
    baseOff: 0.55 * poolOff + 0.45 * (isMixed ? 89 : 83),
    baseRim: 0.55 * poolRim + 0.45 * (isMixed ? 88 : 82),
    basePerim: 0.55 * poolPerim + 0.45 * (isMixed ? 85 : 80),
    baseDef: 0.5 * (0.55 * (poolRim + poolPerim) * 0.5 + 0.45 * (isMixed ? 86.5 : 81)) * 2,
    baseReb: 0.55 * poolReb + 0.45 * (isMixed ? 82 : 76),
    baseTopPM: 0.55 * poolTopPM + 0.45 * (isMixed ? 90 : 85),
  };
  stats.baseDef = 0.5 * (stats.baseRim + stats.basePerim);

  const dummyPlayer = normalizePlayer({
    id: -999,
    name: 'Replacement',
    heightCm: 201,
    ovr: isMixed ? 84 : 76,
    pts: 12,
    reb: 5,
    ast: 3,
    stl: 1,
    blk: 0.6,
    ts: 0.56,
    per36: { load: isMixed ? 21 : 18 },
    profile: {
      pos5: 'SF',
      pos2: 'PF',
      ovr: isMixed ? 84 : 76,
      ratings: {
        creation: isMixed ? 78 : 72,
        outside: isMixed ? 78 : 74,
        playmaking: isMixed ? 76 : 70,
        efficiency: isMixed ? 80 : 75,
        interiorDef: isMixed ? 78 : 72,
        perimeterDef: isMixed ? 78 : 74,
        rebounding: isMixed ? 78 : 72,
      },
      highLoadCutoff,
    },
  }, isMixed);

  return {
    players: normPlayers,
    byId,
    isMixed,
    highLoadCutoff,
    stats,
    dummyPlayer,
  };
}

// ---------- Exact Positional Lineup Assignment ----------

function assignLineup5(players) {
  // Fast path 1: try exact zero-mismatch assignments (only pos5 / pos2)
  let bestMaxDist = 99;
  let bestTotalDist = 999;
  let bestPos2Count = 99;
  let bestSkillSum = -1e9;
  let bestAssign = null;

  const curSlots = [null, null, null, null, null];

  function dfsZero(idx, usedMask, pos2Count, skillSum) {
    if (idx === 5) {
      if (
        bestMaxDist > 0 ||
        pos2Count < bestPos2Count ||
        (pos2Count === bestPos2Count && skillSum > bestSkillSum)
      ) {
        bestMaxDist = 0;
        bestTotalDist = 0;
        bestPos2Count = pos2Count;
        bestSkillSum = skillSum;
        bestAssign = [curSlots[0], curSlots[1], curSlots[2], curSlots[3], curSlots[4]];
      }
      return;
    }
    const p = players[idx];
    const s1 = p.pos5;
    if ((usedMask & (1 << s1)) === 0) {
      curSlots[s1] = p;
      dfsZero(idx + 1, usedMask | (1 << s1), pos2Count, skillSum + p.slotSkill[s1]);
    }
    const s2 = p.pos2;
    if (s2 >= 0 && (usedMask & (1 << s2)) === 0) {
      curSlots[s2] = p;
      dfsZero(idx + 1, usedMask | (1 << s2), pos2Count + 1, skillSum + p.slotSkill[s2]);
    }
  }

  dfsZero(0, 0, 0, 0);

  if (bestAssign !== null) {
    return {
      maxDist: 0,
      totalDist: 0,
      pos2Count: bestPos2Count,
      skillSum: bestSkillSum,
      assign: bestAssign,
    };
  }

  // Fallback: exact global optimum over all 120 permutations
  for (let i = 0; i < 120; i++) {
    const perm = PERMS_5[i];
    let md = 0;
    let td = 0;
    let p2c = 0;
    let sk = 0;
    for (let s = 0; s < 5; s++) {
      const p = players[perm[s]];
      const d = p.slotDist[s];
      if (d > md) md = d;
      td += d;
      if (d === 0 && s !== p.pos5) p2c++;
      sk += p.slotSkill[s];
    }
    if (
      md < bestMaxDist ||
      (md === bestMaxDist && td < bestTotalDist) ||
      (md === bestMaxDist && td === bestTotalDist && p2c < bestPos2Count) ||
      (md === bestMaxDist && td === bestTotalDist && p2c === bestPos2Count && sk > bestSkillSum)
    ) {
      bestMaxDist = md;
      bestTotalDist = td;
      bestPos2Count = p2c;
      bestSkillSum = sk;
      bestAssign = [
        players[perm[0]],
        players[perm[1]],
        players[perm[2]],
        players[perm[3]],
        players[perm[4]],
      ];
    }
  }

  return {
    maxDist: bestMaxDist,
    totalDist: bestTotalDist,
    pos2Count: bestPos2Count,
    skillSum: bestSkillSum,
    assign: bestAssign,
  };
}

function analyzePartialPositions(roster) {
  const k = roster.length;
  if (k === 0) {
    return {
      minMaxDist: 0,
      minTotalDist: 0,
      openMasks: [31],
      zeroMaskCount: 1,
      needFreq: [1, 1, 1, 1, 1],
      lockedSlots: [true, true, true, true, true],
      canFitZero: true,
    };
  }
  if (k >= 5) {
    const res = assignLineup5(roster.slice(0, 5));
    return {
      minMaxDist: res.maxDist,
      minTotalDist: res.totalDist,
      openMasks: [0],
      zeroMaskCount: res.maxDist === 0 ? 1 : 0,
      needFreq: [0, 0, 0, 0, 0],
      lockedSlots: [false, false, false, false, false],
      canFitZero: res.maxDist === 0,
    };
  }

  // Exact enumeration over all slot assignments for k <= 4 players
  let minMD = 99;
  let minTD = 999;
  const maskBest = new Map(); // usedMask -> { md, td }

  function dfs(idx, usedMask, md, td) {
    if (md > minMD || (md === minMD && td > minTD + 1)) return;
    if (idx === k) {
      if (md < minMD || (md === minMD && td < minTD)) {
        minMD = md;
        minTD = td;
      }
      const prev = maskBest.get(usedMask);
      if (!prev || md < prev.md || (md === prev.md && td < prev.td)) {
        maskBest.set(usedMask, { md, td });
      }
      return;
    }
    const p = roster[idx];
    // Try zero-dist slots first for faster pruning
    for (let s = 0; s < 5; s++) {
      if ((usedMask & (1 << s)) !== 0) continue;
      if (p.slotDist[s] === 0) {
        dfs(idx + 1, usedMask | (1 << s), md, td);
      }
    }
    if (minMD > 0) {
      for (let s = 0; s < 5; s++) {
        if ((usedMask & (1 << s)) !== 0) continue;
        const d = p.slotDist[s];
        if (d > 0) {
          dfs(idx + 1, usedMask | (1 << s), d > md ? d : md, td + d);
        }
      }
    }
  }

  dfs(0, 0, 0, 0);

  const openMasks = [];
  for (const [usedMask, val] of maskBest.entries()) {
    if (val.md === minMD && val.td === minTD) {
      openMasks.push(31 ^ usedMask);
    }
  }

  const needCounts = [0, 0, 0, 0, 0];
  for (let i = 0; i < openMasks.length; i++) {
    const om = openMasks[i];
    for (let s = 0; s < 5; s++) {
      if ((om & (1 << s)) !== 0) needCounts[s]++;
    }
  }

  const denom = Math.max(1, openMasks.length);
  const needFreq = [0, 0, 0, 0, 0];
  const lockedSlots = [false, false, false, false, false];
  for (let s = 0; s < 5; s++) {
    needFreq[s] = needCounts[s] / denom;
    lockedSlots[s] = needCounts[s] === openMasks.length && openMasks.length > 0;
  }

  return {
    minMaxDist: minMD,
    minTotalDist: minTD,
    openMasks,
    zeroMaskCount: minMD === 0 ? openMasks.length : 0,
    needFreq,
    lockedSlots,
    canFitZero: minMD === 0,
  };
}

// ---------- 4-Dimension Team Evaluation Engine ----------

function evaluateTeam5(players, pctx) {
  const stats = pctx.stats;
  let team5 = players;
  if (!team5 || team5.length < 5) {
    team5 = (players || []).slice();
    while (team5.length < 5) team5.push(pctx.dummyPlayer);
  }
  const line = assignLineup5(team5);
  const a = line.assign;

  // Dimension 1 (30%): Individual Talent & 5-Position Specialized Fit
  const dim1 = line.skillSum * 0.2;

  // Dimension 2 (30%): Team 7-Dimensional Offense & Defense (Strong-Link vs Weak-Link)
  const crS = sortDesc5(a[0].cr, a[1].cr, a[2].cr, a[3].cr, a[4].cr);
  const outS = sortDesc5(a[0].out, a[1].out, a[2].out, a[3].out, a[4].out);
  const idfS = sortDesc5(a[0].effIdf, a[1].effIdf, a[2].effIdf, a[3].effIdf, a[4].effIdf);
  const pdfS = sortDesc5(a[0].pdf, a[1].pdf, a[2].pdf, a[3].pdf, a[4].pdf);
  const pmS = sortDesc5(a[0].pm, a[1].pm, a[2].pm, a[3].pm, a[4].pm);
  const rebS = sortDesc5(a[0].reb, a[1].reb, a[2].reb, a[3].reb, a[4].reb);
  const effS = sortDesc5(a[0].eff, a[1].eff, a[2].eff, a[3].eff, a[4].eff);

  const T_cr = 0.38 * crS[0] + 0.26 * crS[1] + 0.16 * crS[2] + 0.12 * crS[3] + 0.08 * crS[4];
  const T_out = 0.15 * outS[0] + 0.18 * outS[1] + 0.23 * outS[2] + 0.25 * outS[3] + 0.19 * outS[4];
  const T_idf = 0.48 * idfS[0] + 0.28 * idfS[1] + 0.11 * idfS[2] + 0.07 * idfS[3] + 0.06 * idfS[4];
  const T_pdf = 0.15 * pdfS[0] + 0.18 * pdfS[1] + 0.20 * pdfS[2] + 0.23 * pdfS[3] + 0.24 * pdfS[4];
  const T_pm = 0.46 * pmS[0] + 0.24 * pmS[1] + 0.13 * pmS[2] + 0.10 * pmS[3] + 0.07 * pmS[4];
  const T_reb = 0.34 * rebS[0] + 0.26 * rebS[1] + 0.17 * rebS[2] + 0.13 * rebS[3] + 0.10 * rebS[4];
  const T_eff = 0.16 * effS[0] + 0.18 * effS[1] + 0.20 * effS[2] + 0.22 * effS[3] + 0.24 * effS[4];

  const minTeamDim = Math.min(T_cr, T_out, T_idf, T_pdf, T_pm, T_reb, T_eff);
  const holePen = 0.16 * softplus((77 - minTeamDim) / 2.5) * 2.5;

  const dim2 =
    0.155 * T_cr +
    0.155 * T_out +
    0.150 * T_idf +
    0.145 * T_pdf +
    0.145 * T_pm +
    0.125 * T_reb +
    0.125 * T_eff -
    holePen;

  // Dimension 3 (25%): Continuous Lineup Chemistry & Structural Complementarity
  let chem = 86.0;

  // 3a. Positional fit integrity
  if (line.maxDist === 0) {
    chem += 2.5;
  } else if (line.maxDist === 1) {
    chem -= 5.8 + 3.0 * Math.max(0, line.totalDist - 1);
  } else if (line.maxDist === 2) {
    chem -= 16.5 + 4.0 * Math.max(0, line.totalDist - 2);
  } else {
    chem -= 28.0 + 5.0 * Math.max(0, line.totalDist - 3);
  }

  // 3b. Primary playmaker peak (cannot be faked by 5 average passers)
  const top1PM = pmS[0];
  const top2PM = pmS[1];
  const pgPM = a[0].pm;
  const effLeadPM = 0.65 * top1PM + 0.35 * Math.max(top1PM * 0.92, pgPM);
  chem += 5.4 * tanhApprox((effLeadPM - 82) / 10);
  chem -= 1.15 * softplus((80 - effLeadPM) / 2.5) * 2.5;
  chem += 1.7 * smoothStep(72, 88, top2PM);

  // 3c. Outside spacing & non-spacing center congestion
  const effShooters = a[0].shootDeg + a[1].shootDeg + a[2].shootDeg + a[3].shootDeg + a[4].shootDeg;
  chem += 4.2 * tanhApprox((effShooters - 3.1) / 1.35);
  chem -= 3.8 * softplus((2.7 - effShooters) / 0.5) * 0.5;

  const clogSum =
    a[0].nonSpaceBigDeg + a[1].nonSpaceBigDeg + a[2].nonSpaceBigDeg +
    a[3].nonSpaceBigDeg + a[4].nonSpaceBigDeg;
  const nonSpaceC =
    a[0].nonSpaceCDeg + a[1].nonSpaceCDeg + a[2].nonSpaceCDeg +
    a[3].nonSpaceCDeg + a[4].nonSpaceCDeg;
  chem -= 9.5 * softplus((clogSum - 1.08) / 0.25) * 0.25;
  chem -= 6.2 * softplus((nonSpaceC - 1.04) / 0.22) * 0.22;

  // 3d. Big-man rim protection, rebounding floor & team average height
  let bigRim1 = 50;
  let bigRim2 = 50;
  let sumH = 0;
  let hlCount = 0;
  let totalLoad = 0;
  let load1 = 0;
  let load2 = 0;
  let load3 = 0;
  for (let i = 0; i < 5; i++) {
    const p = a[i];
    sumH += p.heightCm;
    hlCount += p.hlDeg;
    totalLoad += p.load;
    if (p.load > load1) {
      load3 = load2;
      load2 = load1;
      load1 = p.load;
    } else if (p.load > load2) {
      load3 = load2;
      load2 = p.load;
    } else if (p.load > load3) {
      load3 = p.load;
    }
    const rimVal = p.isBig ? p.effIdf : p.effIdf - 8.5;
    if (rimVal > bigRim1) {
      bigRim2 = bigRim1;
      bigRim1 = rimVal;
    } else if (rimVal > bigRim2) {
      bigRim2 = rimVal;
    }
  }
  const avgH = sumH * 0.2;

  chem += 3.2 * tanhApprox((bigRim1 - 80) / 9);
  chem -= 0.85 * softplus((78 - bigRim1) / 3.0) * 3.0;
  chem += 1.2 * smoothStep(72, 86, bigRim2);

  const top2RebAvg = 0.55 * rebS[0] + 0.45 * rebS[1];
  chem += 2.2 * tanhApprox((top2RebAvg - 80) / 10);
  chem -= 0.65 * softplus((76 - top2RebAvg) / 3.0) * 3.0;

  chem -= 1.35 * softplus((198.5 - avgH) / 1.5) * 1.5;
  chem += 1.2 * smoothStep(198, 203.5, avgH);
  if (avgH > 209 && T_pdf < 83) {
    chem -= 0.45 * softplus((avgH - 209) / 2.0) * 2.0;
  }

  // 3e. Ball-dominance / usage load synergy (smooth diminishing returns past 3+ high-load stars)
  chem -= 2.4 * softplus((hlCount - 2.65) / 0.35) * 0.35;
  chem -= 3.6 * softplus((hlCount - 3.25) / 0.30) * 0.30;
  chem -= 0.24 * softplus((totalLoad - stats.maxHealthyTotalLoad) / 2.8) * 2.8;
  chem -= 0.20 * softplus((load3 - (stats.highLoadCutoff + 2.5)) / 1.5) * 1.5;
  chem -= 0.25 * softplus((stats.minHealthyTotalLoad - totalLoad) / 3.0) * 3.0;
  const hlDelta = (hlCount - 2.0) / 1.15;
  chem += 1.4 * Math.exp(-hlDelta * hlDelta);

  // Smooth ceiling compression above 97 to keep scale consistent
  const dim3 = chem > 97 ? 97 + 4 * tanhApprox((chem - 97) / 6) : chem;

  const intrinsic = 0.30 * dim1 + 0.30 * dim2 + 0.25 * dim3;

  return {
    dim1,
    dim2,
    dim3,
    intrinsic,
    assign: a,
    maxDist: line.maxDist,
    totalDist: line.totalDist,
    T_cr,
    T_out,
    T_idf,
    T_pdf,
    T_pm,
    T_reb,
    T_eff,
    top1PM,
    effLeadPM,
    effShooters,
    avgH,
    top2PerimAvg: 0.55 * pdfS[0] + 0.45 * pdfS[1],
    hlCount,
    totalLoad,
    nonSpaceC,
    bigRim1,
  };
}

// Dimension 4 (15%): Nonlinear 5-Axis Head-to-Head Matchup Counters
function oneWayExploit(X, Y, stats) {
  // 1. Finishing / Drive pressure vs weak interior rim protection
  const driveX = 0.55 * X.T_cr + 0.45 * X.T_eff;
  const weakRimY = softplus((stats.baseRim - Y.T_idf) / 3.5) * 3.5;
  const c1 = (0.30 + 0.70 * smoothStep(stats.baseOff - 6, stats.baseOff + 6, driveX)) * weakRimY;

  // 2. 3PT spacing vs weak perimeter defense
  const spaceX = 0.65 * X.T_out + 0.35 * (65 + 7 * X.effShooters);
  const weakPerimY = softplus((stats.basePerim - Y.T_pdf) / 3.5) * 3.5;
  const c2 = (0.30 + 0.70 * smoothStep(stats.baseOff - 6, stats.baseOff + 6, spaceX)) * weakPerimY;

  // 3. Playmaking vs weak overall defense
  const pmX = 0.60 * X.T_pm + 0.40 * X.top1PM;
  const oppDef = 0.5 * (Y.T_idf + Y.T_pdf);
  const weakDefY = softplus((stats.baseDef - oppDef) / 3.5) * 3.5;
  const c3 = (0.30 + 0.70 * smoothStep(stats.baseOff - 6, stats.baseOff + 6, pmX)) * weakDefY;

  // 4. Rebounding & size vs weak glass
  const rebX = X.T_reb + clamp((X.avgH - 201) * 0.45, -3, 3);
  const rebY = Y.T_reb + clamp((Y.avgH - 201) * 0.45, -3, 3);
  const weakRebY = softplus((stats.baseReb - rebY) / 3.5) * 3.5;
  const c4 =
    (0.35 + 0.65 * smoothStep(stats.baseReb - 6, stats.baseReb + 6, rebX)) * weakRebY +
    0.28 * softplus((rebX - rebY - 1.5) / 2.5) * 2.5;

  // 5. Point-of-attack perimeter pressure vs weak primary playmaker
  const poaX = 0.55 * X.top2PerimAvg + 0.45 * X.T_pdf;
  const weakBallY = softplus((stats.baseTopPM - Y.effLeadPM) / 3.5) * 3.5;
  const c5 = (0.30 + 0.70 * smoothStep(stats.basePerim - 5, stats.basePerim + 6, poaX)) * weakBallY;

  return 0.24 * c1 + 0.24 * c2 + 0.18 * c3 + 0.18 * c4 + 0.16 * c5;
}

function dim4Diff(teamA, teamB, stats) {
  return 2.6 * (oneWayExploit(teamA, teamB, stats) - oneWayExploit(teamB, teamA, stats));
}

function compareTeams5(teamA, teamB, stats) {
  return (teamA.intrinsic - teamB.intrinsic) + 0.15 * dim4Diff(teamA, teamB, stats);
}

// ---------- Market Scarcity (VORP) & Smart Candidate Selection ----------

function computeSlotMarket(availNorms) {
  const bySlot = [[], [], [], [], []];
  for (let i = 0; i < availNorms.length; i++) {
    const p = availNorms[i];
    bySlot[p.pos5].push(p);
    if (p.pos2 >= 0) bySlot[p.pos2].push(p);
  }
  const slotCliffs = [0, 0, 0, 0, 0];
  const slotDepth = [0, 0, 0, 0, 0];
  for (let s = 0; s < 5; s++) {
    bySlot[s].sort((a, b) => (0.55 * b.slotSkill[s] + 0.45 * b.baseValue) - (0.55 * a.slotSkill[s] + 0.45 * a.baseValue));
    const arr = bySlot[s];
    const v0 = arr.length > 0 ? arr[0].slotSkill[s] : 65;
    const v2 = arr.length > 2 ? arr[2].slotSkill[s] : (arr.length > 0 ? arr[arr.length - 1].slotSkill[s] : 60);
    const v4 = arr.length > 4 ? arr[4].slotSkill[s] : v2 - 3;
    slotCliffs[s] = Math.max(0, v0 - v2) * 0.65 + Math.max(0, v0 - v4) * 0.35;
    slotDepth[s] = v2;
  }
  return { bySlot, slotCliffs, slotDepth };
}

function summarizePartialNeeds(roster, pctx) {
  let maxPM = 0;
  let maxBigRim = 0;
  let shooters = 0;
  let nonSpaceC = 0;
  let hlSum = 0;
  let sumH = 0;
  for (let i = 0; i < roster.length; i++) {
    const p = roster[i];
    if (p.pm > maxPM) maxPM = p.pm;
    if (p.isBig && p.effIdf > maxBigRim) maxBigRim = p.effIdf;
    shooters += p.shootDeg;
    nonSpaceC += p.nonSpaceCDeg;
    hlSum += p.hlDeg;
    sumH += p.heightCm;
  }
  const slotsLeft = Math.max(1, 5 - roster.length);
  return {
    needsPM: maxPM < 83 ? (85 - maxPM) / 14 : 0,
    needsRim: maxBigRim < 82 ? (84 - maxBigRim) / 14 : 0,
    needsShooting: clamp((3.4 - shooters) / slotsLeft, 0, 1.3),
    hasNonSpaceC: nonSpaceC >= 0.75,
    hlOverloadRisk: clamp((hlSum - 1.95) / 1.3, 0, 1.8),
    lowHeightRisk: roster.length > 0 ? clamp((199.5 - sumH / roster.length) / 6, 0, 1.5) : 0,
    maxPM,
    maxBigRim,
    shooters,
    hlSum,
    cutoff: pctx.highLoadCutoff,
  };
}

function quickCandidateScore(roster, posInfo, needs, cand, market, oppPosInfo, bpPhase1) {
  // Check best open slot fit for cand
  let bestSlotScore = -1e9;
  let bestSlot = cand.pos5;
  let fitsOpenZero = false;
  let hitsLocked = false;
  let oppContested = 0;

  for (let s = 0; s < 5; s++) {
    if (posInfo.needFreq[s] <= 0) continue;
    const d = cand.slotDist[s];
    const fitBonus = d === 0 ? 0 : (d === 1 ? -6.5 : -18.0);
    const sc = cand.slotSkill[s] + fitBonus + 0.55 * posInfo.needFreq[s] * market.slotCliffs[s];
    if (sc > bestSlotScore) {
      bestSlotScore = sc;
      bestSlot = s;
    }
    if (d === 0) {
      fitsOpenZero = true;
      if (posInfo.lockedSlots[s]) hitsLocked = true;
      if (oppPosInfo && oppPosInfo.needFreq[s] > 0.35) {
        const cont = oppPosInfo.needFreq[s] * market.slotCliffs[s];
        if (cont > oppContested) oppContested = cont;
      }
    }
  }

  let score = 0.45 * cand.baseValue + 0.55 * bestSlotScore;

  // Strict penalty if cand breaks zero-mismatch capability when roster could still stay clean
  if (posInfo.canFitZero && !fitsOpenZero) {
    score -= 14.0;
  } else if (fitsOpenZero) {
    // Verify cand actually preserves a zero-mismatch assignment (handles subtle 2-slot locks)
    const testRoster = roster.concat(cand);
    const nextPos = analyzePartialPositions(testRoster);
    if (nextPos.minMaxDist > posInfo.minMaxDist) {
      score -= 13.5;
    } else if (nextPos.zeroMaskCount > 1 && testRoster.length <= 3) {
      score += (bpPhase1 ? 0.95 : 0.55) * Math.log2(nextPos.zeroMaskCount);
    }
  }

  // Dynamic team-need chemistry incentives (gentle on Pick #1, sharp on Picks #3-#5)
  const needScale = roster.length === 0 ? 0.30 : roster.length === 1 ? 0.58 : roster.length === 2 ? 0.85 : 1.10;
  if (needs.needsPM > 0) {
    score += needScale * needs.needsPM * Math.max(0, cand.pm - 74) * 0.28;
  }
  if (needs.needsRim > 0 && cand.isBig) {
    score += needScale * needs.needsRim * Math.max(0, cand.effIdf - 74) * 0.26;
  }
  score += needScale * needs.needsShooting * cand.shootDeg * 3.0;

  // Severe anti-congestion for 2nd non-spacing center
  if (needs.hasNonSpaceC && cand.nonSpaceCDeg > 0.55) {
    score -= 11.0 * cand.nonSpaceCDeg;
  } else if (needs.hasNonSpaceC && cand.nonSpaceBigDeg > 0.55) {
    score -= 5.0 * cand.nonSpaceBigDeg;
  }

  // Ball-load synergy
  if (needs.hlOverloadRisk > 0) {
    score -= needs.hlOverloadRisk * cand.hlDeg * 2.6;
    if (cand.hlDeg < 0.35 && (cand.isShooter || cand.isRimAnchor || cand.pdf >= 82)) {
      score += needs.hlOverloadRisk * 1.5;
    }
  }

  // Height floor safety
  if (needs.lowHeightRisk > 0 && cand.heightCm >= 202) {
    score += needs.lowHeightRisk * (cand.heightCm - 199) * 0.22;
  }

  // Contested scarce slot & BP Phase-1 chokepoint protection
  score += 0.24 * oppContested;
  if (bpPhase1 && hitsLocked && market.slotCliffs[bestSlot] > 2.5) {
    score += 0.35 * market.slotCliffs[bestSlot];
  }

  return score;
}

function selectSmartCandidates(availNorms, roster, oppRoster, pctx, market, maxTotal, bpPhase1) {
  if (availNorms.length <= maxTotal) return availNorms.slice();

  const posInfo = analyzePartialPositions(roster);
  const oppPosInfo = analyzePartialPositions(oppRoster);
  const needs = summarizePartialNeeds(roster, pctx);

  const chosen = new Map();
  function add(p) {
    if (p && !chosen.has(p.id)) chosen.set(p.id, p);
  }

  // 1. Always include top raw-OVR / baseValue superstars so unicorns are never pruned
  const byOvr = availNorms.slice().sort((a, b) => b.ovr - a.ovr || b.baseValue - a.baseValue);
  for (let i = 0; i < Math.min(6, byOvr.length); i++) add(byOvr[i]);

  // 2. Top by incremental quick fit with current roster
  const scored = availNorms.map((p) => ({
    p,
    s: quickCandidateScore(roster, posInfo, needs, p, market, oppPosInfo, bpPhase1),
  }));
  scored.sort((a, b) => b.s - a.s || b.p.ovr - a.p.ovr);
  const topFitCount = Math.min(Math.ceil(maxTotal * 0.50), scored.length);
  for (let i = 0; i < topFitCount; i++) add(scored[i].p);

  // 2. Top per open slot (ensures no positional specialist is pruned)
  for (let s = 0; s < 5; s++) {
    if (posInfo.needFreq[s] <= 0 && roster.length >= 2) continue;
    const arr = market.bySlot[s];
    const perSlot = roster.length <= 1 ? 3 : 4;
    for (let i = 0; i < Math.min(perSlot, arr.length); i++) add(arr[i]);
  }

  // 3. Role-specialist gems (low-load 3&D, stretch rim anchor, pure PG)
  let best3D = null;
  let best3DScore = -1e9;
  let bestStretchBig = null;
  let bestStretchScore = -1e9;
  let bestPlaymaker = null;
  let bestPMScore = -1e9;
  let bestRim = null;
  let bestRimScore = -1e9;

  for (let i = 0; i < availNorms.length; i++) {
    const p = availNorms[i];
    if (p.pos5 <= 3) {
      const s3d = 0.38 * p.out + 0.36 * p.pdf + 0.26 * p.ovr - 4.5 * p.hlDeg;
      if (s3d > best3DScore) {
        best3DScore = s3d;
        best3D = p;
      }
    }
    if (p.isBig) {
      const ssb = 0.34 * p.out + 0.34 * p.effIdf + 0.32 * p.ovr - 3.0 * p.hlDeg;
      if (ssb > bestStretchScore) {
        bestStretchScore = ssb;
        bestStretchBig = p;
      }
      const srm = 0.45 * p.effIdf + 0.30 * p.reb + 0.25 * p.ovr - 2.0 * p.hlDeg;
      if (srm > bestRimScore) {
        bestRimScore = srm;
        bestRim = p;
      }
    }
    const spm = 0.52 * p.pm + 0.28 * p.ovr + 0.20 * p.out;
    if (spm > bestPMScore) {
      bestPMScore = spm;
      bestPlaymaker = p;
    }
  }
  add(best3D);
  add(bestStretchBig);
  add(bestPlaymaker);
  add(bestRim);

  // Fill up to maxTotal from sorted scored list
  for (let i = 0; i < scored.length && chosen.size < maxTotal; i++) {
    add(scored[i].p);
  }

  const out = Array.from(chosen.values());
  if (out.length > maxTotal) {
    const scoreMap = new Map(scored.map((x) => [x.p.id, x.s]));
    const mustKeepIds = new Set();
    for (let i = 0; i < Math.min(4, byOvr.length); i++) mustKeepIds.add(byOvr[i].id);
    out.sort((a, b) => {
      const ka = mustKeepIds.has(a.id) ? 1 : 0;
      const kb = mustKeepIds.has(b.id) ? 1 : 0;
      if (ka !== kb) return kb - ka;
      return (scoreMap.get(b.id) || 0) - (scoreMap.get(a.id) || 0);
    });
    return out.slice(0, maxTotal);
  }
  return out;
}

// ---------- Fast Working Pool & Roster Completion ----------

function buildWorkingPool(availNorms, limit) {
  const byVal = availNorms.slice().sort((a, b) => b.baseValue - a.baseValue || b.ovr - a.ovr);
  const chosen = new Map();
  for (let i = 0; i < Math.min(limit, byVal.length); i++) {
    chosen.set(byVal[i].id, byVal[i]);
  }
  // Ensure positional depth (at least top 5 per slot + top 2 low-load specialists per slot)
  const slotCounts = [0, 0, 0, 0, 0];
  const lowLoadSlotCounts = [0, 0, 0, 0, 0];
  for (const p of chosen.values()) {
    slotCounts[p.pos5]++;
    if (p.pos2 >= 0) slotCounts[p.pos2]++;
    if (p.hlDeg < 0.45) {
      lowLoadSlotCounts[p.pos5]++;
      if (p.pos2 >= 0) lowLoadSlotCounts[p.pos2]++;
    }
  }
  for (let i = 0; i < byVal.length; i++) {
    const p = byVal[i];
    if (chosen.has(p.id)) continue;
    const needDepth = slotCounts[p.pos5] < 5 || (p.pos2 >= 0 && slotCounts[p.pos2] < 5);
    const needLowLoad = p.hlDeg < 0.45 && (lowLoadSlotCounts[p.pos5] < 2 || (p.pos2 >= 0 && lowLoadSlotCounts[p.pos2] < 2));
    if (needDepth || needLowLoad) {
      chosen.set(p.id, p);
      slotCounts[p.pos5]++;
      if (p.pos2 >= 0) slotCounts[p.pos2]++;
      if (p.hlDeg < 0.45) {
        lowLoadSlotCounts[p.pos5]++;
        if (p.pos2 >= 0) lowLoadSlotCounts[p.pos2]++;
      }
    }
  }
  const players = Array.from(chosen.values()).sort((a, b) => b.baseValue - a.baseValue || b.ovr - a.ovr);
  const bySlot = [[], [], [], [], []];
  const lowLoadBySlot = [[], [], [], [], []];
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    bySlot[p.pos5].push(p);
    if (p.pos2 >= 0) bySlot[p.pos2].push(p);
    if (p.hlDeg < 0.50) {
      lowLoadBySlot[p.pos5].push(p);
      if (p.pos2 >= 0) lowLoadBySlot[p.pos2].push(p);
    }
  }
  for (let s = 0; s < 5; s++) {
    bySlot[s].sort((a, b) => (0.55 * b.slotSkill[s] + 0.45 * b.baseValue) - (0.55 * a.slotSkill[s] + 0.45 * a.baseValue));
    lowLoadBySlot[s].sort((a, b) => {
      const sa = 0.48 * a.slotSkill[s] + 0.26 * a.out + 0.26 * (s >= 3 ? a.effIdf : a.pdf);
      const sb = 0.48 * b.slotSkill[s] + 0.26 * b.out + 0.26 * (s >= 3 ? b.effIdf : b.pdf);
      return sb - sa;
    });
  }
  return { players, bySlot, lowLoadBySlot };
}

function fastMarketCliffs(bySlot, takenIds) {
  const cliffs = [0, 0, 0, 0, 0];
  for (let s = 0; s < 5; s++) {
    const arr = bySlot[s];
    let v0 = -1;
    let v2 = -1;
    let v4 = -1;
    let cnt = 0;
    for (let i = 0; i < arr.length && cnt < 5; i++) {
      const p = arr[i];
      if (takenIds.has(p.id)) continue;
      if (cnt === 0) v0 = p.slotSkill[s];
      else if (cnt === 2) v2 = p.slotSkill[s];
      else if (cnt === 4) v4 = p.slotSkill[s];
      cnt++;
    }
    if (v0 < 0) v0 = 65;
    if (v2 < 0) v2 = v0 - 3;
    if (v4 < 0) v4 = v2 - 3;
    cliffs[s] = Math.max(0, v0 - v2) * 0.65 + Math.max(0, v0 - v4) * 0.35;
  }
  return cliffs;
}

function getBestSlotFillers(workPool, slot, takenIds, banSkip, limit) {
  const arr = workPool.bySlot[slot];
  const res = [];
  const seen = new Set();
  let skipped = 0;
  for (let i = 0; i < arr.length && res.length < limit; i++) {
    const p = arr[i];
    if (takenIds.has(p.id)) continue;
    if (skipped < banSkip) {
      skipped++;
      continue;
    }
    res.push(p);
    seen.add(p.id);
  }
  if (res.length === 0) {
    for (let i = 0; i < arr.length && res.length < limit; i++) {
      const p = arr[i];
      if (!takenIds.has(p.id)) {
        res.push(p);
        seen.add(p.id);
      }
    }
  }
  // Always include top surviving low-load 3&D / rim-anchor specialist for chemistry coordinate ascent
  const llArr = workPool.lowLoadBySlot && workPool.lowLoadBySlot[slot];
  if (llArr) {
    let llSkipped = 0;
    const llSkipTarget = Math.floor(banSkip * 0.5);
    for (let i = 0; i < llArr.length; i++) {
      const p = llArr[i];
      if (takenIds.has(p.id) || seen.has(p.id)) continue;
      if (llSkipped < llSkipTarget) {
        llSkipped++;
        continue;
      }
      res.push(p);
      seen.add(p.id);
      break;
    }
  }
  return res;
}

function completeRosterFast(roster, workPool, excludedIds, pctx, banSkipPerSlot, skipCoordAscent) {
  if (roster.length >= 5) {
    return evaluateTeam5(roster.slice(0, 5), pctx);
  }

  const posInfo = analyzePartialPositions(roster);
  const takenBase = new Set(excludedIds);
  for (let i = 0; i < roster.length; i++) takenBase.add(roster[i].id);

  const cliffs = fastMarketCliffs(workPool.bySlot, takenBase);
  const openMasks = posInfo.openMasks.length > 0 ? posInfo.openMasks : [31];
  let bestEval = null;

  for (let m = 0; m < Math.min(skipCoordAscent ? 2 : 4, openMasks.length); m++) {
    const om = openMasks[m];
    const openSlots = [];
    for (let s = 0; s < 5; s++) {
      if ((om & (1 << s)) !== 0) openSlots.push(s);
    }
    const needCount = 5 - roster.length;
    if (openSlots.length !== needCount) continue;

    openSlots.sort((a, b) => cliffs[b] - cliffs[a]);

    const taken = new Set(takenBase);
    const fillers = [];
    const fillerAlts = [];

    for (let idx = 0; idx < openSlots.length; idx++) {
      const s = openSlots[idx];
      const bSkip = banSkipPerSlot ? Math.round(banSkipPerSlot[s]) : 0;
      const cands = getBestSlotFillers(workPool, s, taken, bSkip, skipCoordAscent ? 2 : 3);
      if (cands.length > 0) {
        fillers.push(cands[0]);
        fillerAlts.push(cands);
        taken.add(cands[0].id);
      } else {
        let fb = null;
        for (let j = 0; j < workPool.players.length; j++) {
          if (!taken.has(workPool.players[j].id)) {
            fb = workPool.players[j];
            break;
          }
        }
        if (fb) {
          fillers.push(fb);
          fillerAlts.push([fb]);
          taken.add(fb.id);
        }
      }
    }

    let curTeam = roster.concat(fillers);
    let curEval = evaluateTeam5(curTeam, pctx);

    // 1-pass coordinate ascent over surviving alternatives (including low-load glue guys)
    if (!skipCoordAscent) {
      for (let idx = 0; idx < fillers.length; idx++) {
        const alts = fillerAlts[idx];
        if (alts.length <= 1) continue;
        for (let aIdx = 1; aIdx < alts.length; aIdx++) {
          const altP = alts[aIdx];
          let dup = false;
          for (let t = 0; t < curTeam.length; t++) {
            if (t !== roster.length + idx && curTeam[t].id === altP.id) {
              dup = true;
              break;
            }
          }
          if (dup) continue;
          const trial = curTeam.slice();
          trial[roster.length + idx] = altP;
          const trialEval = evaluateTeam5(trial, pctx);
          if (trialEval.intrinsic > curEval.intrinsic) {
            curTeam = trial;
            curEval = trialEval;
          }
        }
      }
    }

    if (!bestEval || curEval.intrinsic > bestEval.intrinsic) {
      bestEval = curEval;
    }
  }

  if (!bestEval) {
    const cur = roster.slice();
    const used = new Set(takenBase);
    for (let i = 0; i < workPool.players.length && cur.length < 5; i++) {
      if (!used.has(workPool.players[i].id)) {
        cur.push(workPool.players[i]);
        used.add(workPool.players[i].id);
      }
    }
    bestEval = evaluateTeam5(cur, pctx);
  }

  return bestEval;
}

function buildBanSkipForBP(roster, oppRoster, isBP, turn, mySide, schedule) {
  if (!isBP || turn >= 10 || roster.length > 3) return null;
  let phase2BansAhead = 0;
  for (let t = turn + 1; t < schedule.length; t++) {
    if (schedule[t].kind === 'ban' && t >= 10 && schedule[t].side !== mySide) {
      phase2BansAhead++;
    }
  }
  if (phase2BansAhead === 0) return null;
  const oppPos = analyzePartialPositions(oppRoster);
  const myPos = analyzePartialPositions(roster);
  const banSkip = [0, 0, 0, 0, 0];
  const flexDiscount = myPos.zeroMaskCount >= 3 ? 0.35 : myPos.zeroMaskCount === 2 ? 0.65 : 1.0;
  for (let s = 0; s < 5; s++) {
    const oppHasFilled = oppPos.needFreq[s] < 0.15;
    if (myPos.lockedSlots[s]) {
      banSkip[s] = (oppHasFilled ? 2.2 : 1.15) * (phase2BansAhead / 3) * flexDiscount;
    } else if (myPos.needFreq[s] > 0) {
      banSkip[s] = (oppHasFilled ? 0.9 : 0.45) * (phase2BansAhead / 3) * flexDiscount;
    }
  }
  return banSkip;
}

function pickBestRolloutStepFast(roster, oppRoster, workPool, takenIds, pctx, isBPPhase1) {
  const cliffs = fastMarketCliffs(workPool.bySlot, takenIds);
  const marketView = { bySlot: workPool.bySlot, slotCliffs: cliffs };
  const posInfo = analyzePartialPositions(roster);
  const oppPosInfo = analyzePartialPositions(oppRoster);
  const needs = summarizePartialNeeds(roster, pctx);

  let bestP = null;
  let bestScore = -1e9;

  if (roster.length === 4) {
    // Score top 10 un-taken candidates by exact 5-man intrinsic
    const topList = [];
    for (let i = 0; i < workPool.players.length && topList.length < 18; i++) {
      const c = workPool.players[i];
      if (takenIds.has(c.id)) continue;
      const qs = quickCandidateScore(roster, posInfo, needs, c, marketView, oppPosInfo, false);
      topList.push({ c, qs });
    }
    topList.sort((a, b) => b.qs - a.qs);
    const evalN = Math.min(8, topList.length);
    for (let i = 0; i < evalN; i++) {
      const c = topList[i].c;
      const ev = evaluateTeam5(roster.concat(c), pctx);
      if (ev.intrinsic > bestScore) {
        bestScore = ev.intrinsic;
        bestP = c;
      }
    }
    return bestP;
  }

  let checked = 0;
  for (let i = 0; i < workPool.players.length && checked < 22; i++) {
    const c = workPool.players[i];
    if (takenIds.has(c.id)) continue;
    checked++;
    const s = quickCandidateScore(roster, posInfo, needs, c, marketView, oppPosInfo, isBPPhase1);
    if (s > bestScore) {
      bestScore = s;
      bestP = c;
    }
  }
  // When roster already has 2+ high-load stars, also consider top low-load specialists per open slot
  if (needs.hlOverloadRisk > 0.15 && workPool.lowLoadBySlot) {
    for (let s = 0; s < 5; s++) {
      if (posInfo.needFreq[s] <= 0) continue;
      const ll = workPool.lowLoadBySlot[s];
      for (let i = 0; i < Math.min(2, ll.length); i++) {
        const c = ll[i];
        if (takenIds.has(c.id)) continue;
        const sc = quickCandidateScore(roster, posInfo, needs, c, marketView, oppPosInfo, isBPPhase1);
        if (sc > bestScore) {
          bestScore = sc;
          bestP = c;
        }
      }
    }
  }
  return bestP;
}

function pickBestRolloutBanFast(bannerRoster, targetRoster, workPool, takenIds, pctx) {
  const cliffs = fastMarketCliffs(workPool.bySlot, takenIds);
  const marketView = { bySlot: workPool.bySlot, slotCliffs: cliffs };
  const targetPos = analyzePartialPositions(targetRoster);
  const bannerPos = analyzePartialPositions(bannerRoster);
  const targetNeeds = summarizePartialNeeds(targetRoster, pctx);
  const bannerNeeds = summarizePartialNeeds(bannerRoster, pctx);

  let bestP = null;
  let bestScore = -1e9;
  let checked = 0;
  for (let i = 0; i < workPool.players.length && checked < 14; i++) {
    const c = workPool.players[i];
    if (takenIds.has(c.id)) continue;
    checked++;
    const dmg = quickCandidateScore(targetRoster, targetPos, targetNeeds, c, marketView, bannerPos, false);
    const selfUse = quickCandidateScore(bannerRoster, bannerPos, bannerNeeds, c, marketView, targetPos, false);
    let selfPen = 0;
    for (let s = 0; s < 5; s++) {
      if (c.slotDist[s] === 0 && bannerPos.lockedSlots[s] && !targetPos.lockedSlots[s]) {
        selfPen += 8.0;
      }
    }
    const val = dmg - 0.38 * Math.max(0, selfUse - 78) - selfPen;
    if (val > bestScore) {
      bestScore = val;
      bestP = c;
    }
  }
  return bestP;
}

function simulateFullDraftRollout(blueInit, redInit, workPool, initialTaken, schedule, startTurn, pctx, stopAfterTurn) {
  const blue = blueInit.slice();
  const red = redInit.slice();
  const taken = new Set(initialTaken);
  const endTurn = typeof stopAfterTurn === 'number' ? Math.min(stopAfterTurn, schedule.length) : schedule.length;

  for (let t = startTurn; t < endTurn; t++) {
    const step = schedule[t];
    if (step.kind === 'pick') {
      const isBlue = step.side === 'blue';
      const cur = isBlue ? blue : red;
      const opp = isBlue ? red : blue;
      if (cur.length >= 5) continue;
      const isBPPhase1 = schedule.length === 20 && t < 10;
      const chosen = pickBestRolloutStepFast(cur, opp, workPool, taken, pctx, isBPPhase1);
      if (!chosen) break;
      cur.push(chosen);
      taken.add(chosen.id);
    } else {
      const isBlue = step.side === 'blue';
      const banner = isBlue ? blue : red;
      const target = isBlue ? red : blue;
      const banned = pickBestRolloutBanFast(banner, target, workPool, taken, pctx);
      if (!banned) break;
      taken.add(banned.id);
    }
  }

  let blueEval;
  let redEval;
  if (blue.length === 5 && red.length === 5) {
    blueEval = evaluateTeam5(blue, pctx);
    redEval = evaluateTeam5(red, pctx);
  } else {
    // Fast Phase-2 completion when stopping early (e.g., Phase-1 ban leaf evaluation)
    const blueBanSkip = buildBanSkipForBP(blue, red, schedule.length === 20, endTurn - 1, 'blue', schedule);
    const redBanSkip = buildBanSkipForBP(red, blue, schedule.length === 20, endTurn - 1, 'red', schedule);
    blueEval = completeRosterFast(blue, workPool, taken, pctx, blueBanSkip);
    redEval = completeRosterFast(red, workPool, taken, pctx, redBanSkip);
  }

  return {
    blueEval,
    redEval,
    blueMargin: compareTeams5(blueEval, redEval, pctx.stats),
  };
}

// ---------- Phase 1 Ban Solver (Turns 0-3, Exact Memoized Minimax) ----------

function decidePhase1Ban(availNorms, side, turn, pctx, stateKey) {
  const market = computeSlotMarket(availNorms);

  // Rank top ban candidates by overall impact + positional VORP scarcity
  const ranked = availNorms.map((p) => {
    const c1 = market.slotCliffs[p.pos5];
    const c2 = p.pos2 >= 0 ? market.slotCliffs[p.pos2] : 0;
    const vorp = Math.max(c1, c2);
    const threat = p.baseValue + 0.42 * vorp + (p.isRimAnchor && p.isShooter ? 1.8 : 0);
    return { p, threat };
  });
  ranked.sort((a, b) => b.threat - a.threat || b.p.ovr - a.p.ovr);

  const banPoolSize = Math.min(turn === 0 ? 7 : 8, ranked.length);
  const banCands = ranked.slice(0, banPoolSize).map((x) => x.p);
  const workPool = buildWorkingPool(availNorms, 28);

  const leafMemo = new Map();

  function evalAfterPhase1Bans(banMask) {
    const cached = leafMemo.get(banMask);
    if (cached !== undefined) return cached;

    const bannedSet = new Set();
    for (let i = 0; i < banPoolSize; i++) {
      if ((banMask & (1 << i)) !== 0) bannedSet.add(banCands[i].id);
    }

    // Immediate top-6 remaining threat values for Turn 4-9 order (B: 1,4,5 vs R: 2,3,6)
    const topRem = [];
    for (let i = 0; i < ranked.length && topRem.length < 6; i++) {
      if (!bannedSet.has(ranked[i].p.id)) topRem.push(ranked[i].threat);
    }
    const v0 = topRem[0] ?? 75;
    const v1 = topRem[1] ?? 74;
    const v2 = topRem[2] ?? 73;
    const v3 = topRem[3] ?? 72;
    const v4 = topRem[4] ?? 71;
    const v5 = topRem[5] ?? 70;
    const topPickEdge = 0.65 * (v0 - 0.5 * (v1 + v2)) + 0.35 * ((v0 + v3 + v4) - (v1 + v2 + v5)) * 0.4;

    // Fast Phase-1 pick rollout (turns 4..9 -> fast Phase-2 completion)
    const sim = simulateFullDraftRollout([], [], workPool, bannedSet, BP_20, 4, pctx, 10);
    const val = 0.58 * sim.blueMargin + 0.42 * topPickEdge;
    leafMemo.set(banMask, val);
    return val;
  }

  // Exact minimax memoized by (stepTurn, banMask)
  const fullMask = (1 << banPoolSize) - 1;
  const mmMemo = new Map();
  function minimax(stepTurn, banMask, alpha, beta) {
    if (stepTurn >= 4 || banMask === fullMask) return evalAfterPhase1Bans(banMask);
    const key = (stepTurn << 10) | banMask;
    const cached = mmMemo.get(key);
    if (cached !== undefined) return cached;

    const isBlue = BP_20[stepTurn].side === 'blue';
    let best = isBlue ? -1e9 : 1e9;
    let moved = false;
    for (let i = 0; i < banPoolSize; i++) {
      if ((banMask & (1 << i)) !== 0) continue;
      moved = true;
      const sc = minimax(stepTurn + 1, banMask | (1 << i), alpha, beta);
      if (isBlue) {
        if (sc > best) best = sc;
        if (best > alpha) alpha = best;
      } else {
        if (sc < best) best = sc;
        if (best < beta) beta = best;
      }
      if (beta <= alpha) break;
    }
    if (!moved) best = evalAfterPhase1Bans(banMask);
    mmMemo.set(key, best);
    return best;
  }

  // Soft-opponent evaluation (if opponent simply bans the highest threat remaining)
  function vsGreedyOpp(stepTurn, banMask) {
    if (stepTurn >= 4 || banMask === fullMask) return evalAfterPhase1Bans(banMask);
    const stepSide = BP_20[stepTurn].side;
    if (stepSide !== side) {
      // Greedy opponent bans highest unbanned threat (index 0..banPoolSize-1)
      for (let i = 0; i < banPoolSize; i++) {
        if ((banMask & (1 << i)) === 0) {
          return vsGreedyOpp(stepTurn + 1, banMask | (1 << i));
        }
      }
      return evalAfterPhase1Bans(banMask);
    }
    const isBlue = side === 'blue';
    let best = isBlue ? -1e9 : 1e9;
    let moved = false;
    for (let i = 0; i < banPoolSize; i++) {
      if ((banMask & (1 << i)) !== 0) continue;
      moved = true;
      const sc = vsGreedyOpp(stepTurn + 1, banMask | (1 << i));
      if (isBlue ? sc > best : sc < best) best = sc;
    }
    return moved ? best : evalAfterPhase1Bans(banMask);
  }

  const isBlue = side === 'blue';
  const scored = [];
  for (let i = 0; i < banPoolSize; i++) {
    const p = banCands[i];
    const mask = 1 << i;
    const mmBlue = minimax(turn + 1, mask, -1e9, 1e9);
    const grBlue = vsGreedyOpp(turn + 1, mask);
    const blueScore = 0.74 * mmBlue + 0.26 * grBlue;
    let myScore = isBlue ? blueScore : -blueScore;

    // Slight tie-breaker preferring genuine top threats & scarce outliers
    const threatTie = (ranked[i].threat - ranked[banPoolSize - 1].threat) * 0.04;
    // Extra guard for Blue: avoid banning clear #1 outlier unless minimax strongly proves it
    const firstPickGuard = (isBlue && i === 0 && banPoolSize >= 3 && (ranked[0].threat - ranked[1].threat) > 1.2)
      ? -0.45
      : 0;

    myScore += threatTie + firstPickGuard + tieJitter(stateKey, p.id);
    scored.push({
      p,
      score: myScore,
      displayScore: clamp(82 + myScore * 2.2, 50, 99.5),
      rankIdx: i,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];

  const posName = POS_CN[top.p.pos5];
  const reason = isBlue
    ? (top.rankIdx === 0
      ? `先手封锁版本断层${posName}，压缩对手5-6双连选上限`
      : `先手保住状元王牌，精准卡断对手5-6双连选高威胁${posName}`)
    : (top.rankIdx <= 1
      ? `后手拆解对手状元必抢的独一档${posName}，拉平先手红利`
      : `后手封锁高稀缺${posName}核心，防止对手先手建立断层优势`);

  return {
    chosen: top.p,
    reason,
    shortlist: scored.slice(0, Math.min(5, scored.length)).map((x) => ({
      playerId: x.p.id,
      name: x.p.name,
      score: Number(x.displayScore.toFixed(1)),
      reason: isBlue
        ? `先手博弈收益优，封锁${POS_CN[x.p.pos5]}威胁`
        : `后手拆核收益高，限制${POS_CN[x.p.pos5]}上限`,
    })),
  };
}

// ---------- Phase 2 Precomputed Completion Engine (Turns 10-19) ----------

function buildPhase2Tables(blue3, red3, availNorms, pctx) {
  const market = computeSlotMarket(availNorms);
  const blueCands = selectSmartCandidates(availNorms, blue3, red3, pctx, market, 14, false);
  const redCands = selectSmartCandidates(availNorms, red3, blue3, pctx, market, 14, false);

  // Precompute all 5-man completions for Blue (3 + 2)
  const bluePairs = [];
  for (let i = 0; i < blueCands.length; i++) {
    for (let j = i + 1; j < blueCands.length; j++) {
      const p1 = blueCands[i];
      const p2 = blueCands[j];
      const ev = evaluateTeam5([blue3[0], blue3[1], blue3[2], p1, p2], pctx);
      bluePairs.push({ id1: p1.id, id2: p2.id, p1, p2, ev });
    }
  }
  bluePairs.sort((a, b) => b.ev.intrinsic - a.ev.intrinsic);

  // Precompute all 5-man completions for Red (3 + 2)
  const redPairs = [];
  for (let i = 0; i < redCands.length; i++) {
    for (let j = i + 1; j < redCands.length; j++) {
      const q1 = redCands[i];
      const q2 = redCands[j];
      const ev = evaluateTeam5([red3[0], red3[1], red3[2], q1, q2], pctx);
      redPairs.push({ id1: q1.id, id2: q2.id, p1: q1, p2: q2, ev });
    }
  }
  redPairs.sort((a, b) => b.ev.intrinsic - a.ev.intrinsic);

  return { blueCands, redCands, bluePairs, redPairs, market };
}

function evalPhase2PickEquilibrium(tables, bannedSet, stats, maxB1, maxRPairs) {
  const { blueCands, bluePairs, redPairs } = tables;

  // Gather legal top Blue turn-16 candidates
  const b1List = [];
  for (let i = 0; i < blueCands.length && b1List.length < maxB1; i++) {
    if (!bannedSet.has(blueCands[i].id)) b1List.push(blueCands[i]);
  }
  if (b1List.length === 0) return 0;

  // Pre-filter legal Red pairs (already sorted descending by intrinsic)
  const legalRedPairs = [];
  for (let i = 0; i < redPairs.length && legalRedPairs.length < maxRPairs + 8; i++) {
    const rp = redPairs[i];
    if (!bannedSet.has(rp.id1) && !bannedSet.has(rp.id2)) {
      legalRedPairs.push(rp);
    }
  }

  // Pre-filter legal Blue pairs
  const legalBluePairs = [];
  for (let i = 0; i < bluePairs.length; i++) {
    const bp = bluePairs[i];
    if (!bannedSet.has(bp.id1) && !bannedSet.has(bp.id2)) {
      legalBluePairs.push(bp);
    }
  }

  if (legalRedPairs.length === 0 || legalBluePairs.length === 0) return 0;

  let bestBlueMargin = -1e9;

  for (let bi = 0; bi < b1List.length; bi++) {
    const b1Id = b1List[bi].id;

    // Collect top Blue pairs containing b1Id
    const b1Pairs = [];
    for (let k = 0; k < legalBluePairs.length && b1Pairs.length < 10; k++) {
      const bp = legalBluePairs[k];
      if (bp.id1 === b1Id || bp.id2 === b1Id) b1Pairs.push(bp);
    }
    if (b1Pairs.length === 0) continue;

    let worstForBlue = 1e9;
    let rTested = 0;

    for (let ri = 0; ri < legalRedPairs.length && rTested < maxRPairs; ri++) {
      const rp = legalRedPairs[ri];
      if (rp.id1 === b1Id || rp.id2 === b1Id) continue;
      rTested++;

      // Blue picks best turn-19 finisher disjoint from rp
      let bestB19Margin = -1e9;
      let b19Found = 0;
      for (let k = 0; k < b1Pairs.length && b19Found < 3; k++) {
        const bp = b1Pairs[k];
        const b2Id = bp.id1 === b1Id ? bp.id2 : bp.id1;
        if (b2Id === rp.id1 || b2Id === rp.id2) continue;
        b19Found++;
        const m = compareTeams5(bp.ev, rp.ev, stats);
        if (m > bestB19Margin) bestB19Margin = m;
      }

      if (b19Found === 0) continue;
      if (bestB19Margin < worstForBlue) {
        worstForBlue = bestB19Margin;
        if (worstForBlue <= bestBlueMargin) break; // Alpha-beta cut!
      }
    }

    if (rTested > 0 && worstForBlue > bestBlueMargin) {
      bestBlueMargin = worstForBlue;
    }
  }

  return bestBlueMargin > -1e8 ? bestBlueMargin : 0;
}

// ---------- Phase 2 Ban Solver (Turns 10-15) ----------

function decidePhase2Ban(blue3, red3, availNorms, side, turn, pctx, stateKey) {
  const isBlue = side === 'blue';
  const myRoster = isBlue ? blue3 : red3;
  const oppRoster = isBlue ? red3 : blue3;
  const tables = buildPhase2Tables(blue3, red3, availNorms, pctx);
  const myPos = analyzePartialPositions(myRoster);
  const oppPos = analyzePartialPositions(oppRoster);
  const oppNeeds = summarizePartialNeeds(oppRoster, pctx);

  // Build focused ban candidate pool: opponent's top targets + key contested stars
  const oppCands = isBlue ? tables.redCands : tables.blueCands;
  const myCands = isBlue ? tables.blueCands : tables.redCands;
  const banMap = new Map();
  for (let i = 0; i < Math.min(11, oppCands.length); i++) {
    banMap.set(oppCands[i].id, oppCands[i]);
  }
  // If Red (picks 2nd in Phase 2), also include Blue's top turn-16 targets
  for (let i = 0; i < Math.min(isBlue ? 3 : 6, myCands.length); i++) {
    if (!banMap.has(myCands[i].id)) banMap.set(myCands[i].id, myCands[i]);
  }
  const banCands = Array.from(banMap.values());
  if (banCands.length === 0) {
    return {
      chosen: availNorms[0],
      reason: `封锁剩余高威胁${POS_CN[availNorms[0].pos5]}，压缩对手二轮补位空间`,
      shortlist: [{ playerId: availNorms[0].id, name: availNorms[0].name, score: 85.0, reason: '剩余最高威胁' }],
    };
  }

  // Count how many bans we still have (including current turn)
  let remMyBans = 0;
  for (let t = turn; t <= 15; t++) {
    if (BP_20[t].side === side) remMyBans++;
  }

  // Chokepoint cliff bonus per slot for multi-ban targeting (turns 10-13)
  const slotChokeBonus = [0, 0, 0, 0, 0];
  for (let s = 0; s < 5; s++) {
    if (oppPos.needFreq[s] <= 0.25) continue;
    const arr = tables.market.bySlot[s];
    if (arr.length < 2) continue;
    const vTop = arr[0].slotSkill[s];
    const dropIdx = Math.min(arr.length - 1, remMyBans + (isBlue ? 0 : 1));
    const vDrop = arr[dropIdx].slotSkill[s];
    const cliff = Math.max(0, vTop - vDrop);
    // Avoid choking a slot we are ALSO locked into unless we pick first or have strong depth
    const selfLockFactor = myPos.lockedSlots[s] ? (isBlue ? 0.35 : 0.20) : (myPos.needFreq[s] > 0.3 ? 0.65 : 1.0);
    const oppLockMult = oppPos.lockedSlots[s] ? 1.25 : oppPos.needFreq[s];
    slotChokeBonus[s] = cliff * oppLockMult * selfLockFactor;
  }

  function chokeBonusForPlayer(p) {
    let best = 0;
    for (let s = 0; s < 5; s++) {
      if (p.slotDist[s] === 0 && slotChokeBonus[s] > best) {
        // Bonus applies primarily to the top-ranked unbanned players at that slot
        const arr = tables.market.bySlot[s];
        let rankAtSlot = 5;
        for (let r = 0; r < Math.min(4, arr.length); r++) {
          if (arr[r].id === p.id) {
            rankAtSlot = r;
            break;
          }
        }
        const rankDecay = rankAtSlot === 0 ? 1.0 : rankAtSlot === 1 ? 0.65 : rankAtSlot === 2 ? 0.3 : 0;
        const val = slotChokeBonus[s] * rankDecay;
        if (val > best) best = val;
      }
    }
    // Bonus if player fixes opponent's glaring PM / Rim / Spacing deficiency
    let patchBonus = 0;
    if (oppNeeds.needsPM > 0.25 && p.pm >= 84) patchBonus += oppNeeds.needsPM * (p.pm - 80) * 0.14;
    if (oppNeeds.needsRim > 0.25 && p.isBig && p.effIdf >= 83) patchBonus += oppNeeds.needsRim * (p.effIdf - 79) * 0.14;
    if (oppNeeds.needsShooting > 0.4 && p.isShooter) patchBonus += oppNeeds.needsShooting * 0.65;
    return 0.16 * best + patchBonus;
  }

  // Exact minimax for late Phase-2 Bans (turns 13, 14, 15)
  const scored = [];
  if (turn >= 13 && banCands.length >= 2) {
    // Pre-rank banCands by single-ban equilibrium gain to keep exact search under ~6ms
    const quickBanRank = banCands.map((p) => {
      const bSet = new Set([p.id]);
      const eqBlue = evalPhase2PickEquilibrium(tables, bSet, pctx.stats, 6, 10);
      const myEq = isBlue ? eqBlue : -eqBlue;
      return { p, myEq };
    });
    quickBanRank.sort((a, b) => b.myEq - a.myEq);

    if (turn === 15) {
      // Last ban (Red): exact 1-ply full Phase-2 equilibrium evaluation!
      for (let i = 0; i < banCands.length; i++) {
        const p = banCands[i];
        const eqBlue = evalPhase2PickEquilibrium(tables, new Set([p.id]), pctx.stats, 8, 12);
        const val = (isBlue ? eqBlue : -eqBlue) + 0.08 * chokeBonusForPlayer(p) + tieJitter(stateKey, p.id);
        scored.push({ p, score: val });
      }
    } else {
      // Turns 13 (B, B, R) or 14 (B, R): exact bitmask minimax over top 8 ban candidates
      const topK = Math.min(8, quickBanRank.length);
      const searchCands = quickBanRank.slice(0, topK).map((x) => x.p);
      const eqMemo = new Map();
      const mmMemo = new Map();

      function evalMask(mask) {
        const c = eqMemo.get(mask);
        if (c !== undefined) return c;
        const bSet = new Set();
        for (let i = 0; i < topK; i++) {
          if ((mask & (1 << i)) !== 0) bSet.add(searchCands[i].id);
        }
        const eq = evalPhase2PickEquilibrium(tables, bSet, pctx.stats, 7, 10);
        eqMemo.set(mask, eq);
        return eq;
      }

      const fullBanMask = (1 << topK) - 1;
      function banMinimax(stepTurn, mask, alpha, beta) {
        if (stepTurn > 15 || mask === fullBanMask) return evalMask(mask);
        const key = (stepTurn << 10) | mask;
        const c = mmMemo.get(key);
        if (c !== undefined) return c;

        const stepBlue = BP_20[stepTurn].side === 'blue';
        let best = stepBlue ? -1e9 : 1e9;
        let moved = false;
        for (let i = 0; i < topK; i++) {
          if ((mask & (1 << i)) !== 0) continue;
          moved = true;
          const sc = banMinimax(stepTurn + 1, mask | (1 << i), alpha, beta);
          if (stepBlue) {
            if (sc > best) best = sc;
            if (best > alpha) alpha = best;
          } else {
            if (sc < best) best = sc;
            if (best < beta) beta = best;
          }
          if (beta <= alpha) break;
        }
        if (!moved) best = evalMask(mask);
        mmMemo.set(key, best);
        return best;
      }

      for (let i = 0; i < topK; i++) {
        const p = searchCands[i];
        const blueEq = banMinimax(turn + 1, 1 << i, -1e9, 1e9);
        const val = (isBlue ? blueEq : -blueEq) + 0.12 * chokeBonusForPlayer(p) + tieJitter(stateKey, p.id);
        scored.push({ p, score: val });
      }
    }
  } else {
    // Turns 10, 11, 12: Direct equilibrium shift + multi-ban rollout + Chokepoint Cliff
    // Pre-rank candidates by 1-ban equilibrium + chokepoint cliff
    const singleStats = banCands.map((p) => {
      const bSet = new Set([p.id]);
      const eqBlue = evalPhase2PickEquilibrium(tables, bSet, pctx.stats, 6, 10);
      const myEq = isBlue ? eqBlue : -eqBlue;
      const choke = chokeBonusForPlayer(p);
      return { p, myEq, choke, pre: myEq + 0.35 * choke };
    });
    singleStats.sort((a, b) => b.pre - a.pre);

    // For turn 11 (Red double-ban 11 & 12), evaluate ban pairs jointly!
    const isDoubleBan = turn < 15 && BP_20[turn + 1].side === side;

    if (isDoubleBan && singleStats.length >= 2) {
      const pairTop = Math.min(8, singleStats.length);
      const bestForPlayer = new Map();
      for (let i = 0; i < pairTop; i++) {
        for (let j = i + 1; j < pairTop; j++) {
          const p1 = singleStats[i].p;
          const p2 = singleStats[j].p;
          const bSet = new Set([p1.id, p2.id]);
          const eqBlue = evalPhase2PickEquilibrium(tables, bSet, pctx.stats, 6, 10);
          const myEq = isBlue ? eqBlue : -eqBlue;
          const comb = myEq + 0.25 * (singleStats[i].choke + singleStats[j].choke);
          if (!bestForPlayer.has(p1.id) || comb > bestForPlayer.get(p1.id)) {
            bestForPlayer.set(p1.id, comb);
          }
          if (!bestForPlayer.has(p2.id) || comb > bestForPlayer.get(p2.id)) {
            bestForPlayer.set(p2.id, comb);
          }
        }
      }
      for (let i = 0; i < singleStats.length; i++) {
        const item = singleStats[i];
        const pairVal = bestForPlayer.has(item.p.id) ? bestForPlayer.get(item.p.id) : item.pre;
        const score = 0.65 * pairVal + 0.35 * item.pre + tieJitter(stateKey, item.p.id);
        scored.push({ p: item.p, score });
      }
    } else {
      // Simulate greedy remaining bans for top 8 candidates
      const rollTop = Math.min(8, singleStats.length);
      for (let i = 0; i < singleStats.length; i++) {
        const item = singleStats[i];
        let rollEq = item.myEq;
        if (i < rollTop) {
          const bSet = new Set([item.p.id]);
          for (let t = turn + 1; t <= 15; t++) {
            const stepBlue = BP_20[t].side === 'blue';
            let bestId = -1;
            let bestV = stepBlue ? -1e9 : 1e9;
            for (let k = 0; k < Math.min(9, singleStats.length); k++) {
              const cid = singleStats[k].p.id;
              if (bSet.has(cid)) continue;
              bSet.add(cid);
              const eq = evalPhase2PickEquilibrium(tables, bSet, pctx.stats, 5, 8);
              bSet.delete(cid);
              if (stepBlue ? eq > bestV : eq < bestV) {
                bestV = eq;
                bestId = cid;
              }
            }
            if (bestId >= 0) bSet.add(bestId);
          }
          const finalBlue = evalPhase2PickEquilibrium(tables, bSet, pctx.stats, 6, 10);
          rollEq = isBlue ? finalBlue : -finalBlue;
        }
        const score = 0.45 * item.myEq + 0.55 * rollEq + 0.30 * item.choke + tieJitter(stateKey, item.p.id);
        scored.push({ p: item.p, score });
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];

  // Build insightful Chinese Phase-2 Ban reason
  const p = best.p;
  let targetSlot = p.pos5;
  for (let s = 0; s < 5; s++) {
    if (p.slotDist[s] === 0 && oppPos.lockedSlots[s]) {
      targetSlot = s;
      break;
    }
  }
  const oppLockedThis = oppPos.lockedSlots[targetSlot];
  const mySafe = !myPos.lockedSlots[targetSlot];
  let reason = '';
  if (oppLockedThis && mySafe) {
    if (oppNeeds.needsPM > 0.3 && p.pm >= 84) {
      reason = `精准锁死对手${POS_CN[targetSlot]}主控空缺，断其组织核心且不伤己方补位`;
    } else if (oppNeeds.needsRim > 0.3 && p.isRimAnchor) {
      reason = `定向封锁对手${POS_CN[targetSlot]}护框空缺，制造内线断崖且己方无损`;
    } else {
      reason = `精准针对对手必补${POS_CN[targetSlot]}位置，卡断最优二轮补强且无误伤`;
    }
  } else if (!isBlue) {
    reason = `封锁主队16手必抢的顶级${POS_CN[targetSlot]}，为己方17-18双连选创造优势`;
  } else {
    reason = `切断对手二轮${POS_CN[targetSlot]}关键拼图，压低其终局阵容上限与化学反应`;
  }

  const bestRaw = scored[0].score;
  return {
    chosen: p,
    reason,
    shortlist: scored.slice(0, Math.min(5, scored.length)).map((x) => ({
      playerId: x.p.id,
      name: x.p.name,
      score: Number(clamp(92 - (bestRaw - x.score) * 3.5, 55, 99.2).toFixed(1)),
      reason: oppPos.needFreq[x.p.pos5] > 0.4
        ? `直击对手${POS_CN[x.p.pos5]}补强目标`
        : `压缩对手二轮选人弹性`,
    })),
  };
}

// ---------- Endgame Exact Minimax Pick Solver ----------

function decideEndgamePick(myRoster, oppRoster, availNorms, side, turn, isBP, pctx, stateKey) {
  const market = computeSlotMarket(availNorms);
  const stats = pctx.stats;

  // Case 1: Very last pick of the draft (myRoster.length === 4, oppRoster.length === 5)
  if (myRoster.length === 4 && oppRoster.length === 5) {
    const oppEval = evaluateTeam5(oppRoster, pctx);
    const cands = selectSmartCandidates(availNorms, myRoster, oppRoster, pctx, market, 36, false);
    const scored = [];
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      const myEval = evaluateTeam5(myRoster.concat(c), pctx);
      const margin = compareTeams5(myEval, oppEval, stats);
      scored.push({ p: c, score: margin + tieJitter(stateKey, c.id), myEval, margin });
    }
    scored.sort((a, b) => b.score - a.score);
    return {
      chosen: scored[0].p,
      scored,
      tag: 'final-exact',
      bestEval: scored[0].myEval,
      oppEval,
    };
  }

  // Case 2: Second-to-last pick (myRoster.length === 4, oppRoster.length === 4)
  // Exact 2-ply minimax: My 5th pick -> Opponent's exact best 5th pick!
  if (myRoster.length === 4 && oppRoster.length === 4) {
    const myCands = selectSmartCandidates(availNorms, myRoster, oppRoster, pctx, market, 16, false);
    const oppCands = selectSmartCandidates(availNorms, oppRoster, myRoster, pctx, market, 14, false);

    // Precompute opponent 5-man evals for each oppCand
    const oppEvals = oppCands.map((oc) => ({ id: oc.id, p: oc, ev: evaluateTeam5(oppRoster.concat(oc), pctx) }));
    const scored = [];

    for (let i = 0; i < myCands.length; i++) {
      const mc = myCands[i];
      const myEval = evaluateTeam5(myRoster.concat(mc), pctx);
      let worstMargin = 1e9;
      let worstOppEval = null;
      for (let j = 0; j < oppEvals.length; j++) {
        const oe = oppEvals[j];
        if (oe.id === mc.id) continue;
        const m = compareTeams5(myEval, oe.ev, stats);
        if (m < worstMargin) {
          worstMargin = m;
          worstOppEval = oe.ev;
        }
      }
      if (worstMargin > 1e8) worstMargin = myEval.intrinsic;
      scored.push({
        p: mc,
        score: worstMargin + tieJitter(stateKey, mc.id),
        myEval,
        oppEval: worstOppEval,
        margin: worstMargin,
      });
    }
    scored.sort((a, b) => b.score - a.score);
    return {
      chosen: scored[0].p,
      scored,
      tag: 'minimax-2ply',
      bestEval: scored[0].myEval,
      oppEval: scored[0].oppEval,
    };
  }

  // Case 3: Double-pick endgame (myRoster.length === 3, oppRoster.length === 4, we pick 2 in a row then opp picks 1!)
  // Occurs at Snake turn 7 (Blue) and BP turn 17 (Red)
  if (myRoster.length === 3 && oppRoster.length === 4) {
    const myCands = selectSmartCandidates(availNorms, myRoster, oppRoster, pctx, market, 14, false);
    if (myCands.length < 2) return null;
    const oppCands = selectSmartCandidates(availNorms, oppRoster, myRoster, pctx, market, 12, false);
    const oppEvals = oppCands.map((oc) => ({ id: oc.id, p: oc, ev: evaluateTeam5(oppRoster.concat(oc), pctx) }));

    // Evaluate all unordered pairs (p1, p2) against opponent's best response
    let bestPair = null;
    const bestPerPlayer = new Map();

    for (let i = 0; i < myCands.length; i++) {
      for (let j = i + 1; j < myCands.length; j++) {
        const p1 = myCands[i];
        const p2 = myCands[j];
        const myEval = evaluateTeam5([myRoster[0], myRoster[1], myRoster[2], p1, p2], pctx);
        let worstMargin = 1e9;
        let worstOppEval = null;
        for (let k = 0; k < oppEvals.length; k++) {
          const oe = oppEvals[k];
          if (oe.id === p1.id || oe.id === p2.id) continue;
          const m = compareTeams5(myEval, oe.ev, stats);
          if (m < worstMargin) {
            worstMargin = m;
            worstOppEval = oe.ev;
          }
        }
        if (worstMargin > 1e8) worstMargin = myEval.intrinsic;

        const rec = { p1, p2, margin: worstMargin, myEval, oppEval: worstOppEval };
        if (!bestPair || worstMargin > bestPair.margin) bestPair = rec;

        const prev1 = bestPerPlayer.get(p1.id);
        if (!prev1 || worstMargin > prev1.margin) bestPerPlayer.set(p1.id, { p: p1, partner: p2, margin: worstMargin, myEval, oppEval: worstOppEval });
        const prev2 = bestPerPlayer.get(p2.id);
        if (!prev2 || worstMargin > prev2.margin) bestPerPlayer.set(p2.id, { p: p2, partner: p1, margin: worstMargin, myEval, oppEval: worstOppEval });
      }
    }

    const scored = Array.from(bestPerPlayer.values()).map((x) => {
      // Between the two optimal pair members, pick the more foundational/scarce anchor first
      const anchorTie = (x.p.baseValue * 0.002) + (market.slotCliffs[x.p.pos5] * 0.002);
      return {
        p: x.p,
        partner: x.partner,
        score: x.margin + anchorTie + tieJitter(stateKey, x.p.id),
        margin: x.margin,
        myEval: x.myEval,
        oppEval: x.oppEval,
      };
    });
    scored.sort((a, b) => b.score - a.score);
    return {
      chosen: scored[0].p,
      scored,
      tag: 'endgame-double-minimax',
      partner: scored[0].partner,
      bestEval: scored[0].myEval,
      oppEval: scored[0].oppEval,
    };
  }

  // Case 4: BP Turn 16 exact 4-ply full Phase-2 endgame minimax (Blue 16 -> Red 17,18 -> Blue 19)!
  if (isBP && turn === 16 && myRoster.length === 3 && oppRoster.length === 3 && side === 'blue') {
    const tables = buildPhase2Tables(myRoster, oppRoster, availNorms, pctx);
    const { blueCands, bluePairs, redPairs } = tables;
    const b1Limit = Math.min(11, blueCands.length);
    const scored = [];

    for (let bi = 0; bi < b1Limit; bi++) {
      const b1 = blueCands[bi];
      const b1Id = b1.id;

      // Top Blue completions containing b1
      const b1Pairs = [];
      for (let k = 0; k < bluePairs.length && b1Pairs.length < 12; k++) {
        const bp = bluePairs[k];
        if (bp.id1 === b1Id || bp.id2 === b1Id) b1Pairs.push(bp);
      }
      if (b1Pairs.length === 0) continue;

      let worstBlueMargin = 1e9;
      let worstMyEval = b1Pairs[0].ev;
      let worstOppEval = null;
      let rTested = 0;

      for (let ri = 0; ri < redPairs.length && rTested < 16; ri++) {
        const rp = redPairs[ri];
        if (rp.id1 === b1Id || rp.id2 === b1Id) continue;
        rTested++;

        let bestB19 = -1e9;
        let bestB19Eval = null;
        let b19Count = 0;
        for (let k = 0; k < b1Pairs.length && b19Count < 4; k++) {
          const bp = b1Pairs[k];
          const b2Id = bp.id1 === b1Id ? bp.id2 : bp.id1;
          if (b2Id === rp.id1 || b2Id === rp.id2) continue;
          b19Count++;
          const m = compareTeams5(bp.ev, rp.ev, stats);
          if (m > bestB19) {
            bestB19 = m;
            bestB19Eval = bp.ev;
          }
        }
        if (b19Count === 0) continue;
        if (bestB19 < worstBlueMargin) {
          worstBlueMargin = bestB19;
          worstMyEval = bestB19Eval;
          worstOppEval = rp.ev;
        }
      }

      if (worstBlueMargin > 1e8) worstBlueMargin = b1Pairs[0].ev.intrinsic;
      scored.push({
        p: b1,
        score: worstBlueMargin + tieJitter(stateKey, b1.id),
        margin: worstBlueMargin,
        myEval: worstMyEval,
        oppEval: worstOppEval,
      });
    }

    if (scored.length > 0) {
      scored.sort((a, b) => b.score - a.score);
      return {
        chosen: scored[0].p,
        scored,
        tag: 'bp-turn16-minimax',
        bestEval: scored[0].myEval,
        oppEval: scored[0].oppEval,
      };
    }
  }

  return null;
}

// ---------- Double-Pick & Standard Pick Solvers (Early / Mid Draft) ----------

function draftTimingAdjustment(cand, myRosterSize, workPool, oppImmediatePicks) {
  // Draft-slot opportunity cost (Value-Over-Waiting):
  // On early picks (#1-#3), avoid burning a top pick on a mid-tier glue player who will still
  // survive to late picks while handing a generational Tier-0 superstar directly to the opponent.
  const stageDecay = myRosterSize === 0 ? 1.0 : myRosterSize === 1 ? 0.55 : myRosterSize === 2 ? 0.22 : 0.0;
  if (stageDecay <= 0 || workPool.players.length < 3) return 0;
  const waitIdx = Math.min(workPool.players.length - 1, Math.max(2, oppImmediatePicks + 2));
  const waitCaliber = workPool.players[waitIdx].baseValue;
  const reachPen = stageDecay * 0.30 * softplus((waitCaliber - cand.baseValue) / 1.5) * 1.5;
  const tier0Urgency = stageDecay * 0.16 * softplus((cand.baseValue - waitCaliber) / 1.5) * 1.5;
  return tier0Urgency - reachPen;
}

function evaluateCandidatePickHybrid(cand, myRoster, oppRoster, workPool, market, schedule, turn, side, isBP, pctx) {
  const isBlue = side === 'blue';
  const nextMy = myRoster.concat(cand);
  const bpPhase1 = isBP && turn < 10;

  // 1. Candidate-Aware Immediate Opponent-Steal + Disjoint Smooth Completion
  const takenAfterCand = new Set([cand.id]);
  let oppImmediatePicks = 0;
  for (let t = turn + 1; t < schedule.length; t++) {
    if (schedule[t].kind !== 'pick') continue;
    if (schedule[t].side === side) break;
    oppImmediatePicks++;
  }
  const simOpp = oppRoster.slice();
  for (let k = 0; k < oppImmediatePicks && simOpp.length < 5; k++) {
    const oppPick = pickBestRolloutStepFast(simOpp, nextMy, workPool, takenAfterCand, pctx, bpPhase1);
    if (!oppPick) break;
    simOpp.push(oppPick);
    takenAfterCand.add(oppPick.id);
  }

  const myBanSkip = buildBanSkipForBP(nextMy, simOpp, isBP, turn, side, schedule);
  const oppBanSkip = buildBanSkipForBP(simOpp, nextMy, isBP, turn, isBlue ? 'red' : 'blue', schedule);
  const myProjEval = completeRosterFast(nextMy, workPool, takenAfterCand, pctx, myBanSkip, false);
  // Exclude myProjEval's fillers when completing opponent (disjoint market!)
  const takenForOpp = new Set(takenAfterCand);
  for (let i = 0; i < myProjEval.assign.length; i++) {
    if (myProjEval.assign[i] && myProjEval.assign[i].id > 0) takenForOpp.add(myProjEval.assign[i].id);
  }
  const oppProjEval = completeRosterFast(simOpp, workPool, takenForOpp, pctx, oppBanSkip, false);
  const smoothMargin = compareTeams5(myProjEval, oppProjEval, pctx.stats);

  // 2. Full Draft Rollout Evaluation (disjoint rosters, exact snake/BP turn order to 5v5)
  const sim = simulateFullDraftRollout(
    isBlue ? nextMy : oppRoster,
    isBlue ? oppRoster : nextMy,
    workPool,
    new Set([cand.id]),
    schedule,
    turn + 1,
    pctx
  );
  const rollMargin = isBlue ? sim.blueMargin : -sim.blueMargin;

  // 3. Structural Flexibility, Contested Scarcity & Draft Timing Discipline
  const nextPos = analyzePartialPositions(nextMy);
  const curPos = analyzePartialPositions(myRoster);
  const oppPos = analyzePartialPositions(oppRoster);

  let flexBonus = 0;
  if (nextMy.length <= 3 && nextPos.zeroMaskCount > 1) {
    flexBonus = (bpPhase1 ? 0.50 : 0.28) * Math.log2(nextPos.zeroMaskCount);
  }
  if (curPos.canFitZero && !nextPos.canFitZero) {
    flexBonus -= 4.5;
  }

  let contestedUrgency = 0;
  for (let s = 0; s < 5; s++) {
    if (cand.slotDist[s] === 0 && curPos.needFreq[s] > 0.25 && oppPos.needFreq[s] > 0.35) {
      const urg = oppPos.needFreq[s] * market.slotCliffs[s];
      if (urg > contestedUrgency) contestedUrgency = urg;
    }
  }

  const timingAdj = draftTimingAdjustment(cand, myRoster.length, workPool, oppImmediatePicks);

  // Blend smoothly by draft stage
  const rollWeight = nextMy.length <= 1 ? 0.52 : nextMy.length === 2 ? 0.58 : 0.65;
  const total =
    (1 - rollWeight) * smoothMargin +
    rollWeight * rollMargin +
    flexBonus +
    0.16 * contestedUrgency +
    timingAdj;

  return {
    total,
    myEval: isBlue ? sim.blueEval : sim.redEval,
    oppEval: isBlue ? sim.redEval : sim.blueEval,
    myProjEval,
  };
}

function decideDoublePick(myRoster, oppRoster, availNorms, side, turn, isBP, schedule, pctx, stateKey) {
  const isBlue = side === 'blue';
  const bpPhase1 = isBP && turn < 10;
  const market = computeSlotMarket(availNorms);
  const workPool = buildWorkingPool(availNorms, 34);
  const cands = selectSmartCandidates(availNorms, myRoster, oppRoster, pctx, market, 13, bpPhase1);

  if (cands.length < 2) return null;

  // Count immediate opponent picks right after our double-pick finishes (turn + 1)
  let oppImmediateAfterPair = 0;
  for (let t = turn + 2; t < schedule.length; t++) {
    if (schedule[t].kind !== 'pick') continue;
    if (schedule[t].side === side) break;
    oppImmediateAfterPair++;
  }

  // Stage 1: Fast screen all unordered pairs (up to 78 pairs) without coordinate ascent
  const pairPre = [];
  const curPos = analyzePartialPositions(myRoster);
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      const p1 = cands[i];
      const p2 = cands[j];
      const nextMy = myRoster.concat(p1, p2);
      const nextPos = analyzePartialPositions(nextMy);
      if (curPos.canFitZero && nextPos.minMaxDist >= 2) continue;

      const taken = new Set([p1.id, p2.id]);
      const simOpp = oppRoster.slice();
      for (let k = 0; k < oppImmediateAfterPair && simOpp.length < 5; k++) {
        const op = pickBestRolloutStepFast(simOpp, nextMy, workPool, taken, pctx, bpPhase1);
        if (!op) break;
        simOpp.push(op);
        taken.add(op.id);
      }

      const myBanSkip = buildBanSkipForBP(nextMy, simOpp, isBP, turn + 1, side, schedule);
      const oppBanSkip = buildBanSkipForBP(simOpp, nextMy, isBP, turn + 1, isBlue ? 'red' : 'blue', schedule);
      const projEval = completeRosterFast(nextMy, workPool, taken, pctx, myBanSkip, true);
      const takenOpp = new Set(taken);
      for (let u = 0; u < projEval.assign.length; u++) {
        if (projEval.assign[u] && projEval.assign[u].id > 0) takenOpp.add(projEval.assign[u].id);
      }
      const oppProjEval = completeRosterFast(simOpp, workPool, takenOpp, pctx, oppBanSkip, true);

      let preScore = compareTeams5(projEval, oppProjEval, pctx.stats);
      preScore += 0.5 * (
        draftTimingAdjustment(p1, myRoster.length, workPool, oppImmediateAfterPair) +
        draftTimingAdjustment(p2, myRoster.length + 1, workPool, oppImmediateAfterPair)
      );
      if (nextMy.length <= 3 && nextPos.zeroMaskCount > 1) {
        preScore += (bpPhase1 ? 0.55 : 0.30) * Math.log2(nextPos.zeroMaskCount);
      }
      if (curPos.canFitZero && !nextPos.canFitZero) preScore -= 4.5;
      pairPre.push({ p1, p2, preScore, projEval });
    }
  }
  pairPre.sort((a, b) => b.preScore - a.preScore);

  // Stage 2: Full draft rollout on top 14 pairs!
  const topPairs = pairPre.slice(0, Math.min(14, pairPre.length));
  const bestPerPlayer = new Map();

  for (let idx = 0; idx < topPairs.length; idx++) {
    const pr = topPairs[idx];
    const nextMy = myRoster.concat(pr.p1, pr.p2);
    const sim = simulateFullDraftRollout(
      isBlue ? nextMy : oppRoster,
      isBlue ? oppRoster : nextMy,
      workPool,
      new Set([pr.p1.id, pr.p2.id]),
      schedule,
      turn + 2,
      pctx
    );
    const rollMargin = isBlue ? sim.blueMargin : -sim.blueMargin;
    const rollWeight = nextMy.length <= 2 ? 0.55 : 0.64;
    const timingPair = 0.5 * (
      draftTimingAdjustment(pr.p1, myRoster.length, workPool, oppImmediateAfterPair) +
      draftTimingAdjustment(pr.p2, myRoster.length + 1, workPool, oppImmediateAfterPair)
    );
    const combScore = (1 - rollWeight) * pr.preScore + rollWeight * (rollMargin + timingPair);

    const myEval = isBlue ? sim.blueEval : sim.redEval;
    const oppEval = isBlue ? sim.redEval : sim.blueEval;

    const rec1 = bestPerPlayer.get(pr.p1.id);
    if (!rec1 || combScore > rec1.margin) {
      bestPerPlayer.set(pr.p1.id, { p: pr.p1, partner: pr.p2, margin: combScore, myEval, oppEval });
    }
    const rec2 = bestPerPlayer.get(pr.p2.id);
    if (!rec2 || combScore > rec2.margin) {
      bestPerPlayer.set(pr.p2.id, { p: pr.p2, partner: pr.p1, margin: combScore, myEval, oppEval });
    }
  }

  const scored = Array.from(bestPerPlayer.values()).map((x) => {
    const anchorTie = (x.p.baseValue * 0.002) + (market.slotCliffs[x.p.pos5] * 0.002);
    return {
      p: x.p,
      partner: x.partner,
      score: x.margin + anchorTie + tieJitter(stateKey, x.p.id),
      margin: x.margin,
      myEval: x.myEval,
      oppEval: x.oppEval,
    };
  });
  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 0) return null;

  return {
    chosen: scored[0].p,
    scored,
    partner: scored[0].partner,
    tag: 'double-pick-pair',
    bestEval: scored[0].myEval,
    oppEval: scored[0].oppEval,
  };
}

function decideStandardPick(myRoster, oppRoster, availNorms, side, turn, isBP, schedule, pctx, stateKey) {
  const bpPhase1 = isBP && turn < 10;
  const market = computeSlotMarket(availNorms);
  const workPool = buildWorkingPool(availNorms, 36);
  const cands = selectSmartCandidates(availNorms, myRoster, oppRoster, pctx, market, 24, bpPhase1);

  const scored = [];
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    const res = evaluateCandidatePickHybrid(
      c,
      myRoster,
      oppRoster,
      workPool,
      market,
      schedule,
      turn,
      side,
      isBP,
      pctx
    );
    scored.push({
      p: c,
      score: res.total + tieJitter(stateKey, c.id),
      margin: res.total,
      myEval: res.myEval,
      oppEval: res.oppEval,
    });
  }
  scored.sort((a, b) => b.score - a.score);

  return {
    chosen: scored[0].p,
    scored,
    tag: bpPhase1 ? 'bp-phase1-pick' : 'standard-pick',
    bestEval: scored[0].myEval,
    oppEval: scored[0].oppEval,
  };
}

// ---------- Tactical Style & Chinese Reason Formatting ----------

function buildTeamStyle(roster, pctx) {
  if (!roster || roster.length === 0) {
    return {
      key: 'balanced-core',
      label: '攻防均衡',
      summary: '兼顾五位稀缺卡位、空间护框平衡与终局博弈反制',
    };
  }
  let shooters = 0;
  let rimMax = 0;
  let pmMax = 0;
  let pdfSum = 0;
  let hlSum = 0;
  for (let i = 0; i < roster.length; i++) {
    const p = roster[i];
    shooters += p.shootDeg;
    if (p.isBig && p.effIdf > rimMax) rimMax = p.effIdf;
    if (p.pm > pmMax) pmMax = p.pm;
    pdfSum += p.pdf;
    hlSum += p.hlDeg;
  }
  const avgPdf = pdfSum / roster.length;
  const shootRatio = shooters / roster.length;

  if (shootRatio >= 0.78 && roster.length >= 2) {
    return {
      key: 'five-out',
      label: '五外空间',
      summary: '全员拉开外线空间，最大化突破通道与三分火力压制',
    };
  }
  if (rimMax >= 87 && avgPdf >= 82) {
    return {
      key: 'two-way-switch',
      label: '铁血防阵',
      summary: '顶配护框与外线领防构筑立体防线，反制对手核心进攻',
    };
  }
  if (pmMax >= 88 && hlSum <= 2.3) {
    return {
      key: 'twin-engine',
      label: '双核控场',
      summary: '顶级主控串联全队，低负荷高效拼图释放极致化学反应',
    };
  }
  if (rimMax >= 86) {
    return {
      key: 'rim-fortress',
      label: '禁区堡垒',
      summary: '大个护框与篮板统治内线，外围配备充足射手拉开空间',
    };
  }
  return {
    key: 'balanced-core',
    label: '攻防均衡',
    summary: '七维能力无明显短板，顺应池内稀缺性与对手阵容动态反制',
  };
}

function buildPickReason(res, myRoster, oppRoster, pctx) {
  const p = res.chosen;
  const posText = p.isDual ? `${POS_CN[p.pos5]}/${POS_CN[p.pos2]}摇摆` : POS_CN[p.pos5];

  // Identify primary basketball trait of chosen player
  const traits = [];
  if (p.pm >= 86) traits.push('顶级组织');
  if (p.isRimAnchor && p.effIdf >= 85) traits.push('禁区护框');
  if (p.isShooter && p.out >= 84) traits.push('外线空间');
  if (p.pdf >= 85) traits.push('外线领防');
  if (p.cr >= 88) traits.push('自主攻坚');
  if (p.hlDeg < 0.35 && myRoster.length >= 2) traits.push('低负荷拼图');
  const traitStr = traits.length >= 2
    ? `${traits[0]}与${traits[1]}`
    : traits.length === 1
      ? traits[0]
      : '全面攻防战力';

  if (res.tag === 'final-exact') {
    return `终手精准锁位${posText}，以${traitStr}补齐五人最优化学反应与相克优势`;
  }
  if (res.tag === 'minimax-2ply' || res.tag === 'bp-turn16-minimax') {
    return `残局博弈最优解：抢占${posText}卡位，兼顾${traitStr}并反制对手收官`;
  }
  if (res.tag === 'endgame-double-minimax' || res.tag === 'double-pick-pair') {
    const partnerHint = res.partner ? `联动${POS_CN[res.partner.pos5]}` : '双连选联动';
    return `双连选组合优选：拿下${posText}补强${traitStr}，${partnerHint}实现无错位拼图`;
  }
  if (myRoster.length === 0) {
    return `首轮基石抢占稀缺${posText}，以${traitStr}定调全队攻防上限与弹性`;
  }
  if (res.tag === 'bp-phase1-pick') {
    return `一轮选提前锁定${posText}，补足${traitStr}并规避二轮禁人断层风险`;
  }
  if (oppRoster.length >= 2 && res.bestEval && res.oppEval) {
    const edge = dim4Diff(res.bestEval, res.oppEval, pctx.stats);
    if (edge > 1.8) {
      return `精准补位${posText}并强化${traitStr}，同时对对手阵容形成风格相克`;
    }
  }
  return `无错位补强${posText}，凭${traitStr}兼顾七维平衡与球权化学反应`;
}

function buildShortlistReason(p, isFirst) {
  const pos = POS_CN[p.pos5];
  if (p.pm >= 86) return `${pos}顶级串联核心，提升主控峰值`;
  if (p.isRimAnchor && p.isShooter && p.pos5 >= 3) return `稀缺空间护框${pos}，攻防双端拉满`;
  if (p.isRimAnchor && p.pos5 >= 3) return `强力护框篮板${pos}，稳固内线防线`;
  if (p.isShooter && p.pdf >= 83 && p.hlDeg < 0.4) return `低负荷顶级3D${pos}，优化空间与外防`;
  if (p.isDual) return `${pos}/${POS_CN[p.pos2]}双位摇摆，保留排阵弹性`;
  return isFirst ? `${pos}综合契合度与净胜期望最高` : `${pos}备选战力扎实，契合当前拼图`;
}

// ---------- Factory Export ----------

export function createCoach(context) {
  const poolCache = new WeakMap();

  function getPoolCtx(pool, mode) {
    if (pool && pool.players && typeof pool.players === 'object') {
      const cached = poolCache.get(pool.players);
      if (cached && cached.isMixed === Boolean(pool.isMixed || mode === 'mixed')) {
        return cached;
      }
      const built = buildPoolContext(pool, mode);
      poolCache.set(pool.players, built);
      return built;
    }
    return buildPoolContext(pool || { players: [] }, mode);
  }

  return {
    id: 'gemini-neon',
    name: 'Gemini Neon 战术教练',
    tagline: '精确排阵 · 博弈前瞻 · 相克反制',

    decide(draftState) {
      const availIds = (draftState && Array.isArray(draftState.available))
        ? draftState.available
        : [];
      const rawPlayerMap = (draftState && draftState.pool && draftState.pool.playerMap) || null;
      const playerMap = rawPlayerMap && typeof rawPlayerMap.get === 'function' ? rawPlayerMap : null;

      // Hard edge-case guard: empty or single available candidate
      if (availIds.length === 0) {
        return {
          playerId: -1,
          playerName: 'Unknown',
          reason: '当前候选池为空，无法执行有效操作。',
          style: buildTeamStyle([], null),
          shortlist: [],
        };
      }
      if (availIds.length === 1) {
        const onlyId = availIds[0];
        const rawP = playerMap ? playerMap.get(onlyId) : null;
        const pname = (rawP && rawP.name) ? rawP.name : String(onlyId);
        return {
          playerId: onlyId,
          playerName: pname,
          reason: draftState.kind === 'ban'
            ? '候选池仅剩唯一目标，按规则执行最终禁用操作。'
            : '候选池仅剩唯一合法球员，直接锁定完成阵容拼图。',
          style: buildTeamStyle([], null),
          shortlist: [{ playerId: onlyId, name: pname, score: 90.0, reason: '唯一合法候选' }],
        };
      }

      const mode = draftState.mode || ((draftState.pool && draftState.pool.isMixed) ? 'mixed' : 'current');
      const kind = draftState.kind === 'ban' ? 'ban' : 'pick';
      const side = draftState.side === 'red' ? 'red' : 'blue';
      const turn = typeof draftState.turn === 'number' ? draftState.turn : 0;
      const homeIds = Array.isArray(draftState.home) ? draftState.home : [];
      const awayIds = Array.isArray(draftState.away) ? draftState.away : [];
      const banIds = Array.isArray(draftState.bans) ? draftState.bans : [];
      const seed = draftState.seed ? String(draftState.seed) : 'default';

      const pctx = getPoolCtx(draftState.pool, mode);
      const availSet = new Set(availIds);

      // Map available, home, and away IDs to normalized players
      const availNorms = [];
      for (let i = 0; i < availIds.length; i++) {
        const id = availIds[i];
        let np = pctx.byId.get(id);
        if (!np && playerMap && playerMap.has(id)) {
          np = normalizePlayer(playerMap.get(id), pctx.isMixed);
        }
        if (np) availNorms.push(np);
      }

      // Guard if playerMap had unmapped IDs
      if (availNorms.length === 0) {
        const fallbackId = availIds[0];
        return {
          playerId: fallbackId,
          playerName: String(fallbackId),
          reason: '按默认顺位选取合法候选球员完成当前回合决策。',
          style: buildTeamStyle([], pctx),
          shortlist: [{ playerId: fallbackId, name: String(fallbackId), score: 80.0, reason: '合法兜底候选' }],
        };
      }

      const homeRoster = [];
      for (let i = 0; i < homeIds.length; i++) {
        const np = pctx.byId.get(homeIds[i]);
        if (np) homeRoster.push(np);
      }
      const awayRoster = [];
      for (let i = 0; i < awayIds.length; i++) {
        const np = pctx.byId.get(awayIds[i]);
        if (np) awayRoster.push(np);
      }

      const myRoster = side === 'blue' ? homeRoster : awayRoster;
      const oppRoster = side === 'blue' ? awayRoster : homeRoster;

      const isBP = (kind === 'ban') || (banIds.length > 0) || (turn > homeIds.length + awayIds.length);
      const schedule = isBP ? BP_20 : SNAKE_10;

      const stateKey = `${seed}|${mode}|${turn}|${side}|${kind}|${homeIds.join(',')}|${awayIds.join(',')}|${banIds.join(',')}`;

      // ---------- Route to Specialized Solver ----------
      let chosenPlayer = availNorms[0];
      let reason = '';
      let shortlist = [];

      if (kind === 'ban') {
        if (homeRoster.length === 0 && awayRoster.length === 0 && turn <= 3) {
          const res = decidePhase1Ban(availNorms, side, turn, pctx, stateKey);
          chosenPlayer = res.chosen;
          reason = res.reason;
          shortlist = res.shortlist;
        } else if (homeRoster.length >= 3 && awayRoster.length >= 3) {
          const res = decidePhase2Ban(
            homeRoster.slice(0, 3),
            awayRoster.slice(0, 3),
            availNorms,
            side,
            turn,
            pctx,
            stateKey
          );
          chosenPlayer = res.chosen;
          reason = res.reason;
          shortlist = res.shortlist;
        } else {
          // Generalized ban fallback for non-standard partial state
          const market = computeSlotMarket(availNorms);
          const oppPos = analyzePartialPositions(oppRoster);
          const myPos = analyzePartialPositions(myRoster);
          const oppNeeds = summarizePartialNeeds(oppRoster, pctx);
          const ranked = availNorms.map((p) => {
            let s = quickCandidateScore(oppRoster, oppPos, oppNeeds, p, market, myPos, false);
            if (myPos.lockedSlots[p.pos5] && !oppPos.lockedSlots[p.pos5]) s -= 7.0;
            return { p, score: s + tieJitter(stateKey, p.id) };
          });
          ranked.sort((a, b) => b.score - a.score);
          chosenPlayer = ranked[0].p;
          reason = `针对对手阵容空缺封锁顶级${POS_CN[chosenPlayer.pos5]}，限制其核心补强路径`;
          shortlist = ranked.slice(0, Math.min(5, ranked.length)).map((x) => ({
            playerId: x.p.id,
            name: x.p.name,
            score: Number(clamp(x.score, 50, 99.5).toFixed(1)),
            reason: `对手${POS_CN[x.p.pos5]}高危补强目标`,
          }));
        }
      } else {
        // PICK Decision
        let pickRes = null;

        // 1. Exact endgame minimax solver (Snake 7-9, BP 16-19)
        pickRes = decideEndgamePick(myRoster, oppRoster, availNorms, side, turn, isBP, pctx, stateKey);

        // 2. Joint pair optimization on double-pick windows (Snake 1,3,5; BP 5,7)
        if (!pickRes) {
          const isDoublePick =
            turn >= 0 &&
            turn + 1 < schedule.length &&
            schedule[turn].side === side &&
            schedule[turn].kind === 'pick' &&
            schedule[turn + 1].side === side &&
            schedule[turn + 1].kind === 'pick' &&
            myRoster.length <= 3;

          if (isDoublePick) {
            pickRes = decideDoublePick(myRoster, oppRoster, availNorms, side, turn, isBP, schedule, pctx, stateKey);
          }
        }

        // 3. Standard hybrid depleted-completion + full-rollout solver
        if (!pickRes) {
          pickRes = decideStandardPick(myRoster, oppRoster, availNorms, side, turn, isBP, schedule, pctx, stateKey);
        }

        chosenPlayer = pickRes.chosen;
        reason = buildPickReason(pickRes, myRoster, oppRoster, pctx);

        const bestScore = pickRes.scored[0] ? pickRes.scored[0].score : 0;
        shortlist = pickRes.scored.slice(0, Math.min(5, pickRes.scored.length)).map((x, idx) => ({
          playerId: x.p.id,
          name: x.p.name,
          score: Number(clamp(95.5 - (bestScore - x.score) * 3.2, 55, 99.5).toFixed(1)),
          reason: buildShortlistReason(x.p, idx === 0),
        }));
      }

      // Final ironclad legality guard
      let finalId = chosenPlayer && availSet.has(chosenPlayer.id) ? chosenPlayer.id : availIds[0];
      const finalNorm = pctx.byId.get(finalId);
      const rawFinal = playerMap ? playerMap.get(finalId) : null;
      const finalName = (rawFinal && rawFinal.name)
        ? rawFinal.name
        : (finalNorm ? finalNorm.name : String(finalId));

      // Keep reason cleanly within 15-55 chars
      if (!reason || reason.length < 15) {
        reason = kind === 'ban'
          ? `封锁池内高价值${POS_CN[finalNorm ? finalNorm.pos5 : 2]}核心，压低对手终局阵容战力上限`
          : `补强球队关键${POS_CN[finalNorm ? finalNorm.pos5 : 2]}位置，提升五人攻防均衡与化学反应`;
      } else if (reason.length > 55) {
        reason = reason.slice(0, 54) + '。';
      }

      const nextStyleRoster = kind === 'pick' && finalNorm ? myRoster.concat(finalNorm) : myRoster;

      return {
        playerId: finalId,
        playerName: finalName,
        reason,
        style: buildTeamStyle(nextStyleRoster, pctx),
        shortlist: shortlist.filter((item) => availSet.has(item.playerId)),
      };
    },
  };
}
