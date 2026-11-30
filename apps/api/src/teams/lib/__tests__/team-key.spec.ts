import { describe, expect, it } from 'vitest';
import { deriveTeamKey, TEAM_KEY_REGEX, teamKeyCandidates } from '../team-key.js';

describe('team keys', () => {
  it('derives the sample keys from team names', () => {
    const samples = {
      General: 'GEN',
      Marketing: 'MKT',
      Sales: 'SAL',
      Development: 'DEV',
      'Customer data': 'DATA',
      'Customer success': 'CS',
    };
    for (const [name, key] of Object.entries(samples)) expect(deriveTeamKey(name)).toBe(key);
  });

  it('uses initials for several words and the first letters for one', () => {
    expect(deriveTeamKey('Design')).toBe('DES');
    expect(deriveTeamKey('Product design')).toBe('PD');
    expect(deriveTeamKey('Café Ops')).toBe('CO');
    expect(deriveTeamKey('QA')).toBe('QA');
  });

  it('finds a free key when the first choice is taken', () => {
    expect(deriveTeamKey('Marketing', ['MKT'])).toBe('MAR');
    expect(deriveTeamKey('Sales', ['sal', 'SALE', 'SALES'])).toBe('SALA');
    expect(deriveTeamKey('Customer support', ['CS'])).toBe('CUS');
    const taken = new Set<string>();
    for (let i = 0; i < 60; i++) taken.add(deriveTeamKey('Design', taken));
    expect(taken.size).toBe(60);
    expect([...taken].every((key) => TEAM_KEY_REGEX.test(key))).toBe(true);
  });

  it('always has a key, even for names without Latin letters', () => {
    expect(deriveTeamKey('販売')).toMatch(TEAM_KEY_REGEX);
    expect(deriveTeamKey('X')).toMatch(TEAM_KEY_REGEX);
    expect(teamKeyCandidates('Marketing')[0]).toBe('MKT');
  });
});
