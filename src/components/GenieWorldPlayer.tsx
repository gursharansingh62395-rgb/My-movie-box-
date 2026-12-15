import { useEffect, useRef, useState } from 'react';
import { GoogleGenAI } from '@google/genai';
import { Compass, Gamepad2, Loader2, Play, Square } from 'lucide-react';

type MovementKey =
  | 'key_w'
  | 'key_a'
  | 'key_s'
  | 'key_d'
  | 'arrow_up'
  | 'arrow_down'
  | 'arrow_left'
  | 'arrow_right';

const KEY_MAP: Record<string, MovementKey> = {
  KeyW: 'key_w',
  KeyA: 'key_a',
  KeyS: 'key_s',
  KeyD: 'key_d',
  ArrowUp: 'arrow_up',
  ArrowDown: 'arrow_down',
  ArrowLeft: 'arrow_left',
  ArrowRight: 'arrow_right',
};

interface GenieSessionHandle {
  sendKey: (action: 'key_down' | 'key_up', input: MovementKey) => Promise<void>;
  steerWorld: (text: string) => Promise<void>;
  stop: () => Promise<void>;
}

const WORLD_PRESETS = [
  {
    label: 'Obsidian Sky Bridge',
    prompt:
      'First-person walking perspective across a rain-slicked obsidian suspension bridge high above neon-lit canyon waterfalls at twilight, crisp footsteps and thunder ambiance, smooth continuous motion.',
  },
  {
    label: 'Bioluminescent Cavern',
    prompt:
      'First-person glider gliding slowly over a glowing sapphire underground river inside a vast crystal cavern, gentle water splashes and echoing cave breeze, continuous forward camera.',
  },
  {
    label: 'Floating Shrine Courtyard',
    prompt:
      'First-person view walking up stone temple stairs floating above sunset clouds while cherry blossom petals drift across the path, crisp stone footsteps and wind chime acoustics.',
  },
];

