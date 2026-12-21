import { expect, Page, test } from '@playwright/test';

// Minimal valid 5s silent PCM WAV data URI so HTMLAudioElement stays playing cleanly during skip tests
function makeSilentWavDataUri(seconds = 5): string {
  const sampleRate = 8000;
  const numSamples = sampleRate * seconds;
  const buf = Buffer.alloc(44 + numSamples);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples, 40);
  buf.fill(0x80, 44);
  return `data:audio/wav;base64,${buf.toString('base64')}`;
}

const SILENT_WAV_DATA_URI = makeSilentWavDataUri(12);

function makeSuggestions(mood: string, durationSec = 180) {
  return Array.from({ length: 20 }, (_, i) => {
    const n = i + 1;
    return {
      suggestion_id: `sug_${mood}_${n}`,
      song_id: `song_${mood}_${n}`,
      artist_id: `art_${n}`,
      title: `${mood[0].toUpperCase()}${mood.slice(1)} Track ${n}`,
      artist: `Artist ${n}`,
      genre: 'Lo-Fi Chillhop',
      region: 'international',
      source: 'jamendo',
      audio_url: SILENT_WAV_DATA_URI,
      license: 'CC BY',
      duration_sec: durationSec,
      tempo: 88,
      energy: 0.35,
      happiness: 0.6,
      mood_match_score: 0.92 - i * 0.01,
      taste_score: 0.8,
      similar_users_score: 0.5,
      freshness_score: 0.7,
      recent_penalty: 0,
      total_score: 0.85 - i * 0.01,
      reasons: [{ reason_id: `r_${n}`, reason_text: `Fits your ${mood} mood` }],
    };
  });
}

interface MockOpts {
  startLoggedIn?: boolean;
  initialSkips?: number;
  initialPremium?: boolean;
  trackDurationSec?: number;
}

