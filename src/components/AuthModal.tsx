import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { X, Lock, Mail, User, Key } from 'lucide-react';
import { useI18n } from '../i18n';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose }) => {
  const { login, register } = useApp();
  const { t } = useI18n();
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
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
        ? await register(username.trim(), email.trim(), password)
        : await login(email.trim(), password);
      if (ok) onClose();
    } catch (err: any) {
      setErrorMsg(err.message || t('auth.errGeneric'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isSignUp ? t('auth.signUpTitle') : t('auth.signInTitle')}
        className="relative w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-2xl shadow-2xl p-6 text-start"
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={onClose} aria-label="Close dialog" className="absolute top-4 end-4 p-1.5 text-zinc-400 hover:text-white rounded-lg">
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 text-teal-400 text-xs font-semibold uppercase tracking-wider">
          <Key className="w-4 h-4" />
          <span>{t('auth.badge')}</span>
        </div>

        <h3 className="text-xl font-bold text-white mt-2">
          {isSignUp ? t('auth.signUpTitle') : t('auth.signInTitle')}
        </h3>

        {errorMsg && (
          <div className="mt-4 p-3 rounded-lg bg-red-950/80 border border-red-500/40 text-red-200 text-xs">
            {errorMsg}
          </div>
        )}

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
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-zinc-900 border border-zinc-800 rounded-lg ps-9 pe-3 py-2 text-xs text-zinc-200 outline-none focus:border-teal-400"
                placeholder="••••••••"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full mt-2 py-2.5 rounded-lg bg-teal-500 hover:bg-teal-400 text-zinc-950 font-semibold text-xs disabled:opacity-50"
          >
            {loading ? t('auth.pleaseWait') : isSignUp ? t('auth.signUpBtn') : t('auth.signInBtn')}
          </button>
        </form>

        <div className="mt-4 pt-3 border-t border-zinc-800 text-center">
          <button
            onClick={() => { setIsSignUp(!isSignUp); setErrorMsg(''); }}
            className="text-xs text-zinc-400 hover:text-teal-400"
          >
            {isSignUp ? t('auth.haveAccount') : t('auth.noAccount')}
          </button>
        </div>
      </div>
    </div>
  );
};