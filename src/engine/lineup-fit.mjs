import { adjustedRebounds } from './league-misses.mjs';

const valid = (n) => typeof n === 'number' && Number.isFinite(n);
const creatorScore = (p) =>
  valid(p.profile?.ratings?.playmaking)
    ? p.profile.ratings.playmaking + (p.per36?.load ?? 0) * 0.25
    : (p.astRatio ?? 0) * 20 + (p.per36?.load ?? 0) * 0.08;

export function lineupFit(players, mixed = false) {
  const reb = (p) => (mixed ? adjustedRebounds(p) : p.per36?.reb);
  const loadCutoff = mixed ? 27.5 : 24.5;
  const team = players.filter(Boolean);

  const isCreator = (p) => (p.profile?.traits ? !!p.profile.traits.isCreator : (p.ast ?? 0) >= 4);
  const isHigh = (p) => (p.profile?.traits ? !!p.profile.traits.isHighLoad : valid(p.per36?.load) && p.per36.load >= loadCutoff);
  const isShooter = (p) =>
    p.profile?.traits
      ? !!p.profile.traits.isShooter
      : valid(p.per36?.tpa) && valid(p.tpPct) && p.per36.tpa >= 4 && p.tpPct >= 0.34;
  const isReb = (p) => (p.profile?.traits ? !!p.profile.traits.isRebounder : valid(reb(p)) && reb(p) >= 9);
  const isRim = (p) =>
    p.profile?.traits
      ? !!p.profile.traits.isRimAnchor
      : (!mixed && valid(p.rimDifferential) && p.rimDifferential >= 0.03) || (valid(p.per36?.blk) && p.per36.blk >= 1.2);
  const isInside = (p) =>
    p.profile?.traits
      ? !!p.profile.traits.isNonSpacingCenter
      : valid(p.per36?.tpa) && p.per36.tpa < 2 && p.position === 'C';

  const creators = [...team].sort((a, b) => creatorScore(b) - creatorScore(a));
  const qualifiedCreators = team.filter(isCreator);
  const high = team.filter(isHigh);
  const shooters = team.filter(isShooter);
  const rebounders = team.filter(isReb);
  const rim = team.filter(isRim);
  const inside = team.filter(isInside);
  const offball = team.filter((p) => valid(p.offballPpp) || valid(p.spotPpp) || valid(p.cutTransitionPpp));
  const missingOffball = team.filter((p) => !valid(p.offballPpp) && !valid(p.spotPpp) && !valid(p.cutTransitionPpp));

  const needs = [];
  if (!team.length) {
    needs.push('先寻找进攻发起点');
  } else {
    if (!qualifiedCreators.length) needs.push('缺少稳定组织点');
    if (shooters.length < 2) needs.push(team.some((p) => !p.profile && (!valid(p.per36?.tpa) || !valid(p.tpPct))) ? '外线投射数据不足' : '关注外线投射');
    if (!rebounders.length) needs.push('关注篮板保护');
    if (!rim.length) needs.push(team.some((p) => !p.profile && !valid(p.per36?.blk)) ? '盖帽数据不足' : '关注篮下防守');
    if (high.length >= 3) needs.push('多名高负荷球员，需考虑球权分工');
    if (inside.length >= 2) needs.push('多名低三分出手中锋，注意篮下空间');
  }

  return {
    needs,
    creators: (qualifiedCreators.length >= 2
      ? qualifiedCreators
      : [...qualifiedCreators, ...creators.filter((p) => !qualifiedCreators.includes(p))]
    )
      .slice(0, 2)
      .map((p) => p.name),
    qualifiedCreators: qualifiedCreators.map((p) => p.name),
    high: high.map((p) => p.name),
    shooters: shooters.map((p) => p.name),
    rebounders: rebounders.map((p) => p.name),
    rim: rim.map((p) => p.name),
    inside: inside.map((p) => p.name),
    offball: offball.map((p) => p.name),
    missingOffball: missingOffball.map((p) => p.name),
  };
}

export function candidateFit(team, p, mixed = false) {
  const before = lineupFit(team, mixed);
  const after = lineupFit([...team, p], mixed);
  const added = [];
  if (after.qualifiedCreators.length > before.qualifiedCreators.length && !before.qualifiedCreators.length) {
    added.push('提供组织选择');
  }
  if (after.shooters.length > before.shooters.length) added.push('增加外线投射选择');
  if (after.rebounders.length > before.rebounders.length) added.push('增加篮板资源');
  if (after.rim.length > before.rim.length) added.push('增加护框资源');
  const risks = after.needs.filter((n) => !before.needs.includes(n) && (n.includes('球权分工') || n.includes('篮下空间')));
  return { added, risks };
}
