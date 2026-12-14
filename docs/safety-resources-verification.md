# Safety Resources Verification Log (A10 / B8)

- **Registry file (single source of truth):** `moodtide-backend/server/src/resources.json`
- **Registry version:** `2026-12-12.2`
- **Initial deployment region:** Punjab, Pakistan (`PK`, also matches `PK-PB` via region fallback)
- **Unknown-location fallback:** `INTL` (Find A Helpline global directory)
- **Online consumer:** `moodtide-backend/server/src/safety.js` (`GET /api/wellbeing/safety-resources`, `POST /api/wellbeing/assess`, `POST /api/support/chat`)
- **Offline consumer:** `src/lib/safetyOffline.ts` (statically imported into the web bundle for `SafetyHelpPage.tsx`)

---

## Verified Helpline Registry (`2026-12-12.2`)

| Region | Service | Type | Contact | Hours | Languages | Geographic Coverage | Official Source & Provenance | Last Verified |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `PK` | **Rescue 1122 Emergency Services** | `emergency` | `1122` (Police: `15`) | 24/7 | Urdu, Punjabi, English | Punjab (all districts) & operational provinces across Pakistan | [rescue.gov.pk](https://www.rescue.gov.pk/) (Punjab Emergency Service official site) | 2026-12-12 |
| `PK` | **Umang Pakistan Mental Health Helpline** | `crisis_support` | `0311-7786264` (`+92 311 7786264`) | 24/7 | Urdu, English | Nationwide (Pakistan, including Punjab) | [umang.com.pk](https://www.umang.com.pk/) · cross-checked with WHO & UK FCDO mental health listings | 2026-12-12 |
| `PK` | **Rozan Counseling Helpline** | `counseling` | `0800-22444` (toll-free), `0304-111-1741` (mobile), `helpline@rozan.org` | Mon–Fri, 09:30 AM – 05:00 PM PKT (09:30 AM – 03:00 PM Ramadan) | Urdu, English, Punjabi, Sindhi | Nationwide (Pakistan, including Punjab) | [rozan.org](https://rozan.org/) & Find A Helpline | 2026-12-12 |
| `PK` | **Taskeen Mental Health Helpline** | `counseling` | `0316-8275336` (`+92 316 8275336`) | Mon–Sat, 11:00 AM – 11:00 PM PKT | Urdu, Punjabi, Sindhi, Pashto | Nationwide (Pakistan, including Punjab) | [taskeen.org](https://taskeen.org/) & Mental Health Innovation Network | 2026-12-12 |
| `INTL` | **Find A Helpline (International Directory)** | `directory` | Web directory (local emergency number for immediate danger) | 24/7 | Multiple | Global (130+ countries) | [findahelpline.com](https://findahelpline.com/) | 2026-12-12 |

---

## Parity & Offline Guarantees
- Both `moodtide-backend/server/src/safety.js` and `src/lib/safetyOffline.ts` resolve `resource_version` directly from `moodtide-backend/server/src/resources.json` (`2026-12-12.2`).
- `PK-PB` (and other `PK-*` sub-region codes) resolve to `PK`; any unrecognized region falls back to `INTL`.
- `SafetyHelpPage.tsx` renders from the bundled offline registry without requiring API, network, or AI provider availability.
- Automated checks in `moodtide-backend/server/test/block15-rules.test.js` assert that every helpline has non-empty `hours`, `languages`, `region`, `coverage`, `service_type`, `source_url`, `verification_source`, ISO `last_verified_date`, and no unverified placeholder text.

---

## Member B Review & Sign-Off (B8 / QA-08)
- [x] Confirmed Punjab, Pakistan contact numbers (`1122`, `0311-7786264`, `0800-22444`, `0316-8275336`), hours, service types, coverage, and languages against `resources.json` (`2026-12-12.2`)
- [x] Confirmed English, Urdu, RTL layout (`dir="rtl"`), Roman Urdu banner, and `Location unknown` (`INTL` directory) fallback on `SafetyHelpPage.tsx`
- [x] Confirmed online API (`GET /api/wellbeing/safety-resources`) and offline bundle (`src/lib/safetyOffline.ts`) resolve identical `resource_version` (`2026-12-12.2`) with zero event logging
- [ ] External qualified local clinician sign-off for public launch escalation language (pre-production milestone)

**Reviewed by (Member B):** Aleesha Nasir (`SafetyHelpPage.tsx`, `safetyOffline.ts`, `frontend.test.tsx`)  
**Review date:** 2026-12-14
