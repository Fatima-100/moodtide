/**
 * MoodTide - Mood-Aware Music Player & Adaptive Suggestion Engine
 */

import React, { Suspense, lazy, useState, useEffect } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Header } from './components/Header';
import { Footer } from './components/Footer';
import { PlayerBar } from './components/PlayerBar';
import { ToastContainer } from './components/Toast';
import { AuthModal } from './components/AuthModal';
import { FeedbackWidget } from './components/FeedbackWidget';
import { PlayerHome } from './pages/PlayerHome';
import { SafetyHelpPage } from './pages/SafetyHelpPage';
import { MOOD_COORDINATES } from './lib/mood';
import { ArtistTarget, parseArtistTargetFromSearch } from './lib/creator';
import { parseInviteTokenFromPath } from './lib/qrSvg';
import { parsePublicPlaylistSlug } from './lib/publicLinks';
import { I18nProvider } from './i18n';
import { ThemeProvider } from './lib/theme';
import { InstallPromptBanner } from './components/InstallPromptBanner';
import { HabitConsentBanner } from './components/HabitConsentBanner';
import { ErrorBoundary } from './components/ErrorBoundary';

const SqlModal = lazy(() => import('./components/SqlModal').then((m) => ({ default: m.SqlModal })));
const TourGuide = lazy(() => import('./components/TourGuide').then((m) => ({ default: m.TourGuide })));
const HowItWorks = lazy(() => import('./components/HowItWorks').then((m) => ({ default: m.HowItWorks })));
const UpgradeModal = lazy(() => import('./components/UpgradeModal').then((m) => ({ default: m.UpgradeModal })));
const MoodCheckinStartupModal = lazy(() =>
  import('./components/MoodCheckinStartupModal').then((m) => ({ default: m.MoodCheckinStartupModal }))
);

const PlaylistsPage = lazy(() => import('./pages/PlaylistsPage').then((m) => ({ default: m.PlaylistsPage })));
const MoodJourneyPage = lazy(() => import('./pages/MoodJourneyPage').then((m) => ({ default: m.MoodJourneyPage })));
const MoodDiaryPage = lazy(() => import('./pages/MoodDiaryPage').then((m) => ({ default: m.MoodDiaryPage })));
const IslamicPage = lazy(() => import('./pages/IslamicPage').then((m) => ({ default: m.IslamicPage })));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard').then((m) => ({ default: m.AdminDashboard })));
const AdminDebugPage = lazy(() => import('./pages/AdminDebugPage').then((m) => ({ default: m.AdminDebugPage })));
const PricingPage = lazy(() => import('./pages/PricingPage').then((m) => ({ default: m.PricingPage })));
const AccountPage = lazy(() => import('./pages/AccountPage').then((m) => ({ default: m.AccountPage })));
const OnboardingPage = lazy(() => import('./pages/OnboardingPage').then((m) => ({ default: m.OnboardingPage })));
const ClipsFeedPage = lazy(() => import('./pages/ClipsFeedPage').then((m) => ({ default: m.ClipsFeedPage })));
const BrowsePage = lazy(() => import('./pages/BrowsePage').then((m) => ({ default: m.BrowsePage })));
const UiShowcasePage = lazy(() => import('./pages/UiShowcasePage').then((m) => ({ default: m.UiShowcasePage })));
const CreatorPage = lazy(() => import('./pages/CreatorPage').then((m) => ({ default: m.CreatorPage })));
const ArtistPage = lazy(() => import('./pages/ArtistPage').then((m) => ({ default: m.ArtistPage })));
const BreathingBreakPage = lazy(() => import('./pages/BreathingBreakPage').then((m) => ({ default: m.BreathingBreakPage })));
const HistoryPage = lazy(() => import('./pages/HistoryPage').then((m) => ({ default: m.HistoryPage })));
const ProfileStatsPage = lazy(() => import('./pages/ProfileStatsPage').then((m) => ({ default: m.ProfileStatsPage })));
const MoodConversationPage = lazy(() => import('./pages/MoodConversationPage').then((m) => ({ default: m.MoodConversationPage })));
const WellbeingPage = lazy(() => import('./pages/WellbeingPage').then((m) => ({ default: m.WellbeingPage })));
const SupportChatPage = lazy(() => import('./pages/SupportChatPage').then((m) => ({ default: m.SupportChatPage })));
const DirectoryPage = lazy(() => import('./pages/DirectoryPage').then((m) => ({ default: m.DirectoryPage })));
const ProgramsPage = lazy(() => import('./pages/ProgramsPage').then((m) => ({ default: m.ProgramsPage })));
const PrivacyDashboardPage = lazy(() => import('./pages/PrivacyDashboardPage').then((m) => ({ default: m.PrivacyDashboardPage })));
const FriendsPage = lazy(() => import('./pages/FriendsPage').then((m) => ({ default: m.FriendsPage })));
const InboxPage = lazy(() => import('./pages/InboxPage').then((m) => ({ default: m.InboxPage })));
const PublicPlaylistPage = lazy(() => import('./pages/PublicPlaylistPage').then((m) => ({ default: m.PublicPlaylistPage })));
const DiscoverPlaylistsPage = lazy(() => import('./pages/DiscoverPlaylistsPage').then((m) => ({ default: m.DiscoverPlaylistsPage })));
const ListeningRoomPage = lazy(() => import('./pages/ListeningRoomPage').then((m) => ({ default: m.ListeningRoomPage })));
const PrivacyEthicsPage = lazy(() => import('./pages/PrivacyEthicsPage').then((m) => ({ default: m.PrivacyEthicsPage })));

