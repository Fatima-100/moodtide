// Client-side per-page URL routing helpers (U05).
import { ArtistTarget, parseArtistTargetFromSearch } from './creator';
import { parseInviteTokenFromPath } from './qrSvg';
import { parsePublicPlaylistSlug } from './publicLinks';

export const TAB_TO_PATH: Record<string, string> = {
  player: '/',
  browse: '/browse',
  clips: '/clips',
  playlists: '/playlists',
  discover: '/discover',
  journey: '/journey',
  diary: '/diary',
  islamic: '/islamic',
  history: '/history',
  profile: '/profile',
  conversation: '/mood-quiz',
  onboarding: '/onboarding',
  wellbeing: '/wellbeing',
  'support-chat': '/support-chat',
  directory: '/directory',
  programs: '/programs',
  safety: '/safety',
  privacy: '/privacy',
  ethics: '/ethics',
  friends: '/friends',
  inbox: '/inbox',
  rooms: '/rooms',
  class_room: '/class-room',
  creator: '/creator',
  pricing: '/pricing',
  account: '/account',
  breathing: '/breathing',
  admin: '/admin',
  admin_debug: '/admin/debug',
};

const PATH_TO_TAB: Record<string, string> = Object.fromEntries(
  Object.entries(TAB_TO_PATH).map(([tab, path]) => [path, tab])
);

export function pathForTab(tab: string): string {
  return TAB_TO_PATH[tab] || '/';
}

export interface ParsedLocation {
  tab: string;
  artist: ArtistTarget | null;
  inviteToken: string | null;
  publicSlug: string | null;
  resetToken: string | null;
  isResetRoute: boolean;
  classRoomCode: string | null;
}

export function tabFromLocation(pathname: string, search: string): ParsedLocation {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const artist = parseArtistTargetFromSearch(search);
  const inviteToken = parseInviteTokenFromPath(cleanPath);
  const publicSlug = parsePublicPlaylistSlug(cleanPath);
  const joinMatch = cleanPath.match(/^\/join\/([A-Za-z0-9]{4,12})$/);
  const classRoomCode = joinMatch ? joinMatch[1].toUpperCase() : null;
  const isResetRoute = cleanPath === '/reset-password';
  const resetToken = isResetRoute ? new URLSearchParams(search).get('token') : null;

  if (classRoomCode) {
    return { tab: 'class_room_join', artist: null, inviteToken: null, publicSlug: null, resetToken: null, isResetRoute: false, classRoomCode };
  }
  if (artist) {
    return { tab: 'artist', artist, inviteToken: null, publicSlug: null, resetToken: null, isResetRoute: false, classRoomCode: null };
  }
  if (inviteToken) {
    return { tab: 'friends', artist: null, inviteToken, publicSlug: null, resetToken: null, isResetRoute: false, classRoomCode: null };
  }
  if (publicSlug) {
    return { tab: 'public_playlist', artist: null, inviteToken: null, publicSlug, resetToken: null, isResetRoute: false, classRoomCode: null };
  }
  if (isResetRoute) {
    return { tab: 'player', artist: null, inviteToken: null, publicSlug: null, resetToken, isResetRoute: true, classRoomCode: null };
  }

  return {
    tab: PATH_TO_TAB[cleanPath] || 'player',
    artist: null,
    inviteToken: null,
    publicSlug: null,
    resetToken: null,
    isResetRoute: false,
    classRoomCode: null,
  };
}
