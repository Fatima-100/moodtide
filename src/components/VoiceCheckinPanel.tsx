import React, { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Send } from 'lucide-react';
import { voiceCheckinApi, type ConversationResult } from '../lib/api';
import { getSpeechRecognitionCtor, isSpeechRecognitionSupported } from '../lib/voiceCheckin';
import { useI18n } from '../i18n';
import { Button, GlassCard } from './ui';
import { COPY } from '../copy';
import { useApp } from '../context/AppContext';

interface VoiceCheckinPanelProps {
  onSafetyTriggered: () => void;
  onResult: (res: ConversationResult) => void;
}

export const VoiceCheckinPanel: React.FC<VoiceCheckinPanelProps> = ({
  onSafetyTriggered,
  onResult,
}) => {
  const { addToast } = useApp();
  const { language, t } = useI18n();
  const [supported] = useState(() => isSpeechRecognitionSupported());
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const recRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      try {
        recRef.current?.stop?.();
      } catch {
        // ignore cleanup error
      }
    };
  }, []);

  if (!supported) return null;

  const toggleListen = () => {
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = language === 'ur' ? 'ur-PK' : 'en-US';
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (event: any) => {
      const text = Array.from(event.results || [])
        .map((r: any) => r[0]?.transcript || '')
        .join(' ')
        .trim();
      if (text) setTranscript(text);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = transcript.trim();
    if (clean.length < 2 || submitting) return;
    setSubmitting(true);
    try {
      const res = await voiceCheckinApi.submit(clean);
      if (res.safety_triggered) {
        onSafetyTriggered();
        return;
      }
      if (res.proposed_mood) {
        onResult({
          mood: res.proposed_mood,
          confidence: res.confidence ?? 0.72,
          reasons: res.reasons ?? [],
          ai_assisted: Boolean(res.ai_assisted),
          vector: res.vector,
        });
      }
    } catch {
      addToast({ type: 'error', title: 'Voice check-in failed', message: COPY.errors.friendlySave });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <GlassCard className="p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-white">{t('voice.title')}</h2>
          <p className="text-[11px] text-zinc-400">
            Transcribed on your device — zero audio ever leaves your browser.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant={listening ? 'danger' : 'secondary'}
          onClick={toggleListen}
        >
          {listening ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-teal-400" />}
          <span>{listening ? t('voice.stopMic') : t('voice.tapMic')}</span>
        </Button>
      </div>

      {listening && (
        <div className="flex items-center gap-1.5 py-1" aria-label={t('voice.listening')}>
          {[12, 22, 16, 26, 14, 20].map((h, i) => (
            <span
              key={i}
              className="w-1.5 rounded-full bg-teal-400 animate-pulse"
              style={{ height: `${h}px`, animationDelay: `${i * 90}ms` }}
            />
          ))}
          <span className="text-xs text-teal-300 ms-2">{t('voice.listening')}</span>
        </div>
      )}

      <form onSubmit={handleAnalyze} className="flex flex-col sm:flex-row gap-2">
        <input
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          maxLength={300}
          placeholder="Transcript appears here — edit freely before checking..."
          aria-label="Voice mood transcript"
          className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-100 outline-none focus:border-teal-400"
        />
        <Button type="submit" size="sm" disabled={transcript.trim().length < 2 || submitting}>
          <Send className="w-3.5 h-3.5" />
          <span>{submitting ? 'Checking…' : t('voice.checkMood')}</span>
        </Button>
      </form>
    </GlassCard>
  );
};