const RouteFallback: React.FC = () => (
  <div className="max-w-7xl mx-auto px-6 py-12 space-y-4">
    <div className="h-8 w-48 rounded-xl bg-zinc-800/70 animate-pulse" />
    <div className="h-44 rounded-2xl bg-zinc-900/70 border border-zinc-800/80 animate-pulse" />
  </div>
);

const MainLayout: React.FC = () => {
  const { currentMood, currentUser, isLoading } = useApp();
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.mood = currentMood;
    }
  }, [currentMood]);
  const initialArtist = typeof window !== 'undefined' ? parseArtistTargetFromSearch(window.location.search) : null;
  const initialInviteToken = typeof window !== 'undefined' ? parseInviteTokenFromPath(window.location.pathname) : null;
  const initialPublicSlug = typeof window !== 'undefined' ? parsePublicPlaylistSlug(window.location.pathname) : null;
  const initialResetToken =
    typeof window !== 'undefined' && window.location.pathname === '/reset-password'
      ? new URLSearchParams(window.location.search).get('token')
      : null;
  const isResetRoute =
    typeof window !== 'undefined' && window.location.pathname === '/reset-password';
  const [inviteToken, setInviteToken] = useState<string | null>(initialInviteToken);
  const [publicSlug, setPublicSlug] = useState<string | null>(initialPublicSlug);
  const [resetLinkToken, setResetLinkToken] = useState<string | null>(initialResetToken);
  const [currentTab, setCurrentTab] = useState<string>(
    initialArtist
      ? 'artist'
      : initialInviteToken
        ? 'friends'
        : initialPublicSlug
          ? 'public_playlist'
          : 'player'
  );
  const [previousTab, setPreviousTab] = useState<string>('browse');
  const [selectedArtist, setSelectedArtist] = useState<ArtistTarget | null>(initialArtist);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(isResetRoute);
  const [startupQuizOpen, setStartupQuizOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    // Skip auto-popup when opening a deep link (shared playlist, friend invite, artist page, or reset link)
    if (initialArtist || initialInviteToken || initialPublicSlug || isResetRoute) return false;
    // Always show on every fresh start / page reload
    return true;
  });

  // Also show the mood quiz on every sign-in or new account registration
  useEffect(() => {
    const onSignedIn = () => setStartupQuizOpen(true);
    window.addEventListener('moodtide:signed-in', onSignedIn);
    return () => window.removeEventListener('moodtide:signed-in', onSignedIn);
  }, []);

  const closeStartupQuiz = () => {
    setStartupQuizOpen(false);
  };

  const openPublicPlaylist = (slug: string) => {
    setPublicSlug(slug);
    setPreviousTab(currentTab);
    setCurrentTab('public_playlist');
    if (typeof window !== 'undefined') {
      window.history.pushState(null, '', `/p/${encodeURIComponent(slug)}`);
    }
  };

  const handleTabChange = (tab: string) => {
    if (tab !== 'artist' && typeof window !== 'undefined') {
      const qs = new URLSearchParams(window.location.search);
      if (qs.get('page') === 'artist') {
        window.history.replaceState(null, '', window.location.pathname);
      }
      if (tab !== 'public_playlist' && parsePublicPlaylistSlug(window.location.pathname)) {
        window.history.replaceState(null, '', '/');
      }
    }
    if (currentTab !== 'artist') {
      setPreviousTab(currentTab);
    }
    setCurrentTab(tab);
  };

  useEffect(() => {
    const onOpenArtist = (ev: Event) => {
      const detail = (ev as CustomEvent<{ artistId?: string | null; artistName?: string | null }>).detail;
      if (!detail || (!detail.artistId && !detail.artistName)) return;
      setSelectedArtist({ artistId: detail.artistId || null, artistName: detail.artistName || null });
      setPreviousTab((prev) => (currentTab !== 'artist' ? currentTab : prev));
      setCurrentTab('artist');
      const qs = new URLSearchParams({ page: 'artist' });
      if (detail.artistId) qs.set('artist', detail.artistId);
      if (detail.artistName) qs.set('artistName', detail.artistName);
      window.history.replaceState(null, '', `${window.location.pathname}?${qs.toString()}`);
    };
    window.addEventListener('moodtide:open-artist', onOpenArtist);
    const onOpenSafety = () => setCurrentTab('safety');
    window.addEventListener('moodtide:open-safety', onOpenSafety);
    return () => {
      window.removeEventListener('moodtide:open-artist', onOpenArtist);
      window.removeEventListener('moodtide:open-safety', onOpenSafety);
    };
  }, [currentTab]);

  const moodConfig = MOOD_COORDINATES[currentMood] || MOOD_COORDINATES.calm;

  const isAdmin =
    currentUser?.role === 'admin' || currentUser?.role_id === 'rol_1';

  // If the user stops being an admin while on the admin tab, go back home
  useEffect(() => {
    if (currentTab === 'admin' && !isAdmin) {
      setCurrentTab('player');
    }
  }, [currentTab, isAdmin]);

  // Start each page at the top
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [currentTab]);

  return (
    <div className="min-h-screen lg-cosmic-bg text-zinc-100 flex flex-col font-sans relative selection:bg-sky-400/30 selection:text-sky-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-teal-400 focus:text-zinc-950 focus:font-semibold"
      >
        Skip to main content
      </a>
      {/* Dynamic Background Mood Glow */}
      <div
        className={`pointer-events-none fixed top-0 left-1/2 -translate-x-1/2 w-[1000px] h-[500px] rounded-full blur-[140px] opacity-25 bg-gradient-to-b ${moodConfig.bgGlow} transition-all duration-300 z-0`}
      />

      <Header
        currentTab={currentTab}
        onTabChange={handleTabChange}
        onOpenAuth={() => setAuthModalOpen(true)}
      />

      <main id="main-content" tabIndex={-1} className="flex-1 relative z-10 pb-40 sm:pb-28">
        <div role="status" aria-live="polite" className="sr-only">
          Viewing {currentTab}
        </div>
        <Suspense fallback={<RouteFallback />}>
          {currentTab === 'player' && <PlayerHome onNavigateTab={handleTabChange} />}
          {currentTab === 'clips' && <ClipsFeedPage />}
          {currentTab === 'onboarding' && <OnboardingPage onDone={() => setCurrentTab('player')} />}
          {currentTab === 'browse' && <BrowsePage />}
          {currentTab === 'playlists' && (
            <PlaylistsPage
              onOpenDiscover={() => handleTabChange('discover')}
              onOpenPublicSlug={openPublicPlaylist}
            />
          )}
          {currentTab === 'discover' && (
            <DiscoverPlaylistsPage onOpenPublicPlaylist={openPublicPlaylist} />
          )}
          {currentTab === 'public_playlist' && publicSlug && (
            <PublicPlaylistPage
              slug={publicSlug}
              onBack={() => handleTabChange('discover')}
              onOpenAuth={() => setAuthModalOpen(true)}
              onOpenPlaylists={() => handleTabChange('playlists')}
            />
          )}
          {currentTab === 'journey' && <MoodJourneyPage />}
          {currentTab === 'diary' && <MoodDiaryPage />}
          {currentTab === 'islamic' && <IslamicPage />}
          {currentTab === 'creator' && <CreatorPage onOpenAuth={() => setAuthModalOpen(true)} />}
          {currentTab === 'artist' && (
            <ArtistPage
              artistId={selectedArtist?.artistId}
              artistName={selectedArtist?.artistName}
              onBack={() => handleTabChange(previousTab || 'browse')}
            />
          )}
          {currentTab === 'pricing' && <PricingPage />}
          {currentTab === 'account' && (
            <AccountPage
              onGoPricing={() => setCurrentTab('pricing')}
              onGoPrivacy={() => handleTabChange('privacy')}
            />
          )}
          {currentTab === 'breathing' && (
            <BreathingBreakPage
              onBack={() => handleTabChange('player')}
              onOpenSafety={() => handleTabChange('safety')}
            />
          )}
          {currentTab === 'history' && <HistoryPage />}
          {currentTab === 'profile' && <ProfileStatsPage />}
          {currentTab === 'conversation' && (
            <MoodConversationPage
              onDone={() => handleTabChange('player')}
              onOpenSafety={() => handleTabChange('safety')}
            />
          )}
          {currentTab === 'safety' && <SafetyHelpPage onReturnHome={() => handleTabChange('player')} />}
          {currentTab === 'wellbeing' && <WellbeingPage onNavigateTab={handleTabChange} />}
          {currentTab === 'support-chat' && (
            <SupportChatPage
              onNavigateTab={handleTabChange}
              onBack={() => handleTabChange('wellbeing')}
            />
          )}
          {currentTab === 'directory' && (
            <DirectoryPage
              onBack={() => handleTabChange('wellbeing')}
              onOpenSafety={() => handleTabChange('safety')}
            />
          )}
          {currentTab === 'programs' && <ProgramsPage onNavigateTab={handleTabChange} />}
          {currentTab === 'privacy' && <PrivacyDashboardPage />}
          {currentTab === 'ethics' && (
            <PrivacyEthicsPage
              onOpenPrivacy={() => handleTabChange('privacy')}
              onOpenSafety={() => handleTabChange('safety')}
            />
          )}
          {currentTab === 'friends' && (
            <FriendsPage
              inviteToken={inviteToken}
              onClearInviteToken={() => setInviteToken(null)}
              onOpenAuth={() => setAuthModalOpen(true)}
              onNavigate={handleTabChange}
            />
          )}
          {currentTab === 'inbox' && (
            <InboxPage onOpenAuth={() => setAuthModalOpen(true)} onNavigate={handleTabChange} />
          )}
          {currentTab === 'rooms' && (
            <ListeningRoomPage onOpenAuth={() => setAuthModalOpen(true)} />
          )}
          {currentTab === 'admin' && isAdmin && <AdminDashboard />}
          {currentTab === 'admin_debug' && <AdminDebugPage />}
        </Suspense>
      </main>

      <Footer onNavigateTab={handleTabChange} />
      <PlayerBar />
      <FeedbackWidget page={currentTab} />
      <Suspense fallback={null}>
        <UpgradeModal onSeePremium={() => setCurrentTab('pricing')} />
        {isAdmin && <SqlModal />}
        <HowItWorks />
        <TourGuide onNavigateTab={setCurrentTab} />
      </Suspense>
      <HabitConsentBanner />

      <AuthModal
        isOpen={authModalOpen}
        initialView={resetLinkToken ? 'reset' : 'auth'}
        initialResetToken={resetLinkToken}
        onClose={() => {
          setAuthModalOpen(false);
          if (resetLinkToken) {
            setResetLinkToken(null);
            if (typeof window !== 'undefined' && window.location.pathname === '/reset-password') {
              window.history.replaceState(null, '', '/');
            }
          }
        }}
      />

      <ToastContainer />
      <InstallPromptBanner />
      <Suspense fallback={null}>
        <MoodCheckinStartupModal
          isOpen={startupQuizOpen && !isLoading && !authModalOpen}
          onClose={closeStartupQuiz}
          onOpenSafety={() => {
            closeStartupQuiz();
            handleTabChange('safety');
          }}
        />
      </Suspense>
    </div>
  );
};

export default function App() {
  if (typeof window !== 'undefined' && window.location.pathname === '/ui') {
    return (
      <Suspense fallback={<RouteFallback />}>
        <UiShowcasePage />
      </Suspense>
    );
  }
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <I18nProvider>
          <AppProvider>
            <MainLayout />
          </AppProvider>
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}