import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FileAudio,
  LogIn,
  Mic2,
  RefreshCw,
  ShieldAlert,
  Upload,
  XCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { ApiError, catalogApi, creatorApi, CreatorUpload } from '../lib/api';
import { formatBytes, putSignedUpload, validateAudioFile } from '../lib/creator';
import { Badge, Button, Card, Input, Skeleton } from '../components/ui';

interface CreatorPageProps {
  onOpenAuth?: () => void;
}

interface GenreOption {
  genre_id: string;
  name: string;
}

const STATUS_BADGES: Record<
  CreatorUpload['status'],
  { label: string; tone: 'amber' | 'teal' | 'rose' | 'neutral'; icon: React.ComponentType<{ className?: string }> }
> = {
  pending: { label: 'Pending review', tone: 'amber', icon: Clock },
  approved: { label: 'Approved', tone: 'teal', icon: CheckCircle2 },
  rejected: { label: 'Rejected', tone: 'rose', icon: XCircle },
  uploading: { label: 'Incomplete upload', tone: 'neutral', icon: Upload },
};

export const CreatorPage: React.FC<CreatorPageProps> = ({ onOpenAuth }) => {
  const { isAuthenticated, currentUser, addToast } = useApp();
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') =>
    addToast({ type, title: type === 'error' ? 'Error' : 'Creator Studio', message });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isCreator, setIsCreator] = useState(false);

  const [consentText, setConsentText] = useState('');
  const [licenses, setLicenses] = useState<string[]>([]);
  const [genres, setGenres] = useState<GenreOption[]>([]);
  const [uploads, setUploads] = useState<CreatorUpload[]>([]);

  // Registration form
  const [displayName, setDisplayName] = useState('');
  const [bio, setBio] = useState('');
  const [registerConsent, setRegisterConsent] = useState(false);
  const [registering, setRegistering] = useState(false);

  // Upload form
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [detectedMime, setDetectedMime] = useState<'audio/mpeg' | 'audio/aac' | null>(null);
  const [title, setTitle] = useState('');
  const [genreId, setGenreId] = useState('');
  const [license, setLicense] = useState('');
  const [uploadConsent, setUploadConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadStage, setUploadStage] = useState('');

  const loadCreatorState = useCallback(async () => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadError(null);
    try {
      const [consentRes, musicGenres, islamicGenres] = await Promise.all([
        creatorApi.consent(),
        catalogApi.genres('music').catch(() => []),
        catalogApi.genres('islamic').catch(() => []),
      ]);
      setConsentText(consentRes.consent_text);
      setLicenses(consentRes.licenses);
      setLicense((prev) => prev || consentRes.licenses[0] || 'CC BY');

      const mergedMap = new Map<string, GenreOption>();
      for (const g of [...musicGenres, ...islamicGenres]) {
        if (g?.genre_id && !mergedMap.has(g.genre_id)) {
          mergedMap.set(g.genre_id, { genre_id: g.genre_id, name: g.name });
        }
      }
      const mergedGenres = Array.from(mergedMap.values());
      setGenres(mergedGenres);
      setGenreId((prev) => prev || mergedGenres[0]?.genre_id || '');

      try {
        const myList = await creatorApi.myUploads();
        setIsCreator(true);
        setUploads(Array.isArray(myList) ? myList : []);
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) {
          setIsCreator(false);
          setUploads([]);
          setDisplayName((prev) => prev || currentUser?.username || '');
        } else {
          throw err;
        }
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to load creator studio.');
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, currentUser?.username]);

  useEffect(() => {
    loadCreatorState();
  }, [loadCreatorState]);

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed.length < 2) {
      showToast('Display name must be at least 2 characters.', 'error');
      return;
    }
    if (!registerConsent) {
      showToast('Please accept the creator rights policy before registering.', 'error');
      return;
    }
    setRegistering(true);
    try {
      await creatorApi.register({ display_name: trimmed, bio: bio.trim() || undefined });
      showToast('Creator profile activated!', 'success');
      setIsCreator(true);
      await loadCreatorState();
    } catch (err: any) {
      showToast(err?.message || 'Could not register creator profile.', 'error');
    } finally {
      setRegistering(false);
    }
  };

  const handleFileChange = (file: File | null) => {
    setSelectedFile(file);
    if (!file) {
      setFileError(null);
      setDetectedMime(null);
      return;
    }
    const validation = validateAudioFile(file);
    if (!validation.ok) {
      setFileError(validation.error || 'Invalid file.');
      setDetectedMime(null);
      return;
    }
    setFileError(null);
    setDetectedMime(validation.contentType || 'audio/mpeg');
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^/.]+$/, '').slice(0, 120));
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateAudioFile(selectedFile);
    if (!validation.ok || !selectedFile || !validation.contentType) {
      setFileError(validation.error || 'Please choose a valid MP3 or AAC file (max 15 MB).');
      return;
    }
    if (!title.trim()) {
      showToast('Track title is required.', 'error');
      return;
    }
    if (!genreId) {
      showToast('Please select a genre.', 'error');
      return;
    }
    if (!uploadConsent) {
      showToast('You must confirm the rights consent checkbox.', 'error');
      return;
    }

    setSubmitting(true);
    setUploadProgress(5);
    setUploadStage('Requesting upload slot...');
    try {
      const { upload, signed_upload } = await creatorApi.requestUpload({
        title: title.trim(),
        genre_id: genreId,
        license: license || licenses[0] || 'CC BY',
        consent: true,
        content_type: validation.contentType,
        size_bytes: selectedFile.size,
      });

      setUploadStage('Uploading audio...');
      await putSignedUpload(signed_upload, selectedFile, (pct) => {
        setUploadProgress(pct);
        setUploadStage(`Uploading audio (${pct}%)...`);
      });

      setUploadStage('Submitting for review...');
      await creatorApi.completeUpload(upload.upload_id);

      showToast('Track uploaded and queued for admin review.', 'success');
      setSelectedFile(null);
      setDetectedMime(null);
      setTitle('');
      setUploadConsent(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadCreatorState();
    } catch (err: any) {
      showToast(err?.message || 'Upload failed. Please try again.', 'error');
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
      setUploadStage('');
    }
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
        <Card className="p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-teal-500/10 border border-teal-500/30 flex items-center justify-center mx-auto">
            <Mic2 className="w-6 h-6 text-teal-400" />
          </div>
          <h1 className="text-2xl font-bold text-white">Creator Studio</h1>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            Sign in to register as a creator, upload original or licensed MP3/AAC audio tracks, and track review status.
          </p>
          {onOpenAuth && (
            <div className="pt-2">
              <Button onClick={onOpenAuth} variant="primary">
                <LogIn className="w-4 h-4 mr-2" /> Sign in to continue
              </Button>
            </div>
          )}
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-white flex items-center gap-2.5">
            <Mic2 className="w-7 h-7 text-teal-400 shrink-0" />
            Creator Studio
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            Share original or Creative Commons music (MP3 / AAC, up to 15 MB) with MoodTide listeners.
          </p>
        </div>
        {isCreator && (
          <Button variant="ghost" size="sm" onClick={loadCreatorState} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        )}
      </div>

      {loadError && (
        <Card className="p-4 border-rose-500/40 bg-rose-950/30 text-rose-200 text-sm flex items-center justify-between gap-3">
          <span>{loadError}</span>
          <Button size="sm" variant="secondary" onClick={loadCreatorState}>Retry</Button>
        </Card>
      )}

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Skeleton className="h-80 rounded-2xl" />
          <Skeleton className="h-80 rounded-2xl" />
        </div>
      ) : !isCreator ? (
        <Card className="max-w-2xl p-6 space-y-5">
          <div>
            <Badge tone="teal">Become a creator</Badge>
            <h2 className="text-xl font-semibold text-white mt-2">Set up your artist profile</h2>
            <p className="text-sm text-zinc-400 mt-1">
              Your display name will appear alongside every approved track on MoodTide.
            </p>
          </div>

          <form onSubmit={handleRegister} className="space-y-4">
            <Input
              label="Creator / Artist display name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Zeeshan Soundworks"
              dir="auto"
              required
              minLength={2}
              maxLength={120}
            />

            <div>
              <label htmlFor="creator-bio" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Short bio (optional)
              </label>
              <textarea
                id="creator-bio"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                rows={3}
                maxLength={500}
                dir="auto"
                placeholder="Tell listeners about your sound, instruments, or influences..."
                className="w-full rounded-xl bg-zinc-900 border border-zinc-800 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:border-teal-500"
              />
            </div>

            {consentText && (
              <label className="flex items-start gap-3 p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={registerConsent}
                  onChange={(e) => setRegisterConsent(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-700 bg-zinc-950 text-teal-500 focus:ring-teal-500"
                />
                <span>
                  <span className="font-semibold text-zinc-100 block mb-1">Creator Rights Policy</span>
                  {consentText}
                </span>
              </label>
            )}

            <Button type="submit" variant="primary" disabled={registering}>
              {registering ? 'Creating profile...' : 'Become a creator'}
            </Button>
          </form>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Upload form */}
          <Card className="lg:col-span-6 p-5 sm:p-6 space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                <Upload className="w-5 h-5 text-teal-400" />
                Upload a track
              </h2>
              <p className="text-xs text-zinc-400 mt-1">
                Every upload goes to the moderation queue before appearing in public search.
              </p>
            </div>

            <form onSubmit={handleUploadSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Audio file (MP3 or AAC, max 15 MB)
                </label>
                <div className="rounded-xl border border-dashed border-zinc-700 bg-zinc-950/60 p-4 text-center">
                  <input
                    ref={fileInputRef}
                    id="creator-audio-file"
                    type="file"
                    accept=".mp3,.aac,audio/mpeg,audio/aac"
                    disabled={submitting}
                    onChange={(e) => handleFileChange(e.target.files?.[0] || null)}
                    className="sr-only"
                  />
                  <label
                    htmlFor="creator-audio-file"
                    className="inline-flex flex-col items-center gap-2 cursor-pointer text-sm text-zinc-300 hover:text-white"
                  >
                    <FileAudio className="w-7 h-7 text-teal-400" />
                    <span className="font-medium">
                      {selectedFile ? selectedFile.name : 'Choose MP3 or AAC audio file'}
                    </span>
                    <span className="text-xs text-zinc-500">
                      {selectedFile
                        ? `${formatBytes(selectedFile.size)}${detectedMime ? ` · ${detectedMime}` : ''}`
                        : 'Maximum 15 MB · audio/mpeg or audio/aac'}
                    </span>
                  </label>
                </div>
                {fileError && (
                  <p role="alert" className="mt-1.5 text-xs text-rose-400 flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    {fileError}
                  </p>
                )}
              </div>

              <Input
                label="Track title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Enter song or nasheed title"
                dir="auto"
                disabled={submitting}
                required
                maxLength={120}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="creator-genre" className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Genre
                  </label>
                  <select
                    id="creator-genre"
                    value={genreId}
                    onChange={(e) => setGenreId(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-teal-500"
                  >
                    {genres.map((g) => (
                      <option key={g.genre_id} value={g.genre_id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="creator-license" className="block text-xs font-medium text-zinc-300 mb-1.5">
                    Licence
                  </label>
                  <select
                    id="creator-license"
                    value={license}
                    onChange={(e) => setLicense(e.target.value)}
                    disabled={submitting}
                    className="w-full rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2.5 text-sm text-zinc-100 focus:outline-none focus:border-teal-500"
                  >
                    {licenses.map((lic) => (
                      <option key={lic} value={lic}>
                        {lic}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-3 p-3.5 rounded-xl bg-zinc-900/70 border border-zinc-800 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={uploadConsent}
                  onChange={(e) => setUploadConsent(e.target.checked)}
                  disabled={submitting}
                  className="mt-0.5 rounded border-zinc-700 bg-zinc-950 text-teal-500 focus:ring-teal-500"
                />
                <span>{consentText}</span>
              </label>

              {uploadProgress !== null && (
                <div className="space-y-1.5" aria-live="polite">
                  <div className="flex items-center justify-between text-xs text-zinc-300">
                    <span>{uploadStage}</span>
                    <span className="font-mono">{uploadProgress}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-teal-400 to-amber-400 transition-all duration-150"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                className="w-full"
                disabled={submitting || Boolean(fileError)}
              >
                {submitting ? 'Uploading...' : 'Upload & submit for review'}
              </Button>
            </form>
          </Card>

          {/* My uploads */}
          <Card className="lg:col-span-6 p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-white">My uploads</h2>
              <span className="text-xs font-mono text-zinc-400">
                {uploads.length} {uploads.length === 1 ? 'track' : 'tracks'}
              </span>
            </div>

            {uploads.length === 0 ? (
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-6 text-center text-sm text-zinc-400">
                You haven&apos;t uploaded any tracks yet. Use the upload form to submit your first track.
              </div>
            ) : (
              <ul className="space-y-3">
                {uploads.map((item) => {
                  const meta = STATUS_BADGES[item.status] || STATUS_BADGES.pending;
                  const Icon = meta.icon;
                  return (
                    <li
                      key={item.upload_id}
                      className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-zinc-100 truncate" dir="auto">
                            {item.title}
                          </p>
                          <p className="text-xs text-zinc-400 mt-0.5">
                            {item.genre || item.genre_id} · {item.license} · {formatBytes(item.size_bytes)}
                          </p>
                        </div>
                        <Badge tone={meta.tone}>
                          <Icon className="w-3 h-3 mr-1 inline" />
                          {meta.label}
                        </Badge>
                      </div>

                      {item.status === 'rejected' && item.rejection_reason && (
                        <div className="rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
                          <span className="font-semibold">Reason: </span>
                          <span dir="auto">{item.rejection_reason}</span>
                        </div>
                      )}

                      <p className="text-[11px] text-zinc-500 font-mono">
                        Submitted {new Date(item.created_at).toLocaleString()}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
};
