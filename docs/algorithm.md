# MoodTide Recommendation Algorithm (Task A49)

This document describes every part of the MoodTide recommendation engine with the **exact formulas and default constants** used in production (`moodtide-backend/server/src/engine.js`, `explore.js`, `next.js`, `tz.js`, `scripts/audio/extract.py`, and `db/init/15_embeddings.sql`).

---

## 1. Mood Detection

Mood detection (`detectMood` in `src/engine.js`) assigns one of five moods — `happy`, `calm`, `sad`, `energetic`, `stressed` — each mapped to a target coordinate in `(energy, happiness, tempo)` space:

| Mood | Target Energy | Target Happiness | Target Tempo (BPM) | Label |
|---|---:|---:|---:|---|
| `happy` | 0.75 | 0.85 | 124 | Happy |
| `calm` | 0.32 | 0.65 | 78 | Calm |
| `sad` | 0.28 | 0.22 | 68 | Sad / Melancholic |
| `energetic` | 0.88 | 0.72 | 138 | Energetic |
| `stressed` | 0.65 | 0.28 | 110 | Stressed / Frustrated |

### Step 1: Implicit detection from recent listening history
The engine reads the user's last 10 plays from `listening_history` (joined with `song_features`) and computes:
- `skipCount`: consecutive leading skips (`completed = false` and `listened_sec < 25`).
- `replayCount`: `1` if any `song_id` repeats within the last 4 plays, else `0`.
- `avgEnergy`, `avgTempo`: mean energy and tempo of the last 5 plays with features (defaults: `0.50` and `100` BPM).
- `timeOfDay`: computed from the user's local clock (`users.tz`, default `Asia/Karachi`, cut-offs at hours 5, 12, 17, 22 -> `morning`, `afternoon`, `evening`, `night`).

Rules are evaluated in strict priority order:

| Priority | Condition | Detected Mood | Mood Score |
|---:|---|---|---:|
| 1 | `skipCount >= 3` | `stressed` | 40 |
| 2 | `replayCount >= 1` and `avgEnergy < 0.5` | `calm` | 88 |
| 3 | `avgEnergy > 0.7` and `avgTempo > 120` | `energetic` | 85 |
| 4 | `avgEnergy < 0.35` and `avgTempo < 75` | `sad` | 48 |
| 5 | `timeOfDay == 'morning'` and `avgEnergy > 0.5` | `happy` | 82 |
| 6 | `timeOfDay == 'night'` | `calm` | 80 |
| 7 | Default baseline | `calm` | 75 |

### Step 2: Explicit check-in or "not my mood" override (6-hour window)
Unless the user explicitly clicks "Re-check my mood" (`preferCheckin = false`), the latest explicit signal within the past **6 hours** (`mood_checkins` or `mood_corrections`) overrides the implicit rule:
- **Check-in**: `mood_score = energy_level * 20` (where `energy_level` is 1–5). The energy slider also nudges the target energy used during scoring:
  $$\text{target\_energy} = \text{clamp}\!\left(0.7 \times \text{base\_energy} + 0.3 \times \frac{\text{energy\_level}}{5},\; 0,\; 1\right)$$
- **Correction ("not my mood")**: `mood_score = 60` (equivalent to mid-level energy 3/5) and uses the base mood coordinates.

---

## 2. Scoring Formula

Every active track with `content_type = 'music'` (the Islamic section is kept separate) is scored for user $u$ and candidate song $s$ (`scoreSongs` in `src/engine.js`):

$$\text{total}(u, s) = w_{\text{taste}} \cdot S_{\text{taste}} + w_{\text{mood}} \cdot S_{\text{mood}} + w_{\text{similar}} \cdot S_{\text{similar}} + w_{\text{fresh}} \cdot S_{\text{fresh}} - w_{\text{recent}} \cdot P_{\text{recent}}$$

Each component is bounded in $[0, 1]$:

1. **Genre taste ($S_{\text{taste}}$)**:
   $$S_{\text{taste}} = \text{clamp}\!\left(\frac{\text{affinity}(u, g_s)}{5},\; 0.1,\; 1.0\right)$$
   where $g_s$ is the song's primary genre (`ORDER BY genre_id LIMIT 1`), and unseen genres default to affinity `2.5` ($S_{\text{taste}} = 0.50$).
