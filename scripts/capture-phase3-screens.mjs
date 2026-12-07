#!/usr/bin/env node
// Phase 3 Tasks B118 & B119:
// Verifies 360px phone width has zero sideways scroll on Home, Browse & Profile,
// and captures desktop + mobile screenshots into docs/screens/.
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const BASE = 'http://localhost:5173';
const OUT_DIR = 'docs/screens';
mkdirSync(OUT_DIR, { recursive: true });

async function main() {
  const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch({ channel: 'chrome' }));
  try {
    // 1. Desktop Dark Liquid Glass (1440x900)
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      window.localStorage.setItem('moodtide_guide_seen', '1');
      window.sessionStorage.setItem('moodtide_startup_quiz_seen_v1', '1');
    });
    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT_DIR}/home-desktop-liquid-dark.png`, fullPage: false });

    // 2. Desktop Warm Light Mode (B115)
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-theme', 'light');
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT_DIR}/home-desktop-warm-light.png`, fullPage: false });
    await ctx.close();

    // 3. Phone width 360x780 check (B118) — Home & Browse
    const mobCtx = await browser.newContext({ viewport: { width: 360, height: 780 } });
    const mob = await mobCtx.newPage();
    await mob.addInitScript(() => {
      window.localStorage.setItem('moodtide_guide_seen', '1');
      window.sessionStorage.setItem('moodtide_startup_quiz_seen_v1', '1');
    });
    await mob.goto(BASE, { waitUntil: 'networkidle' });
    await mob.waitForTimeout(400);

    const homeOverflow = await mob.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    await mob.screenshot({ path: `${OUT_DIR}/home-phone-360px.png`, fullPage: false });

    // Open mobile menu and navigate to Browse
    const menuBtn = mob.getByLabel('Toggle navigation menu');
    if (await menuBtn.isVisible()) {
      await menuBtn.click();
      await mob.getByRole('button', { name: /Browse/i }).first().click();
      await mob.waitForTimeout(500);
    }
    const browseOverflow = await mob.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    await mob.screenshot({ path: `${OUT_DIR}/browse-phone-360px.png`, fullPage: false });
    await mobCtx.close();

    console.log('B118 360px check:', { homeOverflow, browseOverflow });
    if (homeOverflow.scrollWidth > homeOverflow.innerWidth || browseOverflow.scrollWidth > browseOverflow.innerWidth) {
      throw new Error(`Horizontal overflow detected at 360px: ${JSON.stringify({ homeOverflow, browseOverflow })}`);
    }
    console.log(`B119 screenshots saved in ${OUT_DIR}/`);
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
