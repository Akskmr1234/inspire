import { beforeEach, describe, expect, it } from 'vitest';
import {
  LogoError,
  companyKey,
  initialsOf,
  isLogo,
  keepBranding,
  prepareLogo,
  readKeptBranding,
  safeNext,
  signInLink,
  type LoginBranding,
} from './branding';

const ORIGIN = 'https://erp.example.test';

const acme: LoginBranding = {
  company: 'acme',
  name: 'Acme Group',
  firm: 'Acme Trading',
  logo: 'data:image/png;base64,iVBORw0KGgo=',
  accent: 'teal',
  mode: 'dark',
};

beforeEach(() => localStorage.clear());

describe('where to go once signed in', () => {
  it('is a screen of this application, with its query and fragment', () => {
    expect(safeNext('/sales/invoices?status=open#top', ORIGIN)).toBe(
      '/sales/invoices?status=open#top',
    );
  });

  it('is never another site, however the address is written', () => {
    for (const next of [
      'https://evil.example/steal',
      '//evil.example/steal',
      '/\\evil.example/steal',
      'javascript:alert(1)',
      'sales/invoices',
    ]) {
      expect(safeNext(next, ORIGIN)).toBeNull();
    }
  });

  it('is never the sign-in page or home, which lead nowhere new', () => {
    expect(safeNext('/', ORIGIN)).toBeNull();
    expect(safeNext('/login', ORIGIN)).toBeNull();
    expect(safeNext('/login/acme?next=/x', ORIGIN)).toBeNull();
    expect(safeNext(null, ORIGIN)).toBeNull();
    expect(safeNext('', ORIGIN)).toBeNull();
  });
});

describe('a company code', () => {
  it('is asked about trimmed and in lower case', () => {
    expect(companyKey('  ACME ')).toBe('acme');
    expect(companyKey(null)).toBe('');
  });

  it('makes the address of its sign-in page', () => {
    expect(signInLink(' ACME ', ORIGIN)).toBe(`${ORIGIN}/login/acme`);
    expect(signInLink('al noor', ORIGIN)).toBe(`${ORIGIN}/login/al%20noor`);
  });
});

describe('the look kept on this device', () => {
  it('is read back for the same company only', () => {
    keepBranding(acme);

    expect(readKeptBranding('ACME')).toEqual(acme);
    expect(readKeptBranding('other')).toBeNull();
    expect(readKeptBranding('')).toBeNull();
  });

  it('is ignored when it is not a look at all', () => {
    localStorage.setItem('erp.loginBranding', '{"company":"acme","name":42}');
    expect(readKeptBranding('acme')).toBeNull();

    localStorage.setItem('erp.loginBranding', 'not json');
    expect(readKeptBranding('acme')).toBeNull();
  });
});

describe('a logo', () => {
  it('is a picture kept in the page, never a drawing or an address', () => {
    expect(isLogo('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isLogo('data:image/jpeg;base64,/9j/4AAQ')).toBe(true);
    expect(isLogo('data:image/webp;base64,UklGRg==')).toBe(true);
    expect(isLogo('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isLogo('https://example.test/logo.png')).toBe(false);
    expect(isLogo('data:image/png;base64,"><script>')).toBe(false);
    expect(isLogo(null)).toBe(false);
  });

  it('is made only from a picture file', async () => {
    const notes = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    await expect(prepareLogo(notes)).rejects.toEqual(new LogoError('notPicture'));
  });

  it('has initials standing in for it', () => {
    expect(initialsOf('Al Noor Trading')).toBe('AN');
    expect(initialsOf('acme')).toBe('AC');
    expect(initialsOf('Smith & Sons')).toBe('SS');
    expect(initialsOf('شركة النور')).toBe('شا');
    expect(initialsOf('')).toBe('');
  });
});
