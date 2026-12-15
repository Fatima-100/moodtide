// Session-scoped in-memory Browse state & scroll restoration store (U06).
import type { BrowseShelf, FeedItem } from './api';
import type { BrowseSelection } from '../components/BrowseCustomizeView';

export interface BrowseCacheSnapshot {
  key: string;
  searchQuery: string;
  searchResults: any[];
  recognizedSong: { title: string; artist: string } | null;
  autoImportedCount: number;
  selection: BrowseSelection;
  feedItems: FeedItem[];
  feedCursor: string | null;
  feedHasMore: boolean;
  shelves: BrowseShelf[];
  showEverything: boolean;
  scrollY: number;
  shownIds: string[];
}

let browseCache: BrowseCacheSnapshot | null = null;

export function getBrowseCache(): BrowseCacheSnapshot | null {
  return browseCache;
}

export function setBrowseCache(next: BrowseCacheSnapshot): void {
  browseCache = next;
}

export function updateBrowseScroll(scrollY: number): void {
  if (browseCache) {
    browseCache = { ...browseCache, scrollY };
  }
}

export function hasBrowseScrollCache(): boolean {
  return Boolean(browseCache && (browseCache.scrollY > 0 || browseCache.feedItems.length > 0));
}

export function clearBrowseCache(): void {
  browseCache = null;
}
