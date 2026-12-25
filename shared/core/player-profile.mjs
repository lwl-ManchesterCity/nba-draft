/**
 * 2K 风格统一球员能力画像层（Single Source of Truth）
 *
 * 将任意球员（NBA 2K26 球员、或 2026 届新秀常规赛样本）标准化为统一的 0–99 能力画像
 * （ovr + 七维攻防能力 + 统一角色标签 + 统一五位置主/副位）：
 * - NBA 2K26 球员：直读 `ratings2k` 真实属性与主/副位置（pos1 / pos2）；
 * - 2026 届新秀（无 2K26 条目）：基于 388 名现役 2K26 球员拟合的 OLS 同量纲回归模型
 *   （含小样本收缩），消除与 2K26 评分的系统性量纲偏差；
 * - 角色标签统一由最终七维能力与主/副位置推导，保证 `isShooter` 与 `isNonSpacingCenter` 严格互斥；
 * - 导出统一的 `slotMismatchCost`，供自动排阵与裁判引擎共享同一套位置错位规则。
 */

import { adjustedRebounds } from '../../src/engine/league-misses.mjs';

const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export const SLOT_NAMES = ['PG', 'SG', 'SF', 'PF', 'C'];
export const SLOT_RANK = { PG: 0, SG: 1, SF: 2, PF: 3, C: 4 };

/**
 * 统一有效持球负荷（解决 1978 年前历史巨星缺少失误统计导致 per36.load 缺失的问题）
 * 当 `per36.load` 缺失时，采用混合池 137 名完整球员拟合的 OLS 估算并限制在合理区间 [14, 36]。
 */
export function effectiveLoad(p) {
  if (finite(p.per36?.load)) return { value: p.per36.load, estimated: false };
  const pts = finite(p.pts) ? p.pts : 12;
  const ast = finite(p.ast) ? p.ast : 2.5;
  return { value: clamp(3.91 + 0.7722 * pts + 0.1468 * ast, 14, 36), estimated: true };
}

export function estimatedPos5(p) {
  if (p.ratings2k?.pos1 && p.ratings2k.pos1 in SLOT_RANK) return p.ratings2k.pos1;
  return p.position === 'C'
    ? 'C'
    : p.position === 'G'
      ? (p.ast ?? 0) >= 4
        ? 'PG'
        : 'SG'
      : (p.heightCm ?? 200) >= 205
        ? 'PF'
        : 'SF';
}

/**
 * 统一位置错位代价（自动排阵与裁判引擎唯一口径）
 * - 命中主位置或副位置：dist = 0，错位代价 0
 * - 相差 1 位：代价 2.0
 * - 相差 2 位：代价 7.5
 * - 相差 3 位及以上：代价 dist * 5.0（严格阻止纯中锋落位控卫等极端错位）
 */
export function slotMismatchDetail(p, slotIdx) {
  const pos1 = p.profile?.pos5 || p.ratings2k?.pos1 || estimatedPos5(p);
  const pos2 = p.profile?.pos2 || p.ratings2k?.pos2 || null;
  const r1 = SLOT_RANK[pos1] ?? 2;
  const r2 = pos2 && pos2 in SLOT_RANK ? SLOT_RANK[pos2] : null;
  const d1 = Math.abs(r1 - slotIdx);
  const d2 = r2 !== null ? Math.abs(r2 - slotIdx) : 99;
  const dist = Math.min(d1, d2);
  const primaryMatch = d1 === 0;
  const secondaryMatch = d1 > 0 && d2 === 0;
  const cost = dist === 0 ? 0 : dist === 1 ? 2.0 : dist === 2 ? 7.5 : dist * 5.0;
  return { dist, cost, severe: dist >= 2, primaryMatch, secondaryMatch };
}

/**
 * 从统一 0–99 能力画像推导展示/筛选用角色标签（2K 球员与新秀 100% 同口径）
 * 保证 `isShooter` 与 `isNonSpacingCenter` 严格互斥。
 */
