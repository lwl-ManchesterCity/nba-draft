import { describe, it, expect } from 'vitest';
import { getPoolPlayers, listCoaches, runLocalCoachTurn, runLocalReview } from '../src/engine/local-ai';

describe('pure-frontend coach protocol and referee engine', () => {
  it('registers builtin, GPT-6, and Gemini Neon coaches and produces valid pick & ban decisions in both modes', () => {
    const coaches = listCoaches();
    expect(coaches.some((c) => c.id === 'builtin')).toBe(true);
    expect(coaches.some((c) => c.id === 'gpt-6')).toBe(true);
    expect(coaches.some((c) => c.id === 'gemini-neon')).toBe(true);

    for (const coachId of ['builtin', 'gpt-6', 'gemini-neon']) {
      for (const mode of ['current', 'mixed'] as const) {
        const players = getPoolPlayers(mode);
        const avail = players.slice(0, 30).map((p) => p.id);

        const ban = runLocalCoachTurn({ mode, kind: 'ban', side: 'blue', home: [], away: [avail[0]], available: avail.slice(1), turn: 10 }, coachId);
        expect(ban).not.toBeNull();
        expect(ban!.legal).toBe(true);
        expect(avail.slice(1)).toContain(ban!.playerId);
        expect(ban!.reason.length).toBeGreaterThan(0);

        const pick = runLocalCoachTurn({ mode, kind: 'pick', side: 'red', home: [avail[0]], away: [], available: avail.slice(1), turn: 1 }, coachId);
        expect(pick).not.toBeNull();
        expect(pick!.legal).toBe(true);
        expect(avail.slice(1)).toContain(pick!.playerId);
        expect(pick!.shortlist.length).toBeGreaterThan(0);
      }
    }
  });

  it('produces symmetric, bounded, structured review reports without external APIs', () => {
    const current = getPoolPlayers('current');
    const homeIds = current.slice(0, 5).map((p) => p.id);
    const awayIds = current.slice(5, 10).map((p) => p.id);

    const r1 = runLocalReview({ mode: 'current', home: homeIds, away: awayIds });
    const r2 = runLocalReview({ mode: 'current', home: awayIds, away: homeIds });

    expect(r1.mode).toBe('algorithm');
    expect(r1.verdict.blueWinRate + r1.verdict.redWinRate).toBe(100);
    expect(r1.verdict.blueWinRate).toBeGreaterThanOrEqual(15);
    expect(r1.verdict.blueWinRate).toBeLessThanOrEqual(85);
    // Strict antisymmetry when swapping home & away
    expect(r1.verdict.blueWinRate).toBe(r2.verdict.redWinRate);
    expect(r1.matchups.length).toBe(5);
    expect(r1.matchups.every((m: any) => m.analysis.length > 20)).toBe(true);
    expect(r1.home.gameplan.length).toBeGreaterThan(10);
    expect(r1.home.evidence.strengths.length).toBe(2);
    expect(r1.verdict.summary).not.toMatch(/蓝队|红队/);

    // Also works cleanly on mixed historical rosters
    const mixed = getPoolPlayers('mixed');
    const mh = mixed.slice(0, 5).map((p) => p.id);
    const ma = mixed.slice(5, 10).map((p) => p.id);
    const rm = runLocalReview({ mode: 'mixed', home: mh, away: ma });
    expect(rm.verdict.blueWinRate + rm.verdict.redWinRate).toBe(100);
    expect(rm.matchups.length).toBe(5);
  });
});
