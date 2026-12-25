export const dims = ['creation', 'spacing', 'rim', 'perimeter', 'playmaking', 'rebounding', 'efficiency'];
export const labels = {
  creation: '持球创造',
  spacing: '空间',
  rim: '护框（代理）',
  perimeter: '外线换防',
  playmaking: '组织',
  rebounding: '篮板',
  efficiency: '效率',
};

export function makeEngine(players) {
  const fields = {
    load: (p) => p.per36.load,
    astRatio: (p) => p.astRatio,
    tpa: (p) => p.per36.tpa,
    tp: (p) => p.tpShrunk,
    blk: (p) => p.per36.blk,
    reb: (p) => p.per36.reb,
    height: (p) => p.heightCm,
    stl: (p) => p.per36.stl,
    sh: (p) => Math.max(0, 1 - Math.abs(p.heightCm - 201) / 18),
    astTo: (p) => p.astTo,
    ts: (p) => p.ts,
    per: (p) => p.per,
    rating: (p) => p.nbaRating,
    mpg: (p) => p.mpg,
  };
  const stats = Object.fromEntries(
    Object.entries(fields).map(([k, f]) => {
      const vals = players.map(f).filter(Number.isFinite);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length) || 1;
      return [k, { mean, sd }];
    }),
  );
  const z = (p, k) => {
    const value = fields[k](p);
    return Number.isFinite(value) ? (value - stats[k].mean) / stats[k].sd : 0;
  };
  function measure(p) {
    const d = {
      creation: 0.6 * z(p, 'load') + 0.4 * z(p, 'astRatio'),
      spacing: 0.75 * z(p, 'tpa') + 0.25 * z(p, 'tp'),
      rim: 0.5 * z(p, 'blk') + 0.3 * z(p, 'reb') + 0.2 * z(p, 'height'),
      perimeter: 0.6 * z(p, 'stl') + 0.4 * z(p, 'sh'),
      playmaking: 0.5 * z(p, 'astRatio') + 0.5 * z(p, 'astTo'),
      rebounding: z(p, 'reb'),
      efficiency: 0.7 * z(p, 'ts') + 0.3 * z(p, 'per'),
    };
    const hit = {
      creation: d.creation >= 0.8,
      spacing: p.per36.tpa >= 4 && p.tpShrunk >= 0.345,
      rim: p.per36.blk >= 1.2 || (p.heightCm >= 208 && p.per36.reb >= 8),
      perimeter: fields.sh(p) >= 0.7 && p.per36.stl >= 1,
      playmaking: p.astRatio >= 0.20 && p.astTo >= 1.8,
      rebounding: p.per36.reb >= 9,
      efficiency: p.ts >= 0.565 && p.per >= 15,
    };
    return { z: d, hit, value: 0.5 * z(p, 'per') + 0.3 * z(p, 'rating') + 0.2 * z(p, 'mpg') };
  }
  const rates = Object.fromEntries(dims.map((d) => [d, players.filter((p) => measure(p).hit[d]).length / players.length]));
  function analyze(team) {
    const avgZ = Object.fromEntries(dims.map((d) => [d, team.length ? team.reduce((s, p) => s + measure(p).z[d], 0) / team.length : 0]));
    const counts = Object.fromEntries(dims.map((d) => [d, team.filter((p) => measure(p).hit[d]).length]));
    const eligible = dims.filter((d) => rates[d] >= 0.3 && rates[d] <= 0.85).sort((a, b) => avgZ[a] - avgZ[b]);
    const shortfall = eligible.length && avgZ[eligible[0]] < -0.4 ? eligible[0] : null;
    const weak = [];
    const strong = [];
    if (!counts.creation) weak.push('没有稳定进攻发起点');
    if (counts.creation >= 3 && team.filter((p) => p.per36.load >= 30).length >= 2) weak.push('球权过载，需要有人改打无球');
    if (counts.spacing <= 1) weak.push('空间拥堵，突破和挡拆会被压缩');
    if (counts.spacing >= 3) strong.push('空间资源充足');
    if (!counts.rim) weak.push('禁区缺少保护（代理指标口径）');
    if (counts.perimeter <= 1) weak.push('换防资源不足');
    if (counts.perimeter >= 3) strong.push('换防弹性好');
    if (!counts.playmaking) weak.push('缺少二次组织');
    if (counts.rebounding <= 1) weak.push('后场板保护差');
    if (team.length && team.reduce((s, p) => s + p.ts, 0) / team.length < 0.55) weak.push('整体出手质量偏低');
    return { avgZ, counts, shortfall, weak, strong };
  }
  function rank(team, candidates) {
    const a = analyze(team);
    return candidates
      .map((p) => {
        const m = measure(p);
        let bonus = dims.reduce((s, d) => s + (d === a.shortfall ? 5 : 2) * Math.max(-3, Math.min(3, m.z[d] - a.avgZ[d])), 0);
        if (a.shortfall && !a.counts[a.shortfall] && m.hit[a.shortfall]) bonus += 10;
        bonus = Math.max(-15, Math.min(30, bonus));
        return { player: p, score: m.value + bonus, reason: a.shortfall ? `补强${labels[a.shortfall]}` : '提升阵容综合能力' };
      })
      .sort((a, b) => b.score - a.score);
  }
  return { measure, analyze, rank, rates };
}