2. **Mood match ($S_{\text{mood}}$)** — blends audio-feature distance with crowd tags:
   $$S_{\text{feature}} = \max\!\left(0.05,\; 1 - \sqrt{(e_s - e_{\text{target}})^2 + (h_s - h_{\text{target}})^2}\right)$$
   $$S_{\text{tag}} = \frac{\sum_{t \in T_s \cap M} w_{s,t} \cdot w_{t,\text{mood}}}{\sum_{t \in T_s \cap M} w_{s,t}}$$
   $$S_{\text{mood}} = \begin{cases} (1 - w_{\text{tag}}) \cdot S_{\text{feature}} + w_{\text{tag}} \cdot S_{\text{tag}} & \text{if } s \text{ has at least one mapped tag} \\ S_{\text{feature}} & \text{otherwise} \end{cases}$$
   where $M$ is the 64-tag `tag_mood_map` table. Unmapped tags (country, instrument, etc.) are excluded from the denominator so missing tags never penalise a song.
3. **Similar users ($S_{\text{similar}}$)**: `0.95` if any of the user's top 3 most similar neighbours (`user_similarity`) rated $s$ with $\ge 4$ stars; otherwise `0.20`.
4. **Freshness ($S_{\text{fresh}}$)**: `0.90` if $s$ is not in `listening_history` for user $u$; `0.30` if previously heard.
5. **Recent penalty ($P_{\text{recent}}$)**: `0.80` if $s$ is among the user's last **15** plays; `0.00` otherwise.

### A/B Experiment Cohort Split
- **Cohort A (Taste-only control)**: sets $w_{\text{mood}} = 0$.
- **Cohort B (Mood-aware treatment)**: uses the configured $w_{\text{mood}} = 0.30$.

### Region Priority & Batch Assembly
Candidates are sorted by `(in_region DESC, total DESC)`, where `in_region` is true when `users.region_pref = 'all'` or the song's `region` matches the user's preference (`asian` expands to `['indian', 'korean', 'japanese']`). A batch contains **20** songs.

---

## 3. Default Weights

Stored in `scoring_weights` and tunable at runtime via `PUT /api/admin/weights`:

| Weight | Default | Role |
|---|---:|---|
| `w_taste` | **0.35** | Genre affinity from onboarding, plays, and ratings |
| `w_mood` | **0.30** | Mood match (`0` for Cohort A) |
| `w_similar` | **0.15** | Songs rated 4–5 stars by top 3 similar users |
| `w_fresh` | **0.10** | Boost for unheard tracks |
| `w_recent` | **0.20** | Penalty subtracted for songs in the last 15 plays |
| `w_tag` | **0.40** | Tag share inside `moodMatch` (`0.60` audio features + `0.40` tags) |

---

## 4. Exploration & Skip-Aware Re-Ranking

### Adaptive Per-User Exploration (`src/explore.js`)
A song is flagged `is_exploration = true` when the user has a taste profile and the song's primary genre is **not** in their top 3 genres.

| Parameter | Default | Behaviour |
|---|---:|---|
| Starting `explore_rate` | **0.20** | 4 of 20 songs in a batch (`round(rate * 20)`) |
| Step down | **-0.02** every 20 real plays | Floor at **0.10** (2 of 20). Real play = completed or $\ge 30\text{ s}$. |
| Low-variety boost | **+0.05** | Ceiling at **0.30** (6 of 20), at most once every 7 days, if account age $\ge 7$ days, $\ge 10$ real plays in last 7 days, and $\le 2$ distinct genres played. |

Every exploration suggestion is tracked in the `exploration_log` view; `GET /api/admin/metrics` reports `exploration_acceptance_rate = (played OR liked) / shown`.

### Intra-Session Skip-Aware Re-Ranking (`src/next.js`)
`GET /api/suggestions/next?after=<songId>&session=<id>` reads the last 5 listening events in the current session:
- Trigger: **2 skips in a row** (stays active until **3** more listens occur).
- Penalty: any candidate sharing a genre with a skipped track or within **$\pm 0.15$ energy** has its positive score reduced by **40%** (`total * 0.60`).
- Exploration: jumps from **20%** to **40%** for the next picks, and logs `reason_type = 'skip_rule'`.

