import { describe, it, expect } from 'vitest';
import { getPoolPlayers, runLocalReview } from '../src/engine/local-ai';

const byName = (list: any[], names: string[]) =>
  names.map((n) => {
    const found = list.find((p) => p.name.toLowerCase().includes(n.toLowerCase()));
    if (!found) throw new Error(`Missing player: ${n}`);
    return found.id;
  });

describe('v4.0 Referee Golden Benchmarks', () => {
  const current = getPoolPlayers('current');
  const mixed = getPoolPlayers('mixed');

  it('1. Balanced modern championship 5 beats 5 non-spacing centers clearly', () => {
    const balanced = byName(current, ['Stephen Curry', 'Derrick White', 'Jayson Tatum', 'Evan Mobley', 'Nikola Jokic']);
    const fiveCenters = byName(current, ['Rudy Gobert', 'Jarrett Allen', 'Walker Kessler', 'Ivica Zubac', 'Clint Capela']);
    const r = runLocalReview({ mode: 'current', home: balanced, away: fiveCenters });
    expect(r.verdict.blueWinRate).toBeGreaterThanOrEqual(60);
    expect(r.chemistry.away.nonSpacingCenters.length).toBeGreaterThanOrEqual(4);
    expect(r.chemistry.home.fitScore).toBeGreaterThan(r.chemistry.away.fitScore + 20);
  });

  it('2. Elite All-Star 5 beats bottom-tier role-player 5 decisively', () => {
    const sorted = [...current].sort((a, b) => b.ovr - a.ovr);
    const stars = byName(current, ['Shai Gilgeous-Alexander', 'Anthony Edwards', 'Kevin Durant', 'Giannis Antetokounmpo', 'Victor Wembanyama']);
    const roleIds = sorted.slice(-10, -5).map((p) => p.id);
    const r = runLocalReview({ mode: 'current', home: stars, away: roleIds });
    expect(r.verdict.blueWinRate).toBeGreaterThanOrEqual(65);
    expect(r.chemistry.home.avgOvr).toBeGreaterThan(r.chemistry.away.avgOvr + 15);
  });

  it('3. Properly ordered PG-C lineup beats scrambled out-of-position lineup', () => {
    const proper = byName(current, ['Luka Doncic', 'Devin Booker', 'Jayson Tatum', 'Pascal Siakam', 'Victor Wembanyama']);
    const scrambled = byName(current, ['Rudy Gobert', 'Ivica Zubac', 'Trae Young', 'Tyrese Maxey', 'Stephen Curry']);
    const r = runLocalReview({ mode: 'current', home: proper, away: scrambled });
    expect(r.chemistry.home.mismatchPenalty).toBeLessThan(r.chemistry.away.mismatchPenalty);
    expect(r.verdict.blueWinRate).toBeGreaterThan(55);
  });

  it('4. Strict antisymmetry: swapping home and away mirrors win rate and attribution', () => {
    const teamA = byName(current, ['Luka Doncic', 'Anthony Edwards', 'Jayson Tatum', 'Pascal Siakam', 'Nikola Jokic']);
    const teamB = byName(current, ['Shai Gilgeous-Alexander', 'Tyrese Maxey', 'Kevin Durant', 'Giannis Antetokounmpo', 'Victor Wembanyama']);
    const r1 = runLocalReview({ mode: 'current', home: teamA, away: teamB });
    const r2 = runLocalReview({ mode: 'current', home: teamB, away: teamA });
    expect(r1.verdict.blueWinRate).toBe(r2.verdict.redWinRate);
    expect(r1.verdict.redWinRate).toBe(r2.verdict.blueWinRate);
    expect(r1.attribution.length).toBe(4);
    r1.attribution.forEach((row: any, idx: number) => {
      expect(row.delta + r2.attribution[idx].delta).toBe(0);
    });
  });

  it('5. High-load usage overload is flagged accurately on ball-dominant current stars', () => {
    const ballHogs = byName(current, ['Luka Doncic', 'Ja Morant', 'LaMelo Ball', 'Giannis Antetokounmpo', 'Joel Embiid']);
    const balanced = byName(current, ['Stephen Curry', 'Derrick White', 'Mikal Bridges', 'Jaren Jackson Jr.', 'Nikola Jokic']);
    const r = runLocalReview({ mode: 'current', home: ballHogs, away: balanced });
    expect(r.chemistry.home.highLoadCount).toBeGreaterThanOrEqual(4);
    expect(r.chemistry.home.flags.some((f: string) => f.includes('球权'))).toBe(true);
  });

  it('6. Mixed-era balanced legends beat unbalanced mixed roster', () => {
    const legends = byName(mixed, ['Stephen Curry', 'Michael Jordan', 'LeBron James', 'Tim Duncan', 'Hakeem Olajuwon']);
    const unbalanced = byName(mixed, ['Ben Wallace', 'Dennis Rodman', 'Dikembe Mutombo', 'Rudy Gobert', 'Bill Russell']);
    const r = runLocalReview({ mode: 'mixed', home: legends, away: unbalanced });
    expect(r.verdict.blueWinRate).toBeGreaterThanOrEqual(62);
    expect(r.dimensionScores.home.creation).toBeGreaterThan(r.dimensionScores.away.creation + 25);
  });
});
