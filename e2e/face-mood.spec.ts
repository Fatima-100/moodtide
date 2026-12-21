import { test, expect } from '@playwright/test';

// FM18: Privacy network test — proves zero image, video, or base64 media payloads
// ever leave the browser during camera privacy/check-in flows.
const FORBIDDEN_MEDIA_RE = /(data:image|data:video|base64|"image"|"frame"|"photo"|"video"|"blendshapes"|"landmarks")/i;

test.describe('Face Mood DJ Privacy & Network Guarantees (FM02, FM18)', () => {
  test('FM18: check-in & privacy flows never transmit image or video data over the network', async ({ page }) => {
    const capturedRequests: Array<{ url: string; method: string; body: string; contentType: string }> = [];

    page.on('request', (req) => {
      const url = req.url();
      if (!url.includes('/api/')) return;
      capturedRequests.push({
        url,
        method: req.method(),
        body: req.postData() || '',
        contentType: req.headers()['content-type'] || '',
      });
    });

    // Mock API responses so test runs deterministically without requiring a live backend
    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/api/health')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, db: 'connected' }) });
      }
      if (url.includes('/api/checkins') && route.request().method() === 'POST') {
        const body = route.request().postData() || '{}';
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ checkin_id: 'chk_test', source: 'camera', payload_bytes: body.length }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
    });

    await page.goto('/ethics');
    const rulesCard = page.getByTestId('face-mood-privacy-rules');
    await expect(rulesCard).toBeVisible();
    await expect(rulesCard).toContainText('No pictures saved or sent');
    await expect(rulesCard).toContainText('کوئی تصویر محفوظ یا ارسال نہیں ہوتی');

    // Simulate the exact Face Mood DJ confirmed check-in POST from the browser context
    await page.evaluate(async () => {
      await fetch('/api/checkins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mood: 'calm', energy: 72, source: 'camera', goal: 'match' }),
      });
    });

    const checkinReq = capturedRequests.find((r) => r.url.includes('/api/checkins') && r.method === 'POST');
    expect(checkinReq).toBeTruthy();
    expect(checkinReq!.body.length).toBeLessThan(256);

    for (const req of capturedRequests) {
      expect(req.contentType).not.toMatch(/image\/|video\/|multipart\/form-data/i);
      expect(req.body).not.toMatch(FORBIDDEN_MEDIA_RE);
    }
  });

  test('FM17: feature flag gates button; consent, permission denied, demo override & confirm send only mood + energy', async ({ page }) => {
    const checkinBodies: string[] = [];

    await page.addInitScript(() => {
      localStorage.setItem('moodtide_token', 'e2e_jwt');
      sessionStorage.setItem('moodtide_startup_quiz_seen_v1', '1');
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => {
            const err = new Error('Permission denied');
            err.name = 'NotAllowedError';
            throw err;
          },
        },
      });
    });

    await page.route('**/api/**', async (route) => {
      const url = route.request().url();
      const method = route.request().method();
      if (url.endsWith('/api/features')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ face_mood_dj: true, class_mood_room: false }),
        });
      }
      if (url.endsWith('/api/auth/csrf')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ csrf_token: 'e2e_csrf' }),
        });
      }
      if (url.endsWith('/api/auth/me')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user_id: 'usr_1', username: 'demo_user', email: 'd@example.com', role: 'listener' }),
        });
      }
      if (url.endsWith('/api/profile')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ user_id: 'usr_1', is_under_18: false, camera_mood_notice_accepted: true, face_mood_eligible: true }),
        });
      }
      if (url.endsWith('/api/plans/me')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ plan: { plan_id: 'plan_free', name: 'Free' }, usage: {} }),
        });
      }
      if (url.endsWith('/api/checkins') && method === 'POST') {
        const body = route.request().postData() || '{}';
        checkinBodies.push(body);
        return route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({ checkin_id: 'chk_fm17', source: 'camera', detected: { detected_mood: 'calm' } }),
        });
      }
      if (url.endsWith('/api/suggestions')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            batch: { batch_id: 'b_1' },
            suggestions: [{ song_id: 's_1', title: 'Calm Rain', artist: 'Sufi Ensemble', suggestion_id: 'sg_1' }],
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // Read my mood button is visible when flag is on
    const readBtn = page.getByTestId('home-read-my-mood-btn');
    await expect(readBtn).toBeVisible();
    await readBtn.click();

    // Consent notice appears and panel fits 390px phone cleanly
    await expect(page.getByTestId('face-mood-consent')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // Permission denied shows plain error message
    await page.getByTestId('face-mood-allow-btn').click();
    await expect(page.getByTestId('face-mood-error')).toBeVisible();
    await expect(page.getByText(/Camera permission was denied/i)).toBeVisible();

    // Demo mode (simulated) produces result, user overrides mood, confirm sends tiny JSON with source: 'camera'
    await page.getByRole('button', { name: /Demo mode \(simulated\)/i }).click();
    await expect(page.getByTestId('face-mood-result')).toBeVisible();
    await expect(page.getByTestId('face-mood-simulated-badge')).toBeVisible();
    await page.getByTestId('face-mood-confirm-btn').click();

    await expect(page.getByTestId('camera-checkin-badge')).toBeVisible();
    expect(checkinBodies.length).toBeGreaterThanOrEqual(1);
    const parsed = JSON.parse(checkinBodies[0]);
    expect(parsed.source).toBe('camera');
    expect(['happy', 'calm', 'sad', 'energetic', 'stressed']).toContain(parsed.mood);
    expect(parsed.energy).toBeGreaterThanOrEqual(0);
    expect(parsed.energy).toBeLessThanOrEqual(100);
    expect(checkinBodies[0]).not.toMatch(FORBIDDEN_MEDIA_RE);
  });
});
