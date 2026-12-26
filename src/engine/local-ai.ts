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

function deepClone<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj));
}

function deepFreeze<T>(obj: T): T {
  if (obj && typeof obj === 'object' && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const val of Object.values(obj as Record<string, unknown>)) {
      deepFreeze(val);
    }
  }
  return obj;
}

const frozenCurrentPlayers = deepFreeze(deepClone(currentPlayers));
const frozenMixedPlayers = deepFreeze(deepClone(mixedPlayers));

// Module-private referee pools: NEVER exposed directly outside this module
const internalPools: Record<PoolMode, PoolBundle> = {
  current: {
    players: frozenCurrentPlayers,
    playerMap: new Map(frozenCurrentPlayers.map((p: any) => [p.id, p])),
    engine: currentEngine,
    isMixed: false,
  },
  mixed: {
    players: frozenMixedPlayers,
    playerMap: new Map(frozenMixedPlayers.map((p: any) => [p.id, p])),
    engine: mixedEngine,
    isMixed: true,
  },
};

const coachRegistry = createCoachRegistry();

function getInternalPool(mode: string = 'current'): PoolBundle {
  if (mode !== 'current' && mode !== 'mixed') {
    throw new Error('未知球员池模式');
  }
  return internalPools[mode];
}

/**
 * 对外仅返回隔离后的只读视图（全新 playerMap 副本 + 冻结引擎包装），
 * 即使同进程代码修改返回的 playerMap，也绝不会污染裁判内部查表容器。
 */
function buildReadOnlyPoolView(pool: PoolBundle): PoolBundle {
  return Object.freeze({
    players: pool.players,
    playerMap: new Map(pool.playerMap),
    isMixed: pool.isMixed,
    engine: Object.freeze({
      analyze: (team: any[]) => pool.engine.analyze(team),
      measure: (p: any) => pool.engine.measure(p),
      scoreAdd: (team: any[], cand: any) => pool.engine.scoreAdd?.(team, cand),
    }),
  });
}

export function getPoolBundle(mode: string = 'current'): PoolBundle {
  return buildReadOnlyPoolView(getInternalPool(mode));
}

export function getPoolPlayers(mode: string = 'current'): any[] {
  return getInternalPool(mode).players;
}

export function listCoaches(): { id: string; name: string; tagline: string }[] {
  return coachRegistry.list();
}

/**
 * 为 AI 教练构造深度克隆且不可变的隔离快照（防止任意教练模块篡改裁判共享对象）
 */
function buildIsolatedCoachPool(pool: PoolBundle) {
  const playersCopy = deepFreeze(deepClone(pool.players));
  const playerMapCopy = new Map(playersCopy.map((p: any) => [p.id, p]));
  return Object.freeze({
    players: playersCopy,
    playerMap: playerMapCopy,
    isMixed: pool.isMixed,
    engine: Object.freeze({
      analyze: (team: any[]) => pool.engine.analyze(team),
      measure: (p: any) => pool.engine.measure(p),
      scoreAdd: (team: any[], cand: any) => pool.engine.scoreAdd?.(team, cand),
    }),
  });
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
    bans?: number[];
    seed?: string;
  },
  coachId = 'builtin',
) {
  const pool = getInternalPool(draftState.mode);
  const coach = coachRegistry.get(coachId);
  const availableSet = new Set(draftState.available.map(Number));
  const isolatedPool = buildIsolatedCoachPool(pool);
  const isolatedState = Object.freeze({
    mode: draftState.mode,
    kind: draftState.kind,
    side: draftState.side,
    home: Object.freeze([...draftState.home]),
    away: Object.freeze([...draftState.away]),
    available: Object.freeze([...draftState.available]),
    bans: Object.freeze([...(draftState.bans || [])]),
    seed: draftState.seed || '',
    turn: draftState.turn,
    pool: isolatedPool,
  });
  const raw = coach.decide(isolatedState);
  const normalized = normalizeCoachDecision(raw, availableSet, pool.playerMap);
  if (normalized) return { ...normalized, coachId: coach.id, coachName: coach.name, legal: true };
  const fallbackId = draftState.available[0];
  const fallback = pool.playerMap.get(fallbackId);
  return fallback
    ? {
        playerId: fallback.id,
        playerName: fallback.name,
        reason: '按默认顺位兜底选择',
        engine: 'fallback',
        style: null,
        shortlist: [],
        coachId: coach.id,
        coachName: coach.name,
        legal: false,
      }
    : null;
}

export function runLocalReview(params: { mode: PoolMode; home: number[]; away: number[] }) {
  const pool = getInternalPool(params.mode);
  if (!Array.isArray(params.home) || !Array.isArray(params.away)) {
    throw new Error('阵容参数必须是数组');
  }
  if (params.home.length !== 5 || params.away.length !== 5) {
    throw new Error('双方首发阵容必须各为 5 人');
  }
  const allIds = [...params.home, ...params.away];
  if (!allIds.every((id) => Number.isInteger(id))) {
    throw new Error('阵容包含非法球员 ID');
  }
  if (new Set(allIds).size !== 10) {
    throw new Error('双方首发阵容存在重复球员');
  }
  const home = params.home.map((id) => pool.playerMap.get(id));
  const away = params.away.map((id) => pool.playerMap.get(id));
  if (home.some((p) => !p) || away.some((p) => !p)) {
    throw new Error('阵容包含未知球员 ID');
  }
  return runRefereeReview({
    home,
    away,
    engine: pool.engine,
    isMixed: pool.isMixed,
  });
}
