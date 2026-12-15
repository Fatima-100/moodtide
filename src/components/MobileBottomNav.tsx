import React from 'react';
import { Home, Compass, Search, ListMusic } from 'lucide-react';

interface MobileBottomNavProps {
  currentTab: string;
  searchFocused?: boolean;
  onSelectTab: (tab: string, opts?: { focusSearch?: boolean }) => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  currentTab,
  searchFocused = false,
  onSelectTab,
}) => {
  const items = [
    {
      id: 'home',
      label: 'Home',
      active: currentTab === 'player',
      icon: Home,
      onClick: () => onSelectTab('player'),
    },
    {
      id: 'browse',
      label: 'Browse',
      active: currentTab === 'browse' && !searchFocused,
      icon: Compass,
      onClick: () => onSelectTab('browse'),
    },
    {
      id: 'search',
      label: 'Search',
      active: currentTab === 'browse' && searchFocused,
      icon: Search,
      onClick: () => onSelectTab('browse', { focusSearch: true }),
    },
    {
      id: 'playlists',
      label: 'Playlists',
      active: currentTab === 'playlists',
      icon: ListMusic,
      onClick: () => onSelectTab('playlists'),
    },
  ];

  return (
    <nav
      aria-label="Mobile quick navigation"
      data-testid="mobile-bottom-nav"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-zinc-950/95 border-t border-zinc-800 backdrop-blur-xl safe-bottom"
    >
      <div className="grid grid-cols-4 h-full max-w-md mx-auto">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              aria-current={item.active ? 'page' : undefined}
              className={`min-h-[44px] h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition ${
                item.active ? 'text-teal-300' : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
