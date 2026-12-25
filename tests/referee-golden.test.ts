import { describe, it, expect } from 'vitest';
import { getPoolPlayers, runLocalReview, getPoolBundle } from '../src/engine/local-ai';
import { autoArrangeLineup } from '../src/engine/draft';
import { runRefereeReview } from '../shared/core/local-review.mjs';
import { buildPlayerProfile } from '../shared/core/player-profile.mjs';

const byName = (list: any[], names: string[]) =>
  names.map((n) => {
    const found = list.find((p) => p.name.toLowerCase().includes(n.toLowerCase()));
    if (!found) throw new Error(`Missing player: ${n}`);
    return found.id;
  });

describe('v4.2 Referee Golden Benchmarks & Audit Regressions', () => {
  const current = getPoolPlayers('current');
  const mixed = getPoolPlayers('mixed');
  const lookupCur = (id: number) => current.find((p) => p.id === id);

  it('1. Balanced modern championship 5 beats 5 non-spacing centers clearly', () => {
    const balanced = byName(current, ['Stephen Curry', 'Derrick White', 'Jayson Tatum', 'Evan Mobley', 'Nikola Jokic']);
    const fiveCenters = byName(current, ['Rudy Gobert', 'Jarrett Allen', 'Walker Kessler', 'Ivica Zubac', 'Clint Capela']);
    const r = runLocalReview({ mode: 'current', home: balanced, away: fiveCenters });
    expect(r.verdict.blueWinRate).toBeGreaterThanOrEqual(65);
    expect(r.chemistry.away.nonSpacingCenters.length).toBeGreaterThanOrEqual(4);
    expect(r.chemistry.home.fitScore).toBeGreaterThan(r.chemistry.away.fitScore + 20);
    // Fact-guarded adaptation: 0 creators must NOT claim "结构相对清晰"
    expect(r.teamAnalysis.away.adaptation).toContain('缺少合格持球组织者');
  });

  it('2. Elite All-Star 5 beats bottom-tier role-player 5 decisively', () => {
    const sorted = [...current].sort((a, b) => b.ovr - a.ovr);
    const stars = byName(current, ['Shai Gilgeous-Alexander', 'Anthony Edwards', 'Kevin Durant', 'Giannis Antetokounmpo', 'Victor Wembanyama']);
    const roleIds = sorted.slice(-10, -5).map((p) => p.id);
    const r = runLocalReview({ mode: 'current', home: stars, away: roleIds });
    expect(r.verdict.blueWinRate).toBeGreaterThanOrEqual(70);
    expect(r.chemistry.home.avgOvr).toBeGreaterThan(r.chemistry.away.avgOvr + 15);
  });

  it('3. Properly ordered PG-C lineup beats exact-same-tier scrambled lineup', () => {
    const proper = byName(current, ['Luka Doncic', 'Devin Booker', 'Jayson Tatum', 'Pascal Siakam', 'Victor Wembanyama']);
    const scrambled = byName(current, ['Rudy Gobert', 'Ivica Zubac', 'Trae Young', 'Tyrese Maxey', 'Stephen Curry']);
    const r = runLocalReview({ mode: 'current', home: proper, away: scrambled });
    expect(r.chemistry.home.mismatchPenalty).toBeLessThan(r.chemistry.away.mismatchPenalty);
    expect(r.verdict.blueWinRate).toBeGreaterThan(58);
  });

  it('4. Strict antisymmetry across both pools: swapping home and away mirrors win rate and attribution', () => {
    const curA = byName(current, ['Luka Doncic', 'Anthony Edwards', 'Jayson Tatum', 'Pascal Siakam', 'Nikola Jokic']);
    const curB = byName(current, ['Shai Gilgeous-Alexander', 'Tyrese Maxey', 'Kevin Durant', 'Giannis Antetokounmpo', 'Victor Wembanyama']);
    const r1 = runLocalReview({ mode: 'current', home: curA, away: curB });
    const r2 = runLocalReview({ mode: 'current', home: curB, away: curA });
    expect(r1.verdict.blueWinRate).toBe(r2.verdict.redWinRate);
    expect(r1.verdict.redWinRate).toBe(r2.verdict.blueWinRate);
    r1.attribution.forEach((row: any, idx: number) => {
      expect(row.delta + r2.attribution[idx].delta).toBe(0);
    });

    const mixA = byName(mixed, ['Stephen Curry', 'Michael Jordan', 'LeBron James', 'Tim Duncan', 'Hakeem Olajuwon']);
    const mixB = byName(mixed, ['Magic Johnson', 'Kobe Bryant', 'Larry Bird', 'Kevin Garnett', 'Wilt Chamberlain']);
    const m1 = runLocalReview({ mode: 'mixed', home: mixA, away: mixB });
    const m2 = runLocalReview({ mode: 'mixed', home: mixB, away: mixA });
    expect(m1.verdict.blueWinRate).toBe(m2.verdict.redWinRate);
    m1.attribution.forEach((row: any, idx: number) => {
      expect(row.delta + m2.attribution[idx].delta).toBe(0);
    });
  });

  it('5. High-load usage overload is flagged accurately and scales smoothly', () => {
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
    expect(r.verdict.blueWinRate).toBeGreaterThanOrEqual(65);
    expect(r.dimensionScores.home.creation).toBeGreaterThan(r.dimensionScores.away.creation + 25);
  });

  it('7. [Audit H2] Smooth chemistry: +1 interiorDef (77->78) causes <= 2% win-rate change, no cliff jump', () => {
    const homeBase = byName(current, ['Jalen Brunson', 'Devin Booker', 'OG Anunoby', 'Pascal Siakam', 'Mark Williams']).map(lookupCur);
    const awayBase = byName(current, ['Jrue Holiday', 'Derrick White', 'Mikal Bridges', 'Aaron Gordon', 'Jarrett Allen']).map(lookupCur);
    const bundle = getPoolBundle('current');

    const r77 = runRefereeReview({ home: homeBase, away: awayBase, engine: bundle.engine, isMixed: false });
    const mw = homeBase[4]!;
    const mw78Raw = { ...mw, ratings2k: { ...mw.ratings2k, interiorDef: 78 } };
    const mw78 = { ...mw78Raw, profile: buildPlayerProfile(mw78Raw, { isMixed: false }) };
    const home78 = [...homeBase.slice(0, 4), mw78];
    const r78 = runRefereeReview({ home: home78, away: awayBase, engine: bundle.engine, isMixed: false });

    expect(Math.abs(r78.verdict.blueWinRate - r77.verdict.blueWinRate)).toBeLessThanOrEqual(2);
    expect(Math.abs(r78.chemistry.home.fitScore - r77.chemistry.home.fitScore)).toBeLessThanOrEqual(2);
  });

  it('8. [Audit H5] Auto-arrange never puts a pure center (Sengun) at PG', () => {
    const raw = byName(current, ['Alperen Sengun', 'Amen Thompson', 'Jalen Williams', 'Kevin Durant', 'Jalen Duren']);
    const arranged = autoArrangeLineup(raw, lookupCur);
    const pg = lookupCur(arranged[0])!;
    expect(pg.name).not.toBe('Alperen Sengun');
    expect(pg.name).not.toBe('Jalen Duren');
  });

  it('9. [Audit H1] 92-OVR star lineup beats 84-OVR role-player lineup (chemistry no longer overrides 8-OVR gap)', () => {
    const role5 = byName(current, ['Derrick White', 'Norman Powell', 'OG Anunoby', 'Deni Avdija', 'Jalen Duren']);
    const star5 = byName(current, ['Cade Cunningham', 'Devin Booker', 'Shai Gilgeous-Alexander', 'Paolo Banchero', 'Ivica Zubac']);
    const r = runLocalReview({ mode: 'current', home: role5, away: star5 });
    expect(r.verdict.redWinRate).toBeGreaterThan(50);
  });

  it('10. [Audit H7/P0-01 & M7] Referee internal Map is isolated from external tampering and invalid inputs are rejected', () => {
    expect(Object.isFrozen(current[0])).toBe(true);
    expect(Object.isFrozen(current[0].profile)).toBe(true);
    expect(Object.isFrozen(current[0].profile.traits)).toBe(true);

    const validHome = byName(current, ['Stephen Curry', 'Derrick White', 'Jayson Tatum', 'Evan Mobley', 'Nikola Jokic']);
    const validAway = byName(current, ['Jrue Holiday', 'Devin Booker', 'OG Anunoby', 'Pascal Siakam', 'Jarrett Allen']);
    const baseline = runLocalReview({ mode: 'current', home: validHome, away: validAway });

    // Malicious in-process attempt to tamper with exported getPoolBundle().playerMap
    const exportedBundle = getPoolBundle('current');
    exportedBundle.playerMap.clear();
    const afterTamper = runLocalReview({ mode: 'current', home: validHome, away: validAway });
    expect(afterTamper.verdict.blueWinRate).toBe(baseline.verdict.blueWinRate);

    expect(() => runLocalReview({ mode: 'current', home: [...validHome, -1], away: validAway })).toThrow();
    expect(() => runLocalReview({ mode: 'current', home: [...validHome.slice(0, 4), validAway[0]], away: validAway })).toThrow();
  });

  it('11. [Audit P0-02] Auto-arrange minimizes max positional distance (never puts Porzingis or Sengun at PG)', () => {
    const case1 = autoArrangeLineup(
      byName(current, ['Kristaps Porzingis', 'Scottie Barnes', 'Jaren Jackson Jr.', 'Zion Williamson', 'Ivica Zubac']),
      lookupCur,
    );
    expect(lookupCur(case1[0])!.name).not.toBe('Kristaps Porzingis');
    expect(lookupCur(case1[0])!.name).not.toBe('Ivica Zubac');

    const case2 = autoArrangeLineup(
      byName(current, ['Alperen Sengun', 'Chet Holmgren', 'Zion Williamson', 'Joel Embiid', 'Ivica Zubac']),
      lookupCur,
    );
    expect(lookupCur(case2[0])!.name).not.toBe('Alperen Sengun');
    expect(lookupCur(case2[0])!.name).not.toBe('Joel Embiid');
    expect(lookupCur(case2[0])!.name).not.toBe('Ivica Zubac');
  });

  it('12. [Audit P1-01 & P1-03] Float precision prevents +1 cliff and gp 29->30 shrinkage is continuous', () => {
    const rookie29 = { name: 'Rookie Test', position: 'G', pts: 18, reb: 4, ast: 6.5, per: 19, ts: 0.59, astTo: 2.8, heightCm: 191, gp: 29, per36: { load: 24, tpa: 6, reb: 4.5, blk: 0.3, stl: 1.4 }, tpPct: 0.37 };
    const p29 = buildPlayerProfile(rookie29, { isMixed: false });
    const p30 = buildPlayerProfile({ ...rookie29, gp: 30 }, { isMixed: false });
    expect(Math.abs(p30.ovr - p29.ovr)).toBeLessThanOrEqual(1);
    expect(Math.abs((p30.ratings.playmaking ?? 0) - (p29.ratings.playmaking ?? 0))).toBeLessThanOrEqual(1);
  });

  it('13. [Audit P1-04, P1-05 & P1-06] Historical load is estimated, summary never contradicts chemistry, and primary !== secondary creator', () => {
    // P1-04: Pre-1978 legends get realistic estimated load
    const oldStars = byName(mixed, ['Oscar Robertson', 'Jerry West', 'Michael Jordan', 'Giannis Antetokounmpo', 'Wilt Chamberlain']);
    const modernLegends = byName(mixed, ['Stephen Curry', 'Kobe Bryant', 'LeBron James', 'Tim Duncan', 'Hakeem Olajuwon']);
    const rMix = runLocalReview({ mode: 'mixed', home: oldStars, away: modernLegends });
    expect(rMix.chemistry.home.totalLoad).toBeGreaterThan(120);
    expect(rMix.chemistry.home.estimatedLoadCount).toBeGreaterThanOrEqual(3);

    // P1-05: 5 high-load stars ahead in chemistry (84 vs 82) must NOT say "即便阵容适配略处下风"
    const fiveStars = byName(current, ['Luka Doncic', 'Anthony Edwards', 'Jayson Tatum', 'Giannis Antetokounmpo', 'Nikola Jokic']);
    const bench = byName(current, ['Jrue Holiday', 'Derrick White', 'Mikal Bridges', 'Aaron Gordon', 'Jarrett Allen']);
    const r5 = runLocalReview({ mode: 'current', home: fiveStars, away: bench });
    if (r5.chemistry.home.fitScore >= r5.chemistry.away.fitScore) {
      expect(r5.verdict.summary).not.toContain('即便阵容适配略处下风');
    }

    // P1-06: Primary and secondary creator must always be distinct
    const oneCreator = byName(current, ['Marcus Smart', 'Anthony Edwards', "Ja'Kobe Walter", 'Miles Bridges', 'Ryan Kalkbrenner']);
    const rOne = runLocalReview({ mode: 'current', home: oneCreator, away: bench });
    const [c1, c2] = rOne.teamAnalysis.home.fit.creators;
    expect(c1).toBeTruthy();
    expect(c2).toBeTruthy();
    expect(c1).not.toBe(c2);
    expect(rOne.teamAnalysis.home.adaptation).not.toContain(`${c1}承担主要持球发起，${c1}`);
  });
});
