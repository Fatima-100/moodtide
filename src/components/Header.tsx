import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { useApp } from '../context/AppContext';
import {
  Waves, User as UserIcon, Shield, ChevronDown, HelpCircle, LogOut, LogIn, Crown,
  Settings, Mic2, Menu, X, Sun, Moon, Wind, History, BarChart3, HeartHandshake, CalendarCheck, ShieldCheck,
  Users, Mail, Compass, Radio, BookOpen, Route, Sparkles, Search,
} from 'lucide-react';
import { inboxApi } from '../lib/api';
import { setPendingHeaderSearch } from '../lib/browseCache';
import { useViewMode } from '../lib/viewMode';
import { useFeatureFlags } from '../hooks/useFeatureFlags';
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
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (!userDropdownOpen && !moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUserDropdownOpen(false);
        setMoreOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [userDropdownOpen, moreOpen]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [hoveredTab, setHoveredTab] = useState<string | null>(null);
  const [inboxUnread, setInboxUnread] = useState(0);
  const [headerQuery, setHeaderQuery] = useState('');
  const headerSearchTimerRef = useRef<number | null>(null);

  const dispatchHeaderSearch = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    setPendingHeaderSearch(clean);
    onTabChange('browse');
    window.dispatchEvent(new CustomEvent('moodtide:header-search', { detail: { query: clean } }));
  };

  const handleHeaderSearchInput = (val: string) => {
    setHeaderQuery(val);
    if (headerSearchTimerRef.current) window.clearTimeout(headerSearchTimerRef.current);
    const trimmed = val.trim();
    if (trimmed.length >= 2) {
      headerSearchTimerRef.current = window.setTimeout(() => {
        dispatchHeaderSearch(trimmed);
      }, 380);
    }
  };
  const { simple, openGuide } = useViewMode();
  const { flags: featureFlags } = useFeatureFlags();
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
    if (!mobileNavOpen && !moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileNavOpen(false);
        setMoreOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen, moreOpen]);

  const isAdmin = currentUser?.role === 'admin' || currentUser?.role_id === 'rol_1';
  const isPremium = planInfo?.plan?.plan_id === 'plan_premium';

  const moodBadgeColors: Record<string, string> = {
    happy: 'text-amber-300 border-amber-400/35 bg-amber-500/15',
    calm: 'text-sky-300 border-sky-400/35 bg-sky-500/15',
    sad: 'text-indigo-300 border-indigo-400/35 bg-indigo-500/15',
    energetic: 'text-rose-300 border-rose-400/35 bg-rose-500/15',
    stressed: 'text-violet-300 border-violet-400/35 bg-violet-500/15',
  };

  // U08: 5 primary desktop links always visible without arrows; secondary pages sit under "More"
  const primaryLinks = [
    { id: 'player', label: t('nav.home') },
    { id: 'browse', label: t('nav.browse') },
    { id: 'playlists', label: t('nav.playlists') },
    { id: 'conversation', label: 'Mood Quiz' },
    { id: 'islamic', label: t('nav.islamic') },
  ];

  const moreLinks = [
    ...(featureFlags.class_mood_room ? [{ id: 'class_room', label: 'Class Mood Room' }] : []),
    { id: 'clips', label: t('nav.clips') },
    ...(isAuthenticated ? [{ id: 'history', label: 'History' }] : []),
    { id: 'journey', label: t('nav.journey') },
    { id: 'diary', label: t('nav.diary') },
    { id: 'creator', label: t('nav.creator') },
    { id: 'pricing', label: t('nav.pricing') },
    ...(isAdmin ? [{ id: 'admin', label: t('nav.admin') }, { id: 'admin_debug', label: 'Debug' }] : []),
  ];

  const mobileLinks = [...primaryLinks, ...moreLinks];
  const isMoreActive = moreLinks.some((l) => l.id === currentTab);

  return (
    <header className="sticky top-0 z-50 w-full px-2 sm:px-5 pt-3 pb-2 pointer-events-none">
      <div className="pointer-events-auto max-w-[1400px] mx-auto lg-nav-bar rounded-full px-2.5 sm:px-4 py-2 flex items-center justify-between gap-1 sm:gap-3">
        {/* Brand */}
        <button
          onClick={() => onTabChange('player')}
          className="flex items-center gap-2 text-start shrink-0 ps-0.5 sm:ps-1 group min-w-0"
        >
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full lg-icon-btn flex items-center justify-center shrink-0 group-hover:scale-105 transition">
            <Waves className="w-4 h-4 text-sky-300" />
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-sm sm:text-lg font-extrabold tracking-tight text-white leading-tight">MoodTide</span>
            <span className="text-[9px] uppercase tracking-wider text-slate-300/75 font-mono hidden 2xl:block">
              {simple ? t('brand.taglineSimple') : t('brand.taglineEngine')}
            </span>
          </div>
        </button>

        {/* Center: Simplified Desktop Nav without scroll arrows (U08) */}
        <div className="hidden lg:flex items-center gap-1.5 shrink-0">
          <nav
            aria-label="Primary navigation"
            onMouseLeave={() => setHoveredTab(null)}
            className="lg-nav-track rounded-full p-1 flex items-center gap-0.5"
          >
            {primaryLinks.map((link) => {
              const isActive = currentTab === link.id;
              const isHovered = hoveredTab === link.id && !isActive;
              return (
                <button
                  key={link.id}
                  data-nav-id={link.id}
                  type="button"
                  onClick={() => onTabChange(link.id)}
                  onMouseEnter={() => setHoveredTab(link.id)}
                  className={`relative px-2.5 xl:px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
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

            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreOpen((o) => !o)}
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                data-testid="nav-more-btn"
                className={`relative flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  isMoreActive ? 'lg-nav-active-pill text-white' : 'text-slate-300/85 hover:text-white'
                }`}
              >
                <span>More</span>
                <ChevronDown className="w-3 h-3" />
              </button>

              {moreOpen && (
                <>
                  <div className="fixed inset-0 z-[55]" onClick={() => setMoreOpen(false)} />
                  <div
                    role="menu"
                    aria-label="More pages"
                    className="absolute start-0 mt-2 w-48 lg-dropdown rounded-2xl p-1.5 z-[65] text-start"
                  >
                    {moreLinks.map((link) => (
                      <button
                        key={link.id}
                        role="menuitem"
                        type="button"
                        onClick={() => {
                          setMoreOpen(false);
                          onTabChange(link.id);
                        }}
                        className={`w-full px-3 py-2 rounded-xl text-xs font-medium text-start transition ${
                          currentTab === link.id
                            ? 'bg-teal-500/20 text-teal-200 font-semibold'
                            : 'text-slate-100 hover:bg-white/10'
                        }`}
                      >
                        {link.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </nav>
        </div>

        {/* U11: Global header search (desktop / tablet) */}
        <form
          role="search"
          aria-label="Search MoodTide"
          onSubmit={(e) => {
            e.preventDefault();
            if (headerSearchTimerRef.current) window.clearTimeout(headerSearchTimerRef.current);
            dispatchHeaderSearch(headerQuery);
          }}
          className="hidden md:flex items-center relative w-32 xl:w-40 2xl:w-48 shrink-0"
        >
          <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 pointer-events-none" />
          <input
            type="search"
            value={headerQuery}
            onChange={(e) => handleHeaderSearchInput(e.target.value)}
            placeholder="Search mood, song…"
            aria-label="Search songs, artists, or moods from any page"
            data-testid="header-search-input"
            className="w-full h-8 rounded-full bg-white/10 border border-white/15 ps-8 pe-3 text-xs text-white placeholder:text-slate-300/75 focus:outline-none focus:border-teal-300 focus-visible:ring-2 focus-visible:ring-teal-400"
          />
        </form>

        {/* Right Controls: compact on 360px/390px phones (U10) */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileNavOpen((o) => !o)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileNavOpen}
            className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-full lg-icon-btn text-white"
          >
            {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>

          {isAuthenticated && planInfo?.plan && (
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

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Light mode' : 'Dark mode'}
            className="hidden sm:flex w-8 h-8 rounded-full lg-icon-btn items-center justify-center text-white shrink-0"
          >
            {isDark ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-sky-400" />}
          </button>

          <button
            type="button"
            onClick={toggleLanguage}
            aria-label={t('lang.toggleAria')}
            className="h-8 px-2 sm:px-2.5 rounded-full lg-icon-btn text-[11px] font-semibold text-white shrink-0"
          >
            {language === 'ur' ? 'EN' : 'اردو'}
          </button>

          <button
            type="button"
            onClick={openGuide}
            title={t('nav.howItWorks')}
            aria-label={t('nav.howItWorks')}
            className="hidden sm:flex w-8 h-8 rounded-full lg-icon-btn items-center justify-center text-sky-300 shrink-0"
          >
            <HelpCircle className="w-3.5 h-3.5" />
          </button>

          {/* Inbox unread badge button (desktop / tablet; moved to drawer on small phones) */}
          {isAuthenticated && (
            <button
              type="button"
              onClick={() => onTabChange('inbox')}
              aria-label="Sharing Inbox"
              title="Sharing Inbox"
              className={`hidden sm:flex relative w-8 h-8 rounded-full items-center justify-center shrink-0 transition ${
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
                  <div className="fixed inset-0 z-[60]" onClick={() => setUserDropdownOpen(false)} />
                  <div className="absolute end-0 mt-3 w-[min(92vw,340px)] sm:w-[440px] max-h-[min(80vh,calc(100vh-6rem))] overflow-y-auto lg-dropdown rounded-3xl p-3 z-[70] text-start">
                    <div className="flex items-center justify-between gap-2 px-2 pb-2.5 mb-2 border-b border-white/15 text-xs">
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">{currentUser.username}</p>
                        <p className="text-slate-300/80 text-[11px] truncate">{currentUser.email}</p>
                      </div>
                      {planInfo?.plan && (
                        <span className="text-[10px] text-sky-300 font-mono shrink-0 px-2 py-0.5 rounded-full bg-white/10 border border-white/15">
                          {planInfo.plan.name} · {formatLimitMeter({ metric: 'skips', used: planInfo.usage?.skips ?? 0, limit: planInfo.limits?.skips ?? null })}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      <div className="space-y-0.5">
                        <p className="px-2.5 pt-0.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">My music</p>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('onboarding'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-sky-200 hover:bg-white/10 rounded-xl text-start">
                          <Waves className="w-3.5 h-3.5 shrink-0" /> {t('nav.tasteQuiz')}
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('profile'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <BarChart3 className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Your Music Profile
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('history'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <History className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Listening History
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('journey'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <Route className="w-3.5 h-3.5 text-sky-300 shrink-0" /> {t('nav.journey')}
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('diary'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <BookOpen className="w-3.5 h-3.5 text-sky-300 shrink-0" /> {t('nav.diary')}
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('discover'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <Compass className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Discover Playlists
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('creator'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <Mic2 className="w-3.5 h-3.5 text-sky-300 shrink-0" /> {t('nav.creator')}
                        </button>

                        <p className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t border-white/10 mt-1">Social</p>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('inbox'); }} className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <span className="flex items-center gap-2"><Mail className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Sharing Inbox</span>
                          {inboxUnread > 0 && <span className="px-1.5 py-0.5 rounded-full bg-emerald-400 text-slate-950 text-[10px] font-bold">{inboxUnread}</span>}
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('friends'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <Users className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Friends &amp; Buddies
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('rooms'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <Radio className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Listening Rooms
                        </button>
                      </div>

                      <div className="space-y-0.5 sm:border-s sm:border-white/10 sm:ps-2">
                        <p className="px-2.5 pt-0.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Wellbeing</p>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('wellbeing'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <HeartHandshake className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Wellbeing Check
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('support-chat'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <Sparkles className="w-3.5 h-3.5 text-teal-300 shrink-0" /> Support Companion
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('breathing'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <Wind className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Breathing Break
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('programs'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <CalendarCheck className="w-3.5 h-3.5 text-sky-300 shrink-0" /> 7-Day Programs
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('safety'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-emerald-300 hover:bg-white/10 rounded-xl text-start">
                          <HeartHandshake className="w-3.5 h-3.5 shrink-0" /> I need help now
                        </button>

                        <p className="px-2.5 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 border-t border-white/10 mt-1">Account</p>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('privacy'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <ShieldCheck className="w-3.5 h-3.5 text-sky-300 shrink-0" /> Privacy &amp; Data
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('account'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-slate-100 hover:bg-white/10 rounded-xl text-start">
                          <Settings className="w-3.5 h-3.5 text-slate-300 shrink-0" /> {t('nav.account')}
                        </button>
                        <button type="button" onClick={() => { setUserDropdownOpen(false); onTabChange('pricing'); }} className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-amber-300 hover:bg-white/10 rounded-xl text-start">
                          <Crown className="w-3.5 h-3.5 shrink-0" /> {isPremium ? t('nav.managePlan') : t('nav.upgradePremium')}
                        </button>
                        <button
                          onClick={async () => {
                            setUserDropdownOpen(false);
                            await logout();
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-white/10 rounded-xl mt-1 border-t border-white/10 pt-2 text-start"
                        >
                          <LogOut className="w-3.5 h-3.5 shrink-0" /> {t('nav.signOut')}
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              className="lg-pill-white flex items-center gap-1.5 px-3 sm:px-4 py-1.5 min-h-[36px] text-xs font-bold rounded-full transition shrink-0"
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
          className="pointer-events-auto lg:hidden mt-2 max-w-[1400px] mx-auto lg-dropdown rounded-3xl px-4 py-3 space-y-3"
        >
          <div className="grid grid-cols-2 gap-2">
            {mobileLinks.map((link) => (
              <button
                key={link.id}
                type="button"
                onClick={() => {
                  onTabChange(link.id);
                  setMobileNavOpen(false);
                }}
                className={`min-h-[44px] px-3 py-2 rounded-2xl text-xs font-semibold text-start transition ${
                  currentTab === link.id
                    ? 'lg-nav-active-pill text-white'
                    : 'lg-icon-btn text-slate-200'
                }`}
              >
                {link.label}
              </button>
            ))}
            {isAuthenticated && (
              <button
                type="button"
                onClick={() => {
                  onTabChange('inbox');
                  setMobileNavOpen(false);
                }}
                className="min-h-[44px] px-3 py-2 rounded-2xl text-xs font-semibold text-start lg-icon-btn text-slate-200 flex items-center justify-between"
              >
                <span>Sharing Inbox</span>
                {inboxUnread > 0 && <span className="px-1.5 py-0.5 rounded-full bg-emerald-400 text-slate-950 text-[10px] font-bold">{inboxUnread}</span>}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                toggleTheme();
                setMobileNavOpen(false);
              }}
              className="min-h-[44px] px-3 py-2 rounded-2xl text-xs font-semibold text-start lg-icon-btn text-slate-200 flex items-center gap-2"
            >
              {isDark ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-sky-400" />}
              <span>{isDark ? 'Light mode' : 'Dark mode'}</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              onTabChange('safety');
              setMobileNavOpen(false);
            }}
            className="w-full min-h-[44px] lg-pill-green flex items-center justify-center gap-2 rounded-full px-3 py-2 text-xs font-bold"
          >
            <HeartHandshake className="w-3.5 h-3.5" /> I need help now
          </button>
        </nav>
      )}
    </header>
  );
};
