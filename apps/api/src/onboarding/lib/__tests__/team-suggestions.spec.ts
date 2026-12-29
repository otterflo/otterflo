import { describe, expect, it } from 'vitest';
import { BUSINESS_TYPES } from '../onboarding-types.js';
import { suggestedTeams } from '../team-suggestions.js';

describe('the teams suggested for a business type', () => {
  it('gives each an icon for what it does', () => {
    const icons = Object.fromEntries(BUSINESS_TYPES.map((type) => [type, suggestedTeams(type).map((team) => `${team.name}: ${team.icon}`)]));
    expect(icons).toEqual({
      software: ['Development: code', 'Product: data', 'Marketing: megaphone', 'Sales: chart', 'Support: support', 'Customer success: people'],
      agency: ['Client services: briefcase', 'Delivery: code', 'Design: design', 'Marketing: megaphone', 'Sales: chart', 'Finance: money'],
      ecommerce: ['Operations: briefcase', 'Marketing: megaphone', 'Customer support: support', 'Product: data', 'Finance: money', 'Design: design'],
      healthcare: ['Operations: briefcase', 'Patient support: support', 'Marketing: megaphone', 'Finance: money', 'Compliance: legal', 'Sales: chart'],
      services: ['Delivery: code', 'Sales: chart', 'Marketing: megaphone', 'Operations: briefcase', 'Finance: money', 'Customer success: people'],
      nonprofit: ['Programs: people', 'Fundraising: chart', 'Communications: megaphone', 'Operations: briefcase', 'Finance: money'],
      education: ['Programs: people', 'Admissions: people', 'Marketing: megaphone', 'Operations: briefcase', 'Finance: money'],
      other: ['Operations: briefcase', 'Sales: chart', 'Marketing: megaphone', 'Support: support', 'Finance: money'],
    });
  });

  it('makes no two that are on look alike', () => {
    // The app draws a folder by its icon, and one with the people icon by its color.
    for (const type of BUSINESS_TYPES) {
      const looks = suggestedTeams(type)
        .filter((team) => team.on)
        .map((team) => (team.icon === 'people' ? `people ${team.color}` : team.icon));
      expect(new Set(looks).size, type).toBe(looks.length);
    }
  });
});
