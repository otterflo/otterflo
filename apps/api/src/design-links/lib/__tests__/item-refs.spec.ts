import { describe, expect, it } from 'vitest';
import { refRowsInside } from '../item-refs.js';

const rows = [
  { node_id: 'a', path: '/Sales/projects/Holiday drop/Holiday carousel' },
  { node_id: 'b', path: '/Sales/projects/Holiday drop' },
  { node_id: 'c', path: '/Sales/projects/Holiday dropped' },
  { node_id: 'd', path: '/Marketing/Plan.md' },
];

describe('refRowsInside', () => {
  it("takes a deleted node's own rows, and for a folder those at or inside it by whole names", () => {
    expect(refRowsInside(rows, { nodeId: 'd', nodeKind: 'file', path: '/Marketing/Plan.md' }).map((r) => r.node_id)).toEqual(['d']);
    expect(refRowsInside(rows, { nodeId: 'x', nodeKind: 'folder', path: '/sales/Projects/Holiday Drop/' }).map((r) => r.node_id)).toEqual(['a', 'b']);
    expect(refRowsInside(rows, { nodeId: 'x', nodeKind: 'folder', path: null })).toEqual([]);
  });
});
