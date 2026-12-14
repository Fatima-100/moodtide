# Questionnaire Scoring & Safety Follow-Up Review Packet (A12 / B9)

- **Implementation:** `moodtide-backend/server/src/wellbeing.js` (`scoreGentleCheck`, `scoreStandardQuestionnaire`, `POST /api/wellbeing/questionnaire`)
- **Automated boundary tests:** `moodtide-backend/server/test/block15-rules.test.js`
- **Age & consent gate:** Level 2 questionnaires (`phq2`, `phq9`, `gad2`, `gad7`) require opt-in consent (`wellbeing_consent`) and confirmed `age_18_confirmed = true` (under-18 profiles are hard-locked to `false`).
- **Mandatory non-diagnosis disclaimer:** `"This is not a diagnosis. Only a professional can assess you."`
- **Zero-AI guarantee:** All scoring and urgent safety routing run deterministically without any AI provider call.

---

## 1. Level 1 — Weekly Gentle Check (`POST /api/wellbeing/gentle`)
4 items rated `1..5` (`sleep`, `energy`, `connection`, `overwhelmed`). Burden score `0..16`:

| Burden Score | Band | Label | Non-Diagnostic Summary |
| :--- | :--- | :--- | :--- |
| `0 – 5` | `doing_okay` | Doing okay | "Your week looks reasonably steady. Keep up the routines that feel good." |
| `6 – 10` | `bit_stretched` | A bit stretched | "Things feel a little stretched lately. Small breaks, sleep, or a quick chat with a friend can help." |
| `11 – 16` | `carrying_a_lot` | Carrying a lot | "It sounds like you have been carrying a lot. Please be gentle with yourself and consider reaching out for support." |

*Level 2 prompt rule:* `offer_level_2 = true` only when the user is 18+ and has 2 consecutive gentle checks in `bit_stretched` or `carrying_a_lot`.

---

## 2. Level 2 — Standard Questionnaires (`POST /api/wellbeing/questionnaire`)
Each item is an integer `0..3` (`0 = Not at all`, `1 = Several days`, `2 = More than half the days`, `3 = Nearly every day`). Missing answers, wrong array lengths, or out-of-range values return HTTP `400`.

### Short Screeners (`phq2` = 2 items, `gad2` = 2 items)
| Score | Band | `needs_full_check` | `next_level` | Summary |
| :--- | :--- | :--- | :--- | :--- |
| `0 – 2` | `low` | `false` | `null` | "Your short check-in looks steady. Keep your routines and check back anytime." |
| `3 – 6` | `mild` | `true` | `phq9` / `gad7` | "Your answers suggest it may be helpful to take the slightly longer optional check-in." |

### Full Screeners (`phq9` = 9 items, `gad7` = 7 items)
| Score | Band | Summary |
| :--- | :--- | :--- |
| `0 – 4` | `low` | "Your answers are in a lower range. Keep the daily routines that ground you." |
| `5 – 9` | `mild` | "You may be feeling somewhat stretched. Small self-care steps like a walk, rest, or calling a friend can help." |
| `10 – 14` | `moderate` | "It looks like you have been carrying a lot lately. Talking with a counsellor or someone you trust could really help." |
| `15+` | `elevated` | "Things seem very heavy right now. We strongly encourage talking with a qualified professional or someone you trust." |

---

## 3. PHQ-9 Item 9 Urgent Safety Override
- **Trigger:** `level === 'phq9'` and `answers[8] > 0` (any value `1`, `2`, or `3`), checked **before** summing scores or writing to `wellbeing_checks`.
- **Storage behavior:** Zero rows written to `wellbeing_checks`, `events`, or `audit_log`.
- **Response (`200 OK`):** Standard `URGENT_SUPPORT` safety payload from `getSafetyResources(country || 'INTL')` plus:
  - `reason_code`: `"ITEM_9_FOLLOW_UP"`
  - `follow_up`: `"Are you in immediate danger or thinking about hurting yourself right now?"`
  - `message`: `"You do not have to carry this alone. Please reach out to someone you trust or a local helpline right now."`
  - `disclaimer`: `"This app is not a medical service. If you are in immediate danger, please call your local emergency number."`

---

## 4. Qualified Reviewer & Member B Sign-Off (A12 / B9)
- [x] Scoring cutoffs (`phq2`/`gad2` at 3; `phq9`/`gad7` at 5, 10, 15) verified against `moodtide-backend/server/test/block15-rules.test.js`
- [x] Non-diagnostic band labels, disclaimer (`WELLBEING_DISCLAIMER`), and supportive summary copy verified across UI and API
- [x] PHQ-9 Item 9 urgent override priority and zero-persistence routing verified in `WellbeingPage.tsx` and backend tests
- [x] Urdu / English copy alignment verified in `src/lib/wellbeingQuestions.ts` and `SupportPathwayCard.tsx`
- [ ] External clinical reviewer sign-off prior to open public deployment

**Reviewer / Member B:** Aleesha Nasir (`WellbeingPage.tsx`, `SupportPathwayCard.tsx`, `wellbeingQuestions.ts`)  
**Review date:** 2026-12-14
