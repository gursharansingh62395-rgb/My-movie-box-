import { useEffect, useRef, useState } from 'react';
import { Heart, ListMusic, Mic, Pause, Play, Plus, SkipBack, SkipForward, Upload } from 'lucide-react';
import { formatDuration, type MusicTrackItem } from '../lib/domain';

interface MusicPlayerStudioProps {
  tracks: MusicTrackItem[];
  onToggleFavoriteTrack: (trackId: string) => void;
  onAddUserTrack: (track: MusicTrackItem) => void;
}

export function MusicPlayerStudio({
  tracks,
  onToggleFavoriteTrack,
  onAddUserTrack,
}: MusicPlayerStudioProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'favorites' | 'playlist'>('all');
  const [playlistIds, setPlaylistIds] = useState<string[]>(() => tracks.slice(0, 2).map((t) => t.id));
  const [voiceFeedback, setVoiceFeedback] = useState('');

  const audioCtxRef = useRef<AudioContext | null>(null);
  const oscRef = useRef<OscillatorNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const htmlAudioRef = useRef<HTMLAudioElement | null>(null);

  const visibleTracks = tracks.filter((t) => {
    if (filterMode === 'favorites') return Boolean(t.isFavorite);
    if (filterMode === 'playlist') return playlistIds.includes(t.id);
    return true;
  });

  const currentTrack = tracks[activeIndex] ?? tracks[0];

  const stopAllAudio = () => {
    try {
      oscRef.current?.stop();
      oscRef.current?.disconnect();
    } catch {
      // ignore already stopped
    }
    oscRef.current = null;
    if (htmlAudioRef.current) {
      htmlAudioRef.current.pause();
    }
  };

  const startPlayback = (track: MusicTrackItem) => {
    stopAllAudio();
    if (track.audioUrl) {
      const audio = htmlAudioRef.current ?? new Audio();
      htmlAudioRef.current = audio;
      audio.src = track.audioUrl;
      audio.loop = true;
      void audio.play();
      setIsPlaying(true);
      return;
    }

    // Play a warm original harmonic pad via Web Audio API for licensed built-in scores
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioCtx();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(track.rootHz, ctx.currentTime);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    oscRef.current = osc;
    gainRef.current = gain;
    setIsPlaying(true);
  };

  useEffect(() => {
    return () => {
      stopAllAudio();
    };
  }, []);

  const togglePlay = () => {
    if (!currentTrack) return;
    if (isPlaying) {
      stopAllAudio();
      setIsPlaying(false);
    } else {
      startPlayback(currentTrack);
    }
  };

  const handleStep = (dir: -1 | 1) => {
    if (tracks.length === 0) return;
    const nextIdx = (activeIndex + dir + tracks.length) % tracks.length;
    setActiveIndex(nextIdx);
    if (isPlaying) {
      startPlayback(tracks[nextIdx]);
    }
  };

  const handleUploadUserAudio = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    const newTrack: MusicTrackItem = {
      id: `user-audio-${Date.now()}`,
      ownerId: 'local-user',
      title: file.name.replace(/\.[^/.]+$/, ''),
      artist: 'User-Owned Audio',
      licenseType: 'user_owned',
      durationSeconds: 180,
      tempoBpm: 90,
      rootHz: 220,
      audioUrl: objectUrl,
      isFavorite: false,
      isPublic: false,
    };
    onAddUserTrack(newTrack);
    setVoiceFeedback(`Added user-owned track "${newTrack.title}".`);
  };

  const handleVoiceCommand = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceFeedback('Browser speech recognition unavailable here—use Play, Pause, Next, or Previous controls.');
      return;
    }

    const rec = new SpeechRec() as {
      lang: string;
      onresult: (ev: { results: { [idx: number]: { [idx: number]: { transcript: string } } } }) => void;
      onerror: () => void;
      start: () => void;
    };
    rec.lang = 'en-IN';
    rec.onresult = (ev) => {
      const text = (ev.results[0]?.[0]?.transcript ?? '').toLowerCase();
      setVoiceFeedback(`Heard: "${text}"`);
      if (text.includes('play') && !isPlaying && currentTrack) startPlayback(currentTrack);
      else if (text.includes('pause') || text.includes('stop')) {
        stopAllAudio();
        setIsPlaying(false);
      } else if (text.includes('next')) handleStep(1);
      else if (text.includes('previous') || text.includes('back')) handleStep(-1);
    };
    rec.onerror = () => setVoiceFeedback('Microphone permission denied or unavailable.');
    rec.start();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-white">Licensed Music Library</h1>
          <p className="text-sm text-[#9aa8c4]">
            Play royalty-free original MY MOVIES scores or import your own audio files with background playback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleVoiceCommand}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#161f33] border border-[#273552] text-xs font-medium text-white hover:bg-[#1e2a45] min-h-[40px]"
          >
            <Mic className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
            Voice Command
          </button>

          <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#6d5efc] hover:bg-[#5c4deb] text-xs font-semibold text-white cursor-pointer min-h-[40px]">
            <Upload className="w-4 h-4" aria-hidden="true" />
            Add User Audio
            <input
              type="file"
              accept="audio/*"
              onChange={handleUploadUserAudio}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      {voiceFeedback && (
        <p className="text-xs text-[#a8b8d8]" role="status">
          {voiceFeedback}
        </p>
      )}

      {/* Active Player Deck */}
      {currentTrack && (
        <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-6 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="space-y-1 text-center md:text-left">
            <div className="text-xs text-[#9aa8c4]">
              {currentTrack.licenseType === 'licensed_royalty_free'
                ? 'Licensed Royalty-Free Score'
                : 'User-Owned Audio'}
              {' · '}
              <span className="tabular-nums">{formatDuration(currentTrack.durationSeconds)}</span>
            </div>
            <h2 className="text-xl font-semibold text-white">{currentTrack.title}</h2>
            <p className="text-sm text-[#9aa8c4]">{currentTrack.artist}</p>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => handleStep(-1)}
              aria-label="Previous track"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#161f33] border border-[#26334d] text-white flex items-center justify-center hover:bg-[#1e2a45]"
            >
              <SkipBack className="w-5 h-5" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause music' : 'Play music'}
              className="min-w-[52px] min-h-[52px] rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] text-white flex items-center justify-center"
            >
              {isPlaying ? (
                <Pause className="w-5 h-5 fill-current" aria-hidden="true" />
              ) : (
                <Play className="w-5 h-5 fill-current" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => handleStep(1)}
              aria-label="Next track"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#161f33] border border-[#26334d] text-white flex items-center justify-center hover:bg-[#1e2a45]"
            >
              <SkipForward className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Filter Segmented Control */}
      <div className="flex items-center gap-2">
        {(['all', 'favorites', 'playlist'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => setFilterMode(mode)}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors min-h-[38px] ${
              filterMode === mode
                ? 'bg-[#6d5efc] text-white'
                : 'bg-[#121928] text-[#9aa8c4] hover:text-white'
            }`}
          >
            {mode === 'all' ? 'All Tracks' : mode === 'favorites' ? 'Favorites' : 'My Playlist'}
          </button>
        ))}
      </div>

      {/* Track List */}
      <div className="bg-[#101624] border border-[#1f293d] rounded-2xl divide-y divide-[#1a2336]">
        {visibleTracks.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#9aa8c4]">
            No tracks in this view yet.
          </div>
        ) : (
          visibleTracks.map((track) => {
            const idx = tracks.findIndex((t) => t.id === track.id);
            const active = idx === activeIndex;
            const inPlaylist = playlistIds.includes(track.id);
            return (
              <div
                key={track.id}
                className={`px-5 py-3.5 flex items-center justify-between gap-4 ${
                  active ? 'bg-[#161f33]/70' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveIndex(idx);
                    startPlayback(track);
                  }}
                  className="flex-1 text-left min-w-0"
                >
                  <div className="text-sm font-medium text-white truncate">{track.title}</div>
                  <div className="text-xs text-[#9aa8c4] truncate">
                    {track.artist} ·{' '}
                    {track.licenseType === 'licensed_royalty_free' ? 'Licensed' : 'User-Owned'} ·{' '}
                    <span className="tabular-nums">{formatDuration(track.durationSeconds)}</span>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setPlaylistIds((prev) =>
                        prev.includes(track.id) ? prev.filter((id) => id !== track.id) : [...prev, track.id]
                      )
                    }
                    aria-label={
                      inPlaylist
                        ? `Remove ${track.title} from playlist`
                        : `Add ${track.title} to playlist`
                    }
                    className={`min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center border ${
                      inPlaylist
                        ? 'border-[#6d5efc] text-[#a79dff] bg-[#1c2340]'
                        : 'border-[#25324c] text-[#9aa8c4]'
                    }`}
                  >
                    {inPlaylist ? (
                      <ListMusic className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Plus className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => onToggleFavoriteTrack(track.id)}
                    aria-label={
                      track.isFavorite
                        ? `Unfavorite ${track.title}`
                        : `Favorite ${track.title}`
                    }
                    className={`min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center border ${
                      track.isFavorite
                        ? 'border-[#b43c5c] text-[#ff7092] bg-[#2a1924]'
                        : 'border-[#25324c] text-[#9aa8c4]'
                    }`}
                  >
                    <Heart
                      className={`w-4 h-4 ${track.isFavorite ? 'fill-current' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
