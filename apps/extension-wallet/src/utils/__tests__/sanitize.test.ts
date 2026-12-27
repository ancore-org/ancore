/* eslint-disable no-script-url */
import { describe, it, expect } from 'vitest';
import {
  sanitizeText,
  escapeHtml,
  stripControlCharacters,
  sanitizeString,
  sanitizeUrl,
  sanitizeIconUrl,
  sanitizeOrigin,
  sanitizeContractId,
  sanitizeMethodName,
  sanitizePermissions,
  sanitizeDappMetadata,
} from '../sanitize';

describe('sanitizeText', () => {
  it('strips <script> tags and enclosed code', () => {
    const dirty = 'Awesome dApp <script>alert("xss")</script>';
    expect(sanitizeText(dirty)).toBe('Awesome dApp');
  });

  it('neutralizes inline event handlers like onerror and onload', () => {
    const dirty = '<img src=x onerror=alert(1)>Malicious Exchange';
    const sanitized = sanitizeText(dirty);
    expect(sanitized).not.toContain('onerror');
    expect(sanitized).not.toContain('alert(1)');
    expect(sanitized).toContain('Malicious Exchange');
  });

  it('strips javascript: pseudo-protocols', () => {
    const dirty = 'javascript:alert(document.cookie)';
    expect(sanitizeText(dirty)).not.toContain('javascript:');
  });

  it('strips iframe and embedded HTML markup', () => {
    const dirty = '<h1>Stellar Portal</h1><iframe src="evil.com"></iframe>';
    expect(sanitizeText(dirty)).toBe('Stellar Portal');
  });

  it('preserves clean names with UTF-8 characters and standard punctuation', () => {
    const clean = 'Soroban DEX (v2.0) — Échange décentralisé & sécurisé!';
    expect(sanitizeText(clean)).toBe('Soroban DEX (v2.0) — Échange décentralisé & sécurisé!');
  });

  it.each([
    ['a closing tag with a space', 'Safe<script>alert(1)</script > App', 'Safe App'],
    ['a closing tag with attributes', 'Safe<script>alert(1)</script foo="bar"> App', 'Safe App'],
    ['mixed case tags', 'Safe<ScRiPt>alert(1)</sCrIpT> App', 'Safe App'],
    ['a script that is never closed', 'Safe<script>alert(1)', 'Safe'],
    ['a style that is never closed', 'Safe<style>*{display:none}', 'Safe'],
    ['a tag that is never closed', 'Safe<img src=x', 'Safe'],
  ])('strips %s', (_label, dirty, expected) => {
    expect(sanitizeText(dirty)).toBe(expected);
  });

  it.each([
    '<scr<script>x</script>ipt>alert(1)</script>',
    '<<script>script>alert(1)<</script>/script>',
    '<scr<b>ipt>alert(1)',
  ])('leaves no tag behind when payloads are nested: %s', (dirty) => {
    expect(sanitizeText(dirty)).not.toContain('<');
  });

  it('strips payloads that only form once another is removed', () => {
    expect(sanitizeText('javajavascript:script:alert(1)')).not.toMatch(/javascript:/i);
    expect(sanitizeText('java<b>script:alert(1)')).not.toMatch(/javascript:/i);
    expect(sanitizeText('o<b>nclick=alert(1)')).not.toMatch(/onclick/i);
  });

  it('handles null, undefined, and non-string inputs safely', () => {
    expect(sanitizeText(null)).toBe('');
    expect(sanitizeText(undefined)).toBe('');
    expect(sanitizeText(12345)).toBe('12345');
  });

  it('preserves slashes and ampersands without HTML entities', () => {
    const sanitized = sanitizeText('a/b & c');
    expect(sanitized).toBe('a/b & c');
    expect(sanitized).not.toContain('&amp;');
    expect(sanitized).not.toContain('&#x2F;');
  });

  it('strips script and tag payloads while keeping plain text', () => {
    const sanitized = sanitizeText('<script>alert(1)</script><b>a/b & c</b>');
    expect(sanitized).not.toContain('<script>');
    expect(sanitized).not.toContain('alert(1)');
    expect(sanitized).not.toContain('<b>');
    expect(sanitized).toContain('a/b & c');
    expect(sanitized).not.toContain('&amp;');
    expect(sanitized).not.toContain('&#x2F;');
  });
});

