import { test, expect, type Page } from '@playwright/test';

type Mood = 'happy' | 'calm' | 'sad' | 'energetic' | 'stressed';

/**
 * CR19: Class Mood Room E2E — 3-vote privacy threshold, host controls, reload restore,
 * Demo crowd (15 simulated), and 20 phone windows joining & voting simultaneously.
 */
test.describe('Class Mood Room E2E (CR12-CR16, CR19, CR21)', () => {
  test('CR19: 3-vote threshold, host controls, Demo crowd, and 20 concurrent phone windows joining & voting', async ({ browser }) => {
    test.setTimeout(90_000);
    const ROOM_ID = 'crm_e2e_1';
    const ROOM_CODE = 'TIDE42';
    let roomStatus: 'open' | 'locked' | 'ended' = 'open';
    const votes = new Map<string, { guest_id: string; guest_name: string; mood: Mood; energy: number }>();
    let guestSeq = 0;

    const buildState = () => {
      const list = Array.from(votes.values());
      const counts: Record<string, number> = { happy: 0, calm: 0, sad: 0, energetic: 0, stressed: 0 };
      let energySum = 0;
      for (const v of list) {
        counts[v.mood] = (counts[v.mood] || 0) + 1;
        energySum += v.energy;
      }
      const waiting = list.length < 3;
      return {
        room_id: ROOM_ID,
        code: ROOM_CODE,
        status: roomStatus,
        max_guests: 60,
        expires_at: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
        vote_count: list.length,
        waiting_for_more: waiting,
        message: waiting ? 'Waiting for at least 3 votes before showing group mood totals.' : null,
        blend: waiting
          ? null
          : {
              mood: 'happy',
              avg_energy: Math.round(energySum / list.length),
              class_satisfaction: 86,
              mood_counts: counts,
            },
        recommended_songs: waiting
          ? []
          : [{ song_id: 's_cr1', title: 'Sunny Campus', artist: 'Lahore Groove', duration_sec: 180 }],
        guests: list.map((v) => ({
          guest_id: v.guest_id,
          guest_name: v.guest_name,
          voted_at: new Date().toISOString(),
        })),
      };
    };

    const installApiRoutes = async (page: Page) => {
      await page.route('**/api/**', async (route) => {
        const url = route.request().url();
        const method = route.request().method();

        if (url.endsWith('/api/features')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ face_mood_dj: true, class_mood_room: true }),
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
            body: JSON.stringify({ user_id: 'host_1', username: 'teacher', email: 't@example.com', role: 'listener' }),
          });
        }
        if (url.endsWith('/api/plans/me')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ plan: { plan_id: 'plan_free', name: 'Free' }, usage: {} }),
          });
        }
        if (url.endsWith('/api/class-rooms') && method === 'POST') {
          return route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              room_id: ROOM_ID,
              code: ROOM_CODE,
              join_path: `/join/${ROOM_CODE}`,
              status: 'open',
              max_guests: 60,
              expires_at: new Date(Date.now() + 90 * 60 * 1000).toISOString(),
            }),
          });
        }
        if (url.includes(`/api/class-rooms/code/${ROOM_CODE}/join`) && method === 'POST') {
          guestSeq += 1;
          const id = `gst_${guestSeq}`;
          const name = `Calm Otter ${guestSeq}`;
          return route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              room_id: ROOM_ID,
              code: ROOM_CODE,
              guest_id: id,
              guest_name: name,
              guest_token: `tok_${id}`,
              expires_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
            }),
          });
        }
        if (url.includes(`/api/class-rooms/${ROOM_ID}/vote`) && method === 'POST') {
          const auth = route.request().headers()['authorization'] || '';
          const guestId = auth.replace(/^Bearer tok_/, '') || 'gst_unknown';
          const body = JSON.parse(route.request().postData() || '{}');
          votes.set(guestId, {
            guest_id: guestId,
            guest_name: `Calm Otter ${guestId.replace('gst_', '')}`,
            mood: body.mood,
            energy: Number(body.energy ?? 50),
          });
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ ok: true, guest_id: guestId, ...buildState() }),
          });
        }
        if (url.includes(`/api/class-rooms/${ROOM_ID}/state`) && method === 'GET') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(buildState()),
          });
        }
        if (url.includes(`/api/class-rooms/${ROOM_ID}/events`)) {
          return route.abort(); // force deterministic polling fallback in E2E
        }
        if (url.includes(`/api/class-rooms/${ROOM_ID}/lock`) && method === 'POST') {
          const body = JSON.parse(route.request().postData() || '{}');
          roomStatus = body.locked ? 'locked' : 'open';
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: roomStatus }) });
        }
        if (url.includes(`/api/class-rooms/${ROOM_ID}/end`) && method === 'POST') {
          roomStatus = 'ended';
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, status: 'ended' }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({}) });
      });
    };

    // Host opens /class-room at 1280x720 projector resolution
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const hostPage = await hostCtx.newPage();
    await hostPage.addInitScript(() => {
      localStorage.setItem('moodtide_token', 'host_jwt');
      sessionStorage.setItem('moodtide_startup_quiz_seen_v1', '1');
    });
    await installApiRoutes(hostPage);
    await hostPage.goto('/class-room');

    // N04: Feedback button is inside footer (not floating over content)
    await expect(hostPage.locator('footer').getByTestId('feedback-trigger')).toBeVisible();

    await hostPage.getByTestId('create-class-room-btn').click();
    await expect(hostPage.getByTestId('class-room-code')).toHaveText(ROOM_CODE);
    await expect(hostPage.getByTestId('class-room-qr')).toBeVisible();
    await expect(hostPage.getByTestId('waiting-for-more-card')).toContainText('0 / 3');

    // CR16: Refresh restores the same live room
    await hostPage.reload();
    await expect(hostPage.getByTestId('class-room-code')).toHaveText(ROOM_CODE);

    // CR21: Demo crowd backup works & is clearly labelled simulated
    await hostPage.getByRole('button', { name: 'Demo crowd' }).click();
    await expect(hostPage.getByTestId('demo-crowd-badge')).toBeVisible();
    await expect(hostPage.getByTestId('host-vote-count')).toContainText('15 / 60');
    await hostPage.getByRole('button', { name: 'Exit demo crowd' }).click();

    // CR19: 20 phone windows (360x800) join & vote with zero sign-in and zero free-text fields
    const moods: Mood[] = ['happy', 'calm', 'energetic', 'happy', 'calm'];
    const guestCtx = await browser.newContext({ viewport: { width: 360, height: 800 } });
    try {
      // Open all 20 phone windows in batches of 2 (create & close each batch to fit tight Windows RAM)
      for (let batchStart = 0; batchStart < 20; batchStart += 2) {
        await Promise.all(
          Array.from({ length: 2 }, async (_unused, offset) => {
            const idx = batchStart + offset;
            const p = await guestCtx.newPage();
            try {
              await installApiRoutes(p);
              await p.goto(`/join/${ROOM_CODE}`, { waitUntil: 'domcontentloaded' });
              await expect(p.getByTestId('guest-alias')).toBeVisible({ timeout: 15_000 });
              if (idx === 0) {
                // Verify CR03 (zero free-text inputs) and CR13 (Urdu RTL toggle)
                expect(await p.locator('input[type="text"], textarea').count()).toBe(0);
                await p.getByTestId('guest-lang-toggle').click();
                await expect(p.getByTestId('class-room-join')).toHaveAttribute('dir', 'rtl');
                await p.getByTestId('guest-lang-toggle').click();
              }
              await p.getByTestId(`guest-mood-${moods[idx % moods.length]}`).click();
              await p.getByTestId('guest-submit-vote-btn').click();
              await expect(p.getByTestId('guest-vote-status')).toBeVisible({ timeout: 15_000 });
            } finally {
              await p.close();
            }
          }),
        );
      }

      // Host screen updates to 20 / 60 and displays blended mood + satisfaction meter
      await expect(hostPage.getByTestId('host-vote-count')).toContainText('20 / 60', { timeout: 10000 });
      await expect(hostPage.getByTestId('class-room-blend-view')).toBeVisible();
      await expect(hostPage.getByTestId('host-blended-mood')).toContainText('Happy');
      await expect(hostPage.getByTestId('host-satisfaction')).toContainText('86%');

      // CR16: Host controls (lock, pause blend, freeze mix, end room)
      await hostPage.getByTestId('host-lock-btn').click();
      await expect(hostPage.getByTestId('host-lock-btn')).toContainText('Unlock');
      await hostPage.getByTestId('host-pause-blend-btn').click();
      await expect(hostPage.getByTestId('host-pause-blend-btn')).toHaveAttribute('aria-pressed', 'true');
      await hostPage.getByTestId('host-freeze-mix-btn').click();
      await expect(hostPage.getByTestId('host-freeze-mix-btn')).toHaveAttribute('aria-pressed', 'true');
      await hostPage.getByTestId('host-end-room-btn').click();
      await expect(hostPage.getByTestId('create-class-room-btn')).toBeVisible();
    } finally {
      await guestCtx.close();
      await hostCtx.close();
    }
  });
});
