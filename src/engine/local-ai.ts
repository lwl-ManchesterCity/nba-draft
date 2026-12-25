/**
 * 浏览器端纯算法总入口（零后端、零 API Key、毫秒级本地运行）
 *
 * 直接装配现役双赛季池（合并追踪/积极性/外部防守数据）与混合巅峰池，
 * 并通过标准 Coach Protocol 与纯算法裁判引擎提供：
 * - getPoolPlayers(mode)：同步返回对应球员池（含综合 value）
 * - listCoaches()：列出已注册 AI 教练
 * - runLocalCoachTurn(draftState, coachId)：同步执行一轮纯算法 Ban/Pick
 * - runLocalReview({ mode, home, away })：毫秒级生成完整复盘报告
 */

import currentRaw from '../data/nba-players.json';
import trackingRaw from '../data/tracking-2024-26.json';
import hustleRaw from '../data/hustle-2024-26.json';
import externalRaw from '../data/external-tracking-2024-26.json';
import mixedRaw from '../data/nba-players-mixed.json';
import ratings2kRaw from '../data/ratings-2k26.json';
import { makeEngine } from '../../shared/core/synergy.mjs';
import { makeMixedEngine } from '../../shared/core/mixed-engine.mjs';
import { runRefereeReview } from '../../shared/core/local-review.mjs';
import { normalizeCoachDecision } from '../../shared/coach-protocol.mjs';
import { createCoachRegistry } from '../../coaches/registry.mjs';
import { buildPlayerProfile } from '../../shared/core/player-profile.mjs';

export type PoolMode = 'current' | 'mixed';

interface PoolBundle {
  players: any[];
  playerMap: Map<number, any>;
  engine: any;
  isMixed: boolean;
}

const trackingMap = (trackingRaw as any).players || {};
const hustleMap = (hustleRaw as any).players || {};
const externalMap = (externalRaw as any).players || {};
const ratings2kCurrent = (ratings2kRaw as any).current || {};
const ratings2kMixed = (ratings2kRaw as any).mixed || {};

const mergedCurrentRaw = ((currentRaw as any).players || []).map((p: any) => ({
  ...p,
  ...trackingMap[String(p.id)],
  ...hustleMap[String(p.id)],
  ...externalMap[String(p.id)],
  ratings2k: ratings2kCurrent[String(p.id)] ?? null,
}));

const currentEngine = makeEngine(mergedCurrentRaw);
const currentPlayers = mergedCurrentRaw.map((p: any) => {
  const profile = buildPlayerProfile(p, { isMixed: false });
  return { ...p, value: currentEngine.measure(p).value, ovr: profile.ovr, profile };
});

const rawMixedPlayers = ((mixedRaw as any).players || []).map((p: any) => ({
  ...p,
  ratings2k: ratings2kMixed[String(p.id)] ?? null,
}));
const mixedEngine = makeMixedEngine(rawMixedPlayers);
const mixedPlayers = rawMixedPlayers.map((p: any) => {
  const profile = buildPlayerProfile(p, { isMixed: true });
  return { ...p, value: mixedEngine.measure(p).value, ovr: profile.ovr, profile };
});

const pools: Record<PoolMode, PoolBundle> = {
  current: {
    players: currentPlayers,
    playerMap: new Map(currentPlayers.map((p: any) => [p.id, p])),
    engine: currentEngine,
    isMixed: false,
  },
  mixed: {
    players: mixedPlayers,
    playerMap: new Map(mixedPlayers.map((p: any) => [p.id, p])),
    engine: mixedEngine,
    isMixed: true,
  },
};

const coachRegistry = createCoachRegistry();

export function getPoolBundle(mode: string = 'current'): PoolBundle {
  if (mode !== 'current' && mode !== 'mixed') {
    throw new Error('未知球员池模式');
  }
  return pools[mode];
}

export function getPoolPlayers(mode: string = 'current'): any[] {
  return getPoolBundle(mode).players;
}

export function listCoaches() {
  return coachRegistry.list();
}

export function runLocalCoachTurn(
  draftState: {
    mode: PoolMode;
    kind: 'ban' | 'pick';
    side: 'blue' | 'red';
    home: number[];
    away: number[];
    available: number[];
    turn: number;
  },
  coachId = 'builtin',
) {
  const pool = getPoolBundle(draftState.mode);
  const coach = coachRegistry.get(coachId);
  const availableSet = new Set(draftState.available.map(Number));
  const raw = coach.decide({ ...draftState, pool });
  const normalized = normalizeCoachDecision(raw, availableSet, pool.playerMap);
  if (normalized) return normalized;
  const fallbackId = draftState.available[0];
  const fallback = pool.playerMap.get(fallbackId);
  return fallback
    ? {
        playerId: fallback.id,
        playerName: fallback.name,
        reason: '按默认顺位兜底选择',
        engine: 'fallback',
        shortlist: [],
      }
    : null;
}

export function runLocalReview(params: { mode: PoolMode; home: number[]; away: number[] }) {
  const pool = getPoolBundle(params.mode);
  const home = (params.home || []).map((id) => pool.playerMap.get(id)).filter(Boolean);
  const away = (params.away || []).map((id) => pool.playerMap.get(id)).filter(Boolean);
  if (home.length !== 5 || away.length !== 5 || new Set([...home, ...away].map((p) => p.id)).size !== 10) {
    throw new Error('阵容不完整');
  }
  return runRefereeReview({
    home,
    away,
    engine: pool.engine,
    isMixed: pool.isMixed,
  });
}
