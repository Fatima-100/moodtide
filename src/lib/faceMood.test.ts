import { describe, expect, it } from 'vitest';
import {
  DEMO_BLENDSHAPE_SAMPLES,
  FACE_MOOD_DISCLAIMER,
  applyBaseline,
  averageMoodVectors,
  blendshapeListToMap,
  blendshapesToMoodVector,
  classifyMoodVector,
  computeBaseline,
  evaluateFaceFrames,
  isSustainedLowMood,
  simulateFaceMoodReading,
} from './faceMood';
import type { MoodType } from './mood';

describe('faceMood expression engine (FM07, FM08, FM14, FM21)', () => {
  it('classifies saved blendshape samples accurately for all 5 moods', () => {
    const moods: MoodType[] = ['happy', 'calm', 'sad', 'energetic', 'stressed'];
    for (const expected of moods) {
      const vec = blendshapesToMoodVector(DEMO_BLENDSHAPE_SAMPLES[expected]);
      const reading = classifyMoodVector(vec);
      expect(reading.mood).toBe(expected);
      expect(reading.confidence).toBeGreaterThanOrEqual(42);
      expect(reading.confidence).toBeLessThanOrEqual(98);
      expect(reading.energy).toBeGreaterThanOrEqual(5);
      expect(reading.energy).toBeLessThanOrEqual(100);
      expect(reading.alternatives).toHaveLength(3);
      expect(reading.alternatives).not.toContain(expected);
    }
  });

  it('ignores null / empty (no-face) frames when averaging over 3 seconds', () => {
    const happyVec = blendshapesToMoodVector(DEMO_BLENDSHAPE_SAMPLES.happy);
    const avg = averageMoodVectors([null, undefined, happyVec, null, happyVec, undefined]);
    expect(avg).not.toBeNull();
    expect(avg!.pleasantness).toBeCloseTo(happyVec.pleasantness, 5);
    expect(averageMoodVectors([null, undefined])).toBeNull();
  });

  it('calibrates against a 2-second serious resting baseline so resting face reads as calm (FM08)', () => {
    const seriousRestingFace = {
      browDownLeft: 0.48,
      browDownRight: 0.46,
      mouthFrownLeft: 0.35,
      mouthFrownRight: 0.34,
      mouthPressLeft: 0.32,
      mouthPressRight: 0.3,
    };
    const baseline = computeBaseline([seriousRestingFace, seriousRestingFace, null, seriousRestingFace]);
    expect(baseline).not.toBeNull();

    const calibrated = applyBaseline(blendshapesToMoodVector(seriousRestingFace), baseline);
    const reading = classifyMoodVector(calibrated);
    expect(reading.mood).toBe('calm');

    // A genuine smile relative to that serious baseline still registers as happy
    const smilingOverResting = {
      ...seriousRestingFace,
      mouthSmileLeft: 0.78,
      mouthSmileRight: 0.8,
      cheekSquintLeft: 0.55,
      cheekSquintRight: 0.55,
      browDownLeft: 0.08,
      browDownRight: 0.08,
      mouthFrownLeft: 0.02,
      mouthFrownRight: 0.02,
    };
    const smileReading = evaluateFaceFrames([smilingOverResting, smilingOverResting], baseline);
    expect(smileReading?.mood).toBe('happy');
  });

  it('converts MediaPipe category arrays cleanly and handles empty input', () => {
    expect(blendshapeListToMap([])).toBeNull();
    expect(blendshapeListToMap(undefined)).toBeNull();
    const map = blendshapeListToMap([
      { categoryName: 'mouthSmileLeft', score: 0.9 },
      { categoryName: 'mouthSmileRight', score: 1.5 }, // clamped to 1
    ]);
    expect(map).toEqual({ mouthSmileLeft: 0.9, mouthSmileRight: 1 });
  });

  it('flags sustained low mood only after 2 consecutive sad/stressed readings and uses non-diagnostic copy', () => {
    expect(isSustainedLowMood([])).toBe(false);
    expect(isSustainedLowMood(['sad'])).toBe(false);
    expect(isSustainedLowMood(['sad', 'calm'])).toBe(false);
    expect(isSustainedLowMood(['sad', 'stressed'])).toBe(true);
    expect(FACE_MOOD_DISCLAIMER.toLowerCase()).not.toMatch(/depress|anxiety|disorder|clinical/);
    expect(FACE_MOOD_DISCLAIMER.toLowerCase()).toContain('fun mode');
  });

  it('returns clearly labelled simulated readings in Demo mode (FM21)', () => {
    const sim = simulateFaceMoodReading('energetic');
    expect(sim.simulated).toBe(true);
    expect(sim.mood).toBe('energetic');
  });
});
