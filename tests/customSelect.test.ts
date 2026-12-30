import { describe, expect, it } from 'vitest';
import { INSTRUMENTS } from '../src/core/instruments';
import { matchesOptionQuery } from '../src/ui/customSelect';

describe('searchable custom select filtering', () => {
  it('matches all options for empty or whitespace queries', () => {
    expect(matchesOptionQuery('Grand Piano', '')).toBe(true);
    expect(matchesOptionQuery('Grand Piano', '   ')).toBe(true);
  });

  it('performs case-insensitive substring matching', () => {
    expect(matchesOptionQuery('Warm Electric Piano', 'elec')).toBe(true);
    expect(matchesOptionQuery('Warm Electric Piano', 'PIANO')).toBe(true);
    expect(matchesOptionQuery('Warm Electric Piano', 'tric p')).toBe(true);
    expect(matchesOptionQuery('Warm Electric Piano', 'violin')).toBe(false);
  });

  it('filters the instrument catalog down by substring', () => {
    const pianoMatches = INSTRUMENTS.filter((i) => matchesOptionQuery(i.name, 'piano'));
    expect(pianoMatches.length).toBeGreaterThanOrEqual(2);
    expect(pianoMatches.every((i) => i.name.toLowerCase().includes('piano'))).toBe(true);

    const noMatches = INSTRUMENTS.filter((i) => matchesOptionQuery(i.name, 'zzzz-not-an-instrument'));
    expect(noMatches).toHaveLength(0);
  });
});
