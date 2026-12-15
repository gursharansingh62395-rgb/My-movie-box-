import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  Check,
  Code2,
  Database,
  Download,
  IndianRupee,
  Lock,
  Mic,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Send,
  Shield,
  Trash2,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import {
  computeRealDatabaseMetrics,
  computeRealFinancialReport,
  type AdminAuditLogEntry,
  type AndroidReleaseConfig,
  type CategorySlug,
  type MembershipLedgerEntry,
  type MembershipPlan,
  type MembershipStatus,
  type MovieTitle,
  type PaymentTransactionItem,
  type PricingSettings,
  type ShadowCharacterPreset,
  type ShadowFunctionItem,
  type ShadowMemoryItem,
  type TakedownReportItem,
  type UploadRequestItem,
} from '../lib/domain';
import { validateShadowFunctionCode } from '../lib/securityLayers';

interface OwnerAdminConsoleProps {
  firebaseUser: User;
  movies: MovieTitle[];
  uploads: UploadRequestItem[];
  takedowns: TakedownReportItem[];
  pricing: PricingSettings;
  categories: string[];
  shadowCharacters: ShadowCharacterPreset[];
  shadowMemories: ShadowMemoryItem[];
  shadowFunctions: ShadowFunctionItem[];
  emergencyLock: boolean;
  transactions: PaymentTransactionItem[];
  memberLedger: MembershipLedgerEntry[];
  adminAuditLog: AdminAuditLogEntry[];
  onDecideUpload: (id: string, decision: 'approved' | 'rejected', note?: string) => void;
  onAddMovie: (movie: MovieTitle) => void;
  onDeleteMovie: (id: string) => void;
  onAddCategory: (name: string) => void;
  onUpdatePricing: (next: PricingSettings) => void;
  onResolveTakedown: (id: string, status: 'resolved' | 'dismissed') => void;
  onSaveShadowCharacter: (char: ShadowCharacterPreset) => void;
  onSwitchShadowCharacter: (id: string) => void;
  onRestoreOriginalShadow: () => void;
  onUpsertShadowMemory: (mem: ShadowMemoryItem) => void;
  onDeleteShadowMemory: (id: string) => void;
  onUpsertShadowFunction: (fn: ShadowFunctionItem) => void;
  onToggleEmergencyLock: () => void;
  onUpdateMemberEntry: (entry: Omit<MembershipLedgerEntry, 'updatedAt'>, recordSettlement: boolean) => void;
  onRefundTransaction: (txId: string) => void;
  onExportBackup: () => void;
}

type AdminTab = 'approval' | 'shadow' | 'catalog' | 'reports' | 'security';
type ShadowVoiceLang = 'hi-IN' | 'pa-IN' | 'en-IN';

interface ChatMsg {
  id: string;
  role: 'admin' | 'shadow';
  text: string;
  suggestedAction?: {
    type: string;
    summary: string;
    payloadJson: string;
  };
}

