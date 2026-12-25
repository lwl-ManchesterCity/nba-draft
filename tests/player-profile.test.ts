import { describe, it, expect } from 'vitest';
import { getPoolPlayers } from '../src/engine/local-ai';
import { buildPlayerProfile } from '../shared/core/player-profile.mjs';

describe('2K-aligned player profile layer', () => {
  it('attaches calibrated 0-99 ratings and OVR to all current and mixed players', () => {
    const current = getPoolPlayers('current');
    const mixed = getPoolPlayers('mixed');

    const jokic = current.find((p) => p.name === 'Nikola Jokic');
    const sga = current.find((p) => p.name === 'Shai Gilgeous-Alexander');
    const wemby = current.find((p) => p.name === 'Victor Wembanyama');
    const trae = current.find((p) => p.name === 'Trae Young');
    const curry = current.find((p) => p.name === 'Stephen Curry');

    expect(jokic.profile.ovr).toBeGreaterThanOrEqual(93);
    expect(sga.profile.ovr).toBeGreaterThanOrEqual(93);
    expect(wemby.profile.ratings.interiorDef).toBeGreaterThan(trae.profile.ratings.interiorDef + 35);
    expect(curry.profile.ratings.outside).toBeGreaterThanOrEqual(88);
    expect(trae.profile.ratings.playmaking).toBeGreaterThanOrEqual(88);

    // Calibrated current high-load threshold flags true ball-dominant stars (not just 1 player)
    const currentHighLoad = current.filter((p) => p.profile.traits.isHighLoad);
    expect(currentHighLoad.length).toBeGreaterThanOrEqual(15);
    expect(currentHighLoad.length).toBeLessThanOrEqual(35);

    // Mixed pool: Karl Malone 96-97 (0% 3PT) is NOT artificially inflated to 80
    const malone = mixed.find((p) => p.name === 'Karl Malone');
    expect(malone.profile.ratings.outside).toBeLessThan(40);

    // Pre-1973 historical legends preserve null for unrecorded blocks/steals
    const wilt = mixed.find((p) => p.name === 'Wilt Chamberlain');
    expect(wilt.profile.ratings.interiorDef).toBeNull();
    expect(wilt.profile.ratings.perimeterDef).toBeNull();
    expect(wilt.profile.ratings.rebounding).toBeGreaterThanOrEqual(90);
  });

  it('passes through ratings2k directly without recalculation when present', () => {
    const custom = buildPlayerProfile({
      name: 'Custom 2K Star',
      position: 'G',
      ast: 7,
      heightCm: 196,
      ratings2k: {
        ovr: 97,
        creation: 95,
        outside: 92,
        playmaking: 94,
        efficiency: 90,
        interiorDef: 65,
        perimeterDef: 88,
        rebounding: 72,
      },
    });
    expect(custom.source).toBe('2k');
    expect(custom.ovr).toBe(97);
    expect(custom.ratings.outside).toBe(92);
    expect(custom.ratings.perimeterDef).toBe(88);
  });
});