describe('sanitize utilities', () => {
  describe('escapeHtml', () => {
    it('escapes dangerous HTML characters', () => {
      const input = '<script>alert("xss")</script>&`\'/';
      const output = escapeHtml(input);
      expect(output).not.toContain('<script>');
      expect(output).toContain('&lt;script&gt;');
      expect(output).toContain('&amp;');
      expect(output).toContain('&quot;');
      expect(output).toContain('&#x27;');
      expect(output).toContain('&#x2F;');
      expect(output).toContain('&#x60;');
    });
  });

  describe('stripControlCharacters', () => {
    it('removes control characters', () => {
      const input = 'hello\x00\x08world\x1F';
      expect(stripControlCharacters(input)).toBe('helloworld');
    });
  });

  describe('sanitizeString', () => {
    it('strips tags and truncates string to maxLength', () => {
      const input = '<b>hello</b>'.repeat(20);
      const sanitized = sanitizeString(input, 30);
      expect(sanitized).toContain('hello');
      expect(sanitized).not.toContain('<b>');
      expect(sanitized).not.toContain('&lt;b&gt;');
      expect(sanitized).not.toContain('<');
      expect(sanitized.length).toBeLessThanOrEqual(30);
    });

    it('preserves slashes and ampersands without HTML entities', () => {
      const sanitized = sanitizeString('a/b & c');
      expect(sanitized).toBe('a/b & c');
      expect(sanitized).not.toContain('&amp;');
      expect(sanitized).not.toContain('&#x2F;');
    });

    it('still strips script and tag payloads', () => {
      const sanitized = sanitizeString('<script>alert(1)</script>a/b & c');
      expect(sanitized).not.toContain('<script>');
      expect(sanitized).not.toContain('alert(1)');
      expect(sanitized).toContain('a/b & c');
      expect(sanitized).not.toContain('&amp;');
      expect(sanitized).not.toContain('&#x2F;');
    });

    it('handles null and undefined', () => {
      expect(sanitizeString(null)).toBe('');
      expect(sanitizeString(undefined)).toBe('');
    });
  });

  describe('sanitizeUrl', () => {
    it('allows valid https and http urls', () => {
      expect(sanitizeUrl('https://example.com/app')).toBe('https://example.com/app');
      expect(sanitizeUrl('http://localhost:3000')).toBe('http://localhost:3000/');
    });

    it('allows safe data:image/ URIs', () => {
      const dataUri =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      expect(sanitizeUrl(dataUri)).toBe(dataUri);
    });

    it('rejects javascript: urls', () => {
      expect(sanitizeUrl('javascript:alert(1)')).toBe('');
      expect(sanitizeUrl('JAVASCRIPT:alert(1)')).toBe('');
      expect(sanitizeUrl('   javascript:alert(1)')).toBe('');
    });

    it('rejects data:text/html and vbscript: schemes', () => {
      expect(sanitizeUrl('data:text/html,<script>alert(1)</script>')).toBe('');
      expect(sanitizeUrl('vbscript:msgbox("xss")')).toBe('');
    });

    it('rejects file: schemes', () => {
      expect(sanitizeUrl('file:///etc/passwd')).toBe('');
    });

    it('handles malformed, null, or empty urls', () => {
      expect(sanitizeUrl('not a url')).toBe('');
      expect(sanitizeUrl('')).toBe('');
      expect(sanitizeUrl(null)).toBe('');
      expect(sanitizeUrl(undefined)).toBe('');
    });
  });

  describe('sanitizeIconUrl', () => {
    it('allows base64 images', () => {
      expect(sanitizeIconUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(
        'data:image/png;base64,iVBORw0KGgo='
      );
      expect(sanitizeIconUrl(' data:image/svg+xml;base64,PHN2Zy8+ ')).toBe(
        'data:image/svg+xml;base64,PHN2Zy8+'
      );
    });

    it.each([
      'https://dapp.example/icon.png',
      '/icon.png',
      'javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD4=',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'data:image/png;base64,abc" onerror="alert(1)',
      '',
      null,
    ])('rejects %s', (url) => {
      expect(sanitizeIconUrl(url)).toBe('');
    });
  });

  describe('sanitizeOrigin', () => {
    it('extracts origin from valid URL', () => {
      expect(sanitizeOrigin('https://app.stellar.org/swap')).toBe('https://app.stellar.org');
    });

    it('returns Untrusted origin for dangerous schemes', () => {
      expect(sanitizeOrigin('javascript:alert(1)')).toBe('Untrusted origin');
      expect(sanitizeOrigin('data:text/html;base64,...')).toBe('Untrusted origin');
    });

    it('returns Unknown origin for empty/falsy origin', () => {
      expect(sanitizeOrigin('')).toBe('Unknown origin');
      expect(sanitizeOrigin(null)).toBe('Unknown origin');
    });
  });

  describe('sanitizeContractId', () => {
    it('accepts valid 56-char C... Soroban contract IDs', () => {
      const validId = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
      expect(sanitizeContractId(validId)).toBe(validId);
    });

    it('rejects invalid contract IDs with script injection or malformed length', () => {
      expect(sanitizeContractId('<script>alert(1)</script>')).toBe('Invalid Contract Address');
      expect(sanitizeContractId('GABC123')).toBe('Invalid Contract Address');
      expect(sanitizeContractId('')).toBe('Invalid Contract Address');
      expect(sanitizeContractId(null)).toBe('Unknown Contract');
    });
  });

  describe('sanitizeMethodName', () => {
    it('accepts valid identifiers', () => {
      expect(sanitizeMethodName('transfer')).toBe('transfer');
      expect(sanitizeMethodName('set_admin')).toBe('set_admin');
      expect(sanitizeMethodName('execute-plan')).toBe('execute-plan');
    });

    it('strips markup from malicious method names', () => {
      expect(sanitizeMethodName('<img src=x onerror=alert(1)>execute')).toBe('execute');
      expect(sanitizeMethodName(null)).toBe('unknown_method');
    });
  });

  describe('sanitizePermissions', () => {
    it('sanitizes list of scopes', () => {
      const scopes = ['read_profile', '<script>alert(1)</script>', 'sign_tx'];
      const result = sanitizePermissions(scopes);
      expect(result).toHaveLength(3);
      expect(result[0]).toBe('read_profile');
      expect(result[1]).toBe('');
      expect(result[2]).toBe('sign_tx');
    });

    it('handles non-array input', () => {
      expect(sanitizePermissions(null)).toEqual([]);
      expect(sanitizePermissions('invalid')).toEqual([]);
    });
  });

  describe('sanitizeDappMetadata', () => {
    it('sanitizes untrusted metadata object', () => {
      const raw = {
        name: '<script>Evil</script> App',
        origin: 'https://evil.dapp.io',
        url: 'javascript:alert(1)',
        iconUrl: 'https://evil.dapp.io/icon.png',
        description: 'DApp with <img src=x onerror=alert(1)>',
      };

      const meta = sanitizeDappMetadata(raw);
      expect(meta.name).toBe('App');
      expect(meta.origin).toBe('https://evil.dapp.io');
      expect(meta.url).toBe(''); // rejected javascript:
      expect(meta.iconUrl).toBe('https://evil.dapp.io/icon.png');
      expect(meta.description).toBe('DApp with');
    });

    it('returns default fallback when metadata is null or malformed', () => {
      const meta = sanitizeDappMetadata(null);
      expect(meta.name).toBe('Unknown dApp');
      expect(meta.origin).toBe('Unknown origin');
    });
  });

  describe('approval screen text rendering', () => {
    it('renders sanitized description text without HTML entities', () => {
      const description = sanitizeText('<script>alert(1)</script>a/b & c');
      expect(description).toBe('a/b & c');
      expect(description).not.toContain('&amp;');
      expect(description).not.toContain('&#x2F;');
    });
  });
});
