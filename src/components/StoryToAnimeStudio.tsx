import { useEffect, useRef, useState } from 'react';
import { Download, Film, Loader2, Play, Send, Volume2 } from 'lucide-react';
import {
  evaluateStoryQuota,
  FREE_STORY_WORD_LIMIT,
  type MembershipPlan,
  type UploadRequestItem,
} from '../lib/domain';

interface AnimeScene {
  sceneNumber: number;
  setting: string;
  cameraMotion: string;
  dialogueLine: string;
  bgmMood: string;
  durationSeconds: number;
}

interface AnimeCharacter {
  name: string;
  role: string;
  appearance: string;
  voiceTone: string;
}

interface StoryBlueprint {
  title: string;
  logline: string;
  bgmDirection: string;
  characters: AnimeCharacter[];
  scenes: AnimeScene[];
  voiceScript: string;
}

interface StoryToAnimeStudioProps {
  freeWordsUsed: number;
  membershipPlan: MembershipPlan;
  isOwner: boolean;
  userName: string;
  userId: string;
  onConsumeFreeWords: (words: number) => void;
  onSubmitForApproval: (upload: Omit<UploadRequestItem, 'id' | 'createdAt' | 'status'>) => void;
  onRequireUpgrade: () => void;
}

export function StoryToAnimeStudio({
  freeWordsUsed,
  membershipPlan,
  isOwner,
  userName,
  userId,
  onConsumeFreeWords,
  onSubmitForApproval,
  onRequireUpgrade,
}: StoryToAnimeStudioProps) {
  const [storyText, setStoryText] = useState(
    'On a quiet rainy evening above Neo-Jaipur, young sky-courier Aarav discovers an ancient indigo compass that hums whenever hidden airships pass through the storm clouds.'
  );
  const [language, setLanguage] = useState<'Hindi' | 'English'>('Hindi');
  const [visualStyle, setVisualStyle] = useState('Shinkai Twilight Anime');
  const [loading, setLoading] = useState(false);
  const [ttsLoading, setTtsLoading] = useState(false);
  const [error, setError] = useState('');
  const [blueprint, setBlueprint] = useState<StoryBlueprint | null>(null);
  const [voiceAudioUrl, setVoiceAudioUrl] = useState('');
  const [activeSceneIdx, setActiveSceneIdx] = useState(0);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [copyrightConfirmed, setCopyrightConfirmed] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const quota = evaluateStoryQuota(storyText, freeWordsUsed, membershipPlan, isOwner);

  // Render animated anime storyboard preview on Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !blueprint || blueprint.scenes.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let tick = 0;
    const scene = blueprint.scenes[activeSceneIdx] ?? blueprint.scenes[0];

    const draw = () => {
      tick += previewPlaying ? 0.03 : 0.005;
      const w = canvas.width;
      const h = canvas.height;

      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#0b132b');
      grad.addColorStop(0.55, '#1c2541');
      grad.addColorStop(1, '#3a2459');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Parallax horizon & atmospheric particles
      ctx.fillStyle = 'rgba(139, 124, 255, 0.22)';
      for (let i = 0; i < 18; i++) {
        const px = ((i * 73 + tick * 40) % (w + 40)) - 20;
        const py = 40 + ((i * 47 + Math.sin(tick + i) * 18) % (h - 110));
        ctx.beginPath();
        ctx.arc(px, py, 2 + (i % 3), 0, Math.PI * 2);
        ctx.fill();
      }

      // Scene framing overlay
      ctx.fillStyle = 'rgba(9, 13, 22, 0.72)';
      ctx.fillRect(24, h - 108, w - 48, 84);
      ctx.strokeStyle = 'rgba(139, 124, 255, 0.45)';
      ctx.strokeRect(24, h - 108, w - 48, 84);

      ctx.fillStyle = '#a79dff';
      ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        `SCENE ${scene.sceneNumber} · ${scene.cameraMotion} · BGM: ${scene.bgmMood}`,
        40,
        h - 82
      );

      ctx.fillStyle = '#f3f5fa';
      ctx.font = '500 15px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(scene.dialogueLine.slice(0, 74), 40, h - 54);
      ctx.fillStyle = '#9aa8c4';
      ctx.font = '400 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillText(scene.setting.slice(0, 90), 40, h - 34);

      if (previewPlaying) {
        rafId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [blueprint, activeSceneIdx, previewPlaying]);

  const handleGenerateAnime = async () => {
    setError('');
    setSubmittedNotice('');
    if (!quota.allowed) {
      setError(quota.reason ?? 'Word limit exceeded.');
      return;
    }

    setLoading(true);
    try {
      const resp = await fetch('/api/story-to-anime', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storyText, language, visualStyle }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to generate anime storyboard.');
      }
      setBlueprint(data as StoryBlueprint);
      setActiveSceneIdx(0);
      setVoiceAudioUrl('');
      onConsumeFreeWords(quota.wordCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Story generation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateVoice = async () => {
    if (!blueprint?.voiceScript) return;
    setError('');
    setTtsLoading(true);
    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: blueprint.voiceScript,
          style: `Expressive ${language} anime narrator`,
          voiceName: 'Kore',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Voice generation failed.');
      }
      setVoiceAudioUrl(data.audioDataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Voice generation failed.');
    } finally {
      setTtsLoading(false);
    }
  };

  const handleExportProject = () => {
    if (!blueprint) return;
    const blob = new Blob([JSON.stringify(blueprint, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${blueprint.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-anime-blueprint.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSubmitPendingUpload = () => {
    if (!blueprint) return;
    if (!copyrightConfirmed) {
      setError('Please confirm that this story and anime creation are 100% original before submitting.');
      return;
    }
    const totalSecs = blueprint.scenes.reduce((sum, s) => sum + (s.durationSeconds || 15), 0);
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    onSubmitForApproval({
      ownerId: userId,
      uploaderName: userName,
      title: blueprint.title,
      description: blueprint.logline,
      category: 'anime',
      language,
      durationLabel: `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
      storyWordCount: quota.wordCount,
      mediaUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
      copyrightConfirmed: true,
    });
    setSubmittedNotice(
      `"${blueprint.title}" submitted as Pending. It stays private until Owner Admin approval.`
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-white">Story-to-Anime Studio</h1>
          <p className="text-sm text-[#9aa8c4]">
            Write an original story to generate characters, scenes, Hindi/English dialogue, narration audio, and submit for catalog approval.
          </p>
        </div>

        <div className="bg-[#101624] border border-[#1f293d] rounded-xl px-4 py-2.5 text-xs">
          <div className="text-[#9aa8c4]">Free Story Word Allowance</div>
          <div className="font-mono text-sm font-semibold text-white tabular-nums">
            {isOwner || membershipPlan === 'monthly' || membershipPlan === 'quarterly'
              ? 'Unlimited Membership Active'
              : `${quota.freeRemainingBefore.toLocaleString()} / ${FREE_STORY_WORD_LIMIT.toLocaleString()} words left`}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Story Input */}
        <div className="lg:col-span-5 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="story-input-area" className="text-sm font-medium text-white">
                Your Original Story
              </label>
              <span className="text-xs font-mono text-[#9aa8c4] tabular-nums">
                {quota.wordCount.toLocaleString()} words
              </span>
            </div>
            <textarea
              id="story-input-area"
              rows={8}
              value={storyText}
              onChange={(e) => setStoryText(e.target.value)}
              placeholder="Write your original anime story here..."
              className="w-full p-3.5 rounded-xl bg-[#090d16] border border-[#243047] text-sm text-white leading-relaxed focus:outline-none focus:border-[#6d5efc]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="story-lang-select" className="block text-xs text-[#9aa8c4] mb-1">
                Dialogue Language
              </label>
              <select
                id="story-lang-select"
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'Hindi' | 'English')}
                className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
              >
                <option value="Hindi">Hindi</option>
                <option value="English">English</option>
              </select>
            </div>

            <div>
              <label htmlFor="story-style-select" className="block text-xs text-[#9aa8c4] mb-1">
                Visual Style
              </label>
              <select
                id="story-style-select"
                value={visualStyle}
                onChange={(e) => setVisualStyle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
              >
                <option value="Shinkai Twilight Anime">Twilight Anime</option>
                <option value="Dark Fantasy Cel">Dark Fantasy</option>
                <option value="Sci-Fi Mecha">Sci-Fi Mecha</option>
              </select>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-[#2a151b] border border-[#702d3e] text-xs text-[#ffb3c1] space-y-2">
              <p>{error}</p>
              {quota.requiresPaidMembership && (
                <button
                  type="button"
                  onClick={onRequireUpgrade}
                  className="underline font-semibold text-white"
                >
                  Upgrade Membership
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            disabled={loading}
            onClick={handleGenerateAnime}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] disabled:opacity-60 text-white text-sm font-semibold min-h-[44px]"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Generating Anime Breakdown...
              </>
            ) : (
              <>
                <Film className="w-4 h-4" aria-hidden="true" />
                Generate Characters, Scenes & Dialogue
              </>
            )}
          </button>
        </div>

        {/* Right: Preview & Submission */}
        <div className="lg:col-span-7 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-5">
          {!blueprint ? (
            <div className="h-full min-h-[340px] flex flex-col items-center justify-center text-center p-6 space-y-2">
              <Film className="w-10 h-10 text-[#6d5efc]" aria-hidden="true" />
              <h2 className="text-lg font-semibold text-white">Anime Production Canvas Ready</h2>
              <p className="text-sm text-[#9aa8c4] max-w-md">
                Enter your original story on the left to generate a character roster, animated scene storyboard, voice narration, and pending upload package.
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-bold text-white">{blueprint.title}</h2>
                  <p className="text-xs text-[#9aa8c4] mt-1">{blueprint.logline}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleGenerateVoice}
                    disabled={ttsLoading}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161f33] border border-[#273552] text-xs font-medium text-white min-h-[38px]"
                  >
                    <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                    {ttsLoading ? 'Synthesizing...' : 'Generate Voice'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportProject}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#161f33] border border-[#273552] text-xs font-medium text-white min-h-[38px]"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Export Script
                  </button>
                </div>
              </div>

              {/* Animated Storyboard Canvas */}
              <div className="space-y-2">
                <canvas
                  ref={canvasRef}
                  width={680}
                  height={280}
                  data-testid="story-anime-canvas"
                  className="w-full rounded-xl border border-[#243047] bg-[#090d16]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {blueprint.scenes.map((sc, idx) => (
                      <button
                        key={sc.sceneNumber}
                        type="button"
                        onClick={() => setActiveSceneIdx(idx)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap ${
                          activeSceneIdx === idx
                            ? 'bg-[#6d5efc] text-white'
                            : 'bg-[#161f33] text-[#9aa8c4]'
                        }`}
                      >
                        Scene {sc.sceneNumber}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewPlaying((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c2740] text-xs font-medium text-white"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    {previewPlaying ? 'Pause Preview' : 'Animate Preview'}
                  </button>
                </div>
              </div>

              {voiceAudioUrl && (
                <div className="bg-[#090d16] border border-[#243047] rounded-xl p-3">
                  <div className="text-xs text-[#9aa8c4] mb-1.5">Generated Narration Track</div>
                  <audio controls src={voiceAudioUrl} className="w-full h-9" />
                </div>
              )}

              {/* Characters */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {blueprint.characters.map((c) => (
                  <div
                    key={c.name}
                    className="bg-[#0b101c] border border-[#1f293d] rounded-xl p-3 space-y-1"
                  >
                    <div className="text-sm font-semibold text-white">
                      {c.name} · <span className="text-xs text-[#9aa8c4]">{c.role}</span>
                    </div>
                    <div className="text-xs text-[#9aa8c4]">{c.appearance}</div>
                  </div>
                ))}
              </div>

              {/* Pending Upload Submission */}
              <div className="pt-3 border-t border-[#1d273b] space-y-3">
                <label className="flex items-start gap-2.5 text-xs text-[#cbd5eb] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={copyrightConfirmed}
                    onChange={(e) => setCopyrightConfirmed(e.target.checked)}
                    className="mt-0.5 rounded border-[#334466] bg-[#090d16]"
                  />
                  <span>
                    I confirm this story and generated anime contain zero copyrighted third-party material. Submissions stay Private & Pending until Owner review.
                  </span>
                </label>

                <button
                  type="button"
                  onClick={handleSubmitPendingUpload}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#16a34a] hover:bg-[#15803d] text-white text-sm font-semibold min-h-[44px]"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  Submit for Admin Approval
                </button>

                {submittedNotice && (
                  <p className="text-xs text-[#86efac]" role="status">
                    {submittedNotice}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
