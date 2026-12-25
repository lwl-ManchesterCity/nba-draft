import { describe, it, expect } from 'vitest';
import { getPoolPlayers } from '../src/engine/local-ai';

describe('player pool isolation', () => {
  it('defaults to current, rejects unknown modes and keeps peak seasons separate', () => {
    const current = getPoolPlayers();
    const mixed = getPoolPlayers('mixed');
    expect(current.length).toBe(402);
    expect(current.some((p) => p.name === 'AJ Dybantsa' && p.ovr >= 72)).toBe(true);
    expect(current.some((p) => p.name === 'Darius Acuff Jr.' && p.ovr >= 75)).toBe(true);
    expect(current.some((p) => p.name === 'Cameron Boozer' && p.ovr >= 75)).toBe(true);
    expect(mixed.length).toBe(142);
    for (const legend of ['Chris Mullin', 'Kevin McHale', 'Penny Hardaway']) {
      expect(mixed.some((p) => p.name === legend && p.profile.source === '2k')).toBe(true);
    }
    expect(new Set(mixed.map((p) => p.id)).size).toBe(mixed.length);
    const lebron = mixed.find((p) => p.name === 'LeBron James');
    expect(lebron.seasons.map((s) => s.season)).toEqual(['2012-13']);
    expect(current.find((p) => p.id === lebron.id).seasons.length).toBe(2);
    expect(mixed.find((p) => p.name === 'Michael Jordan').seasons[0].points).toBe(2868);
    expect(mixed.find((p) => p.name === 'Ron Artest').id).toBe(25);
    expect(() => getPoolPlayers('unknown')).toThrow('未知球员池模式');
  });
});