export function deriveTraits(p, ratings, pos1, pos2, highLoadCutoff) {
  const isBig = pos1 === 'C' || pos1 === 'PF' || pos2 === 'C' || pos2 === 'PF';
  const loadInfo = effectiveLoad(p);
  const isHighLoad = loadInfo.value >= highLoadCutoff;
  const isCreator = finite(ratings.playmaking)
    ? ratings.playmaking >= 78
    : finite(p.ast) && p.ast >= 4.5;
  const isShooter = finite(ratings.outside)
    ? ratings.outside >= 80
    : finite(p.per36?.tpa) && finite(p.tpPct) && p.per36.tpa >= 4.0 && p.tpPct >= 0.34;
  const isRimAnchor = isBig && (finite(ratings.interiorDef)
    ? ratings.interiorDef >= 78
    : finite(p.per36?.blk) && p.per36.blk >= 1.4);
  const isRebounder = finite(ratings.rebounding)
    ? ratings.rebounding >= 78
    : finite(p.per36?.reb) && p.per36.reb >= 9.0;
  const isNonSpacingCenter =
    pos1 === 'C' &&
    !isShooter &&
    (finite(ratings.outside) ? ratings.outside < 72 : finite(p.per36?.tpa) && p.per36.tpa < 1.5);

  return {
    isHighLoad,
    isCreator,
    isShooter,
    isRimAnchor,
    isRebounder,
    isNonSpacingCenter,
  };
}

/**
 * 基于 388 名现役 NBA 2K26 球员拟合的同量纲 OLS 校准模型（均值偏差 ≈ 0）
 * 仅用于无 2K26 条目的 2026 届新秀或原始统计测试对象；小样本（gp < 30）向基准收缩。
 */
function calibrateFromStats(p, isMixed) {
  const pts = finite(p.pts) ? p.pts : 10;
  const reb = finite(p.reb) ? p.reb : 4;
  const ast = finite(p.ast) ? p.ast : 2.5;
  const per = finite(p.per) ? p.per : 14;
  const tsPct = finite(p.ts) ? p.ts * 100 : 56;
  const load = finite(p.per36?.load) ? p.per36.load : 18;
  const tpa = finite(p.per36?.tpa) ? p.per36.tpa : null;
  const tpPct100 = finite(p.tpShrunk ?? p.tpPct) ? (p.tpShrunk ?? p.tpPct) * 100 : null;
  const astTo = finite(p.astTo) ? Math.min(p.astTo, 5) : 1.8;
  const heightCm = finite(p.heightCm) ? p.heightCm : 200;
  const reb36 = finite(isMixed ? adjustedRebounds(p) : p.per36?.reb)
    ? (isMixed ? adjustedRebounds(p) : p.per36.reb)
    : reb * 1.25;
  const blk36 = finite(p.per36?.blk) ? p.per36.blk : null;
  const stl36 = finite(p.per36?.stl) ? p.per36.stl : null;
  const isC = p.position === 'C' ? 1 : 0;
  const isG = p.position === 'G' ? 1 : 0;

  const seasonYear = Number(String(p.seasons?.[0]?.season ?? '').slice(0, 4));
  const preThreeEra = isMixed && seasonYear > 0 && seasonYear < 1979 && !finite(tpa);
  const preBlkEra = isMixed && seasonYear > 0 && seasonYear < 1973 && !finite(blk36);
  const preStlEra = isMixed && seasonYear > 0 && seasonYear < 1973 && !finite(stl36);

  // Fully continuous Bayesian shrinkage across all game counts (eliminates any 29->30 cliff)
  const gp = finite(p.gp) && p.gp > 0 ? p.gp : 50;
  const shrink = gp / (gp + 6);
  const mixPrior = (val, prior) => (val === null ? null : Math.round(clamp(val * shrink + prior * (1 - shrink), 30, 96)));

  const rawCreation = 56.75 + 0.2832 * pts + 0.5297 * load + 1.3104 * ast;
  const rawOutside = preThreeEra
    ? null
    : 55.13 + 1.5708 * (tpa ?? 3.5) + 0.3918 * (tpPct100 ?? 34) - 4.6953 * isC;
  const rawPlaymaking = 149.44 + 4.7986 * ast + 0.8375 * astTo - 0.5004 * heightCm;
  const rawEfficiency = 44.36 + 0.1763 * tsPct + 0.0608 * per + 1.3176 * pts;
  const rawInteriorDef = preBlkEra
    ? null
    : -41.43 + 10.1468 * (blk36 ?? 0.6) + 0.431 * heightCm + 1.2348 * reb36 - 2.523 * isC;
  const rawPerimeterDef = preStlEra
    ? null
    : 135.60 + 13.6717 * (stl36 ?? 1.0) - 0.4454 * heightCm - 1.2758 * isG;
  const rawRebounding = -6.43 + 4.1415 * reb36 + 0.1849 * heightCm;
  const rawOvr = 64.77 + 0.646 * pts + 0.2153 * per + 0.3763 * reb + 0.3433 * ast;

  return {
    ovr: Math.round(clamp(rawOvr * shrink + 74 * (1 - shrink), 66, 97)),
    ratings: {
      creation: mixPrior(rawCreation, 70),
      outside: mixPrior(rawOutside, 72),
      playmaking: mixPrior(rawPlaymaking, 64),
      efficiency: mixPrior(rawEfficiency, 70),
      interiorDef: mixPrior(rawInteriorDef, 58),
      perimeterDef: mixPrior(rawPerimeterDef, 63),
      rebounding: mixPrior(rawRebounding, 58),
    },
  };
}

