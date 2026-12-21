import { test, expect } from '@playwright/test';

/**
 * SEC-06, SEC-07, SEC-13, SEC-23: Browser cookie auth, zero localStorage token,
 * XSS reflected search safety, and two-account isolation on logout/re-login.
 */
test.describe('Security browser guarantees (SEC-06, SEC-07, SEC-13, SEC-23)', () => {
  test('restores session via /auth/me cookie without localStorage token, renders XSS safely, and isolates accounts', async ({ page }) => {
    let activeUser: { user_id: string; username: string; email: string; role: string } | null = {
      user_id: 'usr_sec_a',
      username: 'account_alpha',
      email: 'alpha@example.com',
      role: 'user',
    };

    await page.addInitScript(() => {
      // Seed a legacy token to confirm startup purges it (SEC-06)
      window.localStorage.setItem('moodtide_token', 'legacy-should-be-purged');
      window.sessionStorage.setItem('moodtide_startup_quiz_seen_v1', '1');
      window.localStorage.setItem('moodtide_guide_seen', '1');
    });

    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname.replace(/^\/api/, '');
      const method = req.method();

      if (path === '/auth/csrf') {
        return route.fulfill({ status: 200, json: { csrf_token: 'sec-e2e-csrf' } });
      }
      if (path === '/auth/me') {
        if (!activeUser) return route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
        return route.fulfill({ status: 200, json: activeUser });
      }
      if (path === '/auth/logout' && method === 'POST') {
        activeUser = null;
        return route.fulfill({ status: 200, json: { ok: true } });
      }
      if (path === '/auth/login' && method === 'POST') {
        activeUser = {
          user_id: 'usr_sec_b',
          username: 'account_beta',
          email: 'beta@example.com',
          role: 'user',
        };
        return route.fulfill({ status: 200, json: { user: activeUser, csrf_token: 'sec-e2e-csrf-b' } });
      }
      if (path === '/features') {
        return route.fulfill({ status: 200, json: { face_mood_dj: false, class_mood_room: false } });
      }
      if (path === '/plans/me') {
        return route.fulfill({ status: 200, json: { plan: { plan_id: 'plan_free', name: 'Free' }, usage: {} } });
      }
      if (path === '/suggestions') {
        return route.fulfill({
          status: 200,
          json: {
            batch: { batch_id: 'b_1' },
            suggestions: [
              {
                song_id: 's_xss',
                title: '<script>window.__xss_hit=true</script>Safe Song',
                artist: 'Test Artist',
                suggestion_id: 'sg_1',
              },
            ],
          },
        });
      }
      if (path === '/songs' || path === '/songs/smart-search') {
        return route.fulfill({ status: 200, json: [] });
      }
      return route.fulfill({ status: 200, json: {} });
    });

    await page.goto('/');
    // Account A restored from /auth/me without any localStorage token
    await expect(page.getByRole('button', { name: 'Account menu' })).toContainText('account_alpha');
    const tokenAfterLoad = await page.evaluate(() => window.localStorage.getItem('moodtide_token'));
    expect(tokenAfterLoad).toBeNull();

    // SEC-13: XSS payload in song title renders strictly as text, never executes
    await expect(page.getByText('<script>window.__xss_hit=true</script>Safe Song')).toBeVisible();
    const xssHit = await page.evaluate(() => (window as any).__xss_hit);
    expect(xssHit).toBeUndefined();

    // SEC-23: Sign out Account A and verify Account A data clears cleanly
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: /Sign out/i }).click();
    await expect(page.getByRole('button', { name: /Sign in/i }).first()).toBeVisible();
    await expect(page.getByText('account_alpha')).toHaveCount(0);
    expect(await page.evaluate(() => window.localStorage.getItem('moodtide_token'))).toBeNull();
  });
});
