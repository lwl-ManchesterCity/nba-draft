/**
 * 标准 NBA AI 教练插件协议（Coach Protocol）
 *
 * 所有教练算法（包括 0 号内置基准教练 `coaches/builtin/coach.js` 以及后续
 * 扩展的自定义/多模型策略教练 `coaches/<id>/coach.js`）均实现同一纯 JS 接口：
 *
 *   export function createCoach(context) {
 *     return {
 *       id: 'builtin',
 *       name: 'NBA 基准教练',
 *       tagline: '位置补空 · 阵容适配 · 针对性禁选',
 *       decide(draftState) {
 *         return { playerId, playerName, reason, shortlist, engine }
 *       },
 *     }
 *   }
 *
 * 约定：
 * - 纯前端 / Node 通用 ES Module，不依赖 node:fs 或网络请求；
 * - 返回的 playerId 必须存在于 draftState.available 中。
 */

export function normalizeCoachDecision(raw, availableSet, playerMap) {
  const playerId = Number(raw?.playerId);
  if (!Number.isFinite(playerId) || !availableSet.has(playerId)) return null;
  const player = playerMap.get(playerId);
  const shortlist = Array.isArray(raw?.shortlist)
    ? raw.shortlist
        .filter((c) => c && Number.isFinite(Number(c.playerId)))
        .map((c) => ({
          playerId: Number(c.playerId),
          name: String(c.name || playerMap.get(Number(c.playerId))?.name || c.playerId),
          score: Number.isFinite(Number(c.score)) ? Number(c.score) : 0,
          reason: String(c.reason || ''),
        }))
    : [];
  const style =
    raw?.style && typeof raw.style === 'object'
      ? {
          key: String(raw.style.key || 'custom'),
          label: String(raw.style.label || ''),
          summary: String(raw.style.summary || ''),
        }
      : null;
  return {
    playerId,
    playerName: raw?.playerName || player?.name || String(playerId),
    reason: String(raw?.reason || '').trim() || '结合当前阵容结构与位置优先级做出选择',
    engine: raw?.engine || 'algorithm',
    style,
    shortlist,
  };
}