export function OwnerAdminConsole(props: OwnerAdminConsoleProps) {
  const [tab, setTab] = useState<AdminTab>('approval');
  const [previewUpload, setPreviewUpload] = useState<UploadRequestItem | null>(null);
  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    detail: string;
    onConfirm: () => void;
  } | null>(null);

  // SHADOW AI state
  const activeChar =
    props.shadowCharacters.find((c) => c.isActive) ?? props.shadowCharacters[0];
  const [chatInput, setChatInput] = useState('');
  const [chatMessages, setChatMessages] = useState<ChatMsg[]>([
    {
      id: 'init',
      role: 'shadow',
      text: 'नमस्ते Owner! मैं SHADOW हूँ। यह Console केवल आपके Verified Owner Account के लिए सक्रिय है। आप Pending Approvals, Real Database Reports, या कोई भी Admin Command दे सकते हैं।',
    },
  ]);
  const [shadowLoading, setShadowLoading] = useState(false);
  const [shadowAudioUrl, setShadowAudioUrl] = useState('');
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceLang, setVoiceLang] = useState<ShadowVoiceLang>('hi-IN');
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(true);
  const [ttsError, setTtsError] = useState('');

  // SHADOW Character creator
  const [charPrompt, setCharPrompt] = useState('');
  const [charSpecies, setCharSpecies] = useState<'human' | 'animal' | 'fantasy' | 'robot'>('fantasy');

  // SHADOW Memory editor (add & update)
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [memTitle, setMemTitle] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memCat, setMemCat] = useState<ShadowMemoryItem['category']>('management');

  // SHADOW Expandable Functions
  const [fnRequirement, setFnRequirement] = useState('');
  const [fnStatusMsg, setFnStatusMsg] = useState('');

  // Catalog Manager
  const [newMovieTitle, setNewMovieTitle] = useState('');
  const [newMovieDesc, setNewMovieDesc] = useState('');
  const [newMovieCategory, setNewMovieCategory] = useState<CategorySlug>('movies');
  const [newMovieStreamUrl, setNewMovieStreamUrl] = useState('');
  const [newMoviePosterUrl, setNewMoviePosterUrl] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [monthlyInput, setMonthlyInput] = useState(String(props.pricing.monthlyPriceInr));
  const [quarterlyInput, setQuarterlyInput] = useState(String(props.pricing.threeMonthPriceInr));

  // Manual Member Ledger Form (Owner-Confirmed)
  const [memberLabelInput, setMemberLabelInput] = useState('');
  const [memberPlanInput, setMemberPlanInput] = useState<MembershipPlan>('monthly');
  const [memberStatusInput, setMemberStatusInput] = useState<MembershipStatus>('active');
  const [recordSettlementInput, setRecordSettlementInput] = useState(true);

  // Server Security, Diagnostics & AdMob state
  const [securityEvents, setSecurityEvents] = useState<
    { id: string; layer: string; severity: string; summary: string; ip: string; blocked: boolean; timestamp: string }[]
  >([]);
  const [blockedIpsCount, setBlockedIpsCount] = useState(0);
  const [adMobStatus, setAdMobStatus] = useState<{ connected: boolean; message: string } | null>(null);
  const [diagnostics, setDiagnostics] = useState<{
    serverStatus: string;
    uptimeSeconds: number;
    memoryRssMb: number;
    nodeVersion: string;
    registeredOtpAccounts: number;
    androidRelease?: AndroidReleaseConfig;
    registeredViewers: Array<{
      uid: string;
      channel: 'email' | 'sms';
      maskedIdentifier: string;
      displayName: string;
      membershipPlan: 'free' | 'monthly' | 'quarterly';
      lastLoginAt: string;
    }>;
    providerStatus: {
      geminiConfigured: boolean;
      resendConfigured: boolean;
      twilioConfigured: boolean;
      msg91Configured: boolean;
      adMobConfigured: boolean;
    };
  } | null>(null);

  // Android App Release & Automatic Update Manager
  const [relVersionCode, setRelVersionCode] = useState('1');
  const [relVersionName, setRelVersionName] = useState('1.0.0');
  const [relUpdateMode, setRelUpdateMode] = useState<'flexible' | 'immediate'>('flexible');
  const [relApkUrl, setRelApkUrl] = useState('');
  const [relNotes, setRelNotes] = useState('');
  const [relStatusMsg, setRelStatusMsg] = useState('');

  const metrics = computeRealDatabaseMetrics({
    movies: props.movies,
    uploads: props.uploads,
    takedowns: props.takedowns,
    securityAlertsCount: securityEvents.filter((e) => e.blocked).length,
  });

  const financialReport = computeRealFinancialReport({
    transactions: props.transactions,
    members: props.memberLedger,
  });

  const getOwnerAuthHeader = async () => {
    const token = await props.firebaseUser.getIdToken();
    return {
      'Content-Type': 'application/json',
      'X-Requested-With': 'MYMOVIES-SPA',
      Authorization: `Bearer ${token}`,
    };
  };

  useEffect(() => {
    let active = true;
    const loadServerStatus = async () => {
      try {
        const headers = await getOwnerAuthHeader();
        const [secResp, adResp, diagResp] = await Promise.all([
          fetch('/api/security/status', { headers, credentials: 'include' }),
          fetch('/api/admob/status', { headers, credentials: 'include' }),
          fetch('/api/owner/diagnostics', { headers, credentials: 'include' }),
        ]);
        if (active && secResp.ok) {
          const secData = await secResp.json();
          setSecurityEvents(secData.recentEvents ?? []);
          setBlockedIpsCount(secData.activeBlockedIps ?? 0);
        }
        if (active && adResp.ok) {
          setAdMobStatus(await adResp.json());
        }
        if (active && diagResp.ok) {
          const diagData = await diagResp.json();
          setDiagnostics(diagData);
          if (diagData.androidRelease) {
            setRelVersionCode(String(diagData.androidRelease.latestVersionCode));
            setRelVersionName(String(diagData.androidRelease.latestVersionName));
            setRelUpdateMode(diagData.androidRelease.updateMode);
            setRelApkUrl(String(diagData.androidRelease.apkDownloadUrl || ''));
            setRelNotes(String(diagData.androidRelease.releaseNotes || ''));
          }
        }
      } catch {
        // ignore transient fetch errors
      }
    };
    void loadServerStatus();
    return () => {
      active = false;
    };
  }, [tab]);

  const speakShadowReply = async (text: string) => {
    setTtsError('');
    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MYMOVIES-SPA',
        },
        credentials: 'include',
        body: JSON.stringify({
          text: text.slice(0, 600),
          style: `${activeChar?.voiceStyle || 'Calm poised administrator'} (${voiceLang})`,
          voiceName: 'Charon',
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setTtsError(data.error || 'Voice playback unavailable.');
        return;
      }
      if (data.audioDataUrl) {
        setShadowAudioUrl(data.audioDataUrl);
      }
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : 'Unable to reach voice synthesis.');
    }
  };

  const askShadow = async (textOverride?: string) => {
    const prompt = (textOverride ?? chatInput).trim();
    if (!prompt) return;
    if (!textOverride) setChatInput('');

    const historySnapshot = chatMessages.slice(-8).map((m) => ({ role: m.role, text: m.text }));
    setChatMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'admin', text: prompt }]);
    setShadowLoading(true);
    try {
      const headers = await getOwnerAuthHeader();
      const resp = await fetch('/api/shadow/chat', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          message: prompt,
          voiceLanguage: voiceLang,
          conversationHistory: historySnapshot,
          character: activeChar,
          memories: props.shadowMemories,
          liveMetrics: {
            catalog: metrics,
            financial: financialReport,
            pricing: props.pricing,
            emergencyLock: props.emergencyLock,
            registeredOtpAccounts: diagnostics?.registeredOtpAccounts ?? 0,
            androidRelease: diagnostics?.androidRelease ?? null,
          },
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'SHADOW AI request failed.');
      const replyText = String(data.reply || 'Command processed.');
      setChatMessages((prev) => [
        ...prev,
        {
          id: `s-${Date.now()}`,
          role: 'shadow',
          text: replyText,
          suggestedAction: data.suggestedAction?.type !== 'none' ? data.suggestedAction : undefined,
        },
      ]);
      if (autoSpeakReplies) {
        void speakShadowReply(replyText);
      }
    } catch (err) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'shadow',
          text: err instanceof Error ? err.message : 'Unable to reach SHADOW backend.',
        },
      ]);
    } finally {
      setShadowLoading(false);
    }
  };

  const startPushToTalk = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setTtsError('Browser microphone speech recognition is unavailable on this device.');
      return;
    }
    const rec = new SpeechRec() as {
      lang: string;
      onresult: (ev: { results: { [idx: number]: { [idx: number]: { transcript: string } } } }) => void;
      onend: () => void;
      start: () => void;
    };
    rec.lang = voiceLang;
    setVoiceListening(true);
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript;
      if (transcript) void askShadow(transcript);
    };
    rec.onend = () => setVoiceListening(false);
    rec.start();
  };

  const handleCreateCustomCharacter = async () => {
    if (!charPrompt.trim()) return;
    try {
      const headers = await getOwnerAuthHeader();
      const resp = await fetch('/api/shadow/character', {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt: charPrompt.trim(), species: charSpecies }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error);
      props.onSaveShadowCharacter({
        id: `char-${Date.now()}`,
        name: data.name || 'Custom SHADOW',
        species: charSpecies,
        hair: data.hair || 'Silver',
        eyes: data.eyes || 'Sapphire',
        outfit: data.outfit || 'Obsidian Cloak',
        voiceStyle: data.voiceStyle || 'Calm strategist',
        personality: data.personality || 'Loyal to Owner.',
        avatarUrl: activeChar.avatarUrl,
        isActive: true,
        isOriginal: false,
      });
      setCharPrompt('');
    } catch (err) {
      setFnStatusMsg(err instanceof Error ? err.message : 'Character generation error.');
    }
  };

  const handleProposeFunction = async () => {
    if (!fnRequirement.trim()) return;
    setFnStatusMsg('');
    try {
      const headers = await getOwnerAuthHeader();
      const resp = await fetch('/api/shadow/propose-function', {
        method: 'POST',
        headers,
        body: JSON.stringify({ requirement: fnRequirement.trim() }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error);
      props.onUpsertShadowFunction({
        id: `fn-${Date.now()}`,
        name: data.name || 'customAdminHelper',
        description: data.description || fnRequirement.trim(),
        proposedCode: data.proposedCode || '',
        testStatus: 'untested',
        approvalStatus: 'draft',
        enabled: false,
        createdAt: new Date().toISOString(),
      });
      setFnRequirement('');
      setFnStatusMsg('Drafted new function. Run security test and review code before approving.');
    } catch (err) {
      setFnStatusMsg(err instanceof Error ? err.message : 'Failed to propose function.');
    }
  };

  const pendingQueue = props.uploads.filter((u) => u.status === 'pending');

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-white">Owner Control Center &amp; SHADOW AI</h1>
          <p className="text-sm text-[#9aa8c4]">
            Authenticated exclusively as {props.firebaseUser.email}. Every sensitive change requires Owner confirmation.
          </p>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {(
            [
              { id: 'approval', label: 'Approval Center' },
              { id: 'shadow', label: 'SHADOW AI' },
              { id: 'catalog', label: 'Catalog & Pricing' },
              { id: 'reports', label: 'Real-Time Reports' },
              { id: 'security', label: '10-Layer Security' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 min-h-[40px] ${
                tab === t.id ? 'bg-[#6d5efc] text-white' : 'bg-[#131b2c] text-[#9aa8c4] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: APPROVAL CENTER (inspired by user's attached HTML) */}
      {tab === 'approval' && (
        <div className="space-y-5">
          <div className="grid grid-cols-3 gap-4">
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4">
              <div className="text-xs text-[#9aa8c4]">Pending Approval</div>
              <div className="text-2xl font-bold font-mono text-white mt-1 tabular-nums">
                {metrics.pendingUploads}
              </div>
            </div>
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4">
              <div className="text-xs text-[#9aa8c4]">Approved</div>
              <div className="text-2xl font-bold font-mono text-[#2ecc91] mt-1 tabular-nums">
                {metrics.approvedUploads}
              </div>
            </div>
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4">
              <div className="text-xs text-[#9aa8c4]">Rejected</div>
              <div className="text-2xl font-bold font-mono text-[#ff647c] mt-1 tabular-nums">
                {metrics.rejectedUploads}
              </div>
            </div>
          </div>

          <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-white">User Uploads — Admin Review</h2>
              <p className="text-xs text-[#9aa8c4]">
                Every video stays private until you verify copyright compliance and approve publication.
              </p>
            </div>

            {pendingQueue.length === 0 ? (
              <div className="py-10 text-center text-sm text-[#9aa8c4]">
                No pending uploads in moderation queue.
              </div>
            ) : (
              <div className="divide-y divide-[#1c263b]">
                {pendingQueue.map((item) => (
                  <article key={item.id} className="py-4 first:pt-0 last:pb-0 flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <h3 className="text-base font-semibold text-white">{item.title}</h3>
                      <div className="text-xs text-[#9aa8c4]">
                        Uploader: {item.uploaderName} · {item.category} · {item.language} · {item.durationLabel} ·{' '}
                        <span className="tabular-nums">{item.storyWordCount} words</span>
                      </div>
                      <p className="text-xs text-[#b5c2db]">{item.description}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewUpload(item)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1b253b] text-xs font-medium text-white min-h-[38px]"
                      >
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        Preview
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmModal({
                            title: 'Confirm Video Publication',
                            detail: `Approve "${item.title}" by ${item.uploaderName} and publish it to the MY MOVIES streaming catalog?`,
                            onConfirm: () => props.onDecideUpload(item.id, 'approved', 'Approved by Owner'),
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2ecc91] text-[#052417] text-xs font-bold min-h-[38px]"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmModal({
                            title: 'Confirm Upload Rejection',
                            detail: `Reject "${item.title}" and keep it excluded from public streaming?`,
                            onConfirm: () => props.onDecideUpload(item.id, 'rejected', 'Rejected by Owner'),
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#3b1c29] border border-[#6e3345] text-[#ffb3c1] text-xs font-bold min-h-[38px]"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                        Reject
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SHADOW AI PRIVATE ADMINISTRATOR */}
      {tab === 'shadow' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Character Portrait, Customizer & Memory */}
          <div className="lg:col-span-5 space-y-5">
            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-4">
                <img
                  src={activeChar.avatarUrl}
                  alt={`${activeChar.name} anime administrator portrait`}
                  referrerPolicy="no-referrer"
                  className="w-24 h-24 rounded-2xl object-cover border border-[#2c3b59] shrink-0"
                />
                <div className="min-w-0 space-y-1">
                  <h2 className="text-xl font-bold text-white">{activeChar.name}</h2>
                  <p className="text-xs text-[#9aa8c4]">
                    {activeChar.hair} · {activeChar.eyes}
                  </p>
                  <p className="text-xs text-[#cbd5eb]">{activeChar.outfit}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {props.shadowCharacters.map((ch) => (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => props.onSwitchShadowCharacter(ch.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                      ch.isActive ? 'bg-[#6d5efc] text-white' : 'bg-[#161f33] text-[#9aa8c4]'
                    }`}
                  >
                    {ch.name}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={props.onRestoreOriginalShadow}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#192338] text-xs text-[#cbd5eb]"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  Restore Original
                </button>
              </div>

              <div className="pt-3 border-t border-[#1d273b] space-y-2.5">
                <div className="text-xs font-semibold text-white">Create Original Character Preset</div>
                <div className="flex gap-2">
                  <select
                    aria-label="Character species"
                    value={charSpecies}
                    onChange={(e) =>
                      setCharSpecies(e.target.value as 'human' | 'animal' | 'fantasy' | 'robot')
                    }
                    className="px-2.5 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                  >
                    <option value="fantasy">Fantasy</option>
                    <option value="human">Human</option>
                    <option value="animal">Animal</option>
                    <option value="robot">Robot</option>
                  </select>
                  <input
                    type="text"
                    value={charPrompt}
                    onChange={(e) => setCharPrompt(e.target.value)}
                    placeholder="Describe original look & voice..."
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={handleCreateCustomCharacter}
                    className="px-3 py-2 rounded-lg bg-[#6d5efc] text-xs font-semibold text-white shrink-0"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>

            {/* SHADOW Memory Vault (View, Add, Edit, Delete) */}
            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-white">SHADOW Memory Vault</h3>
                {editingMemId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingMemId(null);
                      setMemTitle('');
                      setMemContent('');
                    }}
                    className="text-xs text-[#9aa8c4] hover:text-white"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {props.shadowMemories.map((mem) => (
                  <div
                    key={mem.id}
                    className={`p-3 rounded-xl bg-[#0b101c] border flex items-start justify-between gap-2 ${
                      editingMemId === mem.id ? 'border-[#6d5efc]' : 'border-[#1f293d]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white">
                        {mem.title} · <span className="text-[#9aa8c4]">{mem.category}</span>
                      </div>
                      <p className="text-xs text-[#9aa8c4] mt-0.5">{mem.content}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMemId(mem.id);
                          setMemTitle(mem.title);
                          setMemContent(mem.content);
                          setMemCat(mem.category);
                        }}
                        aria-label={`Edit memory ${mem.title}`}
                        className="text-[#a79dff] hover:text-white p-1"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (editingMemId === mem.id) {
                            setEditingMemId(null);
                            setMemTitle('');
                            setMemContent('');
                          }
                          props.onDeleteShadowMemory(mem.id);
                        }}
                        aria-label={`Delete memory ${mem.title}`}
                        className="text-[#ff8da1] p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2 pt-2 border-t border-[#1d273b]">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={memTitle}
                    onChange={(e) => setMemTitle(e.target.value)}
                    placeholder="Memory title"
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                  />
                  <select
                    aria-label="Memory category"
                    value={memCat}
                    onChange={(e) => setMemCat(e.target.value as ShadowMemoryItem['category'])}
                    className="px-2 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                  >
                    <option value="management">Management</option>
                    <option value="preference">Preference</option>
                    <option value="music">Music</option>
                    <option value="context">Context</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={memContent}
                    onChange={(e) => setMemContent(e.target.value)}
                    placeholder="Remember preference or directive..."
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!memTitle.trim() || !memContent.trim()) return;
                      props.onUpsertShadowMemory({
                        id: editingMemId ?? `mem-${Date.now()}`,
                        category: memCat,
                        title: memTitle.trim(),
                        content: memContent.trim(),
                        pinned: true,
                        updatedAt: new Date().toISOString(),
                      });
                      setEditingMemId(null);
                      setMemTitle('');
                      setMemContent('');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#1c263b] text-xs font-medium text-white shrink-0"
                  >
                    {editingMemId ? 'Update' : 'Store'}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right: Private Chat, Voice & Expandable Functions */}
          <div className="lg:col-span-7 space-y-5">
            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-white">SHADOW Private Chat &amp; Voice</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="SHADOW Voice Language"
                    value={voiceLang}
                    onChange={(e) => setVoiceLang(e.target.value as ShadowVoiceLang)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white min-h-[36px]"
                  >
                    <option value="hi-IN">Hindi (hi-IN)</option>
                    <option value="pa-IN">Punjabi (pa-IN)</option>
                    <option value="en-IN">English (en-IN)</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setAutoSpeakReplies((v) => !v)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border min-h-[36px] ${
                      autoSpeakReplies
                        ? 'bg-[#1c263b] border-[#6d5efc] text-white'
                        : 'bg-[#090d16] border-[#243047] text-[#9aa8c4]'
                    }`}
                  >
                    Voice + Text: {autoSpeakReplies ? 'ON' : 'OFF'}
                  </button>
                  <button
                    type="button"
                    onClick={startPushToTalk}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[36px] ${
                      voiceListening ? 'bg-[#dc2626] text-white' : 'bg-[#6d5efc] text-white'
                    }`}
                  >
                    <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                    {voiceListening ? 'Listening...' : 'Push-to-Talk'}
                  </button>
                </div>
              </div>

              <div className="h-72 overflow-y-auto bg-[#090d16] border border-[#1f293d] rounded-xl p-4 space-y-3">
                {chatMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`p-3 rounded-xl max-w-[88%] text-sm space-y-2 ${
                      m.role === 'admin'
                        ? 'ml-auto bg-[#4b3fd8] text-white'
                        : 'bg-[#151e31] text-[#e5ebf7]'
                    }`}
                  >
                    <p className="leading-relaxed whitespace-pre-wrap">{m.text}</p>
                    {m.role === 'shadow' && (
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void speakShadowReply(m.text)}
                          className="inline-flex items-center gap-1 text-[11px] text-[#a79dff] hover:text-white"
                        >
                          <Volume2 className="w-3 h-3" aria-hidden="true" />
                          Speak Reply
                        </button>
                      </div>
                    )}
                    {m.suggestedAction && (
                      <div className="p-2.5 rounded-lg bg-[#0c1220] border border-[#2c3b59] space-y-2">
                        <div className="text-xs font-semibold text-white">
                          Proposed Admin Action: {m.suggestedAction.summary}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmModal({
                              title: 'Confirm SHADOW Admin Command',
                              detail: m.suggestedAction!.summary,
                              onConfirm: () => {
                                let payload: Record<string, unknown> = {};
                                try {
                                  payload = m.suggestedAction?.payloadJson
                                    ? (JSON.parse(m.suggestedAction.payloadJson) as Record<string, unknown>)
                                    : {};
                                } catch {
                                  payload = {};
                                }
                                const actionType = m.suggestedAction?.type;
                                if (actionType === 'approve_next_upload' && pendingQueue[0]) {
                                  props.onDecideUpload(pendingQueue[0].id, 'approved', 'Approved via SHADOW');
                                } else if (actionType === 'create_category') {
                                  const name = String(payload.name || payload.category || 'Curated Specials');
                                  props.onAddCategory(name);
                                } else if (actionType === 'update_pricing') {
                                  const monthly = Number(payload.monthlyPriceInr) || props.pricing.monthlyPriceInr;
                                  const quarterly =
                                    Number(payload.threeMonthPriceInr) || props.pricing.threeMonthPriceInr;
                                  props.onUpdatePricing({
                                    ...props.pricing,
                                    monthlyPriceInr: Math.max(1, monthly),
                                    threeMonthPriceInr: Math.max(1, quarterly),
                                  });
                                } else if (actionType === 'toggle_emergency_lock') {
                                  props.onToggleEmergencyLock();
                                } else if (actionType === 'add_memory') {
                                  props.onUpsertShadowMemory({
                                    id: `mem-${Date.now()}`,
                                    category: 'management',
                                    title: String(payload.title || 'Owner Directive'),
                                    content: String(payload.content || m.suggestedAction?.summary || ''),
                                    pinned: true,
                                    updatedAt: new Date().toISOString(),
                                  });
                                } else if (actionType === 'open_tab') {
                                  const targetTab = String(payload.tab || 'reports') as AdminTab;
                                  if (['approval', 'shadow', 'catalog', 'reports', 'security'].includes(targetTab)) {
                                    setTab(targetTab);
                                  }
                                }
                              },
                            })
                          }
                          className="px-3 py-1 rounded bg-[#2ecc91] text-[#052417] text-xs font-bold"
                        >
                          Confirm &amp; Execute
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {shadowLoading && (
                  <div className="text-xs text-[#9aa8c4]">SHADOW is analyzing live database state...</div>
                )}
              </div>

              {ttsError && <p className="text-xs text-[#ff8da1]">{ttsError}</p>}
              {shadowAudioUrl && <audio controls autoPlay src={shadowAudioUrl} className="w-full h-9" />}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void askShadow();
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Ask SHADOW for real reports or propose an admin action..."
                  className="flex-1 min-w-0 px-3.5 py-2.5 rounded-xl bg-[#090d16] border border-[#243047] text-sm text-white"
                />
                <button
                  type="submit"
                  disabled={shadowLoading}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] text-white text-sm font-semibold shrink-0"
                >
                  <Send className="w-4 h-4" aria-hidden="true" />
                  Send
                </button>
              </form>
            </div>

            {/* Expandable Functions Section with Code Review & Approval Gate */}
            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Code2 className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
                <h3 className="text-base font-semibold text-white">
                  SHADOW Expandable Functions (Review &amp; Approval Required)
                </h3>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={fnRequirement}
                  onChange={(e) => setFnRequirement(e.target.value)}
                  placeholder="Describe a new helper function for SHADOW to draft..."
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                />
                <button
                  type="button"
                  onClick={handleProposeFunction}
                  className="px-3.5 py-2 rounded-lg bg-[#1c263b] text-xs font-semibold text-white shrink-0"
                >
                  Draft Code
                </button>
              </div>
              {fnStatusMsg && <p className="text-xs text-[#9ee6c7]">{fnStatusMsg}</p>}

              <div className="space-y-3">
                {props.shadowFunctions.map((fn) => (
                  <div key={fn.id} className="bg-[#090d16] border border-[#243047] rounded-xl p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-sm font-mono font-semibold text-white">{fn.name}</span>
                        <span className="text-xs text-[#9aa8c4] ml-2">
                          Test: {fn.testStatus} · Approval: {fn.approvalStatus} · {fn.enabled ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const check = validateShadowFunctionCode(fn.proposedCode);
                            props.onUpsertShadowFunction({
                              ...fn,
                              testStatus: check.valid ? 'passed' : 'failed',
                            });
                            setFnStatusMsg(
                              check.valid
                                ? `${fn.name} passed static security sandbox check.`
                                : `${fn.name} failed check: ${check.issues.join(' ')}`
                            );
                          }}
                          className="px-2.5 py-1 rounded bg-[#1b253b] text-xs text-white"
                        >
                          Run Test
                        </button>
                        {fn.approvalStatus !== 'approved' && (
                          <button
                            type="button"
                            disabled={fn.testStatus !== 'passed'}
                            onClick={() =>
                              setConfirmModal({
                                title: `Approve Function ${fn.name}`,
                                detail: 'Confirm you have reviewed the generated code and want to activate it in SHADOW.',
                                onConfirm: () =>
                                  props.onUpsertShadowFunction({
                                    ...fn,
                                    approvalStatus: 'approved',
                                    enabled: true,
                                  }),
                              })
                            }
                            className="px-2.5 py-1 rounded bg-[#2ecc91] disabled:opacity-40 text-[#052417] text-xs font-bold"
                          >
                            Approve &amp; Enable
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-[#9aa8c4]">{fn.description}</p>
                    <pre className="p-2.5 rounded-lg bg-[#0d1322] text-[11px] font-mono text-[#cbd5eb] overflow-x-auto">
                      {fn.proposedCode}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CATALOG, CATEGORIES & PRICING */}
      {tab === 'catalog' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-6 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
            <h2 className="text-lg font-semibold text-white">Upload Movie to Catalog</h2>
            <div className="space-y-3">
              <input
                type="text"
                placeholder="Movie / Anime Title"
                value={newMovieTitle}
                onChange={(e) => setNewMovieTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
              />
              <textarea
                rows={2}
                placeholder="Synopsis"
                value={newMovieDesc}
                onChange={(e) => setNewMovieDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
              />
              <div className="grid grid-cols-2 gap-3">
                <select
                  aria-label="New movie category"
                  value={newMovieCategory}
                  onChange={(e) => setNewMovieCategory(e.target.value as CategorySlug)}
                  className="px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
                >
                  <option value="movies">Movies</option>
                  <option value="anime">Anime</option>
                  <option value="hindi_dubbed">Hindi Dubbed</option>
                  <option value="web_series">Web Series</option>
                </select>
                <input
                  type="url"
                  placeholder="Poster URL (optional)"
                  value={newMoviePosterUrl}
                  onChange={(e) => setNewMoviePosterUrl(e.target.value)}
                  className="px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
                />
              </div>
              <input
                type="url"
                placeholder="Licensed Stream MP4/HLS URL"
                value={newMovieStreamUrl}
                onChange={(e) => setNewMovieStreamUrl(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
              />
              <button
                type="button"
                onClick={() => {
                  if (!newMovieTitle.trim() || !newMovieStreamUrl.trim()) return;
                  props.onAddMovie({
                    id: `movie-${Date.now()}`,
                    title: newMovieTitle.trim(),
                    description: newMovieDesc.trim() || 'Owner curated release.',
                    category: newMovieCategory,
                    genres: ['Curated'],
                    languages: ['Hindi', 'English'],
                    subtitles: ['English', 'Hindi'],
                    qualities: ['720p', '1080p'],
                    posterUrl:
                      newMoviePosterUrl.trim() ||
                      '/src/assets/images/poster_crimson_horizon_1797335495198.jpg',
                    streamUrl: newMovieStreamUrl.trim(),
                    durationSeconds: 1800,
                    releaseYear: 2026,
                    isFeatured: false,
                    isPopular: true,
                    isLatest: true,
                    viewsCount: 0,
                    downloadsCount: 0,
                    licenseNotice: 'Owner Approved Licensed Stream',
                    createdBy: props.firebaseUser.uid,
                  });
                  setNewMovieTitle('');
                  setNewMovieDesc('');
                  setNewMovieStreamUrl('');
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6d5efc] text-white text-sm font-semibold"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                Publish Movie
              </button>
            </div>

            <div className="pt-3 border-t border-[#1d273b] space-y-2">
              <div className="text-xs font-medium text-[#9aa8c4]">Existing Catalog ({props.movies.length})</div>
              <div className="max-h-52 overflow-y-auto divide-y divide-[#1a2336]">
                {props.movies.map((m) => (
                  <div key={m.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                    <span className="text-white truncate">{m.title}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmModal({
                          title: `Delete "${m.title}"`,
                          detail: 'Remove this title from the public streaming catalog?',
                          onConfirm: () => props.onDeleteMovie(m.id),
                        })
                      }
                      className="text-[#ff8da1] hover:underline shrink-0"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-5">
            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
              <h2 className="text-lg font-semibold text-white">Membership Pricing &amp; AdMob Settings</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="price-monthly" className="block text-xs text-[#9aa8c4] mb-1">
                    Monthly Price (INR ₹)
                  </label>
                  <input
                    id="price-monthly"
                    type="number"
                    min={1}
                    value={monthlyInput}
                    onChange={(e) => setMonthlyInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm font-mono text-white"
                  />
                </div>
                <div>
                  <label htmlFor="price-quarterly" className="block text-xs text-[#9aa8c4] mb-1">
                    Three-Month Price (INR ₹)
                  </label>
                  <input
                    id="price-quarterly"
                    type="number"
                    min={1}
                    value={quarterlyInput}
                    onChange={(e) => setQuarterlyInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm font-mono text-white"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  setConfirmModal({
                    title: 'Update Membership Plans',
                    detail: `Set Monthly to ₹${monthlyInput} and Three-Month to ₹${quarterlyInput}?`,
                    onConfirm: () =>
                      props.onUpdatePricing({
                        ...props.pricing,
                        monthlyPriceInr: Math.max(1, Number(monthlyInput) || 100),
                        threeMonthPriceInr: Math.max(1, Number(quarterlyInput) || 400),
                      }),
                  })
                }
                className="px-4 py-2 rounded-xl bg-[#6d5efc] text-white text-sm font-semibold"
              >
                Save Pricing
              </button>
            </div>

            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
              <h2 className="text-lg font-semibold text-white">Categories &amp; Takedowns</h2>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="New category name"
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!newCategoryName.trim()) return;
                    props.onAddCategory(newCategoryName.trim());
                    setNewCategoryName('');
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#1c263b] text-xs font-semibold text-white"
                >
                  Create Category
                </button>
              </div>
              <div className="text-xs text-[#9aa8c4]">Active: {props.categories.join(' · ')}</div>

              {props.takedowns.length > 0 && (
                <div className="pt-2 border-t border-[#1d273b] space-y-2">
                  <div className="text-xs font-semibold text-[#eab308]">Copyright Takedown Queue</div>
                  {props.takedowns.map((t) => (
                    <div key={t.id} className="p-2.5 rounded-lg bg-[#090d16] border border-[#243047] flex items-center justify-between gap-2 text-xs">
                      <div>
                        <div className="text-white font-medium">{t.movieTitle}</div>
                        <div className="text-[#9aa8c4]">{t.reason} ({t.status})</div>
                      </div>
                      {t.status === 'open' && (
                        <button
                          type="button"
                          onClick={() => props.onResolveTakedown(t.id, 'resolved')}
                          className="px-2.5 py-1 rounded bg-[#dc2626] text-white font-medium"
                        >
                          Resolve
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: REAL-TIME DATABASE, FINANCIAL & DIAGNOSTIC REPORTS */}
      {tab === 'reports' && (
        <div className="space-y-6">
          {/* Catalog & Operations Metrics */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4">
              <div className="text-xs text-[#9aa8c4]">Catalog Titles</div>
              <div className="text-2xl font-bold font-mono text-white mt-1 tabular-nums">
                {metrics.totalCatalogTitles}
              </div>
            </div>
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4">
              <div className="text-xs text-[#9aa8c4]">Recorded Movie Views</div>
              <div className="text-2xl font-bold font-mono text-white mt-1 tabular-nums">
                {metrics.totalViews.toLocaleString()}
              </div>
            </div>
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4">
              <div className="text-xs text-[#9aa8c4]">Recorded Offline Saves</div>
              <div className="text-2xl font-bold font-mono text-white mt-1 tabular-nums">
                {metrics.totalDownloads.toLocaleString()}
              </div>
            </div>
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4">
              <div className="text-xs text-[#9aa8c4]">Open Copyright Reports</div>
              <div className="text-2xl font-bold font-mono text-white mt-1 tabular-nums">
                {metrics.openTakedowns}
              </div>
            </div>
          </div>

          {/* Financial Report System */}
          <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <IndianRupee className="w-4 h-4 text-[#2ecc91]" aria-hidden="true" />
                <h2 className="text-base font-semibold text-white">Real Financial &amp; Subscription Report</h2>
              </div>
              <span className="text-xs text-[#9aa8c4]">
                Zero estimated numbers — totals reflect recorded transactions only
              </span>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs text-[#9aa8c4]">Total Revenue</div>
                <div className="text-xl font-bold font-mono text-[#2ecc91] mt-1 tabular-nums">
                  ₹{financialReport.totalRevenueInr.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs text-[#9aa8c4]">Daily Revenue</div>
                <div className="text-xl font-bold font-mono text-white mt-1 tabular-nums">
                  ₹{financialReport.dailyRevenueInr.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs text-[#9aa8c4]">Monthly Revenue</div>
                <div className="text-xl font-bold font-mono text-white mt-1 tabular-nums">
                  ₹{financialReport.monthlyRevenueInr.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs text-[#9aa8c4]">Subscription Income</div>
                <div className="text-xl font-bold font-mono text-white mt-1 tabular-nums">
                  ₹{financialReport.subscriptionIncomeInr.toLocaleString('en-IN')}
                </div>
              </div>
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs text-[#9aa8c4]">Active Paid Members</div>
                <div className="text-xl font-bold font-mono text-[#2ecc91] mt-1 tabular-nums">
                  {financialReport.activeMembersCount}
                </div>
              </div>
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs text-[#9aa8c4]">Expired Memberships</div>
                <div className="text-xl font-bold font-mono text-[#eab308] mt-1 tabular-nums">
                  {financialReport.expiredMembersCount}
                </div>
              </div>
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs text-[#9aa8c4]">Refunds Recorded</div>
                <div className="text-xl font-bold font-mono text-[#ff8da1] mt-1 tabular-nums">
                  {financialReport.refundedCount} (₹{financialReport.refundedAmountInr})
                </div>
              </div>
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs text-[#9aa8c4]">Pending Payments</div>
                <div className="text-xl font-bold font-mono text-white mt-1 tabular-nums">
                  {financialReport.pendingPaymentsCount}
                </div>
              </div>
            </div>
          </div>

          {/* User & Membership Management */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#a79dff]" aria-hidden="true" />
                <h2 className="text-base font-semibold text-white">User &amp; Membership Management</h2>
              </div>
              <div className="text-xs text-[#9aa8c4]">
                Verified OTP Accounts in Session: <span className="font-mono text-white">{diagnostics?.registeredOtpAccounts ?? 0}</span>
              </div>

              {diagnostics && diagnostics.registeredViewers.length > 0 && (
                <div className="space-y-1.5 max-h-36 overflow-y-auto">
                  {diagnostics.registeredViewers.map((viewer) => (
                    <div
                      key={viewer.uid}
                      className="p-2.5 rounded-lg bg-[#090d16] border border-[#1f293d] flex items-center justify-between text-xs"
                    >
                      <div>
                        <span className="text-white font-medium">{viewer.maskedIdentifier}</span>
                        <span className="text-[#9aa8c4] ml-2">({viewer.channel.toUpperCase()})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setMemberLabelInput(viewer.maskedIdentifier)}
                        className="text-[#a79dff] hover:text-white"
                      >
                        Manage Plan
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="pt-2 border-t border-[#1d273b] space-y-2">
                <div className="text-xs font-medium text-white">Owner-Confirmed Membership Update</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={memberLabelInput}
                    onChange={(e) => setMemberLabelInput(e.target.value)}
                    placeholder="User masked email/phone"
                    className="px-2.5 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                  />
                  <select
                    aria-label="Member plan"
                    value={memberPlanInput}
                    onChange={(e) => setMemberPlanInput(e.target.value as MembershipPlan)}
                    className="px-2.5 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                  >
                    <option value="monthly">Monthly (₹{props.pricing.monthlyPriceInr})</option>
                    <option value="quarterly">Three-Month (₹{props.pricing.threeMonthPriceInr})</option>
                    <option value="free">Free Tier</option>
                  </select>
                  <select
                    aria-label="Member status"
                    value={memberStatusInput}
                    onChange={(e) => setMemberStatusInput(e.target.value as MembershipStatus)}
                    className="px-2.5 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                  >
                    <option value="active">Active</option>
                    <option value="expired">Expired</option>
                    <option value="none">None</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs text-[#9aa8c4]">
                    <input
                      type="checkbox"
                      checked={recordSettlementInput}
                      onChange={(e) => setRecordSettlementInput(e.target.checked)}
                    />
                    Record settled payment in ledger
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const cleanLabel = memberLabelInput.trim();
                      if (!cleanLabel) return;
                      setConfirmModal({
                        title: 'Confirm Membership Change',
                        detail: `Set ${cleanLabel} to ${memberPlanInput} (${memberStatusInput})${
                          recordSettlementInput && memberStatusInput === 'active' && memberPlanInput !== 'free'
                            ? ' and record settled payment?'
                            : '?'
                        }`,
                        onConfirm: () => {
                          props.onUpdateMemberEntry(
                            {
                              userId: `usr-${cleanLabel.toLowerCase().replace(/[^a-z0-9]/g, '')}`,
                              userLabel: cleanLabel,
                              plan: memberPlanInput,
                              status: memberStatusInput,
                            },
                            recordSettlementInput
                          );
                          setMemberLabelInput('');
                        },
                      });
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#6d5efc] text-xs font-semibold text-white"
                  >
                    Apply Membership
                  </button>
                </div>
              </div>

              {props.transactions.length > 0 && (
                <div className="pt-2 border-t border-[#1d273b] space-y-2 max-h-40 overflow-y-auto">
                  <div className="text-xs font-medium text-[#9aa8c4]">Recorded Payment Transactions</div>
                  {props.transactions.map((tx) => (
                    <div key={tx.id} className="p-2 rounded-lg bg-[#090d16] border border-[#1f293d] flex items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="text-white font-mono">₹{tx.amountInr}</span>
                        <span className="text-[#9aa8c4] ml-2">
                          {tx.userLabel} · {tx.plan} · {tx.status}
                        </span>
                      </div>
                      {tx.status === 'settled' && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmModal({
                              title: 'Confirm Refund Entry',
                              detail: `Mark ₹${tx.amountInr} payment for ${tx.userLabel} as refunded?`,
                              onConfirm: () => props.onRefundTransaction(tx.id),
                            })
                          }
                          className="text-[#ff8da1] hover:underline"
                        >
                          Refund
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Live Server & Provider Diagnostics */}
            <div className="lg:col-span-6 space-y-5">
              <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#2ecc91]" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-white">Live Server &amp; OTP Diagnostics</h2>
                </div>
                {diagnostics ? (
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-2.5 rounded-lg bg-[#090d16] border border-[#1f293d]">
                      <div className="text-[#9aa8c4]">Server Health</div>
                      <div className="text-[#2ecc91] font-semibold mt-0.5 uppercase">
                        {diagnostics.serverStatus} ({diagnostics.uptimeSeconds}s)
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#090d16] border border-[#1f293d]">
                      <div className="text-[#9aa8c4]">Runtime &amp; Memory</div>
                      <div className="text-white font-mono mt-0.5">
                        {diagnostics.nodeVersion} · {diagnostics.memoryRssMb} MB
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#090d16] border border-[#1f293d]">
                      <div className="text-[#9aa8c4]">Email OTP (Resend)</div>
                      <div className="text-white font-medium mt-0.5">
                        {diagnostics.providerStatus.resendConfigured ? 'Live Connected' : 'Sandbox Preview'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#090d16] border border-[#1f293d]">
                      <div className="text-[#9aa8c4]">SMS OTP (Twilio / MSG91)</div>
                      <div className="text-white font-medium mt-0.5">
                        {diagnostics.providerStatus.twilioConfigured || diagnostics.providerStatus.msg91Configured
                          ? 'Live Connected'
                          : 'Sandbox Preview'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#9aa8c4]">Loading server diagnostics...</p>
                )}
              </div>

              <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-2">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
                  <h2 className="text-base font-semibold text-white">Google AdMob &amp; Play Billing Provider Status</h2>
                </div>
                <p className="text-sm text-[#cbd5eb]">
                  {adMobStatus?.message || 'Checking AdMob Reporting API connection...'}
                </p>
                <p className="text-xs text-[#9aa8c4]">
                  Subscription revenue and AdMob payouts display live data only when connected to Google Play Developer API and AdMob Reporting API (no estimated figures are fabricated).
                </p>
              </div>

              {/* Android App Release & Automatic Update Control */}
              <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-white">Android App Release &amp; Auto-Update</h2>
                  {diagnostics?.androidRelease && (
                    <span className="text-xs font-mono text-[#2ecc91]">
                      v{diagnostics.androidRelease.latestVersionName} (Build {diagnostics.androidRelease.latestVersionCode})
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label htmlFor="rel-ver-name" className="block text-[11px] text-[#9aa8c4] mb-1">
                      Version Name
                    </label>
                    <input
                      id="rel-ver-name"
                      type="text"
                      value={relVersionName}
                      onChange={(e) => setRelVersionName(e.target.value)}
                      placeholder="1.0.1"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="rel-ver-code" className="block text-[11px] text-[#9aa8c4] mb-1">
                      Build Code
                    </label>
                    <input
                      id="rel-ver-code"
                      type="number"
                      min={1}
                      value={relVersionCode}
                      onChange={(e) => setRelVersionCode(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="rel-mode" className="block text-[11px] text-[#9aa8c4] mb-1">
                      Update Mode
                    </label>
                    <select
                      id="rel-mode"
                      value={relUpdateMode}
                      onChange={(e) => setRelUpdateMode(e.target.value as 'flexible' | 'immediate')}
                      className="w-full px-2 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                    >
                      <option value="flexible">Flexible</option>
                      <option value="immediate">Immediate</option>
                    </select>
                  </div>
                </div>
                <input
                  type="url"
                  value={relApkUrl}
                  onChange={(e) => setRelApkUrl(e.target.value)}
                  placeholder="Signed APK download URL (optional, for sideload auto-update)"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                />
                <input
                  type="text"
                  value={relNotes}
                  onChange={(e) => setRelNotes(e.target.value)}
                  placeholder="Release notes for users & Play Store..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-[#9ee6c7]">{relStatusMsg}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirmModal({
                        title: 'Publish Android Update Manifest',
                        detail: `Publish Android v${relVersionName} (Build ${relVersionCode}, ${relUpdateMode} update) to /api/app/version?`,
                        onConfirm: async () => {
                          setRelStatusMsg('');
                          try {
                            const headers = await getOwnerAuthHeader();
                            const resp = await fetch('/api/owner/release', {
                              method: 'POST',
                              headers,
                              credentials: 'include',
                              body: JSON.stringify({
                                latestVersionCode: Number(relVersionCode),
                                latestVersionName: relVersionName.trim(),
                                minSupportedVersionCode:
                                  relUpdateMode === 'immediate' ? Number(relVersionCode) : 1,
                                updateMode: relUpdateMode,
                                apkDownloadUrl: relApkUrl.trim(),
                                releaseNotes: relNotes.trim(),
                              }),
                            });
                            const data = await resp.json();
                            if (!resp.ok) throw new Error(data.error || 'Failed to publish update.');
                            setDiagnostics((prev) =>
                              prev ? { ...prev, androidRelease: data.release } : prev
                            );
                            setRelStatusMsg(`Published v${data.release.latestVersionName} (${data.release.updateMode}).`);
                          } catch (err) {
                            setRelStatusMsg(err instanceof Error ? err.message : 'Release update failed.');
                          }
                        },
                      })
                    }
                    className="px-3.5 py-1.5 rounded-lg bg-[#6d5efc] text-xs font-semibold text-white shrink-0"
                  >
                    Publish Release
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: TEN-LAYER SECURITY DASHBOARD */}
      {tab === 'security' && (
        <div className="space-y-5">
          <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Shield className="w-6 h-6 text-[#2ecc91]" aria-hidden="true" />
              <div>
                <h2 className="text-lg font-semibold text-white">Ten-Layer Defensive Security Architecture</h2>
                <p className="text-xs text-[#9aa8c4]">
                  Defensive detection, blocking, alerts, and evidence logging active. Active temporary IP blocks:{' '}
                  <span className="font-mono text-white">{blockedIpsCount}</span>
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={props.onExportBackup}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161f33] border border-[#273552] text-xs font-medium text-white min-h-[40px]"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export Backup JSON
              </button>
              <button
                type="button"
                onClick={() =>
                  setConfirmModal({
                    title: props.emergencyLock ? 'Disable Emergency Lock' : 'Activate Emergency Lock',
                    detail: props.emergencyLock
                      ? 'Resume normal streaming and upload routes for users?'
                      : 'Lock public uploads and sensitive write paths immediately?',
                    onConfirm: props.onToggleEmergencyLock,
                  })
                }
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold min-h-[40px] ${
                  props.emergencyLock ? 'bg-[#2ecc91] text-[#052417]' : 'bg-[#dc2626] text-white'
                }`}
              >
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                {props.emergencyLock ? 'Emergency Lock ACTIVE' : 'Emergency Lock'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
            {[
              '1. Login Protection',
              '2. Admin Authorization',
              '3. Request Firewall',
              '4. Anomaly Detection',
              '5. Rate Limiting & Temp Block',
              '6. OTP & 2FA Verification',
              '7. Data Encryption',
              '8. API Token Protection',
              '9. Live Security Alerts',
              '10. Backup & Recovery',
            ].map((layer) => (
              <div key={layer} className="bg-[#101624] border border-[#1f293d] rounded-xl p-3.5">
                <div className="text-xs font-semibold text-white">{layer}</div>
                <div className="text-[11px] text-[#2ecc91] mt-1">Active &amp; Enforced</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
              <h3 className="text-base font-semibold text-white">Live Security Event Log</h3>
              {securityEvents.length === 0 ? (
                <p className="text-xs text-[#9aa8c4]">No anomalous or blocked requests recorded in this server session.</p>
              ) : (
                <div className="divide-y divide-[#1a2336] max-h-64 overflow-y-auto">
                  {securityEvents.map((ev) => (
                    <div key={ev.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-white">{ev.layer}</span>
                        <span className="text-[#9aa8c4] ml-2">{ev.summary}</span>
                      </div>
                      <span className="font-mono text-[#9aa8c4]">{ev.ip} · {ev.severity}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
              <h3 className="text-base font-semibold text-white">Admin Activity Audit Log</h3>
              {props.adminAuditLog.length === 0 ? (
                <p className="text-xs text-[#9aa8c4]">Confirmed Owner actions will be logged here automatically.</p>
              ) : (
                <div className="divide-y divide-[#1a2336] max-h-64 overflow-y-auto">
                  {props.adminAuditLog.map((entry) => (
                    <div key={entry.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-semibold text-[#a79dff]">{entry.action}</span>
                        <span className="text-[#cbd5eb] ml-2">{entry.detail}</span>
                      </div>
                      <span className="font-mono text-[#9aa8c4]">
                        {new Date(entry.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Preview Modal */}
      {previewUpload && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-[#101624] border border-[#243047] rounded-2xl max-w-2xl w-full overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#1d273b]">
              <h3 className="text-sm font-semibold text-white">Preview: {previewUpload.title}</h3>
              <button type="button" onClick={() => setPreviewUpload(null)} aria-label="Close preview" className="text-[#9aa8c4]">
                <X className="w-5 h-5" />
              </button>
            </div>
            <video src={previewUpload.mediaUrl} controls className="w-full aspect-video bg-black" />
          </div>
        </div>
      )}

      {/* Owner Confirmation Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-[#101624] border border-[#2c3b59] rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-white">{confirmModal.title}</h3>
            <p className="text-sm text-[#cbd5eb]">{confirmModal.detail}</p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-lg bg-[#1b253b] text-xs font-medium text-[#cbd5eb]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  confirmModal.onConfirm();
                  setConfirmModal(null);
                }}
                className="px-4 py-2 rounded-lg bg-[#6d5efc] text-xs font-semibold text-white"
              >
                Confirm Action
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
