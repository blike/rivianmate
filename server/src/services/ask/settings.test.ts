import { describe, expect, it } from 'vitest';
import { normalizeBaseUrl } from './settings.js';

describe('normalizeBaseUrl', () => {
  it('keeps the base address, however much was pasted', () => {
    for (const pasted of [
      'http://nas:8000/v1',
      'http://nas:8000/v1/',
      'http://nas:8000/v1/chat/completions',
      'http://nas:8000/v1/chat/completions/?x=1',
    ]) {
      expect(normalizeBaseUrl(pasted)).toBe('http://nas:8000/v1');
    }
    expect(normalizeBaseUrl('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1');
  });

  it('refuses what is not a web address, or has a password in it', () => {
    for (const bad of ['', 'nas:8000/v1', 'file:///etc/passwd', 'http://me:secret@nas/v1']) {
      expect(() => normalizeBaseUrl(bad)).toThrow();
    }
  });
});