---

## 5. Online Learning (Taste Profile Updates)

User taste is stored in `user_taste_profile(user_id, genre_id, affinity_score)` clamped to $[1.0, 5.0]$.

| Action | Signal Type | Delta to Primary Genre Affinity | Starting Value if Unseen |
|---|---|---:|---:|
| Onboarding chosen genre | — | Set to **4.0** (others **2.5**) | — |
| Full play ($\ge 30\text{ s}$ or completed) | `full_play` (+1) | **+0.10** | 3.0 + delta |
| Replay | `replay` (+2) | **+0.20** | 3.0 + delta |
| Skip (`!completed` and `< 30 s`) | `skip` (-1) | **-0.10** | 3.0 + delta |
| Star rating ($r \in \{1..5\}$) | `full_play` ($r - 3$) | **$(r - 3) \times 0.20$** (from `-0.40` to `+0.40`) | 3.0 + delta |
| Add to playlist | `add_to_playlist` (+2) | Logged to `implicit_signals` | — |

### Mood Journey Playlist (`buildMoodJourney`)
Generates an 8-step transition playlist from `fromMood` to `toMood` by linearly interpolating target $(e_p, h_p, t_p)$ for $p = \text{step}/7 \in [0, 1]$ and greedily selecting the closest unused track under:
$$d(s, p) = \sqrt{2(e_s - e_p)^2 + 2(h_s - h_p)^2 + \left(\frac{t_s - t_p}{100}\right)^2}$$

---

## 6. Similarity (User-User & Item-Item Embeddings)

### User-User Similarity (`computeUserSimilarity`, run nightly in A42)
For every pair of users $(a, b)$ with at least one co-rated song:
$$\text{MSE}(a, b) = \frac{1}{|S_{ab}|} \sum_{s \in S_{ab}} (r_{a,s} - r_{b,s})^2, \qquad \text{sim}(a, b) = \frac{1}{1 + 0.25 \cdot \text{MSE}(a, b)} \in (0, 1]$$
The top 3 neighbours feed `S_similar` during scoring.

### Track Similarity via pgvector (`db/init/15_embeddings.sql`, `GET /api/songs/:id/similar`)
Each song is embedded into a 12-dimensional vector (`song_embeddings.embedding vector(12)`) indexed with HNSW cosine distance (`<=>`), separated by section (`music` vs `islamic`):
- **Dimensions 1–5**: `energy`, `happiness`, normalised `tempo = (BPM - 40)/180`, `danceability`, `acousticness` — each scaled from $[0, 1]$ to $[-1, 1]$ so cosine distance distinguishes direction properly.
- **Dimensions 6–10**: one-hot mood (`0.5` for the strongest tag-mapped mood among `happy, calm, sad, energetic, stressed`, `0` otherwise).
- **Dimension 11**: section (`+0.25` Islamic, `-0.25` music).
- **Dimension 12**: region (`+0.25` South Asian: Pakistani/Punjabi/Indian, `-0.25` otherwise).

### Measured Audio Features (`scripts/audio/extract.py`, A36)
For legally processable audio (Jamendo and approved creator uploads — **never YouTube**), 60 seconds from the middle of each track is analysed with `librosa` (mono, 22,050 Hz), normalised against catalog 5th–95th percentiles $n(x) = \text{clamp}((x - p_5)/(p_{95} - p_5), 0, 1)$:
- `energy = 0.6 * n(loudness_dB) + 0.4 * n(onset_strength)`
- `tempo_score = clamp((tempo - 60) / 120, 0, 1)`
- `happiness_proxy = 0.5 * mode_major_score + 0.3 * n(spectral_centroid) + 0.2 * tempo_score`
- `happiness = 0.6 * happiness_proxy + 0.4 * tag_valence` (proxy alone if no mapped tags)
- `danceability = 0.6 * beat_regularity + 0.4 * (1 - |tempo - 120| / 80)`
