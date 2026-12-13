import { describe, expect, it } from 'vitest';
import { kindProblem } from '../design-files.js';
import { isStarterFileName, KIND_STARTERS, kindNextStep, type KindStarter, starterFilesFor, starterMediaType } from '../kind-starters.js';

describe('a new CAD model or circuit board starts with its files', () => {
  it("writes each kind's starter, design.json left to the API, in name order", () => {
    expect(starterFilesFor('cad', 'Bracket').map(([name]) => name)).toEqual(['model.js', 'params.json']);
    expect(starterFilesFor('pcb', 'Sensor board').map(([name]) => name)).toEqual(['circuit.js', 'layout.json']);
    for (const kind of ['cad', 'pcb'] as const) {
      const files = Object.fromEntries(starterFilesFor(kind, 'Bracket'));
      // The main file is a module with no imports (the sandbox refuses them), and the JSON parses.
      const main = files[KIND_STARTERS[kind].main]!;
      expect(main).toMatch(/export default function (model|circuit)\(/);
      expect(main).not.toMatch(/^\s*import\s/m);
      for (const [name, text] of Object.entries(files)) if (name.endsWith('.json')) expect(() => JSON.parse(text)).not.toThrow();
    }
  });

  it('leaves out a design.json and any name that is not one file at the top', () => {
    const odd: KindStarter = {
      main: 'model.js',
      cli: 'otterflo-cad',
      starterFiles: () => ({ 'design.json': '{}', 'DESIGN.JSON': '{}', 'a/b.js': '', '../x.js': '', '..': '', 'model.js': 'export default function model() {}', 'notes.md': '# Notes' }),
    };
    expect(starterFilesFor('cad', 'x', { cad: odd, pcb: odd }).map(([name]) => name)).toEqual(['model.js', 'notes.md']);
    expect(isStarterFileName('params.json')).toBe(true);
    expect(isStarterFileName('a\\b')).toBe(false);
  });

  it('types each file by its ending', () => {
    expect(starterMediaType('model.js')).toBe('text/javascript; charset=utf-8');
    expect(starterMediaType('layout.json')).toBe('application/json');
    expect(starterMediaType('README.md')).toBe('text/markdown; charset=utf-8');
    expect(starterMediaType('bom.csv')).toBe('text/plain; charset=utf-8');
  });

  it('tells an agent the next step, and the artboard tools why they stop', () => {
    expect(kindNextStep('cad', '/Marketing/Bracket')).toBe(
      'Edit /Marketing/Bracket/model.js and params.json with write_file, then run `otterflo-cad build "/Marketing/Bracket" --render iso` in your sandbox and look at the images.',
    );
    expect(kindNextStep('pcb', '/R&D/Sensor board')).toContain('`otterflo-pcb build "/R&D/Sensor board" --route --render board`');
    expect(kindProblem('/Marketing/Posts', {})).toBeNull();
    expect(kindProblem('/Marketing/Posts', { kind: 'ui' })).toBeNull();
    expect(kindProblem('/Marketing/Bracket', { kind: 'cad' })).toMatch(/^\/Marketing\/Bracket is a CAD model, not an HTML design: Edit/);
    expect(kindProblem('/Marketing/Bracket', { kind: 'later' })).toContain('a kind of design this version of Otterflo doesn\'t know ("later")');
  });
});