export function GenieWorldPlayer() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const handleRef = useRef<GenieSessionHandle | null>(null);
  const cooldownRef = useRef(0);

  const [worldPrompt, setWorldPrompt] = useState(WORLD_PRESETS[0].prompt);
  const [steerPrompt, setSteerPrompt] = useState('A sudden golden meteor shower illuminates the sky.');
  const [status, setStatus] = useState<'idle' | 'connecting' | 'live' | 'ended'>('idle');
  const [error, setError] = useState('');
  const [remainingSec, setRemainingSec] = useState(120);

  const stopSession = async () => {
    const active = handleRef.current;
    handleRef.current = null;
    if (active) {
      await active.stop();
    }
    setStatus('ended');
  };

  // Always call session.complete() on unmount to stop billing
  useEffect(() => {
    return () => {
      if (handleRef.current) {
        void handleRef.current.stop();
        handleRef.current = null;
      }
    };
  }, []);

  // Countdown timer for 120s session cap
  useEffect(() => {
    if (status !== 'live') return;
    setRemainingSec(120);
    const id = setInterval(() => {
      setRemainingSec((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [status]);

  // Keyboard movement listener (WASD / Arrow keys)
  useEffect(() => {
    if (status !== 'live') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const mapped = KEY_MAP[e.code];
      if (mapped && handleRef.current) {
        e.preventDefault();
        void handleRef.current.sendKey('key_down', mapped);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const mapped = KEY_MAP[e.code];
      if (mapped && handleRef.current) {
        void handleRef.current.sendKey('key_up', mapped);
      }
    };
    const onBlur = () => {
      if (!handleRef.current) return;
      (Object.values(KEY_MAP) as MovementKey[]).forEach((k) => {
        void handleRef.current?.sendKey('key_up', k);
      });
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [status]);

  const startWorld = async () => {
    setError('');
    setStatus('connecting');
    try {
      const resp = await fetch('/api/genie/session', { method: 'POST' });
      const data = (await resp.json()) as {
        interactionId?: string;
        authToken?: string;
        error?: string;
      };
      if (!resp.ok || !data.interactionId || !data.authToken) {
        throw new Error(data.error || 'Could not initialize Genie 4 session.');
      }

      const videoEl = videoRef.current;
      if (!videoEl) {
        throw new Error('Video element unavailable.');
      }

      const clientAi = new GoogleGenAI({
        apiKey: data.authToken,
        apiVersion: 'v1beta',
      });

      const session = await clientAi.interactions.connect(data.interactionId, {
        transport: 'webrtc',
      } as Parameters<typeof clientAi.interactions.connect>[1]);

      const transport = (session as unknown as { transport?: { setVideoElement: (v: HTMLVideoElement) => void } }).transport;
      transport?.setVideoElement(videoEl);

      const sessionObj = session as unknown as {
        receive: () => AsyncIterable<{ event_type?: string; error?: { message?: string } }>;
        send: (payload: unknown) => Promise<void>;
        complete: () => Promise<void>;
        detach: () => void;
      };

      const ended = (async () => {
        try {
          for await (const event of sessionObj.receive()) {
            if (event.event_type === 'error') {
              setError(event.error?.message ?? 'Genie 4 session error.');
            } else if (event.event_type === 'interaction.completed') {
              setStatus('ended');
            }
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })();

      await sessionObj.send({
        event_type: 'world_setup',
        world_prompt: { text: worldPrompt },
      });

      const sendKey = (action: 'key_down' | 'key_up', input: MovementKey) =>
        sessionObj.send({ event_type: 'user_action', action, input });

      const steerWorld = async (text: string) => {
        if (Date.now() < cooldownRef.current) return;
        cooldownRef.current = Date.now() + 2000;
        for (let i = 0; i < 10; i++) {
          await sessionObj.send(text);
          await new Promise((r) => setTimeout(r, 150));
        }
      };

      const stop = async () => {
        try {
          await sessionObj.complete();
          await ended;
        } catch {
          sessionObj.detach();
        }
      };

      handleRef.current = { sendKey, steerWorld, stop };
      setStatus('live');
    } catch (err) {
      setStatus('idle');
      setError(err instanceof Error ? err.message : 'Unable to connect Genie 4 world stream.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-white">Create Playable Worlds</h1>
          <p className="text-sm text-[#9aa8c4]">
            Step inside interactive 720p cinematic worlds powered by Genie 4 over WebRTC. Move with WASD or Arrow keys and steer events live.
          </p>
        </div>

        <div className="text-xs font-mono text-[#9aa8c4] bg-[#101624] border border-[#1f293d] rounded-xl px-4 py-2.5 tabular-nums">
          Session Cap: {remainingSec}s remaining
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#9aa8c4]">Cinematic World Presets</span>
            <div className="flex flex-wrap gap-2">
              {WORLD_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => setWorldPrompt(preset.prompt)}
                  className="px-3 py-1.5 rounded-lg bg-[#161f33] hover:bg-[#1f2b47] text-xs text-[#dce3f5] transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="genie-world-prompt" className="block text-sm font-medium text-white">
              World Setup Prompt
            </label>
            <textarea
              id="genie-world-prompt"
              rows={4}
              value={worldPrompt}
              onChange={(e) => setWorldPrompt(e.target.value)}
              className="w-full p-3 rounded-xl bg-[#090d16] border border-[#243047] text-sm text-white"
            />
          </div>

          <div className="flex items-center gap-2">
            {status !== 'live' ? (
              <button
                type="button"
                disabled={status === 'connecting'}
                onClick={startWorld}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] disabled:opacity-60 text-white text-sm font-semibold min-h-[44px]"
              >
                {status === 'connecting' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    Connecting WebRTC...
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                    Launch Playable World
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopSession}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#dc2626] hover:bg-[#b91c1c] text-white text-sm font-semibold min-h-[44px]"
              >
                <Square className="w-4 h-4 fill-current" aria-hidden="true" />
                End World Session
              </button>
            )}
          </div>

          {status === 'live' && (
            <div className="pt-3 border-t border-[#1d273b] space-y-2">
              <label htmlFor="genie-steer-input" className="block text-xs font-medium text-white">
                Steer World Event
              </label>
              <div className="flex gap-2">
                <input
                  id="genie-steer-input"
                  type="text"
                  value={steerPrompt}
                  onChange={(e) => setSteerPrompt(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleRef.current?.steerWorld(steerPrompt)}
                  className="px-3 py-2 rounded-lg bg-[#25324d] hover:bg-[#324366] text-xs font-medium text-white shrink-0"
                >
                  Steer
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-[#2a151b] border border-[#702d3e] text-xs text-[#ffb3c1]" role="alert">
              {error}
            </div>
          )}
        </div>

        {/* Video Stream Viewport */}
        <div className="lg:col-span-8 bg-[#101624] border border-[#1f293d] rounded-2xl p-4 space-y-4">
          <div className="relative aspect-video bg-[#070a11] rounded-xl overflow-hidden border border-[#1f293d]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              data-testid="genie-world-video"
              className="w-full h-full object-cover"
            />
            {status !== 'live' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center space-y-2 bg-[#090d16]/85">
                <Compass className="w-10 h-10 text-[#6d5efc]" aria-hidden="true" />
                <p className="text-base font-semibold text-white">
                  {status === 'connecting'
                    ? 'Opening Genie 4 Live WebRTC Stream...'
                    : 'Genie 4 World Viewport'}
                </p>
                <p className="text-xs text-[#9aa8c4] max-w-md">
                  Requires a billing-enabled GEMINI_API_KEY configured in Settings &gt; Secrets. Press Launch Playable World to start streaming.
                </p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#9aa8c4]">
            <div className="flex items-center gap-2">
              <Gamepad2 className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
              <span>Controls: W/A/S/D move · Arrow keys look</span>
            </div>
            <div className="flex items-center gap-1.5">
              {(['key_w', 'key_a', 'key_s', 'key_d'] as MovementKey[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  disabled={status !== 'live'}
                  onMouseDown={() => void handleRef.current?.sendKey('key_down', k)}
                  onMouseUp={() => void handleRef.current?.sendKey('key_up', k)}
                  className="px-2.5 py-1.5 rounded bg-[#161f33] border border-[#25324c] text-white disabled:opacity-40 font-mono"
                >
                  {k.replace('key_', '').toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
