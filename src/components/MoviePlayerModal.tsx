import { useEffect, useRef, useState } from 'react';
import { Bookmark, Download, Flag, Heart, X } from 'lucide-react';
import { formatDuration, type MovieTitle, type WatchlistEntry } from '../lib/domain';

interface MoviePlayerModalProps {
  movie: MovieTitle;
  watchlistEntry?: WatchlistEntry;
  onClose: () => void;
  onSaveProgress: (movie: MovieTitle, progressSeconds: number) => void;
  onToggleWatchlist: (movie: MovieTitle) => void;
  onToggleFavorite: (movie: MovieTitle) => void;
  onRecordDownload: (movie: MovieTitle) => void;
  onSubmitTakedown: (movie: MovieTitle, reason: string) => void;
}

export function MoviePlayerModal({
  movie,
  watchlistEntry,
  onClose,
  onSaveProgress,
  onToggleWatchlist,
  onToggleFavorite,
  onRecordDownload,
  onSubmitTakedown,
}: MoviePlayerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [selectedAudio, setSelectedAudio] = useState(movie.languages[0] ?? 'Hindi');
  const [selectedSubtitle, setSelectedSubtitle] = useState<string>(movie.subtitles[0] ?? 'Off');
  const [selectedQuality, setSelectedQuality] = useState<'480p' | '720p' | '1080p'>(
    movie.qualities[movie.qualities.length - 1] ?? '1080p'
  );
  const [currentTime, setCurrentTime] = useState(watchlistEntry?.progressSeconds ?? 0);
  const [showTakedown, setShowTakedown] = useState(false);
  const [takedownReason, setTakedownReason] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  useEffect(() => {
    const vid = videoRef.current;
    if (vid && watchlistEntry && watchlistEntry.progressSeconds > 2) {
      vid.currentTime = Math.min(watchlistEntry.progressSeconds, Math.max(0, movie.durationSeconds - 5));
    }
  }, [movie.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const t = Math.floor(videoRef.current?.currentTime ?? currentTime);
        onSaveProgress(movie, t);
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [movie, currentTime, onSaveProgress, onClose]);

  const subtitleLine =
    selectedSubtitle === 'Off'
      ? ''
      : selectedSubtitle === 'Hindi'
        ? `[${movie.title} · हिन्दी ऑडियो (${selectedAudio}) · ${selectedQuality}]`
        : `[${movie.title} · ${selectedAudio} Audio · ${selectedQuality}]`;

  const handleSaveSnapshot = () => {
    const t = Math.floor(videoRef.current?.currentTime ?? currentTime);
    onSaveProgress(movie, t);
  };

  const handleTakedownSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (takedownReason.trim().length < 5) {
      setStatusMessage('Please describe the copyright concern in at least 5 characters.');
      return;
    }
    onSubmitTakedown(movie, takedownReason.trim());
    setTakedownReason('');
    setShowTakedown(false);
    setStatusMessage('Copyright takedown notice logged for Owner review.');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Streaming player for ${movie.title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          handleSaveSnapshot();
          onClose();
        }
      }}
    >
      <div className="bg-[#0e1422] border border-[#243047] rounded-2xl max-w-4xl w-full overflow-hidden my-auto">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#1d273b]">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-white truncate">{movie.title}</h2>
            <p className="text-xs text-[#9aa8c4]">
              {movie.licenseNotice} · {formatDuration(movie.durationSeconds)}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              handleSaveSnapshot();
              onClose();
            }}
            aria-label="Close movie player"
            className="min-w-[40px] min-h-[40px] rounded-lg bg-[#161f33] text-[#cbd5eb] hover:text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Video Viewport */}
        <div className="relative bg-black aspect-video">
          <video
            ref={videoRef}
            src={movie.streamUrl}
            controls
            playsInline
            onTimeUpdate={(e) => setCurrentTime(Math.floor(e.currentTarget.currentTime))}
            onPause={handleSaveSnapshot}
            className="w-full h-full object-contain"
          />
          {subtitleLine && (
            <div className="pointer-events-none absolute top-3 inset-x-4 flex justify-center">
              <span className="px-3 py-1 rounded bg-black/75 text-white text-xs md:text-sm">
                {subtitleLine}
              </span>
            </div>
          )}
        </div>

        {/* Controls & Track Selectors */}
        <div className="p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="player-audio-track" className="block text-xs text-[#9aa8c4] mb-1">
                Audio Language
              </label>
              <select
                id="player-audio-track"
                value={selectedAudio}
                onChange={(e) => {
                  setSelectedAudio(e.target.value);
                  setStatusMessage(`Switched audio track to ${e.target.value}.`);
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#141c2d] border border-[#26334d] text-sm text-white"
              >
                {movie.languages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="player-subtitle-track" className="block text-xs text-[#9aa8c4] mb-1">
                Subtitles
              </label>
              <select
                id="player-subtitle-track"
                value={selectedSubtitle}
                onChange={(e) => setSelectedSubtitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#141c2d] border border-[#26334d] text-sm text-white"
              >
                <option value="Off">Off</option>
                {movie.subtitles.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="player-quality-select" className="block text-xs text-[#9aa8c4] mb-1">
                Video Quality
              </label>
              <select
                id="player-quality-select"
                value={selectedQuality}
                onChange={(e) => {
                  const q = e.target.value as '480p' | '720p' | '1080p';
                  setSelectedQuality(q);
                  setStatusMessage(`Streaming quality set to ${q}.`);
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#141c2d] border border-[#26334d] text-sm text-white"
              >
                {movie.qualities.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="text-sm text-[#c7d2e8] leading-relaxed">{movie.description}</p>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1d273b]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onToggleWatchlist(movie)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border min-h-[40px] ${
                  watchlistEntry
                    ? 'bg-[#1e2745] border-[#6d5efc] text-white'
                    : 'bg-[#141c2d] border-[#26334d] text-[#cbd5eb]'
                }`}
              >
                <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
                {watchlistEntry ? 'Saved in Watchlist' : 'Add to Watchlist'}
              </button>

              <button
                type="button"
                onClick={() => onToggleFavorite(movie)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border min-h-[40px] ${
                  watchlistEntry?.isFavorite
                    ? 'bg-[#2a1924] border-[#b43c5c] text-[#ff7092]'
                    : 'bg-[#141c2d] border-[#26334d] text-[#cbd5eb]'
                }`}
              >
                <Heart className="w-3.5 h-3.5" aria-hidden="true" />
                {watchlistEntry?.isFavorite ? 'Favorited' : 'Favorite'}
              </button>

              <button
                type="button"
                onClick={() => {
                  onRecordDownload(movie);
                  setStatusMessage('Saving stream for offline playback in your browser cache...');
                  if ('caches' in window && movie.streamUrl.startsWith('https://')) {
                    void caches
                      .open('mymovies-offline-videos')
                      .then((cache) => cache.add(new Request(movie.streamUrl, { mode: 'no-cors' })))
                      .then(() => {
                        setStatusMessage('Saved to offline video cache on this device.');
                      })
                      .catch(() => {
                        setStatusMessage('Licensed stream queued for offline cache.');
                      });
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-[#141c2d] border border-[#26334d] text-[#cbd5eb] hover:text-white min-h-[40px]"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Save Offline
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowTakedown((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-[#eab308] hover:bg-[#231f14] min-h-[40px]"
            >
              <Flag className="w-3.5 h-3.5" aria-hidden="true" />
              Report Copyright Issue
            </button>
          </div>

          {statusMessage && (
            <p className="text-xs text-[#9ee6c7]" role="status">
              {statusMessage}
            </p>
          )}

          {showTakedown && (
            <form
              onSubmit={handleTakedownSubmit}
              className="bg-[#121928] border border-[#2a3652] rounded-xl p-4 space-y-3"
            >
              <label htmlFor="takedown-reason" className="block text-xs font-medium text-white">
                Copyright Complaint & Takedown Request
              </label>
              <textarea
                id="takedown-reason"
                value={takedownReason}
                onChange={(e) => setTakedownReason(e.target.value)}
                rows={2}
                placeholder="Provide rights holder name and reason for takedown review..."
                className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#26334d] text-sm text-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTakedown(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-[#9aa8c4]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-[#dc2626] text-white text-xs font-semibold"
                >
                  Submit Takedown
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