export function buildPlayerProfile(p, { isMixed = false } = {}) {
  const highLoadCutoff = isMixed ? 27.5 : 24.5;

  // Direct NBA 2K26 ratings passthrough
  if (p.ratings2k && finite(p.ratings2k.ovr)) {
    const r = p.ratings2k;
    const pos1 = r.pos1 && r.pos1 in SLOT_RANK ? r.pos1 : estimatedPos5(p);
    const pos2 = r.pos2 && r.pos2 in SLOT_RANK ? r.pos2 : null;
    const ratings = {
      creation: finite(r.creation) ? Math.round(clamp(r.creation, 25, 99)) : null,
      outside: finite(r.outside) ? Math.round(clamp(r.outside, 25, 99)) : null,
      playmaking: finite(r.playmaking) ? Math.round(clamp(r.playmaking, 25, 99)) : null,
      efficiency: finite(r.efficiency) ? Math.round(clamp(r.efficiency, 25, 99)) : null,
      interiorDef: finite(r.interiorDef) ? Math.round(clamp(r.interiorDef, 25, 99)) : null,
      perimeterDef: finite(r.perimeterDef) ? Math.round(clamp(r.perimeterDef, 25, 99)) : null,
      rebounding: finite(r.rebounding) ? Math.round(clamp(r.rebounding, 25, 99)) : null,
    };
    return {
      source: '2k',
      pos5: pos1,
      pos2,
      ovr: Math.round(clamp(r.ovr, 60, 99)),
      ratings,
      traits: deriveTraits(p, ratings, pos1, pos2, highLoadCutoff),
      highLoadCutoff,
    };
  }

  // OLS-calibrated fallback (2026 Draft rookies / raw test objects)
  const pos1 = estimatedPos5(p);
  const pos2 = null;
  const calibrated = calibrateFromStats(p, isMixed);
  return {
    source: isMixed ? 'calibrated-mixed' : 'calibrated-current',
    pos5: pos1,
    pos2,
    ovr: calibrated.ovr,
    ratings: calibrated.ratings,
    traits: deriveTraits(p, calibrated.ratings, pos1, pos2, highLoadCutoff),
    highLoadCutoff,
  };
}
