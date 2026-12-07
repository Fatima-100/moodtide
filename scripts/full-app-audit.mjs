#!/usr/bin/env node
// Full-app live QA & UX audit against http://localhost:5173 + http://localhost:4000
import { chromium } from '@playwright/test';

const BASE = 'http://localhost:5173';
const API = 'http://localhost:4000';

async function main() {
  const uniq = `qa_${Date.now()}`;
  const email = `${uniq}@example.com`;
  const password = 'Password123!';

  // 1. Register a real test user via API
  const regRes = await fetch(`${API}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: uniq, email, password }),
  });
  const regBody = await regRes.json();
  if (regRes.status !== 201) {
    throw new Error(`Register failed (${regRes.status}): ${JSON.stringify(regBody)}`);
  }
  const token = regBody.token;
  const userId = regBody.user.user_id;

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const pageResults = [];

  const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch({ channel: 'chrome' }));
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('response', (res) => {
      if (res.status() >= 400 && res.url().includes('/api/')) {
        failedRequests.push({ status: res.status(), method: res.request().method(), url: res.url() });
      }
    });

    // Inject auth token & suppress tour guide, let startup Mood Quiz appear first!
    await page.addInitScript(({ tok }) => {
      window.localStorage.setItem('moodtide_token', tok);
      window.localStorage.setItem('moodtide_guide_seen', '1');
      window.localStorage.setItem('moodtide_habit_consent_seen_v1', '1');
    }, { tok: token });

    // A. Open Home -> verify Startup Mood Quiz pops up
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(700);
    const quizVisible = await page.getByText(/Quick Mood Check-In/i).isVisible().catch(() => false);
    pageResults.push({ step: 'Startup Mood Quiz popup', ok: quizVisible });

    // Close startup quiz via Skip button
    const skipBtn = page.getByLabel('Skip questionnaire');
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click();
      await page.waitForTimeout(300);
    }

    // B. Test Home mood checkin + suggestions
    const homeHasMood = await page.getByText(/Mood Whisper/i).isVisible().catch(() => false);
    pageResults.push({ step: 'Home Liquid Glass dashboard', ok: homeHasMood });

    // Click Calm mood card on Home
    const calmBtn = page.getByRole('button', { name: /Calm/i }).first();
    if (await calmBtn.isVisible().catch(() => false)) {
      await calmBtn.click();
      await page.waitForTimeout(900);
    }

    // C. Walk through every major navbar tab
    const navTabs = [
      'Mood Quiz',
      'Clips',
      'Browse',
      'Playlists',
      'History',
      'Mood Journey',
      'Mood Diary',
      'Islamic',
      'Creator',
      'Pricing',
    ];

    for (const label of navTabs) {
      const btn = page.locator('header nav button', { hasText: new RegExp(`^${label}$`, 'i') }).first();
      const visible = await btn.isVisible().catch(() => false);
      if (!visible) {
        // Scroll nav right if hidden
        const rightArrow = page.getByLabel('Slide navigation right');
        if (await rightArrow.isVisible().catch(() => false)) {
          await rightArrow.click();
          await page.waitForTimeout(250);
        }
      }
      if (await btn.count()) {
        await btn.click({ force: true });
        await page.waitForTimeout(800);
        const bodyTextLen = await page.evaluate(() => document.body.innerText.trim().length);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        pageResults.push({ step: `Tab: ${label}`, ok: bodyTextLen > 80 && !overflow, bodyTextLen, overflow });
      } else {
        pageResults.push({ step: `Tab: ${label}`, ok: false, reason: 'button not found in header' });
      }
    }

    // D. On Browse: test "Show everything" switch + Refresh
    await page.locator('header nav button', { hasText: /^Browse$/i }).first().click({ force: true });
    await page.waitForTimeout(800);
    const showAllSwitch = page.getByRole('switch', { name: /Show everything/i });
    let showAllOk = false;
    if (await showAllSwitch.isVisible().catch(() => false)) {
      const before = await showAllSwitch.getAttribute('aria-checked');
      await showAllSwitch.click();
      await page.waitForTimeout(700);
      const after = await showAllSwitch.getAttribute('aria-checked');
      showAllOk = before !== after;
    }
    pageResults.push({ step: 'Browse: Show everything switch', ok: showAllOk });

    // E. Open Account Menu -> Profile, Wellbeing, Safety, Friends, Inbox, Rooms
    const accountPages = [
      { label: 'Your Music Profile', check: /What MoodTide learned/i },
      { label: 'Wellbeing Check', check: /Wellbeing/i },
      { label: 'I need help now', check: /1122/i },
      { label: 'Friends & Buddies', check: /Friends/i },
      { label: 'Sharing Inbox', check: /Inbox/i },
      { label: 'Listening Rooms', check: /Room/i },
    ];

    for (const ap of accountPages) {
      await page.getByLabel('Account menu').click();
      await page.waitForTimeout(200);
      await page.locator('header .lg-shell').getByRole('button', { name: new RegExp(ap.label, 'i') }).first().click();
      await page.waitForTimeout(800);
      const matched = await page.getByText(ap.check).first().isVisible().catch(() => false);
      pageResults.push({ step: `Account -> ${ap.label}`, ok: matched });
    }

    // F. Test Light Mode contrast on Home & Browse
    await page.getByLabel(/Switch to light theme/i).click();
    await page.waitForTimeout(300);
    await page.locator('header nav button', { hasText: /^Home$/i }).first().click({ force: true });
    await page.waitForTimeout(500);
    const lightTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const h1Color = await page.evaluate(() => {
      const h1 = document.querySelector('h1');
      return h1 ? getComputedStyle(h1).color : null;
    });
    pageResults.push({ step: 'Light Mode active & dark ink on H1', ok: lightTheme === 'light' && h1Color !== 'rgb(255, 255, 255)', lightTheme, h1Color });

    // G. 360px Phone Width check on Home, Browse, Profile
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(300);
    const home360 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
    pageResults.push({ step: '360px Phone Home (no sideways scroll)', ok: home360.sw <= home360.iw, ...home360 });

    await ctx.close();
  } finally {
    await browser.close();
    // Clean up temporary audit user
    try {
      const dotenv = await import('../moodtide-backend/server/node_modules/dotenv/lib/main.js');
      dotenv.default.config({ path: 'moodtide-backend/server/.env' });
      const { query, closePool } = await import('../moodtide-backend/server/src/db.js');
      await query('DELETE FROM users WHERE user_id = @u', { u: userId });
      await closePool();
    } catch {}
  }

  console.log('\n=== FULL APP QA & UX AUDIT RESULTS ===');
  console.table(pageResults);
  console.log('Failed API requests (4xx/5xx):', failedRequests);
  console.log('Console errors:', consoleErrors);
  console.log('Uncaught page errors:', pageErrors);
}

main().catch((e) => {
  console.error('AUDIT CRASHED:', e);
  process.exit(1);
});
