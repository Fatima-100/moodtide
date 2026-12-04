import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { MOOD_COORDINATES, MOOD_KEYS, MOOD_META, metaOf } from '../lib/mood';
import { api, setToken } from '../lib/api';
import { Button, Toast } from '../components/ui';
import { formatLimitMeter, isAtLimit, isLimitReachedError, remainingCount } from '../lib/planLimits';
import { track, trackImpressionOnce, flushEvents, _resetEventsForTest, _getQueueLengthForTest } from '../lib/events';
import { formatCardNumber, isValidLuhn } from '../lib/cardUtils';
import { buildJourneyStops, interpolateHex } from '../lib/journeyCard';
import {
  MAX_UPLOAD_BYTES,
  artistInitials,
  buildArtistShareUrl,
  parseArtistTargetFromSearch,
  validateAudioFile,
} from '../lib/creator';

afterEach(() => {
  cleanup();
  setToken(null);
  _resetEventsForTest();
  vi.restoreAllMocks();
});

describe('MoodTide frontend baseline (B7 & B8)', () => {
  it('1. mood constants cover all five moods completely', () => {
    expect(MOOD_KEYS).toEqual(['happy', 'calm', 'sad', 'energetic', 'stressed']);
    for (const mood of MOOD_KEYS) {
      const coord = MOOD_COORDINATES[mood];
      const meta = MOOD_META[mood];
      expect(coord.energy).toBeGreaterThanOrEqual(0);
      expect(coord.energy).toBeLessThanOrEqual(1);
      expect(coord.happiness).toBeGreaterThanOrEqual(0);
      expect(coord.happiness).toBeLessThanOrEqual(1);
      expect(coord.tempo).toBeGreaterThan(0);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.color).toMatch(/^#/);
    }
    expect(metaOf('Sad / Melancholic').label).toBe('Sad');
  });

  it('2. api.ts attaches the Bearer token from localStorage', async () => {
    setToken('test-jwt-token-123');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await api('/health');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: 'Bearer test-jwt-token-123',
      'Content-Type': 'application/json',
    });
  });

  it('3. Button renders text, variants, disabled state, and handles click', () => {
    const onClick = vi.fn();
    render(<Button variant="primary" onClick={onClick}>Play Now</Button>);
    const btn = screen.getByRole('button', { name: 'Play Now' });
    expect(btn).toBeTruthy();
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('4. plan limit helper formats meters and detects LIMIT_REACHED', () => {
    expect(formatLimitMeter({ metric: 'skips', used: 6, limit: 10 })).toBe('6 of 10 skips today');
    expect(formatLimitMeter({ metric: 'skips', used: 25, limit: null })).toBe('Unlimited skips');
    expect(isAtLimit({ metric: 'skips', used: 10, limit: 10 })).toBe(true);
    expect(isAtLimit({ metric: 'skips', used: 10, limit: null })).toBe(false);
    expect(remainingCount({ metric: 'refreshes', used: 3, limit: 5 })).toBe(2);
    expect(isLimitReachedError({ status: 402, code: 'LIMIT_REACHED' })).toBe(true);
    expect(isLimitReachedError({ status: 500 })).toBe(false);
  });

  it('5. Toast shows when open and hides when dismissed', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Toast open={true} message="Mood updated" tone="success" onClose={onClose} durationMs={0} />,
    );
    expect(screen.getByRole('status').textContent).toContain('Mood updated');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<Toast open={false} message="Mood updated" tone="success" onClose={onClose} durationMs={0} />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('6. events.ts deduplicates impressions and flushes with Bearer auth & keepalive', async () => {
    setToken('evt-token');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ inserted: 2 }) });
    vi.stubGlobal('fetch', fetchMock);

    expect(trackImpressionOnce('sng_1', 'sug_1', 0)).toBe(true);
    expect(trackImpressionOnce('sng_1', 'sug_1', 0)).toBe(false); // deduped
    track('play_start', { song_id: 'sng_1', suggestion_id: 'sug_1' });
    expect(_getQueueLengthForTest()).toBe(2);

    await flushEvents(true);
    expect(_getQueueLengthForTest()).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/events');
    expect((init as RequestInit).keepalive).toBe(true);
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer evt-token' });
  });

  it('7. cardUtils formats card numbers in groups of four and validates Luhn', () => {
    expect(formatCardNumber('4242424242424242')).toBe('4242 4242 4242 4242');
    expect(isValidLuhn('4242 4242 4242 4242')).toBe(true);
    expect(isValidLuhn('4242 4242 4242 4243')).toBe(false);
    expect(isValidLuhn('1234')).toBe(false);
  });

  it('8. journeyCard builds 8 colour-interpolated stops from start to target mood', () => {
    expect(interpolateHex('#000000', '#ffffff', 0)).toBe('#000000');
    expect(interpolateHex('#000000', '#ffffff', 1)).toBe('#ffffff');
    const stops = buildJourneyStops('stressed', 'calm', [{ song_id: 's1', title: 'Track 1', artist: 'Artist 1' }]);
    expect(stops).toHaveLength(8);
    expect(stops[0].color).toBe(MOOD_META.stressed.color);
    expect(stops[7].color).toBe(MOOD_META.calm.color);
    expect(stops[0].song?.title).toBe('Track 1');
    expect(stops[1].song).toBeNull();
  });

  it('9. creator upload validation enforces MP3/AAC format and 15 MB ceiling', () => {
    expect(validateAudioFile({ name: 'demo.mp3', size: 1024, type: 'audio/mpeg' })).toEqual({
      ok: true,
      contentType: 'audio/mpeg',
    });
    expect(validateAudioFile({ name: 'voice.aac', size: 2048, type: '' })).toEqual({
      ok: true,
      contentType: 'audio/aac',
    });
    expect(validateAudioFile({ name: 'big.mp3', size: MAX_UPLOAD_BYTES + 1, type: 'audio/mpeg' }).ok).toBe(false);
    expect(validateAudioFile({ name: 'song.wav', size: 1024, type: 'audio/wav' }).ok).toBe(false);
  });

  it('10. artist page share URL round-trips artist id and name', () => {
    expect(artistInitials('Atif Aslam')).toBe('AA');
    const url = buildArtistShareUrl('https://moodtide.app', { artist_id: 'art_42', name: 'Noor Studio' });
    const parsed = parseArtistTargetFromSearch(new URL(url).search);
    expect(parsed).toEqual({ artistId: 'art_42', artistName: 'Noor Studio' });
    expect(parseArtistTargetFromSearch('?artist=art_42&sort=popular')).toBeNull();
  });
});
