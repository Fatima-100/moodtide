import React, { useEffect, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  playlistsApi,
  catalogApi,
  profileApi,
  publicPlaylistsApi,
  socialApi,
  FriendItem,
  ApiError,
} from '../lib/api';
import { buildPublicPlaylistUrl } from '../lib/publicLinks';
import { ShareWithFriendModal } from '../components/ShareWithFriendModal';
import {
  ListMusic, Play, Trash2, X, ChevronDown, ChevronUp, Plus, Search,
  Globe, Lock, Users, Copy, Send, Compass, UserPlus, ExternalLink, Music,
} from 'lucide-react';

interface PlaylistsPageProps {
  onOpenDiscover?: () => void;
  onOpenPublicSlug?: (slug: string) => void;
}

export const PlaylistsPage: React.FC<PlaylistsPageProps> = ({
  onOpenDiscover,
  onOpenPublicSlug,
}) => {
  const { isAuthenticated, addToast, playSong } = useApp();
  const [playlists, setPlaylists] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [songsById, setSongsById] = useState<Record<string, any[]>>({});
  // "add songs" search inside the open playlist
  const [findQ, setFindQ] = useState('');
  const [found, setFound] = useState<any[]>([]);
  // B88 / B90: under-18 visibility guard, share modal & collaborators
  const [isUnder18, setIsUnder18] = useState(false);
  const [friends, setFriends] = useState<FriendItem[]>([]);
  const [collaboratorsById, setCollaboratorsById] = useState<Record<string, FriendItem[]>>({});
  const [visibilityBusyId, setVisibilityBusyId] = useState<string | null>(null);
  const [sharePlaylist, setSharePlaylist] = useState<{ id: string; title: string } | null>(null);

  const load = async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    try {
      setPlaylists((await playlistsApi.list()) || []);
    } catch (e: any) {
      setError(`Could not load playlists: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) return;
    profileApi
      .get()
      .then((prof) => setIsUnder18(prof?.age_band === 'under_18'))
      .catch(() => {});
    socialApi
      .listFriends()
      .then((res) => setFriends(res.friends || []))
      .catch(() => {});
  }, [isAuthenticated]);

  // search the catalog while a playlist is open
  useEffect(() => {
    if (!openId || findQ.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(async () => {
      try { setFound(await catalogApi.songs({ q: findQ.trim(), limit: 8 })); } catch { setFound([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [findQ, openId]);

  const create = async () => {
    const n = name.trim();
    if (!n || creating) return;
    setCreating(true);
    setError('');
    try {
      const { playlist_id } = await playlistsApi.create(n, description.trim() || undefined);
      setName('');
      setDescription('');
      addToast({ type: 'success', title: 'Playlist created', message: n });
      await load();
      setOpenId(playlist_id); // open it right away so songs can be added
      setSongsById((prev) => ({ ...prev, [playlist_id]: [] }));
    } catch (e: any) {
      setError(`Could not create the playlist: ${e.message}`);
    } finally {
      setCreating(false);
    }
  };

  const loadSongs = async (id: string) => {
    try {
      const pl = await playlistsApi.get(id);
      setSongsById((prev) => ({ ...prev, [id]: pl.songs || [] }));
    } catch (e: any) {
      setError(`Could not open the playlist: ${e.message}`);
    }
  };

  const toggle = async (id: string) => {
    setFindQ('');
    setFound([]);
    if (openId === id) return setOpenId(null);
    setOpenId(id);
    await loadSongs(id);
  };

  const addSong = async (playlistId: string, song: any) => {
    setError('');
    try {
      await playlistsApi.addSong(playlistId, song.song_id);
      await Promise.all([loadSongs(playlistId), load()]);
    } catch (e: any) {
      setError(`Could not add "${song.title}": ${e.message}`);
    }
  };

  const removeSong = async (playlistId: string, songId: string) => {
    try {
      await playlistsApi.removeSong(playlistId, songId);
      await Promise.all([loadSongs(playlistId), load()]);
    } catch (e: any) {
      setError(`Could not remove the song: ${e.message}`);
    }
  };

  const removePlaylist = async (id: string) => {
    if (!window.confirm('Delete this playlist?')) return;
    try {
      await playlistsApi.remove(id);
      if (openId === id) setOpenId(null);
      await load();
    } catch (e: any) {
      setError(`Could not delete the playlist: ${e.message}`);
    }
  };

  const changeVisibility = async (playlistId: string, visibility: 'private' | 'friends' | 'public') => {
    setVisibilityBusyId(playlistId);
    setError('');
    try {
      const res = await publicPlaylistsApi.setVisibility(playlistId, visibility);
      setPlaylists((prev) =>
        prev.map((item) =>
          item.playlist_id === playlistId
            ? { ...item, visibility: res.visibility, slug: res.slug ?? item.slug }
            : item
        )
      );
      addToast({
        type: 'success',
        title: 'Visibility updated',
        message: `Playlist is now ${res.visibility}.`,
      });
    } catch (e: any) {
      if (!(e instanceof ApiError && e.status === 402)) {
        setError(`Could not update visibility: ${e.message}`);
      }
    } finally {
      setVisibilityBusyId(null);
    }
  };

  const copyPublicLink = async (slug: string) => {
    const url = buildPublicPlaylistUrl(slug);
    try {
      await navigator.clipboard.writeText(url);
      addToast({ type: 'success', title: 'Link copied', message: url });
    } catch {
      addToast({ type: 'info', title: 'Public link', message: url });
    }
  };

  const inviteCollaborator = async (playlistId: string, friend: FriendItem) => {
    try {
      await publicPlaylistsApi.addCollaborator(playlistId, friend.user_id);
      setCollaboratorsById((prev) => {
        const list = prev[playlistId] || [];
        if (list.some((c) => c.user_id === friend.user_id)) return prev;
        return { ...prev, [playlistId]: [...list, friend] };
      });
      addToast({
        type: 'success',
        title: 'Collaborator invited',
        message: `${friend.display_name} can now add songs to this playlist.`,
      });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not invite', message: e.message });
    }
  };

  const removeCollaborator = async (playlistId: string, userId: string) => {
    try {
      await publicPlaylistsApi.removeCollaborator(playlistId, userId);
      setCollaboratorsById((prev) => ({
        ...prev,
        [playlistId]: (prev[playlistId] || []).filter((c) => c.user_id !== userId),
      }));
      addToast({ type: 'info', title: 'Collaborator removed', message: 'Editor access revoked.' });
    } catch (e: any) {
      addToast({ type: 'error', title: 'Could not remove collaborator', message: e.message });
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-7xl mx-auto px-6 py-20 text-center">
        <h2 className="text-2xl font-bold text-white">Sign in to see playlists</h2>
      </div>
    );
  }

  const input = 'bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-sm text-zinc-200 outline-none focus:border-teal-400';

  return (
    <div className="max-w-7xl mx-auto px-6 py-6 space-y-6 pb-28">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ListMusic className="w-5 h-5 text-teal-400" />
          <h1 className="text-2xl font-bold text-white">Your Playlists</h1>
        </div>
        {onOpenDiscover && (
          <button
            type="button"
            onClick={onOpenDiscover}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-zinc-800 bg-zinc-900 hover:border-teal-400/50 text-xs font-semibold text-teal-300"
          >
            <Compass className="w-4 h-4" />
            Community Discover
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} placeholder="Playlist name" maxLength={100} className={`${input} sm:w-64`} />
        <input value={description} onChange={(e) => setDescription(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && create()} placeholder="Description (optional)" maxLength={200} className={`${input} flex-1`} />
        <button onClick={create} disabled={creating || !name.trim()} className="px-4 py-2 rounded-lg bg-teal-500 text-zinc-950 text-sm font-semibold hover:bg-teal-400 disabled:opacity-60">
          {creating ? 'Creating…' : 'Create playlist'}
        </button>
      </div>

      {error && <p className="text-sm text-red-300 break-words">{error}</p>}

      {loading && playlists.length === 0 ? (
        <p className="text-zinc-400 text-sm">Loading…</p>
      ) : playlists.length === 0 ? (
        <p className="text-zinc-500 text-sm">No playlists yet. Name one above, then add songs here or from the Browse page.</p>
      ) : (
        <div className="grid gap-3">
          {playlists.map((p) => {
            const open = openId === p.playlist_id;
            const songs = songsById[p.playlist_id] || [];
            const inList = new Set(songs.map((s) => s.song_id));
            const mosaicCovers = songs.map((s) => s.cover_url).filter(Boolean).slice(0, 4);
            const visibility: 'private' | 'friends' | 'public' = p.visibility || 'private';
            const visibilityOpts: Array<{ id: 'private' | 'friends' | 'public'; label: string; icon: React.ReactNode }> = [
              { id: 'private', label: 'Private', icon: <Lock className="w-3 h-3" /> },
              { id: 'friends', label: 'Friends', icon: <Users className="w-3 h-3" /> },
              ...(!isUnder18 ? [{ id: 'public' as const, label: 'Public', icon: <Globe className="w-3 h-3" /> }] : []),
            ];
            const collabs = collaboratorsById[p.playlist_id] || [];

            return (
              <div key={p.playlist_id} className="rounded-xl border border-zinc-800 bg-zinc-900/40">
                <div className="p-4 flex justify-between items-center gap-3">
                  {/* 4-cover mosaic thumbnail */}
                  <button
                    type="button"
                    onClick={() => toggle(p.playlist_id)}
                    aria-label={`Open ${p.name}`}
                    className="w-12 h-12 rounded-lg overflow-hidden border border-zinc-800 bg-zinc-900 grid grid-cols-2 grid-rows-2 shrink-0"
                  >
                    {[0, 1, 2, 3].map((idx) =>
                      mosaicCovers[idx] ? (
                        <img key={idx} src={mosaicCovers[idx]} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <div key={idx} className="w-full h-full bg-gradient-to-br from-teal-500/20 to-indigo-500/20 flex items-center justify-center">
                          <Music className="w-2.5 h-2.5 text-zinc-600" />
                        </div>
                      )
                    )}
                  </button>

                  <button onClick={() => toggle(p.playlist_id)} className="flex-1 text-left min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="font-semibold text-white truncate">{p.name}</h3>
                      <span className="text-[10px] uppercase px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-300 shrink-0">
                        {visibility}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 truncate">
                      {p.song_count ?? 0} songs{p.description ? ` · ${p.description}` : ''}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSharePlaylist({ id: p.playlist_id, title: p.name })}
                    aria-label="Share with friend"
                    title="Share with friend"
                    className="text-zinc-400 hover:text-teal-300"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                  <button onClick={() => toggle(p.playlist_id)} aria-label={open ? 'Collapse' : 'Expand'} className="text-zinc-400 hover:text-zinc-100">
                    {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                  <button onClick={() => removePlaylist(p.playlist_id)} aria-label="Delete playlist" className="text-zinc-500 hover:text-red-300">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {open && (
                  <div className="border-t border-zinc-800">
                    {/* Visibility, Public link & Collaborators toolbar */}
                    <div className="px-4 py-3 bg-zinc-950/40 border-b border-zinc-800/80 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs text-zinc-400 mr-1">Visibility:</span>
                          {visibilityOpts.map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={visibilityBusyId === p.playlist_id}
                              onClick={() => changeVisibility(p.playlist_id, opt.id)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition ${
                                visibility === opt.id
                                  ? 'bg-teal-500 text-zinc-950 border-teal-400'
                                  : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:border-zinc-700'
                              }`}
                            >
                              {opt.icon}
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        {visibility === 'public' && p.slug && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copyPublicLink(p.slug)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-teal-300 hover:border-teal-400"
                            >
                              <Copy className="w-3.5 h-3.5" />
                              Copy public link
                            </button>
                            {onOpenPublicSlug && (
                              <button
                                type="button"
                                onClick={() => onOpenPublicSlug(p.slug)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200 hover:border-zinc-500"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                View public page
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Collaborative playlist controls */}
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-zinc-400 inline-flex items-center gap-1">
                          <UserPlus className="w-3.5 h-3.5 text-teal-400" />
                          Collaborators:
                        </span>
                        {collabs.map((c) => (
                          <span
                            key={c.user_id}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-teal-500/15 border border-teal-400/30 text-teal-200"
                          >
                            <span className="font-bold">
                              {(c.display_name || c.handle || '?').slice(0, 2).toUpperCase()}
                            </span>
                            <span>{c.display_name}</span>
                            <button
                              type="button"
                              onClick={() => removeCollaborator(p.playlist_id, c.user_id)}
                              aria-label={`Remove collaborator ${c.display_name}`}
                              className="text-zinc-400 hover:text-white"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        {friends.length > 0 ? (
                          <select
                            defaultValue=""
                            aria-label="Invite friend to collaborate"
                            onChange={(e) => {
                              const fid = e.target.value;
                              const fr = friends.find((f) => f.user_id === fid);
                              if (fr) inviteCollaborator(p.playlist_id, fr);
                              e.target.value = '';
                            }}
                            className="px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-xs text-zinc-300"
                          >
                            <option value="">+ Invite friend to collaborate...</option>
                            {friends.map((f) => (
                              <option key={f.user_id} value={f.user_id}>
                                {f.display_name} {f.handle ? `(@${f.handle})` : ''}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-zinc-500">Add friends to collaborate together</span>
                        )}
                      </div>
                    </div>
                    {songs.length === 0 ? (
                      <p className="p-4 text-xs text-zinc-500">This playlist is empty. Search below to add songs.</p>
                    ) : (
                      <div className="divide-y divide-zinc-800/70">
                        {songs.map((s) => (
                          <div key={s.song_id} className="px-4 py-2.5 flex items-center gap-3">
                            <button onClick={() => playSong(s, 'playlist', null)} aria-label={`Play ${s.title}`} className="text-teal-400 hover:text-teal-300">
                              <Play className="w-4 h-4" />
                            </button>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-white truncate">{s.title}</p>
                              <p className="text-xs text-zinc-400 truncate">{s.artist}</p>
                            </div>
                            <button onClick={() => removeSong(p.playlist_id, s.song_id)} aria-label="Remove from playlist" className="text-zinc-500 hover:text-red-300">
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="p-4 border-t border-zinc-800 space-y-2">
                      <div className="relative">
                        <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input value={findQ} onChange={(e) => setFindQ(e.target.value)} placeholder="Search a song or singer to add" className={`${input} w-full pl-9`} />
                      </div>
                      {found.map((s) => (
                        <div key={s.song_id} className="flex items-center gap-3 text-sm">
                          <div className="flex-1 min-w-0">
                            <p className="text-zinc-100 truncate">{s.title}</p>
                            <p className="text-xs text-zinc-500 truncate">{s.artist}</p>
                          </div>
                          {inList.has(s.song_id) ? (
                            <span className="text-xs text-zinc-500">Added</span>
                          ) : (
                            <button onClick={() => addSong(p.playlist_id, s)} aria-label={`Add ${s.title}`} className="p-1 rounded-md bg-teal-500 text-zinc-950 hover:bg-teal-400">
                              <Plus className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {sharePlaylist && (
        <ShareWithFriendModal
          open={Boolean(sharePlaylist)}
          onClose={() => setSharePlaylist(null)}
          itemType="playlist"
          itemId={sharePlaylist.id}
          itemTitle={sharePlaylist.title}
        />
      )}
    </div>
  );
};