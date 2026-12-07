import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { useApp } from '../context/AppContext';
import {
  Waves, User as UserIcon, Shield, ChevronDown, ChevronLeft, ChevronRight, HelpCircle, LogOut, LogIn, Crown,
  Settings, Mic2, Menu, X, Sun, Moon, Wind, History, BarChart3, HeartHandshake, CalendarCheck, ShieldCheck,
  Users, Mail, Compass, Radio,
} from 'lucide-react';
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
  const [hoveredTab, setHoveredTab] = useState<string | null>(null);
  const [inboxUnread, setInboxUnread] = useState(0);
  const navScrollRef = useRef<HTMLDivElement | null>(null);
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

  // Auto-glide the active pill into view on tab change
  useEffect(() => {
    const container = navScrollRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(`[data-nav-id="${currentTab}"]`);
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [currentTab]);

  const slideNav = (dir: -1 | 1) => {
    navScrollRef.current?.scrollBy({ left: dir * 200, behavior: 'smooth' });
  };

  const isAdmin = currentUser?.role === 'admin' || currentUser?.role_id === 'rol_1';
  const isPremium = planInfo?.plan?.plan_id === 'plan_premium';

  const moodBadgeColors: Record<string, string> = {
    happy: 'text-amber-300 border-amber-400/35 bg-amber-500/15',
    calm: 'text-sky-300 border-sky-400/35 bg-sky-500/15',
    sad: 'text-indigo-300 border-indigo-400/35 bg-indigo-500/15',
    energetic: 'text-rose-300 border-rose-400/35 bg-rose-500/15',
    stressed: 'text-violet-300 border-violet-400/35 bg-violet-500/15',
  };

  const navLinks = [
    { id: 'player', label: simple ? t('nav.home') : t('nav.playerHome') },
    { id: 'conversation', label: 'Mood Quiz' },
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
    <header className="sticky top-0 z-40 w-full px-3 sm:px-5 pt-3 pb-2 pointer-events-none">
      <div className="pointer-events-auto max-w-[1400px] mx-auto lg-nav-bar rounded-full px-3 sm:px-4 py-2 flex items-center justify-between gap-2 sm:gap-3">
        {/* Brand */}
        <button
          onClick={() => onTabChange('player')}
          className="flex items-center gap-2.5 text-start shrink-0 ps-1 group"
        >
          <div className="w-9 h-9 rounded-full lg-icon-btn flex items-center justify-center shrink-0 group-hover:scale-105 transition">
            <Waves className="w-4 h-4 text-sky-300" />
          </div>
          <div className="flex flex-col">
            <span className="text-base sm:text-lg font-extrabold tracking-tight text-white leading-tight">MoodTide</span>
            <span className="text-[9px] uppercase tracking-wider text-slate-300/75 font-mono hidden sm:block">
              {simple ? t('brand.taglineSimple') : t('brand.taglineEngine')}
            </span>
          </div>
        </button>

        {/* Center: Liquidy Slidy Pill Track */}
        <div className="hidden lg:flex items-center gap-1 min-w-0 flex-1 max-w-2xl mx-2">
          <button
            type="button"
            onClick={() => slideNav(-1)}
            aria-label="Slide navigation left"
            className="w-7 h-7 rounded-full lg-icon-btn flex items-center justify-center text-slate-300 hover:text-white shrink-0"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <nav
            ref={navScrollRef}
            aria-label="Primary navigation"
            onMouseLeave={() => setHoveredTab(null)}
            className="lg-nav-track rounded-full p-1 flex items-center gap-0.5 overflow-x-auto no-scrollbar scroll-smooth min-w-0 flex-1"
          >
            {navLinks.map((link) => {
              const isActive = currentTab === link.id;
              const isHovered = hoveredTab === link.id && !isActive;
              return (
                <button
                  key={link.id}
                  data-nav-id={link.id}
                  type="button"
                  onClick={() => onTabChange(link.id)}
                  onMouseEnter={() => setHoveredTab(link.id)}
                  className={`relative px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isActive ? 'text-white' : 'text-slate-300/85 hover:text-white'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="liquid-nav-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.75 }}
                      className="absolute inset-0 rounded-full lg-nav-active-pill"
                    />
                  )}
                  {isHovered && (
                    <motion.span
                      layoutId="liquid-nav-hover"
                      transition={{ type: 'spring', stiffness: 450, damping: 35 }}
                      className="absolute inset-0 rounded-full bg-white/10"
                    />
                  )}
                  <span className="relative z-10">{link.label}</span>
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => slideNav(1)}
            aria-label="Slide navigation right"
            className="w-7 h-7 rounded-full lg-icon-btn flex items-center justify-center text-slate-300 hover:text-white shrink-0"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right Controls: Liquid Glass Circular Pills */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((o) => !o)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileNavOpen}
            className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full lg-icon-btn text-white"
          >
            {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          {isAuthenticated && planInfo && (
            <button
              type="button"
              onClick={() => onTabChange('pricing')}
              title="View plan and pricing"
              className={`hidden xl:flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition ${
                isPremium
                  ? 'border-amber-300/45 bg-amber-500/20 text-amber-200'
                  : 'lg-icon-btn text-slate-200'
              }`}
            >
              {isPremium && <Crown className="w-3 h-3" />}
              {planInfo.plan.name}
            </button>
          )}

          {isAuthenticated && (
            <div className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold font-mono ${moodBadgeColors[currentMood] || 'text-slate-200 border-white/15 bg-white/10'}`}>
              <span className="w-1.5 h-1.5 rounded-full bg-current" />
              {t(`mood.${currentMood}`)}
            </div>
          )}

          {/* Sliding Simple / Technical toggle */}
          <div className="hidden md:flex items-center rounded-full lg-nav-track p-0.5 text-[10px] font-semibold">
            <button
              type="button"
              onClick={() => setMode('simple')}
              className={`relative px-2.5 py-1 rounded-full transition ${simple ? 'text-slate-950 font-bold' : 'text-slate-300 hover:text-white'}`}
            >
              {simple && (
                <motion.span
                  layoutId="liquid-mode-pill"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-white shadow-sm"
                />
              )}
              <span className="relative z-10">{t('nav.simple')}</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('technical')}
              className={`relative px-2.5 py-1 rounded-full transition ${!simple ? 'text-slate-950 font-bold' : 'text-slate-300 hover:text-white'}`}
            >
              {!simple && (
                <motion.span
                  layoutId="liquid-mode-pill"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-white shadow-sm"
                />
              )}
              <span className="relative z-10">{t('nav.technical')}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Light mode' : 'Dark mode'}
            className="w-8 h-8 rounded-full lg-icon-btn flex items-center justify-center text-white shrink-0"
          >
            {isDark ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-sky-400" />}
          </button>

          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={t('lang.toggleAria')}
            className="h-8 px-2.5 rounded-full lg-icon-btn text-[11px] font-semibold text-white shrink-0"
          >
            {language === 'ur' ? 'EN' : 'اردو'}
          </button>

          <button
            type="button"
            onClick={openGuide}
            title={t('nav.howItWorks')}
            aria-label={t('nav.howItWorks')}
            className="w-8 h-8 rounded-full lg-icon-btn flex items-center justify-center text-sky-300 shrink-0"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          {/* Inbox unread badge button */}
          {isAuthenticated && (
            <button
              type="button"
              onClick={() => onTabChange('inbox')}
              aria-label="Sharing Inbox"
              title="Sharing Inbox"
              className={`relative w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition ${
                currentTab === 'inbox'
                  ? 'lg-nav-active-pill text-white'
                  : 'lg-icon-btn text-slate-200 hover:text-white'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              {inboxUnread > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-emerald-400 text-slate-950 text-[10px] font-bold flex items-center justify-center shadow">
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
                className="flex items-center gap-2 ps-1.5 pe-2.5 py-1 rounded-full lg-icon-btn text-xs font-semibold text-white"
              >
                <span className="w-6 h-6 rounded-full bg-white/15 border border-white/25 flex items-center justify-center">
                  {isAdmin ? <Shield className="w-3 h-3 text-amber-300" /> : <UserIcon className="w-3 h-3 text-sky-300" />}
                </span>
                <span className="max-w-[88px] truncate hidden sm:inline">{currentUser.username}</span>
                <ChevronDown className="w-3 h-3 text-slate-300" />
              </button>

              {userDropdownOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setUserDropdownOpen(false)} />
                  <div className="absolute end-0 mt-3 w-64 lg-shell rounded-3xl p-2 z-50 text-start">
                    <div className="px-3 py-2 border-b border-white/15 text-xs">
                      <p className="font-bold text-white">{currentUser.username}</p>
                      <p className="text-slate-300/80 text-[11px] truncate">{currentUser.email}</p>
                      {planInfo && (
                        <p className="text-[11px] text-sky-300 font-mono mt-1">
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
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-sky-200 hover:bg-white/10 rounded-xl mt-1 text-start"
                    >
                      <Waves className="w-3.5 h-3.5" /> {t('nav.tasteQuiz')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('creator');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <Mic2 className="w-3.5 h-3.5 text-sky-300" /> {t('nav.creator')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('breathing');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <Wind className="w-3.5 h-3.5 text-sky-300" /> Breathing Break
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('profile');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <BarChart3 className="w-3.5 h-3.5 text-sky-300" /> Your Music Profile
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('history');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <History className="w-3.5 h-3.5 text-sky-300" /> Listening History
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('inbox');
                      }}
                      className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <span className="flex items-center gap-2">
                        <Mail className="w-3.5 h-3.5 text-sky-300" /> Sharing Inbox
                      </span>
                      {inboxUnread > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-400 text-slate-950 text-[10px] font-bold">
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
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <Users className="w-3.5 h-3.5 text-sky-300" /> Friends &amp; Buddies
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('rooms');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <Radio className="w-3.5 h-3.5 text-sky-300" /> Listening Rooms
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('discover');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <Compass className="w-3.5 h-3.5 text-sky-300" /> Discover Playlists
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('privacy');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-sky-300" /> Privacy &amp; Data
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('account');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <Settings className="w-3.5 h-3.5 text-slate-300" /> {t('nav.account')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('programs');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <CalendarCheck className="w-3.5 h-3.5 text-sky-300" /> 7-Day Programs
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('wellbeing');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start"
                    >
                      <HeartHandshake className="w-3.5 h-3.5 text-sky-300" /> Wellbeing Check
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('safety');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-emerald-300 hover:bg-white/10 rounded-xl text-start"
                    >
                      <HeartHandshake className="w-3.5 h-3.5" /> I need help now
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setUserDropdownOpen(false);
                        onTabChange('pricing');
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-amber-300 hover:bg-white/10 rounded-xl text-start"
                    >
                      <Crown className="w-3.5 h-3.5" /> {isPremium ? t('nav.managePlan') : t('nav.upgradePremium')}
                    </button>
                    <button
                      onClick={async () => {
                        setUserDropdownOpen(false);
                        await logout();
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 text-xs text-rose-300 hover:bg-white/10 rounded-xl mt-1 border-t border-white/10 text-start"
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
              className="lg-pill-white flex items-center gap-1.5 px-4 py-1.5 min-h-[36px] text-xs font-bold rounded-full transition"
            >
              <LogIn className="w-3.5 h-3.5" /> {t('nav.signIn')}
            </button>
          )}
        </div>
      </div>

      {/* Mobile Liquid Glass Navigation Drawer (< lg breakpoints) */}
      {mobileNavOpen && (
        <nav
          aria-label="Mobile navigation"
          className="pointer-events-auto lg:hidden mt-2 max-w-[1400px] mx-auto lg-shell rounded-3xl px-4 py-3 space-y-3"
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
                className={`min-h-[42px] px-3 py-2 rounded-2xl text-xs font-semibold text-start transition ${
                  currentTab === link.id
                    ? 'lg-nav-active-pill text-white'
                    : 'lg-icon-btn text-slate-200'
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
            className="w-full lg-pill-green flex items-center justify-center gap-2 rounded-full px-3 py-2 text-xs font-bold"
          >
            <HeartHandshake className="w-3.5 h-3.5" /> I need help now
          </button>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/10 md:hidden">
            <div className="flex items-center rounded-full lg-nav-track p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setMode('simple')}
                className={`px-3 py-1.5 min-h-[34px] rounded-full ${simple ? 'bg-white text-slate-950 font-bold' : 'text-slate-300'}`}
              >
                {t('nav.simple')}
              </button>
              <button
                type="button"
                onClick={() => setMode('technical')}
                className={`px-3 py-1.5 min-h-[34px] rounded-full ${!simple ? 'bg-white text-slate-950 font-bold' : 'text-slate-300'}`}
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
