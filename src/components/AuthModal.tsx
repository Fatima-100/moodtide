import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { Eye, EyeOff, Key, Lock, Mail, User, X } from 'lucide-react';
import { ApiError, authApi } from '../lib/api';
import { evaluatePasswordStrength, MAX_PASSWORD_BYTES, MIN_PASSWORD_LEN } from '../lib/passwordStrength';
import { useI18n } from '../i18n';
import { COPY } from '../copy';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialView?: ModalView;
  initialResetToken?: string | null;
}

export type AuthModalView = 'auth' | 'forgot' | 'reset';
type ModalView = AuthModalView;

const STRENGTH_BAR_COLORS = [
  'bg-zinc-700',
  'bg-rose-500',
  'bg-amber-400',
  'bg-sky-400',
  'bg-teal-400',
];

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  initialView = 'auth',
  initialResetToken = null,
}) => {
  const { login, register } = useApp();
  const { t } = useI18n();

  const [view, setView] = useState<ModalView>(initialView);
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [staySignedIn, setStaySignedIn] = useState(true);
  const [resetToken, setResetToken] = useState(initialResetToken || '');
  const [newPassword, setNewPassword] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [rateLimitSec, setRateLimitSec] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (initialResetToken) {
      setView('reset');
      setResetToken(initialResetToken);
    } else {
      setView(initialView);
    }
  }, [isOpen, initialView, initialResetToken]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (rateLimitSec <= 0) return;
    const timer = setInterval(() => {
      setRateLimitSec((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [rateLimitSec]);

  if (!isOpen) return null;

  const strength = evaluatePasswordStrength(password);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setNoticeMsg('');

    if (view === 'forgot') {
      if (!email.trim()) {
        setErrorMsg(t('auth.errEmailPass'));
        return;
      }
      setLoading(true);
      try {
        const res = await authApi.forgotPassword(email.trim());
        setNoticeMsg(res.message);
        setView('reset');
      } catch (err: any) {
        if (err instanceof ApiError && err.status === 429) {
          setRateLimitSec(60);
          setErrorMsg(COPY.errors.rateLimited);
        } else {
          setErrorMsg(err?.message || t('auth.errGeneric'));
        }
      } finally {
        setLoading(false);
      }
      return;
    }

    if (view === 'reset') {
      if (!resetToken.trim() || newPassword.length < MIN_PASSWORD_LEN) {
        setErrorMsg(`Enter your reset token and a new password (at least ${MIN_PASSWORD_LEN} characters).`);
        return;
      }
      setLoading(true);
      try {
        const res = await authApi.resetPassword(resetToken.trim(), newPassword);
        setNoticeMsg(res.message);
        setPassword('');
        setResetToken('');
        setNewPassword('');
        setIsSignUp(false);
        setView('auth');
      } catch (err: any) {
        setErrorMsg(err?.message || 'Reset failed.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (!email.trim() || !password.trim()) {
      setErrorMsg(t('auth.errEmailPass'));
      return;
    }
    if (isSignUp && !username.trim()) {
      setErrorMsg(t('auth.errUsername'));
      return;
    }

    setLoading(true);
    try {
      const ok = isSignUp
        ? await register(username.trim(), email.trim(), password, inviteCode.trim() || undefined)
        : await login(email.trim(), password, staySignedIn);
      if (ok) onClose();
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 429) {
        setRateLimitSec(60);
        setErrorMsg(COPY.errors.rateLimited);
      } else {
        setErrorMsg(err.message || t('auth.errGeneric'));
      }
    } finally {
      setLoading(false);
    }
  };

  const dialogTitle =
    view === 'forgot'
      ? 'Forgot password'
      : view === 'reset'
        ? 'Reset password'
        : isSignUp
          ? t('auth.signUpTitle')
          : t('auth.signInTitle');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={dialogTitle}
        className="relative w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl p-6 text-start"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          aria-label="Close dialog"
          className="absolute top-4 end-4 p-1.5 text-zinc-400 hover:text-white rounded-lg"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 text-teal-400 text-xs font-semibold uppercase tracking-wider">
          <Key className="w-4 h-4" />
          <span>{t('auth.badge')}</span>
        </div>

        <h3 className="text-xl font-bold text-white mt-2">{dialogTitle}</h3>

        {noticeMsg && (
          <div className="mt-4 p-3 rounded-lg bg-teal-950/70 border border-teal-500/40 text-teal-200 text-xs">
            {noticeMsg}
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 p-3 rounded-lg bg-red-950/80 border border-red-500/40 text-red-200 text-xs">
            {errorMsg}
            {rateLimitSec > 0 && (
              <span className="block font-mono mt-1">Try again in {rateLimitSec}s</span>
            )}
          </div>
        )}

        {view === 'forgot' ? (
          <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3">
            <p className="text-xs text-zinc-400">
              Enter your account email and we will send you a 15-minute reset link.
            </p>
            <div>
              <label className="text-xs font-medium text-zinc-300 block mb-1">{t('auth.email')}</label>
              <div className="relative">
                <Mail className="w-4 h-4 absolute start-3 top-2.5 text-zinc-500" />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-lg ps-9 pe-3 py-2 text-xs text-zinc-200 outline-none focus:border-teal-400"
                  placeholder={t('auth.emailPlaceholder')}
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={loading || rateLimitSec > 0}
              className="w-full mt-2 py-2.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-zinc-950 font-semibold text-xs disabled:opacity-50"
            >
              {loading ? t('auth.pleaseWait') : 'Send reset link'}
            </button>
            <div className="flex items-center justify-between text-xs pt-2">
              <button type="button" onClick={() => setView('reset')} className="text-teal-400 hover:underline">
                Already have a token?
              </button>
              <button type="button" onClick={() => setView('auth')} className="text-zinc-400 hover:text-zinc-200">
                Back to sign in
              </button>
            </div>
          </form>
        ) : view === 'reset' ? (
          <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3">
            <div>
              <label className="text-xs font-medium text-zinc-300 block mb-1">Reset token</label>
              <input
                type="text"
                value={resetToken}
                onChange={(e) => setResetToken(e.target.value)}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 outline-none focus:border-teal-400"
                placeholder="Paste reset token"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-zinc-300 block mb-1">New password</label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={MIN_PASSWORD_LEN}
                maxLength={MAX_PASSWORD_BYTES}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-200 outline-none focus:border-teal-400"
                placeholder={`At least ${MIN_PASSWORD_LEN} characters`}
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 py-2.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-zinc-950 font-semibold text-xs disabled:opacity-50"
            >
              {loading ? t('auth.pleaseWait') : 'Update password'}
            </button>
            <button
              type="button"
              onClick={() => setView('auth')}
              className="text-xs text-zinc-400 hover:text-zinc-200 text-center pt-1"
            >
              Back to sign in
            </button>
          </form>
        ) : (
          <>
            <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3">
              {isSignUp && (
                <div>
                  <label className="text-xs font-medium text-zinc-300 block mb-1">{t('auth.username')}</label>
                  <div className="relative">
                    <User className="w-4 h-4 absolute start-3 top-2.5 text-zinc-500" />
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full bg-zinc-900 border border-zinc-800 rounded-lg ps-9 pe-3 py-2 text-xs text-zinc-200 outline-none focus:border-teal-400"
                      placeholder={t('auth.usernamePlaceholder')}
                    />
                  </div>
                </div>
              )}

              {isSignUp && (
                <div>
                  <label htmlFor="auth-invite-code" className="text-xs font-medium text-zinc-300 block mb-1">
                    Invite code <span className="text-zinc-500">(optional unless beta invite is active)</span>
                  </label>
                  <input
                    id="auth-invite-code"
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value)}
                    aria-label="Invite code"
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 outline-none focus:border-teal-400"
                    placeholder="e.g. BETA-2026"
                  />
                </div>
              )}

              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1">{t('auth.email')}</label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute start-3 top-2.5 text-zinc-500" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg ps-9 pe-3 py-2 text-xs text-zinc-200 outline-none focus:border-teal-400"
                    placeholder={t('auth.emailPlaceholder')}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-zinc-300 block mb-1">{t('auth.password')}</label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute start-3 top-2.5 text-zinc-500" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-zinc-900 border border-zinc-800 rounded-lg ps-9 pe-9 py-2 text-xs text-zinc-200 outline-none focus:border-teal-400"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute end-2.5 top-2 text-zinc-400 hover:text-zinc-200"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {isSignUp && password.length > 0 && (
                  <div className="mt-1.5 space-y-1">
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((idx) => (
                        <span
                          key={idx}
                          className={`h-1 rounded-full ${
                            idx <= strength.score ? STRENGTH_BAR_COLORS[strength.score] : 'bg-zinc-800'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-zinc-400">Password strength: {strength.label}</p>
                  </div>
                )}
              </div>

              {!isSignUp && (
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={staySignedIn}
                      onChange={(e) => setStaySignedIn(e.target.checked)}
                      className="rounded border-zinc-700 bg-zinc-900 text-teal-400 focus:ring-teal-400"
                    />
                    <span>Stay signed in (7 days)</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setView('forgot');
                      setErrorMsg('');
                      setNoticeMsg('');
                    }}
                    className="text-teal-400 hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || rateLimitSec > 0}
                className="w-full mt-2 py-2.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-zinc-950 font-semibold text-xs disabled:opacity-50"
              >
                {loading ? t('auth.pleaseWait') : isSignUp ? t('auth.signUpBtn') : t('auth.signInBtn')}
              </button>
            </form>

            <div className="mt-4 pt-3 border-t border-zinc-800 text-center">
              <button
                onClick={() => {
                  setIsSignUp(!isSignUp);
                  setErrorMsg('');
                  setNoticeMsg('');
                }}
                className="text-xs text-zinc-400 hover:text-teal-400"
              >
                {isSignUp ? t('auth.haveAccount') : t('auth.noAccount')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
