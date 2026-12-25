/**
 * 2K 风格统一球员能力画像层（Single Source of Truth）
 *
 * 将任意球员（现役双赛季+追踪、混合历史代表赛季、或未来直接导入的 NBA 2K 属性表）
 * 标准化为统一的 0–99 能力画像（ovr + 七维攻防能力 + 校准角色标签）：
 * - 若球员对象已带 `ratings2k`，优先直读（零代码改动切换纯 2K 数据源）；
 * - 否则按现实篮球量纲将真实统计与高覆盖追踪数据映射至 25–99 区间，
 *   彻底淘汰全联盟 z-score 挤压与 2K 魔改硬编码补丁。
 */

import { adjustedRebounds } from '../../src/engine/league-misses.mjs';
import { relativeTs } from '../../src/engine/league-ts.mjs';

const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const scale = (x, lo, hi, outLo = 30, outHi = 99) => {
  if (!finite(x)) return null;
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return outLo + t * (outHi - outLo);
};

function weightedBlend(parts) {
  let num = 0;
  let den = 0;
  for (const [val, w] of parts) {
    if (finite(val) && w > 0) {
      num += val * w;
      den += w;
    }
  }
  return den > 0 ? Math.round(clamp(num / den, 25, 99)) : null;
}

export function estimatedPos5(p) {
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

export function buildPlayerProfile(p, { isMixed = false } = {}) {
  const highLoadCutoff = isMixed ? 27.5 : 24.5;
  const rebVal = isMixed ? adjustedRebounds(p) ?? p.per36?.reb : p.per36?.reb;

  const traits = {
    isHighLoad: finite(p.per36?.load) && p.per36.load >= highLoadCutoff,
    isCreator: (finite(p.ast) && p.ast >= 4.0) || (finite(p.potentialMetric) && p.potentialMetric >= 9.5),
    isShooter: finite(p.per36?.tpa) && finite(p.tpPct) && p.per36.tpa >= 4.0 && p.tpPct >= 0.34,
    isRimAnchor: isMixed
      ? finite(p.per36?.blk) && p.per36.blk >= 1.4
      : (finite(p.rimDifferential) && p.rimDifferential >= 0.03) || (finite(p.per36?.blk) && p.per36.blk >= 1.3),
    isRebounder: finite(rebVal) && rebVal >= 9.0,
    isNonSpacingCenter: p.position === 'C' && finite(p.per36?.tpa) && p.per36.tpa < 2.0,
  };

  // Direct 2K ratings passthrough when available
  if (p.ratings2k && finite(p.ratings2k.ovr)) {
    const r = p.ratings2k;
    return {
      source: '2k',
      pos5: estimatedPos5(p),
      ovr: Math.round(clamp(r.ovr, 60, 99)),
      ratings: {
        creation: finite(r.creation) ? Math.round(clamp(r.creation, 25, 99)) : null,
        outside: finite(r.outside) ? Math.round(clamp(r.outside, 25, 99)) : null,
        playmaking: finite(r.playmaking) ? Math.round(clamp(r.playmaking, 25, 99)) : null,
        efficiency: finite(r.efficiency) ? Math.round(clamp(r.efficiency, 25, 99)) : null,
        interiorDef: finite(r.interiorDef) ? Math.round(clamp(r.interiorDef, 25, 99)) : null,
        perimeterDef: finite(r.perimeterDef) ? Math.round(clamp(r.perimeterDef, 25, 99)) : null,
        rebounding: finite(r.rebounding) ? Math.round(clamp(r.rebounding, 25, 99)) : null,
      },
      traits,
      highLoadCutoff,
    };
  }

  // 1. Creation (持球创造 / 突破得分)
  const creation = weightedBlend([
    [scale(p.pts, 4, 33, 42, 99), 0.45],
    [scale(p.per36?.load, 10, 31, 40, 98), 0.35],
    [isMixed ? null : scale(p.driveMetric, 0.28, 0.86, 45, 98), 0.20],
  ]);

  // 2. Outside Shooting (外线投射 / 空间) — strictly real stats, no fake 2K overrides
  const seasonYear = Number(String(p.seasons?.[0]?.season ?? '').slice(0, 4));
  const preThreeEra = isMixed && seasonYear > 0 && seasonYear < 1979 && !finite(p.per36?.tpa);
  const outside = preThreeEra
    ? null
    : weightedBlend([
        [scale(p.per36?.tpa, 0, 10.5, 25, 99), 0.55],
        [scale(p.tpShrunk ?? p.tpPct, 0.24, 0.43, 25, 99), 0.45],
      ]);

  // 3. Playmaking (组织传球 — uses 100%-coverage potentialMetric in current mode!)
  const playmaking = weightedBlend([
    [scale(p.ast, 0.5, 11.0, 35, 99), 0.45],
    [isMixed ? null : scale(p.potentialMetric, 2.0, 19.0, 38, 99), 0.35],
    [scale(p.astTo, 0.7, 4.2, 40, 96), 0.20],
  ]);

  // 4. Efficiency (终结效率)
  const tsScore = isMixed
    ? scale(relativeTs(p), -0.08, 0.11, 40, 99)
    : scale(p.ts, 0.48, 0.69, 40, 99);
  const efficiency = weightedBlend([
    [tsScore, 0.65],
    [scale(p.per, 9, 31, 42, 99), 0.35],
  ]);

  // 5. Interior Defense (内线护框 — uses 99%-coverage rimDifferential in current mode!)
  const preBlkEra = isMixed && seasonYear > 0 && seasonYear < 1973 && !finite(p.per36?.blk);
  const interiorDef = preBlkEra
    ? null
    : weightedBlend([
        [isMixed ? null : scale(p.rimDifferential, -0.07, 0.13, 35, 99), 0.50],
        [scale(p.per36?.blk, 0.0, 3.2, 32, 99), isMixed ? 0.68 : 0.32],
        [scale(p.heightCm, 188, 222, 35, 96), isMixed ? 0.32 : 0.18],
      ]);

  // 6. Perimeter Defense (外线防守 — uses real perimeterMetric + defenseMetric + steals/deflections!)
  const preStlEra = isMixed && seasonYear > 0 && seasonYear < 1973 && !finite(p.per36?.stl);
  const perimeterDef = preStlEra
    ? null
    : weightedBlend([
        [isMixed ? null : scale(p.perimeterMetric, -0.055, 0.075, 40, 98), 0.32],
        [isMixed ? null : scale(p.defenseMetric, -0.055, 0.075, 40, 98), 0.28],
        [scale(p.per36?.stl, 0.45, 2.5, 40, 98), isMixed ? 0.68 : 0.22],
        [isMixed ? null : scale(p.hustle_deflections, 1.0, 4.8, 42, 97), 0.18],
        [isMixed ? scale(1 - Math.abs((p.heightCm ?? 200) - 201) / 22, 0.2, 1.0, 48, 86) : null, 0.32],
      ]);

  // 7. Rebounding (篮板保护 — era-calibrated in mixed mode)
  const rebounding = weightedBlend([
    [scale(rebVal, 2.5, 14.5, 35, 99), 0.75],
    [scale(p.dreb36, 1.8, 10.5, 35, 99), 0.25],
  ]);

  // Overall OVR (68–99, anchored to realistic 2K tiers)
  const coreRatings = [creation, outside, playmaking, efficiency, interiorDef, perimeterDef, rebounding].filter(finite);
  const avgCore = coreRatings.length ? coreRatings.reduce((a, b) => a + b, 0) / coreRatings.length : 72;
  const peakStarBoost = weightedBlend([
    [scale(p.per, 10, 31.5, 68, 99), 0.48],
    [scale(p.pts, 6, 33, 68, 99), 0.32],
    [avgCore, 0.20],
  ]);
  const ovr = Math.round(clamp(peakStarBoost ?? 75, 68, 99));

  return {
    source: isMixed ? 'calibrated-mixed' : 'calibrated-current',
    pos5: estimatedPos5(p),
    ovr,
    ratings: {
      creation,
      outside,
      playmaking,
      efficiency,
      interiorDef,
      perimeterDef,
      rebounding,
    },
    traits,
    highLoadCutoff,
  };
}
