# Beta operations (A39)

How to run the closed beta: who can sign up, what to look at every week, and where bugs go.

## 1. Invite codes

A code looks like `MT-K7QD-4X9P`. It has a number of uses (default 1), an optional expiry date and a note about who it is for.

**Make codes** (from `moodtide-backend/server`, with `DATABASE_URL` in `.env` pointing at the database you mean):

```
node scripts/create-invites.mjs --count 10                              ten single-use codes
node scripts/create-invites.mjs --count 1 --max-uses 5 --days 14 --note "class group"
node scripts/create-invites.mjs --list                                  codes that can still be used
```

Admins can also use the API (`Authorization: Bearer <admin token>`):

| Request | What it does |
|---|---|
| `POST /api/admin/invites` `{ "count": 1-50, "max_uses": 1-100, "expires_in_days": 1-365, "note": "..." }` | Makes codes. All fields are optional. Answer: `201 { invites: [...] }` |
| `GET /api/admin/invites?state=usable\|used_up\|expired\|disabled&limit=&offset=` | Lists codes with `used_count`, `remaining` and `state` |
| `PUT /api/admin/invites/:id` `{ "is_active": false }` | Switches a code off (or back on) |

**Require a code at sign-up.** Set `BETA_INVITE_REQUIRED=true` in the Render environment when the beta starts and let the service redeploy. Remove it (or set it to anything else) to open sign-up again. Do not put it in your local `.env`: the older tests sign up users without a code.

Rules:
- Without the setting, sign-up works as before. A code that is sent anyway must still be valid, so a typo is reported instead of ignored.
- A code is case-insensitive and spaces around it are ignored.
- Using a code and creating the user happen in one transaction: if sign-up fails, the place on the code is given back. Two people cannot both take the last place.
- Refused sign-ups answer `403` with `An invite code is required to sign up during the beta` or `This invite code is not valid, has expired or has been used up`. The second message is the same for unknown, expired, disabled and used-up codes on purpose.
- The user row remembers its invite in `users.invite_id`.

**For Person B (sign-up page):** send the code as `invite_code` in `POST /api/auth/register`. Show the `error` text from a 403 answer next to the field.

## 2. Weekly report

```
node scripts/weekly-report.mjs                         last 4 weeks and 14 days
node scripts/weekly-report.mjs --weeks 8 --days 30
node scripts/weekly-report.mjs --out reports/week-2026-12-04.txt
```

Run it every Friday and paste it into the weekly review. It changes nothing in the database.

| Number | Meaning |
|---|---|
| Testers | Users with the `user` role whose email does not end in `@example.com`. Give your own test accounts the admin role or an `@example.com` address to keep them out. |
| Active | A tester who played a song (`listening_history`) or sent any event except `impression` on that day. Days are the tester's own calendar days (`users.tz`). |
| Plays / user | Plays in the week divided by testers active that week. |
| Completed | Share of plays marked completed. |
| Skip rate | `skip` events divided by `play_start` events. Shown as `-` when no `play_start` events exist; the report says so. |
| Day 1 retention | Of the testers who signed up on a day, the share active on the next day. |
| Day 7 retention | The share active on exactly the 7th day after signup. |

A tester is only counted in a retention figure once that day is over in their own time zone, so recent signups show `-` instead of a false 0%. Small groups swing a lot: 2 of 3 is 67%, so read the "2/3" next to the percentage.

The numbers come from five views made by `db/init/16_beta.sql`: `beta_users`, `beta_user_days`, `beta_dau`, `beta_retention`, `beta_weekly`. You can query them directly in `psql`.

## 3. Bug log

Bugs reported by testers go in the `beta_bugs` table. The in-app feedback button (`tester_feedback`) stays for ratings and comments; use the bug log for things that are broken.

```
node scripts/bug-log.mjs add "Player stops after skipping twice" --severity high --page player --reporter "Ayesha" --details "Android Chrome"
node scripts/bug-log.mjs list                                  open ones first, worst first
node scripts/bug-log.mjs list --status open --severity blocker
node scripts/bug-log.mjs set bug_1234 --status fixed --fixed-in "PR #41"
```

| Severity | Use it when |
|---|---|
| blocker | Nobody can sign up, log in or play |
| high | A main feature is broken for many testers |
| medium | Broken, but there is a way around it (default) |
| low | Looks wrong, wording, small annoyance |

Statuses: `open`, `investigating`, `fixed`, `wontfix`, `duplicate`. Setting `fixed`, `wontfix` or `duplicate` records the resolved time; setting `open` again clears it. Admins can use `GET/POST /api/admin/bugs` and `PUT /api/admin/bugs/:id` too (same fields). Open bugs by severity appear at the bottom of the weekly report.

## 4. Installing it

Database (local and then Neon), from the project root in PowerShell:

```
Get-Content db\init\16_beta.sql | docker exec -i moodtide-db psql -U moodtide -d moodtide -v ON_ERROR_STOP=1
```

The last line it prints should show `invites | beta_bugs | 5` views. Running it again is harmless.
