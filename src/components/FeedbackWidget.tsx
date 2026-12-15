import React, { useState } from 'react';
import { MessageSquarePlus, Star } from 'lucide-react';
import { feedbackApi } from '../lib/api';
import { useApp } from '../context/AppContext';
import { Modal, Button } from './ui';

/** Floating tester feedback button + modal (task B20). */
export const FeedbackWidget: React.FC<{ page: string }> = ({ page }) => {
  const { isAuthenticated, currentSong, addToast } = useApp();
  const [open, setOpen] = useState(false);
  const [rating, setRating] = useState(5);
  const [text, setText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (!isAuthenticated) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await feedbackApi.create(page || 'home', rating, text);
      addToast({ type: 'success', title: 'Thanks for your feedback!', message: 'Your rating has been saved.' });
      setText('');
      setRating(5);
      setOpen(false);
    } catch (err: any) {
      addToast({ type: 'error', title: 'Could not send feedback', message: err.message });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Send feedback"
        className={`fixed ${currentSong ? 'bottom-36 lg:bottom-24' : 'bottom-20 lg:bottom-6'} right-4 z-30 flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900/95 px-3.5 py-2 text-xs font-medium text-zinc-200 shadow-lg backdrop-blur hover:border-teal-400 hover:text-teal-300 transition`}
      >
        <MessageSquarePlus className="w-4 h-4 text-teal-400" />
        <span>Feedback</span>
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Send Feedback">
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-zinc-300">How is this screen working for you?</span>
            <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Rating from 1 to 5">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={rating === n}
                  aria-label={`${n} stars`}
                  onClick={() => setRating(n)}
                  className="p-1 rounded-lg hover:bg-zinc-800"
                >
                  <Star className={`w-6 h-6 ${n <= rating ? 'fill-amber-400 text-amber-400' : 'text-zinc-600'}`} />
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="feedback-text" className="text-xs font-medium text-zinc-300">
              Notes (optional)
            </label>
            <textarea
              id="feedback-text"
              rows={3}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="What worked well or felt confusing?"
              className="w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none focus:ring-2 focus:ring-teal-400"
            />
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? 'Sending...' : 'Send feedback'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
};
