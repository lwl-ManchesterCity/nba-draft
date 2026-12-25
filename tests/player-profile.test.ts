import { describe, it, expect } from 'vitest';
import { getPoolPlayers } from '../src/engine/local-ai';
import { buildPlayerProfile } from '../shared/core/player-profile.mjs';

describe('2K-aligned player profile layer & NBA 2K26 dataset', () => {
  it('loads authentic NBA 2K26 ratings for matched current and mixed players with OLS-calibrated rookies', () => {
    const current = getPoolPlayers('current');
    const mixed = getPoolPlayers('mixed');

    const jokic = current.find((p) => p.name === 'Nikola Jokic');
    const sga = current.find((p) => p.name === 'Shai Gilgeous-Alexander');
    const wemby = current.find((p) => p.name === 'Victor Wembanyama');
    const trae = current.find((p) => p.name === 'Trae Young');
    const curry = current.find((p) => p.name === 'Stephen Curry');

    expect(jokic.profile.source).toBe('2k');
    expect(jokic.profile.ovr).toBeGreaterThanOrEqual(95);
    expect(sga.profile.ovr).toBeGreaterThanOrEqual(95);
    expect(wemby.profile.ratings.interiorDef).toBeGreaterThan(trae.profile.ratings.interiorDef + 30);
    expect(curry.profile.ratings.outside).toBeGreaterThanOrEqual(90);

    // 2025-26 rookies are covered by NBA 2K26 dataset
    const flagg = current.find((p) => p.name === 'Cooper Flagg');
    if (flagg) {
      expect(flagg.profile.source).toBe('2k');
      expect(flagg.profile.ovr).toBeGreaterThanOrEqual(75);
    }

    // Calibrated current high-load threshold flags true ball-dominant stars
    const currentHighLoad = current.filter((p) => p.profile.traits.isHighLoad);
    expect(currentHighLoad.length).toBeGreaterThanOrEqual(15);
    expect(currentHighLoad.length).toBeLessThanOrEqual(35);

    // Mixed pool: All-Time 2K26 legends (Jordan, LeBron, Wilt) have authentic 2K26 ratings
    const jordan = mixed.find((p) => p.name === 'Michael Jordan');
    const wilt = mixed.find((p) => p.name === 'Wilt Chamberlain');
    expect(jordan.profile.source).toBe('2k');
    expect(jordan.profile.ovr).toBeGreaterThanOrEqual(98);
    expect(wilt.profile.ratings.rebounding).toBeGreaterThanOrEqual(90);

    // 100% of mixed pool (142/142) uses authentic NBA 2K26 ratings
    expect(mixed.every((p) => p.profile.source === '2k')).toBe(true);
  });

  it('guarantees isShooter and isNonSpacingCenter are strictly mutually exclusive across both pools', () => {
    for (const mode of ['current', 'mixed'] as const) {
      const pool = getPoolPlayers(mode);
      const conflicts = pool.filter((p) => p.profile.traits.isShooter && p.profile.traits.isNonSpacingCenter);
      expect(conflicts).toEqual([]);
    }
  });

  it('calibrates non-2K rookie fallback with near-zero mean OVR bias against 2K26', () => {
    const current2k = getPoolPlayers('current').filter((p) => p.profile.source === '2k');
    let sumDiff = 0;
    for (const p of current2k) {
      const stripped = { ...p, ratings2k: null };
      const cal = buildPlayerProfile(stripped, { isMixed: false });
      sumDiff += cal.ovr - p.profile.ovr;
    }
    const meanBias = sumDiff / current2k.length;
    expect(Math.abs(meanBias)).toBeLessThan(1.0);
  });

  it('preserves null for pre-1973 unrecorded blocks/steals when ratings2k is absent', () => {
    const rawWilt = buildPlayerProfile(
      { name: 'Wilt Test', position: 'C', pts: 50, reb: 25, per: 31, seasons: [{ season: '1961-62' }], per36: { reb: 19 } },
      { isMixed: true },
    );
    expect(rawWilt.source).toBe('calibrated-mixed');
    expect(rawWilt.ratings.interiorDef).toBeNull();
    expect(rawWilt.ratings.perimeterDef).toBeNull();
  });
});