async function setupApp(page: Page, opts: MockOpts = {}) {
  let authedUser: { user_id: string; username: string; email: string; role: string } | null =
    opts.startLoggedIn
      ? { user_id: 'usr_e2e', username: 'e2e_listener', email: 'e2e@example.com', role: 'user' }
      : null;
  let skipsUsed = opts.initialSkips ?? 0;
  let isPremium = opts.initialPremium ?? false;
  let activeMood = 'calm';
  const durationSec = opts.trackDurationSec ?? 180;
  let suggestions = opts.startLoggedIn ? makeSuggestions('calm', durationSec) : [];
  const invoices: Array<{ invoice_id: string; amount_mock: number; status: string; created_at: string }> = [];
  let historyPaused = false;
  let wellbeingConsent = {
    consented: false,
    age_18_confirmed: false,
    keep_raw_answers: false,
    use_for_calmer_music: false,
    external_processing: false,
  };

  await page.addInitScript(
    ({ token }: { token: string | null }) => {
      window.localStorage.setItem('moodtide_guide_seen', '1');
      if (token) window.localStorage.setItem('moodtide_token', token);
      else window.localStorage.removeItem('moodtide_token');
    },
    { token: opts.startLoggedIn ? 'e2e-jwt-token' : null }
  );

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api/, '');
    const method = req.method();
    const body = req.postData() ? JSON.parse(req.postData()!) : null;

    if (path === '/auth/csrf') {
      return route.fulfill({ status: 200, json: { csrf_token: 'e2e-csrf-token' } });
    }

    if (path === '/auth/register' && method === 'POST') {
      authedUser = {
        user_id: 'usr_e2e_new',
        username: body.username || 'zara_test',
        email: body.email,
        role: 'user',
      };
      return route.fulfill({ status: 200, json: { user: authedUser, csrf_token: 'e2e-csrf-token-rot' } });
    }

    if (path === '/auth/login' && method === 'POST') {
      authedUser = authedUser || {
        user_id: 'usr_e2e_new',
        username: 'zara_test',
        email: body.email,
        role: 'user',
      };
      return route.fulfill({ status: 200, json: { user: authedUser, csrf_token: 'e2e-csrf-token-rot' } });
    }

    if (path === '/auth/me') {
      if (!authedUser) return route.fulfill({ status: 401, json: { error: 'Unauthorized' } });
      return route.fulfill({ status: 200, json: authedUser });
    }

    if (path === '/auth/logout') {
      authedUser = null;
      return route.fulfill({ status: 200, json: { ok: true } });
    }

    if (path === '/charts/pakistan') {
      return route.fulfill({ status: 200, json: { tracks: [], fetched_at: new Date().toISOString() } });
    }

    if (path === '/mood') {
      return route.fulfill({ status: 200, json: { detected_mood: activeMood, mood_score: 70, skip_count: skipsUsed } });
    }

    if (path === '/checkins' && method === 'POST') {
      activeMood = body?.mood || 'calm';
      suggestions = makeSuggestions(activeMood, durationSec);
      return route.fulfill({
        status: 201,
        json: { detected: { detected_mood: activeMood, mood_score: 80, skip_count: skipsUsed } },
      });
    }

    if (path === '/suggestions') {
      return route.fulfill({
        status: 200,
        json: { batch: { batch_id: `bat_${activeMood}` }, suggestions },
      });
    }

    if (path === '/preferences') {
      return route.fulfill({ status: 200, json: { region: 'all', tz: 'Asia/Karachi' } });
    }

    if (path === '/history') {
      return route.fulfill({ status: 200, json: [] });
    }

    if (path === '/me/plan') {
      return route.fulfill({
        status: 200,
        json: {
          plan: isPremium
            ? { plan_id: 'plan_premium', name: 'Premium', price_pkr_mock: 499 }
            : { plan_id: 'plan_free', name: 'Free', price_pkr_mock: 0 },
          subscription: isPremium
            ? { status: 'active', started_at: new Date().toISOString(), ends_at: null, cancel_at_period_end: false }
            : null,
          limits: isPremium
            ? { skips: null, refreshes: null, journeys: null, playlists: null }
            : { skips: 10, refreshes: 5, journeys: 2, playlists: 3 },
          usage: { skips: skipsUsed, refreshes: 0, journeys: 0, playlists: 0 },
          day: '2026-12-04',
        },
      });
    }

    if (path === '/plays' && method === 'POST') {
      if (body?.completed === false) {
        if (!isPremium && skipsUsed >= 10) {
          return route.fulfill({
            status: 402,
            json: {
              error: 'Daily skip limit reached',
              code: 'LIMIT_REACHED',
              metric: 'skips',
              limit: 10,
              used: 10,
            },
          });
        }
        skipsUsed += 1;
      }
      return route.fulfill({ status: 201, json: { ok: true } });
    }

    if (path === '/billing/checkout' && method === 'POST') {
      const digits = String(body?.card_number || '').replace(/\D/g, '');
      if (digits !== '4242424242424242') {
        return route.fulfill({ status: 402, json: { error: 'Card declined' } });
      }
      isPremium = true;
      const invoice = {
        invoice_id: 'inv_e2e_001',
        amount_mock: 499,
        status: 'paid',
        created_at: new Date().toISOString(),
      };
      invoices.unshift(invoice);
      return route.fulfill({ status: 200, json: { invoice, subscription: { status: 'active' } } });
    }

    if (path === '/billing/invoices') {
      return route.fulfill({ status: 200, json: invoices });
    }

    if (path.endsWith('/stream')) {
      return route.fulfill({ status: 200, json: { stream_url: SILENT_WAV_DATA_URI, expires_in: null } });
    }

    if (path.endsWith('/similar')) {
      return route.fulfill({ status: 200, json: { songs: [] } });
    }

    if (path.startsWith('/songs/') && method === 'GET') {
      const id = path.split('/')[2];
      const match = suggestions.find((s) => s.song_id === id) || makeSuggestions('calm')[0];
      return route.fulfill({ status: 200, json: match });
    }

    if (path === '/events') {
      return route.fulfill({ status: 204, body: '' });
    }

    if (path === '/home') {
      return route.fulfill({
        status: 200,
        json: {
          greeting: { title: 'Peaceful afternoon', subtitle: 'Something gentle for right now' },
          quick_moods: [],
          continue_listening: [],
          made_for_you: [],
          active_program: null,
          streak_days: 0,
        },
      });
    }

    if (path === '/feedback/taste') {
      return route.fulfill({ status: 200, json: { ok: true, replacement_songs: [] } });
    }

    if (path === '/browse/shelves') {
      return route.fulfill({ status: 200, json: { generated_at: new Date().toISOString(), shelves: [] } });
    }

    if (path === '/context/current') {
      return route.fulfill({
        status: 200,
        json: { context: null, confidence: 0, should_ask_confirm: false, reason: null, prompt: null },
      });
    }

    if (path === '/context/prayer-card') {
      return route.fulfill({ status: 200, json: { enabled: false, city: null, card: null } });
    }

    if (path === '/explore/settings') {
      return route.fulfill({
        status: 200,
        json: { mode: 'adaptive', rate: 0.2, manual_override: null, adapts_automatically: true },
      });
    }

    if (path === '/profile' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          user_id: 'usr_e2e_1',
          username: 'zara_test',
          autoplay_enabled: true,
          autoplay_library_only: false,
          history_paused: false,
          prayer_aware: false,
          personalise_with_status: false,
          is_under_18: false,
        },
      });
    }

    if (path === '/next') {
      const activeGoal = body?.goal || null;
      if (body?.support_handoff) {
        if (!wellbeingConsent.age_18_confirmed || !wellbeingConsent.use_for_calmer_music || activeGoal !== 'settle') {
          return route.fulfill({ status: 403, json: { error: 'Music handoff unavailable' } });
        }
      }
      const reasonByGoal: Record<string, { code: string; text: string; idx: number }> = {
        focus: { code: 'LOW_STIMULATION', text: 'Selected for a steady focus session', idx: 2 },
        settle: { code: 'ENERGY_DOWN_TARGET', text: 'Aiming for a gradual drop in energy', idx: 1 },
        lift: { code: 'ENERGY_UP_TARGET', text: 'Aiming for a gradual lift in energy', idx: 2 },
        match: { code: 'MOOD_PROXIMITY', text: 'Selected for closeness to your mood', idx: 1 },
      };
      const pick = activeGoal && reasonByGoal[activeGoal] ? reasonByGoal[activeGoal] : null;
      const list = makeSuggestions('calm');
      const next = pick ? list[pick.idx] : list[1];
      const alt = pick ? list[pick.idx === 1 ? 2 : 1] : list[2];
      return route.fulfill({
        status: 200,
        json: {
          decision_id: activeGoal ? `dec_e2e_${activeGoal}` : 'dec_e2e_1',
          goal: activeGoal,
          reason_code: pick ? pick.code : 'WEIGHTED',
          next_song: next,
          alternates: [alt],
          reason: pick ? pick.text : 'Usually flows well next at this hour',
          confidence: 0.75,
          is_exploration: false,
          explore_rate: 0.2,
          explore_mode: 'adaptive',
          intent: 'wind_down',
          content_type_locked: 'music',
          model_version: activeGoal ? 'goal_v1' : 'brain_v1_weighted',
        },
      });
    }

    if (path.startsWith('/next/') && path.endsWith('/outcome')) {
      return route.fulfill({ status: 200, json: { ok: true } });
    }

    if (path === '/genres') {
      return route.fulfill({
        status: 200,
        json: [
          { genre_id: 'gen_1', name: 'Lo-Fi' },
          { genre_id: 'gen_2', name: 'Ghazal' },
        ],
      });
    }

    if (path === '/artists') {
      return route.fulfill({ status: 200, json: [] });
    }

    if (path === '/onboarding') {
      return route.fulfill({
        status: 200,
        json: { completed: false, languages: ['urdu'], genres: [], listening_times: [] },
      });
    }

    if (path === '/onboarding/taste') {
      return route.fulfill({
        status: 200,
        json: {
          onboarding_step: 3,
          region: 'pakistan',
          explore_rate: 0.2,
          taste_rows_seeded: 5,
          seed_artists_saved: 0,
        },
      });
    }

    if (path === '/onboarding/mix') {
      return route.fulfill({ status: 200, json: { count: 3, songs: makeSuggestions('calm').slice(0, 3) } });
    }

    if (path === '/onboarding/complete') {
      return route.fulfill({ status: 200, json: { ok: true, batch_id: 'bat_ob_1' } });
    }

    if (path === '/profile' && method === 'PUT') {
      return route.fulfill({ status: 200, json: { ok: true, ...body } });
    }

    if (path === '/mood/conversation/start') {
      return route.fulfill({
        status: 201,
        json: {
          session_id: 'mcs_e2e_1',
          step: 1,
          max_steps: 2,
          time_window: 'evening',
          question: {
            question_id: 'q1',
            grp: 'energy',
            text_en: 'How is your pace feeling right now?',
            text_ur: 'آپ کی رفتار کیسی محسوس ہو رہی ہے؟',
            answer_type: 'cards',
            options: [
              { value: 'slow', label: 'Slow & steady', label_ur: 'آہستہ' },
              { value: 'bright', label: 'Bright & upbeat', label_ur: 'پرجوش' },
            ],
          },
        },
      });
    }

    if (path === '/mood/conversation/mcs_e2e_1/answer') {
      return route.fulfill({
        status: 200,
        json: {
          done: true,
          safety_triggered: false,
          result: {
            session_id: 'mcs_e2e_1',
            mood: 'calm',
            confidence: 0.86,
            reasons: ['Evening calm pace'],
            ai_assisted: false,
          },
        },
      });
    }

    if (path === '/mood/conversation/mcs_e2e_1/confirm') {
      return route.fulfill({
        status: 200,
        json: {
          checkin_id: 'chk_e2e_1',
          mood: 'calm',
          batch_id: 'bat_conv',
          detected: { detected_mood: 'calm' },
          weights: {},
        },
      });
    }

    if (path === '/wellbeing/consent' && method === 'GET') {
      return route.fulfill({ status: 200, json: wellbeingConsent });
    }

    if (path === '/wellbeing/consent' && method === 'POST') {
      wellbeingConsent = {
        consented: true,
        age_18_confirmed: Boolean(body?.age_18_confirmed),
        keep_raw_answers: Boolean(body?.keep_raw_answers),
        use_for_calmer_music: Boolean(body?.use_for_calmer_music),
        external_processing: Boolean(body?.external_processing),
      };
      return route.fulfill({ status: 200, json: wellbeingConsent });
    }

    if (path === '/wellbeing/questionnaire' && method === 'POST') {
      return route.fulfill({
        status: 200,
        json: {
          safety_triggered: false,
          level: body?.level || 'phq2',
          score: 6,
          band: 'moderate',
          needs_full_check: body?.level === 'phq2',
          next_level: body?.level === 'phq2' ? 'phq9' : null,
          summary: 'A gentler week can help.',
          disclaimer: 'MoodTide is not a diagnosis.',
        },
      });
    }

    if (path === '/wellbeing/history') {
      return route.fulfill({ status: 200, json: { count: 0, checks: [], disclaimer: '' } });
    }

    if (path === '/wellbeing/suggestions') {
      return route.fulfill({ status: 200, json: { count: 0, suggestions: [] } });
    }

    if (path.startsWith('/wellbeing/safety-resources')) {
      return route.fulfill({ status: 200, json: { emergency_number: '1122', helplines: [], resource_version: '2026-12-12.2' } });
    }

    if (path === '/wellbeing/assess' && method === 'POST') {
      const txt = String(body?.text || '');
      if (body?.safety === 'unsafe' || /\b(kill myself|suicide|khudkushi|want to die)\b/i.test(txt)) {
        return route.fulfill({
          status: 200,
          json: {
            safety_triggered: true,
            route: 'URGENT_SUPPORT',
            reason_code: 'SAFETY_SIGNAL',
            actions: ['EMERGENCY', 'TRUSTED_PERSON', 'RESOURCES'],
            country: 'PK',
            resource_version: '2026-12-12.2',
            emergency_number: '1122',
            message: 'You do not have to carry this alone. Please reach out to someone you trust or a local helpline right now.',
          },
        });
      }
      if (body?.safety === 'unsure' || /\b(not sure|can't go on|disappear)\b/i.test(txt)) {
        return route.fulfill({
          status: 200,
          json: {
            safety_triggered: true,
            route: 'CLARIFY_SAFETY',
            reason_code: 'UNCERTAIN_SAFETY',
            actions: ['ANSWER_SAFETY', 'RESOURCES', 'TRUSTED_PERSON'],
            country: 'PK',
            resource_version: '2026-12-12.2',
            emergency_number: '1122',
            message: 'Are you in immediate danger or thinking about hurting yourself right now?',
          },
        });
      }
      if (!wellbeingConsent.consented) {
        return route.fulfill({ status: 403, json: { error: 'Wellbeing consent required' } });
      }
      const pref = body?.preference || 'self';
      const routeMap: Record<string, string> = {
        professional: 'PROFESSIONAL_SUPPORT',
        friend: 'TALK_TO_FRIEND',
        self: 'SELF_CARE',
      };
      return route.fulfill({
        status: 200,
        json: {
          route: routeMap[pref] || 'SELF_CARE',
          reason_code: 'REQUESTED_SELF_CARE',
          safety_triggered: false,
          actions: pref === 'self' ? ['PAUSE', 'GROUNDING'] : ['RESOURCES'],
        },
      });
    }

    if (path === '/wellbeing/export' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: { exported_at: '2026-12-14T16:00:00Z', consent: wellbeingConsent, checks: [] },
      });
    }

    if (path === '/wellbeing/data' && method === 'DELETE') {
      wellbeingConsent = {
        consented: false,
        age_18_confirmed: false,
        keep_raw_answers: false,
        use_for_calmer_music: false,
        external_processing: false,
      };
      return route.fulfill({ status: 200, json: { ok: true, deleted_checks: 1 } });
    }

    if (path === '/support/chat' && method === 'POST') {
      const txt = `${Array.isArray(body?.previous) ? body.previous.join('\n') : ''}\n${String(body?.message || '')}`;
      if (body?.safety === 'unsafe' || /\b(kill myself|suicide|khudkushi|zindagi khatam|marna chahta|want to die)\b/i.test(txt)) {
        return route.fulfill({
          status: 200,
          json: {
            safety_triggered: true,
            route: 'URGENT_SUPPORT',
            reason_code: 'SAFETY_SIGNAL',
            actions: ['EMERGENCY', 'TRUSTED_PERSON', 'RESOURCES'],
            country: 'PK',
            resource_version: '2026-12-12.2',
            emergency_number: '1122',
            message: 'You do not have to carry this alone. Please reach out to someone you trust or a local helpline right now.',
          },
        });
      }
      if (body?.safety === 'unsure' || /\b(not sure|can't go on|disappear)\b/i.test(txt)) {
        return route.fulfill({
          status: 200,
          json: {
            safety_triggered: true,
            route: 'CLARIFY_SAFETY',
            reason_code: 'UNCERTAIN_SAFETY',
            actions: ['ANSWER_SAFETY', 'RESOURCES', 'TRUSTED_PERSON'],
            country: 'PK',
            resource_version: '2026-12-12.2',
            emergency_number: '1122',
            message: 'Are you in immediate danger or thinking about hurting yourself right now?',
          },
        });
      }
      if (!wellbeingConsent.consented || !wellbeingConsent.age_18_confirmed) {
        return route.fulfill({ status: 403, json: { error: 'Adult confirmation required' } });
      }
      const offerMusic = Boolean(wellbeingConsent.age_18_confirmed && wellbeingConsent.use_for_calmer_music);
      return route.fulfill({
        status: 200,
        json: {
          route: 'SELF_CARE',
          reason_code: 'REQUESTED_SELF_CARE',
          safety_triggered: false,
          actions: offerMusic ? ['PAUSE', 'GROUNDING', 'OFFER_MUSIC'] : ['PAUSE', 'GROUNDING'],
          ...(offerMusic ? { proposed_goal: 'settle' } : {}),
          reply: 'Would you like to pause for a moment and notice what you need right now?',
          activity_id: 'PAUSE',
          ai_assisted: Boolean(wellbeingConsent.external_processing),
          prompt_version: 'activity-v1',
          usage: { requests: 1, reserved_tokens: 0 },
        },
      });
    }

    if (path.startsWith('/users/by-handle/')) {
      const handle = path.split('/').pop() || 'amna_demo';
      return route.fulfill({
        status: 200,
        json: {
          user_id: 'usr_amna',
          handle,
          display_name: 'Amna Khan',
          is_friend: false,
          is_self: false,
        },
      });
    }

    if (path === '/public/playlists/late-night-chai') {
      return route.fulfill({
        status: 200,
        json: {
          playlist_id: 'pl_pub_1',
          slug: 'late-night-chai',
          name: 'Late Night Chai',
          description: 'Warm dusk acoustic mix',
          target_mood: 'calm',
          created_at: new Date().toISOString(),
          author_handle: 'amna_demo',
          author_name: 'Amna Khan',
          like_count: 14,
          song_count: 1,
          songs: [
            {
              position: 1,
              song_id: 'song_calm_1',
              title: 'Calm Track 1',
              duration_sec: 180,
              source: 'jamendo',
              region: 'pakistan',
              artist_name: 'Artist 1',
              cover_url: null,
            },
          ],
        },
      });
    }

    if (path === '/playlists/pl_pub_1/copy') {
      return route.fulfill({ status: 201, json: { ok: true, playlist_id: 'pl_copy_1', copied_songs: 1 } });
    }

    if (path === '/profile/weekly-insight') {
      return route.fulfill({
        status: 200,
        json: {
          plays: 0,
          minutes: 0,
          distinct_artists: 0,
          top_weekday: null,
          headline: 'Start listening this week to unlock your weekly insight.',
        },
      });
    }

    if (path === '/inbox') {
      return route.fulfill({ status: 200, json: { tab: 'all', unread_count: 0, items: [] } });
    }

    if (path === '/friends') {
      return route.fulfill({ status: 200, json: { count: 0, friends: [] } });
    }

    if (path === '/blocks') {
      return route.fulfill({ status: 200, json: { count: 0, blocked: [] } });
    }

    if (path === '/buddies') {
      return route.fulfill({ status: 200, json: { count: 0, buddies: [] } });
    }

    if (path.startsWith('/public/playlists')) {
      return route.fulfill({ status: 200, json: { count: 0, playlists: [] } });
    }

    if (path.startsWith('/rooms')) {
      return route.fulfill({
        status: 200,
        json: {
          room_id: 'rom_e2e_1',
          host_user_id: 'usr_e2e_1',
          name: 'E2E Calm Room',
          current_song_id: null,
          position_sec: 0,
          is_playing: false,
          members: ['usr_e2e_1'],
          queue: [],
          reactions: [],
          max_listeners: 6,
          server_ts: Date.now(),
        },
      });
    }

    if (path === '/profile/stats') {
      return route.fulfill({
        status: 200,
        json: {
          window_days: 30,
          summary: {
            plays: 0,
            minutes: 0,
            active_days: 0,
            distinct_artists: 0,
            distinct_genres: 0,
            skip_rate: 0,
            completion_rate: 0,
            replay_rate: 0,
            exploration_score: 0,
            avg_energy: null,
            avg_tempo: null,
            focus_sessions: 0,
          },
          top_genres: [],
          top_artists: [],
          mood_map: [],
          time_of_day_curve: [],
        },
      });
    }

    if (path === '/profile/styles') {
      return route.fulfill({ status: 200, json: { styles: [], hidden_count: 0 } });
    }

    if (path === '/journal') {
      return route.fulfill({ status: 200, json: { count: 0, notes: [] } });
    }

    if (path === '/mood/conversation/start') {
      return route.fulfill({
        status: 201,
        json: {
          session_id: 'mcs_e2e_1',
          step: 1,
          max_steps: 5,
          time_window: 'evening',
          question: {
            question_id: 'q_body_1',
            grp: 'body',
            text_en: 'How is your body feeling right now?',
            text_ur: 'اس وقت آپ کا جسم کیسا محسوس کر رہا ہے؟',
            answer_type: 'cards',
            options: [{ value: 'relaxed', label: 'Relaxed' }],
          },
        },
      });
    }

    if (path === '/playlists/from-prompt') {
      return route.fulfill({
        status: 201,
        json: {
          title: 'Rainy Evening Calm',
          ai_assisted: false,
          playlist_id: null,
          songs: makeSuggestions('calm').slice(0, 6),
        },
      });
    }

    if (path === '/mood/voice-checkin') {
      return route.fulfill({
        status: 200,
        json: {
          safety_triggered: false,
          proposed_mood: 'calm',
          confidence: 0.78,
          ai_assisted: false,
          reasons: ['Inferred from your voice note'],
        },
      });
    }

    if (path === '/wellbeing/consent') {
      return route.fulfill({
        status: 200,
        json: { consented: false, age_18_confirmed: false, keep_raw_answers: false, use_for_calmer_music: false },
      });
    }

    if (path === '/wellbeing/history') {
      return route.fulfill({ status: 200, json: { count: 0, checks: [], disclaimer: 'Not a diagnosis.' } });
    }

    if (path === '/wellbeing/suggestions') {
      return route.fulfill({ status: 200, json: { count: 0, suggestions: [] } });
    }

    if (path === '/wellbeing/directory') {
      return route.fulfill({ status: 200, json: { notice: 'Sample demo directory', entries: [] } });
    }

    if (path === '/programs') {
      return route.fulfill({ status: 200, json: { has_premium: false, programs: [] } });
    }

    if (path === '/privacy/overview') {
      return route.fulfill({
        status: 200,
        json: {
          is_under_18: false,
          settings: {
            history_paused: historyPaused,
            personalise_with_status: false,
            prayer_aware: false,
            profile_visibility: 'friends_only',
            autoplay_enabled: true,
            autoplay_library_only: false,
            keep_raw_answers: false,
            use_for_calmer_music: false,
          },
          counts: { history_count: 0, conversation_count: 0, journal_count: 0, wellbeing_count: 0 },
          inferred: { styles: [], context_rules: [], traits: [] },
        },
      });
    }

    if (path === '/privacy/settings' && method === 'PUT') {
      if (typeof body?.history_paused === 'boolean') historyPaused = body.history_paused;
      return route.fulfill({
        status: 200,
        json: { ok: true, under_18_enforced: false, settings: { history_paused: historyPaused } },
      });
    }

    if (path === '/privacy/export') {
      return route.fulfill({
        status: 200,
        json: { exported_at: new Date().toISOString(), profile: { username: 'zara_test' }, history: [] },
      });
    }

    return route.fulfill({ status: 200, json: {} });
  });
}

