import { describe, expect, it } from 'vitest';
import { kitCandidates } from '../brand-kit-place.js';

describe('kitCandidates', () => {
  it("tries a project's own brand folder first, then up to its teamspace's", () => {
    expect(kitCandidates('/Fernway/Projects/Spring launch')).toEqual(['/Fernway/Projects/Spring launch/brand', '/Fernway/Projects/brand', '/Fernway/brand']);
  });

  it("is the teamspace's brand folder for a design at its top, and skips a brand folder itself", () => {
    expect(kitCandidates('/Fernway')).toEqual(['/Fernway/brand']);
    expect(kitCandidates('/Fernway/brand')).toEqual(['/Fernway/brand']);
    expect(kitCandidates('/')).toEqual([]);
  });
});
