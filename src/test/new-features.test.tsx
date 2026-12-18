import React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { CentralAiCard } from '../components/CentralAiCard';
import { FaceMoodPanel } from '../components/FaceMoodPanel';
import { FeedbackWidget } from '../components/FeedbackWidget';
import { ApiError, centralAiApi } from '../lib/api';

const mockAddToast = vi.fn();
const mockPlaySong = vi.fn();
const mockPauseSong = vi.fn();
const mockResumeSong = vi.fn();
const mockSetListeningGoal = vi.fn();

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    isAuthenticated: true,
    currentSong: null,
    isPlaying: false,
    playSong: mockPlaySong,
    pauseSong: mockPauseSong,
    resumeSong: mockResumeSong,
    setListeningGoal: mockSetListeningGoal,
    addToast: mockAddToast,
  }),
}));

describe('N06: CentralAiCard & /api/ai error/limit handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('loads brief headline and recommendations', async () => {
    vi.spyOn(centralAiApi, 'brief').mockResolvedValueOnce({
      learning_enabled: true,
      model_version: 'v1',
      brief: {
        headline: 'Calm acoustic evenings suit you',
        analysis: 'You replay soft Urdu acoustics after 8pm.',
        community_insight: 'Similar listeners also enjoy Coke Studio.',
        recommended_goal: 'settle',
        action_label: 'Settle in',
        ai_assisted: true,
      },
      recommendations: [],
    });

    render(<CentralAiCard />);
    expect(await screen.findByText('Calm acoustic evenings suit you')).toBeInTheDocument();
  });

  it('shows paused state when learning_enabled is false', async () => {
    vi.spyOn(centralAiApi, 'brief').mockResolvedValueOnce({
      learning_enabled: false,
      paused_reason: 'history_paused',
      model_version: 'v1',
      brief: null,
      recommendations: [],
    });

    render(<CentralAiCard />);
    expect(await screen.findByText('Central AI Learning is Paused')).toBeInTheDocument();
    expect(screen.getByText(/Listening history is paused/i)).toBeInTheDocument();
  });

  it('handles 402 LIMIT_REACHED on ask with a clear daily-limit toast', async () => {
    vi.spyOn(centralAiApi, 'brief').mockResolvedValueOnce({
      learning_enabled: true,
      model_version: 'v1',
      brief: {
        headline: 'Ready to listen',
        analysis: 'Short analysis',
        community_insight: 'Short insight',
        recommended_goal: 'match',
        action_label: 'Match',
        ai_assisted: false,
      },
      recommendations: [],
    });
    vi.spyOn(centralAiApi, 'ask').mockRejectedValueOnce(
      new ApiError('Free plan AI limit reached for today', 402, 'LIMIT_REACHED'),
    );

    render(<CentralAiCard />);
    await screen.findByText('Ready to listen');
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'play rainy evening ghazals' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(mockAddToast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          title: 'Daily AI limit reached',
          message: 'Free plan AI limit reached for today',
        }),
      );
    });
  });

  it('pauses music and routes to safety when ask returns safety_triggered', async () => {
    const onNavigate = vi.fn();
    vi.spyOn(centralAiApi, 'brief').mockResolvedValueOnce({
      learning_enabled: true,
      model_version: 'v1',
      brief: {
        headline: 'Ready',
        analysis: 'A',
        community_insight: 'B',
        recommended_goal: 'match',
        action_label: 'Go',
        ai_assisted: false,
      },
      recommendations: [],
    });
    vi.spyOn(centralAiApi, 'ask').mockResolvedValueOnce({
      safety_triggered: true,
      route: 'URGENT_SUPPORT',
    });

    render(<CentralAiCard onNavigateTab={onNavigate} />);
    await screen.findByText('Ready');
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'urgent help test' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(mockPauseSong).toHaveBeenCalled();
      expect(onNavigate).toHaveBeenCalledWith('safety');
    });
  });
});

describe('FM17: FaceMoodPanel component with fake camera & demo mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  });

  it('shows consent notice with non-diagnostic label and supports Urdu toggle', () => {
    render(<FaceMoodPanel open onClose={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByTestId('face-mood-consent')).toBeInTheDocument();
    expect(screen.getByText(/Fun mode, expressions only/i)).toBeInTheDocument();
    expect(screen.getByText(/No pictures or video are ever saved or sent/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'اردو' }));
    expect(screen.getByText(/کوئی تصویر یا ویڈیو محفوظ/i)).toBeInTheDocument();
  });

  it('shows plain denied error when fake camera rejects with NotAllowedError', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: vi.fn().mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' })),
      },
      configurable: true,
    });

    render(<FaceMoodPanel open noticeAccepted onClose={vi.fn()} onConfirm={vi.fn()} />);
    fireEvent.click(screen.getByTestId('face-mood-allow-btn'));

    expect(await screen.findByTestId('face-mood-error')).toBeInTheDocument();
    expect(await screen.findByText(/Camera permission was denied/i)).toBeInTheDocument();
  });

  it('lets user override the detected mood in Demo mode and confirms only mood + energy', async () => {
    const onConfirm = vi.fn();
    render(<FaceMoodPanel open noticeAccepted onClose={vi.fn()} onConfirm={onConfirm} />);

    fireEvent.click(screen.getByTestId('face-mood-demo-btn'));
    expect(await screen.findByTestId('face-mood-result')).toBeInTheDocument();
    expect(screen.getByTestId('face-mood-simulated-badge')).toBeInTheDocument();
    expect(screen.getByText(/Chosen from your expression, on this device/i)).toBeInTheDocument();

    // Pick the first alternative mood override button
    const overrideBtn = screen.getByTestId('face-mood-override-calm');
    fireEvent.click(overrideBtn);
    fireEvent.click(screen.getByTestId('face-mood-confirm-btn'));

    await waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
      expect(onConfirm.mock.calls[0][0]).toBe('calm');
      expect(typeof onConfirm.mock.calls[0][1]).toBe('number');
    });
  });

  it('blocks under-18 accounts in checkin mode (FM03)', () => {
    render(<FaceMoodPanel open under18 onClose={vi.fn()} onConfirm={vi.fn()} />);
    expect(screen.getByText(/off for under-18 accounts/i)).toBeInTheDocument();
    expect(screen.queryByTestId('face-mood-allow-btn')).not.toBeInTheDocument();
  });
});

describe('N04: FeedbackWidget inline footer trigger', () => {
  it('renders inline without fixed positioning so it never overlaps content', () => {
    render(<FeedbackWidget page="player" inline />);
    const btn = screen.getByTestId('feedback-trigger');
    expect(btn.className).not.toContain('fixed');
    expect(btn.className).toContain('inline-flex');
  });
});
