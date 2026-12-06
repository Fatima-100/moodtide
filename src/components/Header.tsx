import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import { Waves, User as UserIcon, Shield, ChevronDown, HelpCircle, LogOut, LogIn, Crown, Settings, Mic2, Menu, X, Sun, Moon, Wind, History, BarChart3, HeartHandshake, CalendarCheck, ShieldCheck, Users, Mail, Compass, Radio } from 'lucide-react';
import { inboxApi } from '../lib/api';
import { useViewMode } from '../lib/viewMode';
import { formatLimitMeter } from '../lib/planLimits';
import { useI18n } from '../i18n';
import { useTheme } from '../lib/theme';

interface HeaderProps {
  currentTab: string;
  onTabChange: (tab: string) => void;
  onOpenAuth: () => void;
}

export const Header: React.FC<HeaderProps> = ({ currentTab, onTabChange, onOpenAuth }) => {
  const { currentUser, isAuthenticated, currentMood, planInfo, logout } = useApp();
  const [userDropdownOpen, setUserDropdownOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [inboxUnread, setInboxUnread] = useState(0);
  const { simple, setMode, openGuide } = useViewMode();
  const { language, toggleLanguage, t } = useI18n();
  const { isDark, toggleTheme } = useTheme();

  useEffect(() => {
    if (!isAuthenticated) {
      setInboxUnread(0);
      return;
    }
    let alive = true;
    inboxApi
      .list('all')
      .then((res) => {
        if (alive) setInboxUnread(Number(res.unread_count || 0));
      })
      .catch(() => {});

    const onUpdated = (ev: Event) => {
      const count = (ev as CustomEvent<{ unread_count?: number }>).detail?.unread_count;
      if (typeof count === 'number') setInboxUnread(count);
    };
    window.addEventListener('moodtide:inbox-updated', onUpdated);
    return () => {
      alive = false;
      window.removeEventListener('moodtide:inbox-updated', onUpdated);
    };
  }, [isAuthenticated, currentTab]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen]);

  const isAdmin = currentUser?.role === 'admin' || currentUser?.role_id === 'rol_1';
  const isPremium = planInfo?.plan?.plan_id === 'plan_premium';

  const moodBadgeColors: Record<string, string> = {
    happy: 'text-amber-400 border-amber-500/30 bg-amber-500/10',
    calm: 'text-teal-400 border-teal-500/30 bg-teal-500/10',
    sad: 'text-indigo-400 border-indigo-500/30 bg-indigo-500/10',
    energetic: 'text-rose-400 border-rose-500/30 bg-rose-500/10',
    stressed: 'text-violet-400 border-violet-500/30 bg-violet-500/10',
  };

  const navLinks = [
    { id: 'player', label: simple ? t('nav.home') : t('nav.playerHome') },
    { id: 'clips', label: t('nav.clips') },
    { id: 'browse', label: t('nav.browse') },
    { id: 'playlists', label: t('nav.playlists') },
    ...(isAuthenticated ? [{ id: 'history', label: 'History' }] : []),
    { id: 'journey', label: t('nav.journey') },
    { id: 'diary', label: t('nav.diary') },
    { id: 'islamic', label: t('nav.islamic') },
    { id: 'creator', label: t('nav.creator') },
    { id: 'pricing', label: t('nav.pricing') },
    ...(isAdmin ? [{ id: 'admin', label: t('nav.admin') }] : []),
  ];

  return (
    <header className="sticky top-0 z-40 w-full border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur-xl">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 py-3.5">
        {/* Brand */}
        <button onClick={() => onTabChange('player')} className="flex items-center gap-2.5 text-start">
          <div className="w-8 h-8 rounded-lg bg-zinc-900 border border-zinc-700/80 flex items-center justify-center shrink-0">
            <Waves className="w-4 h-4 text-teal-400" />
          </div>
          <div className="flex flex-col">
            <span className="text-lg font-bold text-white">MoodTide</span>
            <span className="text-[10px] uppercase text-zinc-400 -mt-1 font-mono">
              {simple ? t('brand.taglineSimple') : t('brand.taglineEngine')}
            </span>
          </div>
        </button>

        {/* Nav */}
        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-zinc-400">
          {navLinks.map((link) => (
            <button
              key={link.id}
              onClick={() => onTabChange(link.id)}
              className={`py-1 relative ${currentTab === link.id ? 'text-white font-semibold' : 'hover:text-zinc-200'}`}
            >
              {link.label}
              {currentTab === link.id && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-teal-400 to-amber-400 rounded-full" />
              )}
            </button>
          ))}
        </nav>

        {/* Right side */}
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setMobileNavOpen((o) => !o)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileNavOpen}
            className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-teal-400/50 transition"
          >
            {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
          {isAuthenticated && planInfo && (
            <button
              type="button"
              onClick={() => onTabChange('pricing')}
              title="View plan and pricing"
              className={`hidden md:flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition ${
                isPremium
                  ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-teal-400/50'
              }`}
            >
              {isPremium && <Crown className="w-3 h-3" />}
              {planInfo.plan.name}
            </button>
          )}
          {isAuthenticated && (
            <div className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-medium font-mono ${moodBadgeColors[currentMood] || 'text-zinc-300 border-zinc-800'}`}>
              <span className="w-1.5 h-1.5 rounded-full bg-current opacity-80" />
              {t(`mood.${currentMood}`)}
            </div>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Light mode' : 'Dark mode'}
            className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:border-teal-400/50 text-zinc-200 transition shrink-0"
          >
            {isDark ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-teal-400" />}
          </button>

          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={t('lang.toggleAria')}
            className="px-2.5 py-1 rounded-lg border border-zinc-800 bg-zinc-900 hover:border-teal-400/50 text-xs font-semibold text-zinc-200 transition shrink-0"
          >
            {language === 'ur' ? 'EN' : 'اردو'}
          </button>

          <div className="hidden sm:flex items-center rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-[11px] font-semibold">
            <button onClick={() => setMode('simple')} className={`px-2.5 py-1 rounded-md ${simple ? 'bg-teal-400 text-zinc-950' : 'text-zinc-400'}`}>{t('nav.simple')}</button>
            <button onClick={() => setMode('technical')} className={`px-2.5 py-1 rounded-md ${!simple ? 'bg-teal-400 text-zinc-950' : 'text-zinc-400'}`}>{t('nav.technical')}</button>
          </div>

          <button onClick={openGuide} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-zinc-800/90 border border-zinc-700">
            <HelpCircle className="w-3.5 h-3.5 text-teal-400" />
            <span className="hidden sm:inline">{t('nav.howItWorks')}</span>
          </button>

          {/* Inbox unread badge button */}
          {isAuthenticated && (
            <button
              type="button"
              onClick={() => onTabChange('inbox')}
              aria-label="Sharing Inbox"
              title="Sharing Inbox"
              className={`relative p-1.5 rounded-lg border transition shrink-0 ${
                currentTab === 'inbox'
                  ? 'border-teal-400/70 bg-teal-500/15 text-teal-300'
                  : 'border-zinc-800 bg-zinc-900 hover:border-teal-400/50 text-zinc-200'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              {inboxUnread > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-teal-400 text-zinc-950 text-[10px] font-bold flex items-center justify-center">
                  {inboxUnread > 9 ? '9+' : inboxUnread}
                </span>
              )}
            </button>
          )}

          {/* User menu */}
          {isAuthenticated && currentUser ? (
            <div className="relative">
              <button
                onClick={() => setUserDropdownOpen(!userDropdownOpen)}
                aria-label="Account menu"
                aria-expanded={userDropdownOpen}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-medium text-zinc-200"
              >
                {isAdmin ? <Shield className="w-3.5 h-3.5 text-amber-400" /> : <UserIcon className="w-3.5 h-3.5 text-teal-400" />}
                <span className="max-w-[100px] truncate">{currentUser.username}</span>
                <ChevronDown className="w-3 h-3 text-zinc-500" />
              </button>

              {userDropdownOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setUserDropdownOpen(false)} />
                  <div className="absolute end-0 mt-2 w-64 bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl p-2 z-50 text-start">
                    <div className="px-3 py-2 border-b border-zinc-800 text-xs">
                      <p className="font-semibold text-zinc-100">{currentUser.username}</p>
                      <p className="text-zinc-400 text-[11px] truncate">{currentUser.email}</p>
                      {planInfo && (
                        <p className="text-[11px] text-teal-400 font-mono mt-1">
                          {planInfo.plan.name} · {formatLimitMeter({ metric: 'skips', used: planInfo.usage.skips, limit: planInfo.limits.skips })}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('onboarding');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-teal-300 hover:bg-zinc-800 rounded-lg mt-1 text-start"
                    >
                      <Waves className="w-3.5 h-3.5" /> {t('nav.tasteQuiz')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('creator');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <Mic2 className="w-3.5 h-3.5 text-teal-400" /> {t('nav.creator')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('breathing');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <Wind className="w-3.5 h-3.5 text-teal-400" /> Breathing Break
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('profile');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-teal-400" /> Your Music Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('history');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <History className="w-3.5 h-3.5 text-teal-400" /> Listening History
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('inbox');
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <span className="flex items-center gap-2">
                        <Mail className="w-3.5 h-3.5 text-teal-400" /> Sharing Inbox
                      </span>
                      {inboxUnread > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-teal-500 text-zinc-950 text-[10px] font-bold">
                          {inboxUnread}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('friends');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <Users className="w-3.5 h-3.5 text-teal-400" /> Friends &amp; Buddies
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('rooms');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <Radio className="w-3.5 h-3.5 text-teal-400" /> Listening Rooms
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('discover');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <Compass className="w-3.5 h-3.5 text-teal-400" /> Discover Playlists
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('privacy');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-teal-400" /> Privacy &amp; Data
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('account');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <Settings className="w-3.5 h-3.5 text-zinc-400" /> {t('nav.account')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('programs');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <CalendarCheck className="w-3.5 h-3.5 text-teal-400" /> 7-Day Programs
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('wellbeing');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <HeartHandshake className="w-3.5 h-3.5 text-teal-400" /> Wellbeing Check
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('safety');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-emerald-300 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <HeartHandshake className="w-3.5 h-3.5" /> I need help now
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('pricing');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-amber-300 hover:bg-zinc-800 rounded-lg text-start"
                    >
                      <Crown className="w-3.5 h-3.5" /> {isPremium ? t('nav.managePlan') : t('nav.upgradePremium')}
                    </button>
                    <button
                      onClick={async () => {
                        setUserDropdownOpen(false);
                        await logout();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-red-300 hover:bg-zinc-800 rounded-lg mt-1 border-t border-zinc-800 text-start"
                    >
                      <LogOut className="w-3.5 h-3.5" /> {t('nav.signOut')}
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              className="flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-0 text-xs font-semibold rounded-lg bg-teal-500 text-zinc-950 hover:bg-teal-400"
            >
              <LogIn className="w-3.5 h-3.5" /> {t('nav.signIn')}
            </button>
          )}
        </div>
      </div>

      {/* Mobile navigation drawer (< lg breakpoints, 360px+ safe) */}
      {mobileNavOpen && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden border-t border-zinc-800/80 bg-zinc-950/95 px-4 py-3 space-y-3"
        >
          <div className="grid grid-cols-2 gap-2">
            {navLinks.map((link) => (
              <button
                key={link.id}
                type="button"
                onClick={() => {
                  onTabChange(link.id);
                  setMobileNavOpen(false);
                }}
                className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold text-start transition ${
                  currentTab === link.id
                    ? 'border-teal-400/60 bg-teal-500/15 text-white'
                    : 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-700'
                }`}
              >
                {link.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              onTabChange('safety');
              setMobileNavOpen(false);
            }}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-200"
          >
            <HeartHandshake className="w-3.5 h-3.5" /> I need help now
          </button>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/70 sm:hidden">
            <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setMode('simple')}
                className={`px-3 py-1.5 min-h-[36px] rounded-md ${simple ? 'bg-teal-400 text-zinc-950' : 'text-zinc-400'}`}
              >
                {t('nav.simple')}
              </button>
              <button
                type="button"
                onClick={() => setMode('technical')}
                className={`px-3 py-1.5 min-h-[36px] rounded-md ${!simple ? 'bg-teal-400 text-zinc-950' : 'text-zinc-400'}`}
              >
                {t('nav.technical')}
              </button>
            </div>
          </div>
        </nav>
      )}
    </header>
  );
};