#!/usr/bin/env node
/** Append standout 2026 NBA Draft rookies (2026-27 regular season) from ESPN API into src/data/nba-players.json + headshots. */
import fs from 'node:fs/promises';

const BASE = 'https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba';

async function get(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url.replace('http:', 'https:'), { signal: AbortSignal.timeout(15000) });
      if (r.status === 404) return null;
      if (!r.ok) throw Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((res) => setTimeout(res, 400 * 2 ** i));
    }
  }
}

const rawFile = JSON.parse(await fs.readFile('src/data/nba-players.json', 'utf8'));
const existing = rawFile.players;
const existingIds = new Set(existing.map((p) => p.id));

const teamData = await get(`${BASE}/seasons/2027/teams?limit=100`);
const teamMap = new Map();
await Promise.all(
  teamData.items.map(async (x) => {
    const t = await get(x.$ref);
    if (t) teamMap.set(String(t.id), t.abbreviation);
  }),
);

const list = await get(`${BASE}/seasons/2027/athletes?limit=1000`);
const newIds = list.items
  .map((x) => Number(x.$ref.match(/athletes\/(\d+)/)[1]))
  .filter((id) => !existingIds.has(id));

const added = [];
let idx = 0;
await Promise.all(
  Array.from({ length: 18 }, async () => {
    while (idx < newIds.length) {
      const id = newIds[idx++];
      try {
        const d = await get(`${BASE}/seasons/2027/types/2/athletes/${id}/statistics`);
        if (!d?.splits?.categories) continue;
        const s = Object.fromEntries(d.splits.categories.flatMap((c) => c.stats.map((x) => [x.name, x.value])));
        const gp = s.gamesPlayed;
        const mpg = s.avgMinutes;
        if (!(gp >= 10 && mpg >= 18)) continue;
        const pts = s.points / gp;
        if (pts < 8.5 && (s.PER || 0) < 14) continue;
        if (
          ['points', 'rebounds', 'assists', 'steals', 'blocks', 'turnovers', 'fieldGoalsAttempted', 'freeThrowsAttempted', 'threePointFieldGoalsAttempted', 'threePointFieldGoalsMade', 'PER', 'NBARating', 'assistRatio'].some(
            (k) => !Number.isFinite(s[k]),
          )
        ) {
          continue;
        }
        const a = await get(`${BASE}/seasons/2027/athletes/${id}`);
        if (!a || (a.experience?.years ?? 99) > 1) continue;
        const h = a.displayHeight?.match(/(\d+)'\s*(\d+)"/);
        if (!h) continue;

        const reb = s.rebounds / gp;
        const ast = s.assists / gp;
        const stl = s.steals / gp;
        const blk = s.blocks / gp;
        const tov = s.turnovers / gp;
        const fga = s.fieldGoalsAttempted / gp;
        const fta = s.freeThrowsAttempted / gp;
        const tpa = s.threePointFieldGoalsAttempted / gp;
        const tpm = s.threePointFieldGoalsMade / gp;
        const m = 36 / mpg;

        const seasonRow = {
          season: '2026-27',
          gp,
          mpg,
          pts,
          reb,
          ast,
          stl,
          blk,
          tov,
          per: s.PER,
          nbaRating: s.NBARating,
          astRatio: s.assistRatio / 100,
          oreb: Number.isFinite(s.offensiveRebounds) ? s.offensiveRebounds / gp : null,
          dreb: Number.isFinite(s.defensiveRebounds) ? s.defensiveRebounds / gp : null,
          points: s.points,
          fga: s.fieldGoalsAttempted,
          fta: s.freeThrowsAttempted,
          tpa: s.threePointFieldGoalsAttempted,
          tpm: s.threePointFieldGoalsMade,
        };

        const player = {
          id,
          name: a.fullName,
          team: teamMap.get(a.team?.$ref?.match(/teams\/(\d+)/)?.[1]) || '—',
          position: a.position?.abbreviation || '—',
          heightCm: Math.round(+h[1] * 30.48 + +h[2] * 2.54),
          age: a.age,
          weightKg: Number.isFinite(a.weight) && a.weight > 0 ? Math.round(a.weight * 0.45359237 * 10) / 10 : null,
          gp,
          mpg,
          pts,
          reb,
          ast,
          stl,
          blk,
          tov,
          ts: pts / (2 * (fga + 0.44 * fta)),
          tpPct: tpa ? tpm / tpa : 0,
          tpShrunk: (tpm * 20 + 6.6) / (tpa * 20 + 20),
          astRatio: s.assistRatio / 100,
          astTo: tov > 0 ? ast / tov : 0,
          per: s.PER,
          nbaRating: s.NBARating,
          oreb36: seasonRow.oreb !== null ? seasonRow.oreb * m : null,
          dreb36: seasonRow.dreb !== null ? seasonRow.dreb * m : null,
          per36: {
            reb: reb * m,
            blk: blk * m,
            stl: stl * m,
            tpa: tpa * m,
            load: (fga + 0.44 * fta + tov) * m,
          },
          seasons: [seasonRow],
          weights: [{ season: 2027, weight: 1 }],
          headshot: a.headshot?.href,
        };
        added.push(player);
      } catch {}
    }
  }),
);

// Download headshots
for (const p of added) {
  try {
    await fs.access(`public/headshots/${p.id}.png`);
    continue;
  } catch {}
  try {
    if (p.headshot && new URL(p.headshot).hostname.endsWith('espncdn.com')) {
      const r = await fetch(p.headshot, { signal: AbortSignal.timeout(15000) });
      const b = Buffer.from(await r.arrayBuffer());
      if (r.ok && b.length > 15000) {
        await fs.writeFile(`public/headshots/${p.id}.png`, b);
      }
    }
  } catch {}
}

const merged = [...existing, ...added].sort((a, b) => a.name.localeCompare(b.name));
await fs.writeFile(
  'src/data/nba-players.json',
  JSON.stringify({ ...rawFile, season: '2024-25 / 2025-26 (+ 2026 Rookies)', players: merged }, null, 2),
);
console.log(`Added ${added.length} standout 2026 rookies. Total current pool: ${merged.length}`);
for (const p of added.sort((a, b) => b.pts - a.pts)) {
  console.log(`  + ${p.name} (${p.team}, ${p.position}) ${p.pts.toFixed(1)} PTS / ${p.reb.toFixed(1)} REB / ${p.ast.toFixed(1)} AST`);
}
