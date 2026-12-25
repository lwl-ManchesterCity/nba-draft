import { adjustedRebounds } from '../../src/engine/league-misses.mjs';
import { relativeTs, roleScale } from '../../src/engine/league-ts.mjs';
import { dims, labels } from './synergy.mjs';

const finite = Number.isFinite;
const specs = {
  creation: [['load', 0.6], ['astRatio', 0.4]],
  spacing: [['tpa', 0.75], ['tp', 0.25]],
  rim: [['blk', 0.5], ['reb', 0.3], ['height', 0.2]],
  perimeter: [['stl', 0.6], ['sh', 0.4]],
  playmaking: [['astRatio', 0.5], ['astTo', 0.5]],
  rebounding: [['reb', 1]],
  efficiency: [['ts', 0.7], ['per', 0.3]],
};
const scaled = (p, value, key) => {
  const scale = roleScale(p, key);
  return finite(value) && finite(scale) ? value / scale : null;
};
const fields = {
  load: (p) => p.per36?.load,
  astRatio: (p) => p.astRatio,
  tpa: (p) => p.per36?.tpa,
  tp: (p) => p.tpShrunk,
  blk: (p) => scaled(p, p.per36?.blk, 'blk'),
  reb: (p) => scaled(p, adjustedRebounds(p), 'reb'),
  height: (p) => p.heightCm,
  stl: (p) => scaled(p, p.per36?.stl, 'stl'),
  sh: (p) => (finite(p.heightCm) ? Math.max(0, 1 - Math.abs(p.heightCm - 201) / 18) : null),
  astTo: (p) => p.astTo,
  ts: (p) => relativeTs(p),
  per: (p) => p.per,
  mpg: (p) => p.mpg,
  pts: (p) => p.pts,
  ast: (p) => scaled(p, p.ast, 'ast'),
};

export function makeMixedEngine(players) {
  const stats = Object.fromEntries(
    Object.entries(fields).map(([key, fn]) => {
      const v = players.map(fn).filter(finite);
      const mean = v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
      const sd = v.length >= 20 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) : null;
      return [key, { mean, sd: sd || null }];
    }),
  );
  const z = (p, key) => {
    const v = fields[key](p);
    const s = stats[key];
    return finite(v) && finite(s.mean) && finite(s.sd) ? (v - s.mean) / s.sd : null;
  };
  function measure(p) {
    const scores = Object.fromEntries(
      dims.map((d) => {
        const parts = specs[d].map(([k, w]) => [z(p, k), w]);
        return [d, parts.every(([v]) => finite(v)) ? parts.reduce((n, [v, w]) => n + v * w, 0) : null];
      }),
    );
    const valueParts = [['pts', 0.4], ['reb', 0.2], ['ast', 0.2], ['ts', 0.2]]
      .map(([k, w]) => [z(p, k), w])
      .filter(([v]) => finite(v));
    const value = valueParts.length
      ? valueParts.reduce((n, [v, w]) => n + v * w, 0) / valueParts.reduce((n, [, w]) => n + w, 0)
      : null;
    return {
      z: scores,
      hit: Object.fromEntries(dims.map((d) => [d, finite(scores[d]) ? scores[d] >= 0.8 : null])),
      value,
    };
  }
  function analyze(team) {
    const ms = team.map(measure);
    const avgZ = Object.fromEntries(
      dims.map((d) => {
        const v = ms.map((m) => m.z[d]).filter(finite);
        return [d, v.length === team.length && v.length ? v.reduce((a, b) => a + b, 0) / v.length : null];
      }),
    );
    const coverage = Object.fromEntries(dims.map((d) => [d, ms.filter((m) => m.hit[d] !== null).length]));
    const counts = Object.fromEntries(
      dims.map((d) => {
        const valid = ms.filter((m) => m.hit[d] !== null);
        return [d, valid.length >= 3 ? (5 * valid.filter((m) => m.hit[d]).length) / valid.length : null];
      }),
    );
    const known = dims.filter((d) => finite(avgZ[d])).sort((a, b) => avgZ[a] - avgZ[b]);
    return { avgZ, counts, coverage, shortfall: known.length && avgZ[known[0]] < -0.4 ? known[0] : null, weak: [], strong: [] };
  }
  function rank(team, candidates) {
    const a = analyze(team);
    return candidates
      .map((player) => {
        const m = measure(player);
        const bonus = dims.reduce((s, d) => s + (finite(m.z[d]) && finite(a.avgZ[d]) ? Math.max(-3, Math.min(3, m.z[d] - a.avgZ[d])) : 0), 0);
        return {
          player,
          score: (m.value ?? -10) + bonus,
          reason: a.shortfall && finite(m.z[a.shortfall]) ? `参考${labels[a.shortfall]}补强` : '按可用赛季数据选择',
        };
      })
      .sort((a, b) => b.score - a.score);
  }
  return { measure, analyze, rank };
}
