/**
 * 0 号内置 NBA 基准教练（纯算法，零外部 API 依赖）
 *
 * 统一接管 Pick 与 Ban：
 * - Pick：个人战力 + 五位置补空 + 阵容短板补强 + 球权/空间冲突控制 + 对手核心反制
 * - Ban：一轮封锁稀缺核心，二轮定向卡对手位置空缺与组织/投射/护框短板
 */

import { lineupFit } from '../../src/engine/lineup-fit.mjs';
import { dims, labels } from '../../shared/core/synergy.mjs';

const finite = Number.isFinite;

function pos5(p) {
  return p.position === 'C' ? 'C' : p.position === 'G' ? ((p.ast ?? 0) >= 4 ? 'PG' : 'SG') : ((p.heightCm ?? 200) >= 205 ? 'PF' : 'SF');
}

function traitsOf(p) {
  const t = [];
  if ((p.ast ?? 0) >= 4) t.push('组织');
  if ((p.per36?.tpa ?? 0) >= 4 && (p.tpPct ?? 0) >= 0.34) t.push('外线投射');
  if ((p.per36?.load ?? 0) >= 30) t.push('高持球负荷');
  if ((p.per36?.reb ?? 0) >= 9) t.push('篮板');
  if ((p.per36?.blk ?? 0) >= 1.2) t.push('盖帽');
  return t;
}

