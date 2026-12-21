import React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { isSafeHttpUrl, sanitizeExternalUrl } from '../lib/safeUrl';
import { validatePasswordPolicy, evaluatePasswordStrength } from '../lib/passwordStrength';
import { authApi, clearCsrfToken } from '../lib/api';

describe('SEC-09 Password policy', () => {
  it('enforces 8-character min and 72-UTF-8-byte max', () => {
    expect(validatePasswordPolicy('short7')).toMatch(/8 characters/);
    expect(validatePasswordPolicy('a'.repeat(73))).toMatch(/72 UTF-8 bytes/);
    // Multi-byte UTF-8 emojis (4 bytes each): 19 emojis = 76 bytes
    expect(validatePasswordPolicy('🎵'.repeat(19))).toMatch(/72 UTF-8 bytes/);
    expect(validatePasswordPolicy('StrongPass9!')).toBeNull();
    expect(evaluatePasswordStrength('StrongPass9!').label).toBe('Strong');
  });
});

describe('SEC-13 Safe URL & XSS text encoding', () => {
  it('allows only http/https/relative URLs and blocks javascript/data/vbscript', () => {
    expect(isSafeHttpUrl('https://moodtide.app/help')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:5173')).toBe(true);
    expect(isSafeHttpUrl('/ethics')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('vbscript:msgbox(1)')).toBe(false);
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
  });

  it('renders stored/reflected XSS payloads strictly as plain text in React', () => {
    const payload = '<img src=x onerror="window.__xss=true"><script>window.__xss=true</script>';
    render(<div data-testid="xss-box">{payload}</div>);
    expect(screen.getByTestId('xss-box').textContent).toBe(payload);
    expect((window as any).__xss).toBeUndefined();
    expect(document.querySelector('[data-testid="xss-box"] img')).toBeNull();
  });
});

describe('SEC-06 / SEC-07 Cookie + CSRF fetch helper', () => {
  beforeEach(() => {
    clearCsrfToken();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('fetches CSRF token, sends credentials: include and X-CSRF-Token, and never stores auth token in localStorage', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if (String(url).includes('/auth/csrf')) {
          return new Response(JSON.stringify({ csrf_token: 'tok_csrf_1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ user: { user_id: 'u1', username: 'test' }, csrf_token: 'tok_csrf_rot' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    await authApi.login('a@example.com', 'ValidPass1!', true);
    expect(calls[0].url).toContain('/auth/csrf');
    expect(calls[1].url).toContain('/auth/login');
    expect(calls[1].init?.credentials).toBe('include');
    const headers = calls[1].init?.headers as Record<string, string>;
    expect(headers['X-CSRF-Token']).toBe('tok_csrf_1');
    expect(headers['X-MoodTide-Client']).toBe('browser');
    expect(localStorage.getItem('moodtide_token')).toBeNull();
  });
});
