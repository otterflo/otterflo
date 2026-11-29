import { describe, expect, it } from 'vitest';
import { checkImage, checkName, checkUserFields, fitProfile, UserFieldError } from '../user-fields.js';

describe('user fields people set themselves', () => {
  it('trims a name and takes 1 to 100 characters', () => {
    expect(checkName('  Dana Brooks  ')).toBe('Dana Brooks');
    expect(checkName('é'.repeat(100))).toBe('é'.repeat(100));
    for (const bad of ['', '   ', 'x'.repeat(101), 42, null, ['Dana']]) expect(() => checkName(bad), String(bad)).toThrow(UserFieldError);
  });

  it('takes a picture as an http(s) URL of at most 2048 characters, or null', () => {
    expect(checkImage('https://example.com/dana.png')).toBe('https://example.com/dana.png');
    expect(checkImage('http://localhost:4303/a.png')).toBe('http://localhost:4303/a.png');
    expect(checkImage(null)).toBeNull();
    for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'file:///etc/passwd', '', 'not a url', `https://example.com/${'a'.repeat(2048)}`, 7]) {
      expect(() => checkImage(bad), String(bad).slice(0, 40)).toThrow(UserFieldError);
    }
  });

  it("takes only a route's own fields, and leaves the others' bodies alone", () => {
    expect(checkUserFields('/update-user', { name: ' Sam ', image: null })).toEqual({ name: 'Sam', image: null });
    expect(() => checkUserFields('/update-user', { name: 'Sam', emailVerified: true })).toThrow(/emailVerified can't be set here/);
    expect(() => checkUserFields('/sign-up/email', { name: 'Sam', email: `${'a'.repeat(250)}@example.com`, password: 'x' })).toThrow(/at most 254/);
    expect(checkUserFields('/sign-up/email', { name: 'Sam', email: 'sam@example.com', password: 'p', callbackURL: '/', rememberMe: true })).toMatchObject({ name: 'Sam' });
    expect(() => checkUserFields('/update-user', ['name'])).toThrow(UserFieldError);
    expect(checkUserFields('/sign-in/email', { anything: 1 })).toEqual({ anything: 1 });
  });

  it('fits a profile from elsewhere instead of refusing it', () => {
    expect(fitProfile({ name: `  ${'n'.repeat(150)}  `, image: 'javascript:alert(1)' })).toEqual({ name: 'n'.repeat(100), image: null });
    expect(fitProfile({ name: 'Alex', image: 'https://lh3.example.com/p.jpg' })).toEqual({ name: 'Alex', image: 'https://lh3.example.com/p.jpg' });
    expect(fitProfile({ emailVerified: true } as never)).toEqual({});
  });
});
