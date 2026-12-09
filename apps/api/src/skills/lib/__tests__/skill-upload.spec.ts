import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { cleanUploadPath, parseMultipart, skillsIn, unpackZip, UploadRefused, zipEntries } from '../skill-upload.js';

const enc = (text: string) => new TextEncoder().encode(text);
const SKILL = enc('---\nname: launch-email\ndescription: Use this when writing a launch email.\n---\n\nBody\n');

describe('uploads (contracts/skills.md, "Imports")', () => {
  it('unpacks a zip of skills and finds each, the outermost when one holds another', () => {
    const zip = zipSync({ 'skills/launch-email/SKILL.md': SKILL, 'skills/launch-email/template.md': enc('Hi'), 'skills/launch-email/inner/SKILL.md': SKILL, 'skills/weekly/SKILL.md': SKILL, '__MACOSX/._x': enc('junk') });
    const files = unpackZip(zip);
    const found = skillsIn(files, 'skills');
    expect(found.map((skill) => [skill.folder, skill.files.map((file) => file.path).sort()])).toEqual([
      ['weekly', ['SKILL.md']],
      ['launch-email', ['SKILL.md', 'inner/SKILL.md', 'template.md']],
    ]);
  });

  it('names a skill whose SKILL.md is at the top after the upload', () => {
    expect(skillsIn([{ path: 'SKILL.md', bytes: SKILL }], 'launch-email').map((skill) => skill.folder)).toEqual(['launch-email']);
  });

  it('refuses a path that leaves its folder, an absolute path, a link, or a zip bomb, whole (case 21)', () => {
    expect(() => cleanUploadPath('../etc/passwd')).toThrow(UploadRefused);
    expect(() => cleanUploadPath('/etc/passwd')).toThrow(UploadRefused);
    expect(() => cleanUploadPath('C:/x')).toThrow(UploadRefused);
    expect(() => unpackZip(zipSync({ 'a/SKILL.md': SKILL, '../evil.md': enc('x') }))).toThrow(/leaves its folder/);
    // A link: a Unix entry whose mode says symbolic link.
    const linked = zipSync({ 'a/SKILL.md': SKILL, 'a/link': [enc('/etc/passwd'), { os: 3, attrs: (0o120777 << 16) >>> 0 }] });
    expect(zipEntries(linked).find((entry) => entry.name === 'a/link')?.link).toBe(true);
    expect(() => unpackZip(linked)).toThrow(/is a link/);
    const bomb = zipSync({ 'a/SKILL.md': SKILL, 'a/zeros.txt': new Uint8Array(20 * 1024 * 1024) }, { level: 9 });
    expect(() => unpackZip(bomb)).toThrow(/zip bomb/);
  });

  it('refuses an upload with no SKILL.md, or a skill past its limits', () => {
    expect(() => skillsIn([{ path: 'a/readme.md', bytes: enc('x') }], 'a')).toThrow(/no SKILL.md/);
    const many = [{ path: 'a/SKILL.md', bytes: SKILL }, ...Array.from({ length: 51 }, (_, i) => ({ path: `a/f${i}.md`, bytes: enc('x') }))];
    expect(() => skillsIn(many, 'a')).toThrow(/more than 50 files/);
    expect(() => skillsIn([{ path: 'a/SKILL.md', bytes: SKILL }, { path: 'a/b/c/d/e/deep.md', bytes: enc('x') }], 'a')).toThrow(/folders deep/);
    expect(() => unpackZip(enc('not a zip'))).toThrow(UploadRefused);
  });

  it('reads a multipart form: fields and files with their paths', () => {
    const body = Buffer.from(
      ['--XX', 'Content-Disposition: form-data; name="scope"', '', 'team', '--XX', 'Content-Disposition: form-data; name="files[]"; filename="launch-email/SKILL.md"', 'Content-Type: text/markdown', '', 'Body', '--XX--', ''].join('\r\n'),
    );
    expect(parseMultipart(body, 'multipart/form-data; boundary=XX')).toEqual([
      { name: 'scope', filename: null, data: Buffer.from('team') },
      { name: 'files[]', filename: 'launch-email/SKILL.md', data: Buffer.from('Body') },
    ]);
  });
});