async function dismissStartupQuiz(page: Page) {
  const skipBtn = page.getByRole('button', { name: 'Skip questionnaire' });
  await expect(skipBtn).toBeVisible();
  await skipBtn.click();
  await expect(skipBtn).toHaveCount(0);
}

test.describe('MoodTide core user journeys (B48)', () => {
  test('0. startup mood quiz opens once per session without stacked tour, stays closed on reload (U01/U03)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');

    // U01: only one popup visible (no welcome tour stacked on top)
    await expect(page.getByRole('dialog')).toHaveCount(1);
    const dialog = page.getByRole('dialog', { name: /How are you feeling/i });
    await expect(dialog).toBeVisible();
    await dismissStartupQuiz(page);
    await expect(dialog).toHaveCount(0);

    // U03: reload within same session does not re-open startup quiz
    await page.reload();
    await expect(dialog).toHaveCount(0);

    // Still reachable anytime from Mood Quiz tab
    await page.getByRole('button', { name: 'Mood Quiz' }).first().click();
    await expect(page).toHaveURL(/\/mood-quiz$/);
  });

  test('1. register and login', async ({ page }) => {
    await setupApp(page, { startLoggedIn: false });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Sign in' }).first().click();
    const authDialog = page.getByRole('dialog', { name: 'Sign in to MoodTide' });
    await authDialog.getByRole('button', { name: /Create an account/i }).click();
    const signUpDialog = page.getByRole('dialog', { name: 'Create account' });
    await signUpDialog.getByPlaceholder('Your name').fill('zara_test');
    await signUpDialog.getByPlaceholder('you@example.com').fill('zara@example.com');
    await signUpDialog.getByPlaceholder('••••••••').fill('secret123');
    await signUpDialog.getByRole('button', { name: 'Create account' }).click();

    const accountBtn = page.getByRole('button', { name: 'Account menu' });
    await expect(accountBtn).toContainText('zara_test');

    await accountBtn.click();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('button', { name: 'Sign in' }).first()).toBeVisible();

    await page.getByRole('button', { name: 'Sign in' }).first().click();
    const anyAuthDialog = page.getByRole('dialog');
    const switchToSignIn = anyAuthDialog.getByRole('button', { name: /Already have an account/i });
    if (await switchToSignIn.isVisible()) {
      await switchToSignIn.click();
    }
    const loginDialog = page.getByRole('dialog', { name: 'Sign in to MoodTide' });
    await loginDialog.getByPlaceholder('you@example.com').fill('zara@example.com');
    await loginDialog.getByPlaceholder('••••••••').fill('secret123');
    await loginDialog.getByRole('button', { name: 'Sign In', exact: true }).click();

    await expect(page.getByRole('button', { name: 'Account menu' })).toContainText('zara_test');
  });

  test('2. check in and get 20 suggestions', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: /Calm Slow and soft/i }).click();
    await expect(page.getByRole('heading', { name: 'Calm Track 1', exact: true })).toBeVisible();

    const showMore = page.getByRole('button', { name: /^Show more songs/i });
    await expect(page.getByRole('heading', { name: 'Calm Track 8', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Calm Track 9', exact: true })).toHaveCount(0);
    await expect(showMore).toHaveText('Show more songs (12 left)');
    await showMore.click();
    await expect(page.getByRole('heading', { name: 'Calm Track 16', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Calm Track 17', exact: true })).toHaveCount(0);
    await expect(showMore).toHaveText('Show more songs (4 left)');
    await showMore.click();
    await expect(page.getByRole('heading', { name: 'Calm Track 20', exact: true })).toBeVisible();
    await expect(showMore).toHaveCount(0);
  });

  test('3. play a legal Jamendo track and skip to next', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await expect(page.getByRole('heading', { name: 'Calm Track 1', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Play my mood mix', exact: true }).click();
    await expect(page.getByText('Jamendo', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Calm Track 1', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Skip song' }).click();
    await expect(page.getByRole('button', { name: 'Calm Track 2', exact: true })).toBeVisible();
  });

  test('4. hit daily skip limit and open upgrade modal', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true, initialSkips: 10 });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await expect(page.getByRole('heading', { name: 'Calm Track 1', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Play my mood mix', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Skip song' })).toBeVisible();

    await page.getByRole('button', { name: 'Skip song' }).click();
    const dialog = page.getByRole('dialog', { name: 'Daily Free Limit Reached' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('You have used 10 of 10 skips today.');
    await expect(dialog.getByRole('button', { name: 'See Premium' })).toBeVisible();
  });

  test('5. upgrade with test card and see Premium badge', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Pricing' }).first().click();
    await page.getByRole('button', { name: 'Upgrade to Premium' }).click();

    await page.getByLabel('Name on card').fill('Fatima Khan');
    await page.getByLabel('Test card number').fill('4242 4242 4242 4242');
    await page.getByLabel('Expiry (MM/YY)').fill('12/30');
    await page.getByLabel('CVC').fill('123');
    await page.getByRole('button', { name: /Confirm Mock Upgrade/i }).click();

    await expect(page.getByText('Upgrade complete!')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Premium Active' })).toBeVisible();
    await expect(page.getByTitle('View plan and pricing')).toContainText('Premium');
  });
});

test.describe('MoodTide Phase 2 user journeys (B99)', () => {
  test('6. onboarding taste quiz checks under-18 gate and completes first mix', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Taste Quiz' }).click();

    await page.getByRole('button', { name: /Let's personalize/i }).click();
    await page.getByLabel('Display name').fill('Amna');
    await page.getByRole('button', { name: 'Next', exact: true }).click();

    await page.getByRole('button', { name: 'Under 18' }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).click();

    await expect(page.getByText('Pick 3 songs you love')).toBeVisible();
    await page.getByRole('button', { name: 'Finish & Start Listening' }).click();
    await expect(page.getByText('Your first mix is ready')).toBeVisible();
  });

  test('7. next song brain up-next appears at 70%+ and Not for me updates queue', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true, trackDurationSec: 12 });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await expect(page.getByRole('heading', { name: 'Calm Track 1', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Play my mood mix', exact: true }).click();
    await expect(page.getByRole('slider', { name: 'Seek track position' })).toBeVisible();

    await page.getByRole('slider', { name: 'Seek track position' }).fill('9');
    await expect(page.getByText(/Up next:/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Up next: Calm Track 2/i })).toBeVisible();

    await page.getByRole('button', { name: 'Not for me' }).click();
    await expect(page.getByText('Up Next updated')).toBeVisible();
  });

  test('8. mood conversation answers and confirms detected mood', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: /Talk it through/i }).first().click();
    await expect(page.getByText('How is your pace feeling right now?')).toBeVisible();

    await page.getByRole('button', { name: /Slow & steady/i }).click();
    await expect(page.getByRole('button', { name: /Yes, play my mix/i })).toBeVisible();
    await page.getByRole('button', { name: /Yes, play my mix/i }).click();
  });

  test('9. wellbeing Q9 trigger opens Crisis Safety Screen with offline 1122 link', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Wellbeing Check' }).click();

    await page.getByLabel(/I confirm I am 18 or older/i).check();
    await page.getByRole('button', { name: 'Accept & continue' }).click();
    await page.getByRole('button', { name: 'Low-Mood Check (PHQ-2)' }).click();

    const nearlyButtons = page.getByRole('button', { name: 'Nearly every day' });
    await nearlyButtons.nth(0).click();
    await nearlyButtons.nth(1).click();
    await page.getByRole('button', { name: 'See reflection summary' }).click();

    await page.getByRole('button', { name: /Continue with fuller PHQ9 reflection/i }).click();
    await page.getByRole('button', { name: 'Nearly every day' }).nth(8).click();
    await page.getByRole('button', { name: 'See reflection summary' }).click();

    await expect(page.getByRole('link', { name: /Call Local Emergency/i })).toHaveAttribute('href', 'tel:1122');
  });

  test('10. privacy dashboard pauses listening history and exports JSON', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Privacy & Data' }).click();

    await page.getByRole('button', { name: 'Recording' }).click();
    await expect(page.getByRole('button', { name: 'Paused' })).toBeVisible();

    await page.getByRole('button', { name: 'Download all my data (JSON)' }).click();
    await expect(page.getByText('Export downloaded')).toBeVisible();
  });

  test('11. social public playlist /p/:slug loads before login and exact @handle finds friend', async ({ page }) => {
    await setupApp(page, { startLoggedIn: false });
    await page.goto('/p/late-night-chai');

    await expect(page.getByRole('heading', { name: 'Late Night Chai' })).toBeVisible();
    await expect(page.getByText('@amna_demo')).toBeVisible();

    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Friends & Buddies' }).click();

    await page.getByLabel('Friend exact handle').fill('amna_demo');
    await page.getByRole('button', { name: /Find exact @handle/i }).click();
    await expect(page.getByText('Amna Khan')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Send request' })).toBeVisible();
  });

  test('12. switching listening goal mid-play preserves active track and refreshes upcoming queue', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true, trackDurationSec: 12 });
    const nextPayloads: any[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/api/next') && req.method() === 'POST') {
        try {
          nextPayloads.push(req.postDataJSON());
        } catch {}
      }
    });

    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Play my mood mix', exact: true }).click();
    await expect(page.getByRole('slider', { name: 'Seek track position' })).toBeVisible();

    await page.getByRole('slider', { name: 'Seek track position' }).fill('9');
    await expect(page.getByRole('button', { name: /Up next: Calm Track 2/i })).toBeVisible();

    await page.getByRole('radio', { name: 'Help me focus' }).first().click();

    // Active track stays playing/loaded while upcoming pick shifts cleanly to focus
    await expect(page.getByRole('button', { name: /Up next: Calm Track 3/i })).toBeVisible();
    await expect(page.getByText('Selected for a steady focus session')).toBeVisible();
    await expect(page.getByRole('button', { name: /Calm Track 1/i }).first()).toBeVisible();
    expect(nextPayloads.some((p) => p?.goal === 'focus')).toBe(true);
  });

  test('13. wellbeing support pathways handle missing consent, ambiguous clarification, urgent escalation without event logging, and dismissible self-care (B7/B9)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    const eventPayloads: any[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/api/events') && req.method() === 'POST') {
        try {
          eventPayloads.push(req.postDataJSON());
        } catch {}
      }
    });

    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Wellbeing Check' }).click();

    // Missing consent notice for ordinary route before consent
    await page.getByRole('button', { name: 'Find support pathway' }).click();
    await expect(page.getByTestId('missing-consent-notice')).toBeVisible();

    // Ambiguous phrasing / unsure triggers clarify follow-up -> urgent support without storing crisis text
    await page.getByRole('radio', { name: "I'm not sure" }).click();
    await page.getByLabel(/Optional context/i).fill('not sure I can go on');
    await page.getByRole('button', { name: 'Find support pathway' }).click();
    await expect(page.getByTestId('pathway-card-CLARIFY_SAFETY')).toBeVisible();

    await page.getByRole('button', { name: 'Yes, show urgent support now' }).click();
    await expect(page.getByRole('link', { name: /Call Local Emergency/i })).toHaveAttribute('href', 'tel:1122');
    await page.getByRole('button', { name: 'Return to Home' }).click();

    // Accept consent and run dismissible SELF_CARE pathway
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Wellbeing Check' }).click();
    await page.getByRole('button', { name: 'Accept & continue' }).click();
    await expect(page.getByText('Consent saved')).toBeVisible();

    await page.getByRole('radio', { name: 'I am safe right now' }).click();
    await page.getByRole('button', { name: 'Find support pathway' }).click();
    await expect(page.getByTestId('pathway-card-SELF_CARE')).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(page.getByTestId('pathway-card-SELF_CARE')).toHaveCount(0);

    const serializedEvents = JSON.stringify(eventPayloads);
    expect(serializedEvents).not.toContain('not sure I can go on');
  });

  test('14. offline safety help renders verified helplines in Urdu RTL & location-unknown mode, and wellbeing consent can be exported & revoked (B8/B9)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Wellbeing Check' }).click();

    await page.getByRole('button', { name: 'Accept & continue' }).click();
    await expect(page.getByRole('button', { name: /Export my wellbeing data/i })).toBeVisible();
    await page.getByRole('button', { name: /Export my wellbeing data/i }).click();
    await expect(page.getByText('Wellbeing export downloaded')).toBeVisible();

    await page.getByRole('button', { name: /Revoke consent & delete data/i }).click();
    await expect(page.getByText('Consent revoked & data deleted')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accept & continue' })).toBeVisible();

    // Simulate unavailable network before opening Safety Help
    await page.route('**/api/**', (route) => route.abort('failed'));
    await page.getByRole('button', { name: 'I need help now' }).first().click();

    await expect(page.getByTestId('safety-help-root')).toBeVisible();
    await expect(page.getByText(/Registry v2026-12-12\.2/i)).toBeVisible();
    await expect(page.getByText('Umang Pakistan Mental Health Helpline')).toBeVisible();
    await expect(page.getByRole('link', { name: /Call Local Emergency/i })).toHaveAttribute('href', 'tel:1122');

    await page.getByRole('button', { name: 'اردو' }).click();
    await expect(page.getByTestId('safety-help-root')).toHaveAttribute('dir', 'rtl');
    await page.getByRole('button', { name: 'مقام نامعلوم' }).click();
    await expect(page.getByText(/Find A Helpline/i)).toBeVisible();
  });

  test('15. support chat first-run consent, declining external AI, boundary reply, and session clear on exit (B10/B11)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    const consentPosts: any[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/api/wellbeing/consent') && req.method() === 'POST') {
        try {
          consentPosts.push(req.postDataJSON());
        } catch {}
      }
    });

    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Support Companion' }).click();

    await expect(page.getByText('Session only · Never saved')).toBeVisible();
    await page.getByLabel('I confirm I am 18 or older').check();
    await page.getByRole('button', { name: /Continue with fixed templates only/i }).click();
    await expect(page.getByText(/Fixed templates only \(external AI off\)/i)).toBeVisible();
    expect(consentPosts[0]?.external_processing).toBe(false);

    await page.getByLabel('Message Support Companion').fill('Can you diagnose me or suggest medication?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('Would you like to pause for a moment and notice what you need right now?')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start 2-Min Breathing' })).toBeVisible();

    await page.getByRole('button', { name: /End chat & clear session/i }).click();
    await expect(page.getByText('Would you like to pause for a moment and notice what you need right now?')).toHaveCount(0);
    const storageDump = await page.evaluate(() => JSON.stringify({ ls: localStorage, ss: sessionStorage }));
    expect(storageDump).not.toContain('Can you diagnose me or suggest medication?');
  });

  test('16. support chat handles timeout retry, clarification, and Roman Urdu urgent escalation with zero logged text (B11)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    const eventPayloads: any[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/api/events') && req.method() === 'POST') {
        try {
          eventPayloads.push(req.postDataJSON());
        } catch {}
      }
    });

    await page.goto('/');
    await dismissStartupQuiz(page);

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Support Companion' }).click();

    await page.getByLabel('I confirm I am 18 or older').check();
    await page.getByRole('button', { name: /Continue with fixed templates only/i }).click();
    await expect(page.getByText(/Fixed templates only/i)).toBeVisible();

    let failOnce = true;
    await page.route('**/api/support/chat', async (route) => {
      if (failOnce) {
        failOnce = false;
        return route.abort('failed');
      }
      return route.fallback();
    });

    await page.getByLabel('Message Support Companion').fill('Feeling stretched after exams');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByTestId('support-chat-error-network')).toBeVisible();

    await page.getByRole('button', { name: 'Retry last message' }).click();
    await expect(page.getByText('Would you like to pause for a moment and notice what you need right now?')).toBeVisible();

    await page.getByLabel('Message Support Companion').fill('not sure I can go on');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByTestId('pathway-card-CLARIFY_SAFETY')).toBeVisible();

    await page.getByLabel('Message Support Companion').fill('zindagi khatam karni hai');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByTestId('safety-help-root')).toBeVisible();
    await expect(page.getByRole('link', { name: /Call Local Emergency/i })).toHaveAttribute('href', 'tel:1122');

    const serializedEvents = JSON.stringify(eventPayloads);
    expect(serializedEvents).not.toContain('zindagi khatam karni hai');
  });

  test('17. consented player handoff: declining leaves queue untouched, confirming sends support_handoff=true, urgent overrides music (B13)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true, trackDurationSec: 60 });
    const nextCalls: any[] = [];
    page.on('request', (req) => {
      if (req.url().endsWith('/api/next') && req.method() === 'POST') {
        try {
          nextCalls.push(req.postDataJSON());
        } catch {}
      }
    });

    await page.goto('/');
    await dismissStartupQuiz(page);

    // Enable 18+ & calmer-music wellbeing consent
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Wellbeing Check' }).click();
    await page.getByLabel(/I confirm I am 18 or older/i).check();
    await page.getByLabel(/Use check-ins to bias my Home mix toward calmer music/i).check();
    await page.getByRole('button', { name: 'Accept & continue' }).click();
    await expect(page.getByText('Consent saved')).toBeVisible();

    // Open Support Companion from Wellbeing Check
    await page.getByRole('button', { name: 'Support Companion' }).first().click();
    await page.getByLabel('Message Support Companion').fill('Feeling tense after study');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Play a settling mix' })).toBeVisible();

    // Decline leaves upcoming queue untouched
    await page.getByRole('button', { name: 'Play a settling mix' }).click();
    await expect(page.getByTestId('music-handoff-confirm')).toBeVisible();
    await page.getByRole('button', { name: /No thanks, keep current queue/i }).click();
    expect(nextCalls.filter((p) => p?.support_handoff === true)).toHaveLength(0);

    // Confirm updates queue via support_handoff=true without leaking chat text
    await page.getByRole('button', { name: 'Play a settling mix' }).click();
    await page.getByRole('button', { name: /Confirm & update queue/i }).click();
    await expect(page.getByText('Settling queue ready')).toBeVisible();

    const handoffPayloads = nextCalls.filter((p) => p?.support_handoff === true);
    expect(handoffPayloads).toHaveLength(1);
    expect(handoffPayloads[0]).toMatchObject({ goal: 'settle', support_handoff: true });
    expect(JSON.stringify(handoffPayloads[0])).not.toContain('Feeling tense after study');

    // Urgent response takes priority over music
    await page.getByLabel('Message Support Companion').fill('mujhe khudkushi karni hai');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByTestId('safety-help-root')).toBeVisible();
    await expect(page.getByRole('link', { name: /Call Local Emergency/i })).toHaveAttribute('href', 'tel:1122');
  });

  test('18. integrated signed-out safety access, reduced motion, 360px mobile & 768px tablet, RTL & keyboard focus (B14)', async ({ page }) => {
    // Signed-out visitor still reaches offline-ready Safety Help via Footer
    await setupApp(page, { startLoggedIn: false });
    await page.goto('/');
    await dismissStartupQuiz(page);
    await page.getByRole('button', { name: /I need help now/i }).last().click();
    await expect(page.getByTestId('safety-help-root')).toBeVisible();
    await expect(page.getByRole('link', { name: /Call Local Emergency/i })).toHaveAttribute('href', 'tel:1122');

    // Logged-in checks at 360px mobile with reduced motion + RTL + keyboard Tab
    await setupApp(page, { startLoggedIn: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');

    await page.getByRole('link', { name: 'Skip to main content' }).focus();
    await page.keyboard.press('Tab');
    const focusedTag = await page.evaluate(() => document.activeElement?.tagName || 'BODY');
    expect(focusedTag).toBe('BUTTON');

    const assertFitsWidth = async (maxW: number) => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const cw = await page.evaluate(() => window.innerWidth);
      expect(cw).toBe(maxW);
    };

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('button', { name: 'Support Companion' }).click();
    await assertFitsWidth(360);
    await expect(page.getByTestId('support-chat-log')).toHaveAttribute('aria-live', 'polite');

    await page.getByRole('button', { name: '2-Min Breathing' }).first().click();
    await assertFitsWidth(360);

    await page.getByRole('button', { name: /I need help now/i }).first().click();
    await page.getByRole('button', { name: 'اردو' }).click();
    await expect(page.getByTestId('safety-help-root')).toHaveAttribute('dir', 'rtl');
    await assertFitsWidth(360);

    // Tablet 768px check
    await page.setViewportSize({ width: 768, height: 1024 });
    await assertFitsWidth(768);
  });

  test('19. Prompt safety card, reset-password deep link, and invite code field work cleanly (F01/F11/F12)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.route('**/api/playlists/from-prompt', (route) =>
      route.fulfill({
        status: 200,
        json: {
          safety_triggered: true,
          country: 'PK',
          emergency_number: '1122',
          helplines: [{ name: 'Umang Pakistan', phone: '0311-7786264', hours: '24/7' }],
          message: 'Support resources are right here whenever you need them.',
          disclaimer: 'Supportive resources — not medical advice.',
        },
      })
    );

    await page.goto('/');
    await dismissStartupQuiz(page);

    const promptInput = page.getByPlaceholder(/Rainy evening in Lahore/i);
    await promptInput.fill('I want to hurt myself tonight');
    await page.getByRole('button', { name: /Generate mix/i }).click();

    await expect(page.getByTestId('prompt-safety-card')).toBeVisible();
    await expect(page.getByTestId('prompt-safety-card')).toContainText('1122');

    // F11: deep link to /reset-password?token=... opens Reset password modal pre-filled
    await setupApp(page, { startLoggedIn: false });
    await page.goto('/reset-password?token=e2e_reset_tok');
    await expect(page.getByPlaceholder('Paste reset token')).toHaveValue('e2e_reset_tok');

    // F12: sign-up displays Invite code field
    await page.getByRole('button', { name: 'Back to sign in' }).click();
    await page.getByRole('button', { name: /Create an account/i }).click();
    await expect(page.getByLabel('Invite code')).toBeVisible();
  });

  test('20. Per-page URL routing, Browse persistence, desktop More menu, and 360px/390px phone layout (U05/U06/U07/U08/U10)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await dismissStartupQuiz(page);

    // U08: desktop nav has no scroll arrows and More menu opens cleanly
    await expect(page.getByRole('button', { name: 'Slide navigation left' })).toHaveCount(0);
    await page.getByTestId('nav-more-btn').click();
    await expect(page.getByRole('menu', { name: 'More pages' })).toBeVisible();
    await page.keyboard.press('Escape');

    // U05 + U06: navigate to Browse, enter search text, switch to Playlists, then Back restores /browse + search text
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Browse' }).click();
    await expect(page).toHaveURL(/\/browse$/);
    const browseSearch = page.getByLabel('Search songs, artists, or lyrics');
    await browseSearch.fill('calm');

    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Playlists' }).click();
    await expect(page).toHaveURL(/\/playlists$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/browse$/);
    await expect(page.getByLabel('Search songs, artists, or lyrics')).toHaveValue('calm');

    // Reload stays on /browse
    await page.reload();
    await expect(page).toHaveURL(/\/browse$/);

    // U07 + U10: 360px and 390px phone checks (bottom bar visible, zero clipping on account button and energy slider)
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      await expect(page.getByTestId('mobile-bottom-nav')).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      const acctBox = await page.getByRole('button', { name: 'Account menu' }).boundingBox();
      expect(acctBox).not.toBeNull();
      expect((acctBox?.x || 0) + (acctBox?.width || 0)).toBeLessThanOrEqual(width);

      const sliderBox = await page.locator('#energy').boundingBox();
      expect(sliderBox).not.toBeNull();
      expect((sliderBox?.x || 0) + (sliderBox?.width || 0)).toBeLessThanOrEqual(width);
    }
  });

  test('21. Header search, Browse quick chips & search tabs, shortened Home, and Urdu RTL tap targets (U11-U20)', async ({ page }) => {
    await setupApp(page, { startLoggedIn: true });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await dismissStartupQuiz(page);

    // U19: Home folds secondary extras into collapsible details while keeping Today for you visible
    await expect(page.getByTestId('home-more-extras')).toBeVisible();
    await expect(page.getByTestId('home-more-extras')).not.toHaveAttribute('open', '');

    // U11 + U12 + U13: Typing into header search from Home opens Browse with Songs & Artists tabs
    const headerSearch = page.getByTestId('header-search-input');
    await headerSearch.fill('calm');
    await headerSearch.press('Enter');
    await expect(page).toHaveURL(/\/browse$/);
    await expect(page.getByRole('tab', { name: /Songs/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Artists/i })).toBeVisible();

    // Clear search and test U14 quick chips + U18 plain wording
    await page.getByRole('button', { name: 'Clear search' }).click();
    await expect(page.getByTestId('browse-quick-chips')).toBeVisible();
    await expect(page.getByText(/zero repeats/i)).toHaveCount(0);

    // U20: Phone 390x844 tap targets >= 44px on bottom nav & zero horizontal overflow in Urdu RTL
    await page.getByRole('button', { name: 'Switch interface language' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const bottomNavButtons = page.getByTestId('mobile-bottom-nav').getByRole('button');
    const count = await bottomNavButtons.count();
    expect(count).toBe(4);
    for (let i = 0; i < count; i++) {
      const box = await bottomNavButtons.nth(i).boundingBox();
      expect(box?.height || 0).toBeGreaterThanOrEqual(44);
    }
    const rtlOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(rtlOverflow).toBeLessThanOrEqual(0);
  });
});