export function createBuiltinCoach() {
  return {
    id: 'builtin',
    name: 'NBA 基准教练',
    tagline: '位置补空 · 阵容适配 · 针对性禁选',
    decide(draftState) {
      const { kind, side, home = [], away = [], available = [], turn = 0, pool } = draftState;
      const { playerMap, engine, isMixed } = pool;
      const ownIds = side === 'blue' ? home : away;
      const oppIds = side === 'blue' ? away : home;
      const own = ownIds.map((id) => playerMap.get(id)).filter(Boolean);
      const opp = oppIds.map((id) => playerMap.get(id)).filter(Boolean);
      const candidates = available.map((id) => playerMap.get(id)).filter(Boolean);
      if (!candidates.length) return null;

      if (kind === 'ban') {
        const oppRoles = new Set(opp.map(pos5));
        const oppFit = lineupFit(opp, isMixed);
        const ownFit = lineupFit(own, isMixed);
        const oppHasCreator = opp.some((p) => (p.ast ?? 0) >= 4);
        const ownHasCreator = own.some((p) => (p.ast ?? 0) >= 4);

        const scored = candidates
          .map((p) => {
            const role = pos5(p);
            const tr = traitsOf(p);
            const m = engine.measure(p);
            const baseVal = finite(m.value) ? m.value : -2;
            const missingRole = turn >= 10 && opp.length > 0 && !oppRoles.has(role);
            const fillsSpacing = opp.length > 0 && oppFit.shooters.length < 2 && tr.includes('外线投射');
            const fillsCreator = opp.length > 0 && !oppHasCreator && tr.includes('组织');
            const fillsRim = opp.length > 0 && oppFit.rim.length === 0 && tr.includes('盖帽');
            const oppLoadOverlap = oppFit.high.length >= 2 && tr.includes('高持球负荷');
            const ownNeed =
              own.length > 0 &&
              ((!ownHasCreator && tr.includes('组织')) || (ownFit.shooters.length < 2 && tr.includes('外线投射')));

            const score =
              baseVal +
              (missingRole ? 0.55 : 0) +
              (fillsSpacing ? 0.35 : 0) +
              (fillsCreator ? 0.38 : 0) +
              (fillsRim ? 0.30 : 0) -
              (oppLoadOverlap ? 0.25 : 0) -
              (ownNeed ? 0.14 : 0);

            const reasons = [
              missingRole ? `针对对手${role}位空缺` : null,
              fillsCreator ? '封锁对手组织核心' : null,
              fillsSpacing ? '限制对手外线空间' : null,
              fillsRim ? '切断对手护框补强' : null,
            ].filter(Boolean);

            return {
              playerId: p.id,
              name: p.name,
              score,
              reason: reasons.length ? reasons.join('，') : '封锁当前球员池顶级综合战力',
            };
          })
          .sort((a, b) => b.score - a.score);

        const pick = scored[0];
        return {
          playerId: pick.playerId,
          playerName: pick.name,
          reason: pick.reason,
          shortlist: scored.slice(0, 5),
          engine: 'builtin-nba-coach-v3',
        };
      }

      // PICK logic
      const diag = engine.analyze(own);
      const ownFit = lineupFit(own, isMixed);
      const ownRoles = own.map(pos5);
      const roleCount = (r) => ownRoles.filter((x) => x === r).length;
      const ownHasCreator = own.some((p) => (p.ast ?? 0) >= 4);
      const oppHasBig = opp.some((p) => (p.per36?.reb ?? 0) >= 10 || (p.per36?.blk ?? 0) >= 1.5);
      const oppHasScorerGuard = opp.some((p) => p.position === 'G' && (p.pts ?? 0) >= 26);

      const scored = candidates
        .map((p) => {
          const m = engine.measure(p);
          const role = pos5(p);
          const tr = traitsOf(p);
          const baseVal = finite(m.value) ? m.value : -2;

          // 1. Positional completeness
          const rc = roleCount(role);
          let posBonus = rc === 0 ? 0.72 : rc === 1 ? -0.15 : -0.85;
          if (p.position === 'C' && (p.per36?.tpa ?? 0) < 2 && ownFit.inside.length >= 1) {
            posBonus -= 0.8;
          }

          // 2. Team shortfall & synergy
          let synBonus = 0;
          for (const d of dims) {
            if (finite(m.z[d]) && finite(diag.avgZ[d])) {
              const weight = d === diag.shortfall ? 0.28 : 0.08;
              synBonus += weight * Math.max(-2.5, Math.min(2.5, m.z[d] - diag.avgZ[d]));
            }
          }
          if (diag.shortfall && !diag.counts[diag.shortfall] && m.hit[diag.shortfall]) {
            synBonus += 0.45;
          }

          // 3. Chemistry & structural needs
          let fitBonus = 0;
          const reasons = [];
          if (rc === 0 && own.length > 0) reasons.push(`补齐${role}位`);
          if (!ownHasCreator && tr.includes('组织')) {
            fitBonus += 0.65;
            reasons.push('补强进攻发起');
          }
          if (ownFit.shooters.length < 2 && tr.includes('外线投射')) {
            fitBonus += 0.55;
            reasons.push('拉开外线空间');
          }
          if (ownFit.rebounders.length === 0 && tr.includes('篮板')) {
            fitBonus += 0.48;
            reasons.push('补强篮板保护');
          }
          if (ownFit.rim.length === 0 && tr.includes('盖帽')) {
            fitBonus += 0.48;
            reasons.push('补强篮下护框');
          }
          if (ownFit.high.length >= 2 && tr.includes('高持球负荷')) {
            fitBonus -= 0.45;
          }

          // 4. Opponent counter bonus
          let counterBonus = 0;
          if (oppHasBig && (tr.includes('盖帽') || (p.position === 'C' && tr.includes('外线投射')))) {
            counterBonus += 0.30;
            if (!reasons.length) reasons.push('针对对手内线护框/拉扯');
          }
          if (oppHasScorerGuard && (p.per36?.stl ?? 0) >= 1.3 && p.position !== 'C') {
            counterBonus += 0.25;
            if (!reasons.length) reasons.push('增强外线领防压迫');
          }

          const score = baseVal * 1.15 + posBonus + synBonus + fitBonus + counterBonus;
          const reason = reasons.length
            ? reasons.slice(0, 2).join('，')
            : diag.shortfall
              ? `补强${labels[diag.shortfall]}并提升综合战力`
              : '提升阵容综合战力';

          return { playerId: p.id, name: p.name, score, reason };
        })
        .sort((a, b) => b.score - a.score);

      const pick = scored[0];
      return {
        playerId: pick.playerId,
        playerName: pick.name,
        reason: pick.reason,
        shortlist: scored.slice(0, 5),
        engine: 'builtin-nba-coach-v3',
      };
    },
  };
}
