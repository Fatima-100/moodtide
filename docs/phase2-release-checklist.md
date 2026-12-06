# MoodTide v2.0.0 — Final Release & Thesis Handover Checklist (B94–B105)

## Automated Engineering Gates (Verified on Branch)
- [x] **B93:** Admin Intelligence v2 (`AdminPhase2Tab.tsx`, `AdminWordFilterTab.tsx`, `adminPhase2Utils.ts`)
- [x] **B96:** Accessibility polite live-region navigation status + WCAG keyboard/RTL polish
- [x] **B97:** `React.lazy` code-splitting across all Phase 2 routes + PWA offline Crisis cache
- [x] **B99:** Playwright End-to-End Suite v2 (all 11 core + Phase 2 journeys green in `e2e/moodtide.spec.ts`)
- [x] **B100:** Updated `docs/user-manual.md`, refreshed `TourGuide.tsx`, published `PrivacyEthicsPage.tsx`
- [x] **B103:** 12-minute demo script in `docs/phase2-demo-script.md`

## Human / Offline Deliverables Remaining Before Final Tag (`v2.0.0`)
1. **B94 — Usability Testing Round 2 (10 Participants):** Conduct 10 x 20-min moderated sessions covering Sign-Up, Up Next steering, Mood Conversation, Wellbeing wording, Privacy Dashboard, and Social Sharing; log SUS scores (target `>= 80`).
2. **B95 — Beta Wave 2 (100+ Testers):** Share university tester guide and triage top reported feedback items.
3. **B98 / B104 — Multi-Device Browser Matrix Pass:** Verify `360px`, `768px`, and `1280px` viewports in Chrome, Edge, Firefox, and Safari with DevTools Console open.
4. **B101 / B102 — Final Report & 18-Slide Deck:** Incorporate live `eval/out/` + `eval/out/phase2/` charts and SUS Round 2 numbers.
5. **B103 — 1080p OBS Backup Recording:** Record `docs/phase2-demo-script.md` end-to-end.
6. **B105 — Tag `v2.0.0`:** After merging into `main`:
   ```powershell
   git checkout main; git pull origin main; git tag -a v2.0.0 -m "MoodTide Phase 2 Flagship Release v2.0.0"; git push origin v2.0.0
   ```
