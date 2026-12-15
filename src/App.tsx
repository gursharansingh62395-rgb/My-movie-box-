import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { Film, Globe2, Music, ShieldCheck, User as UserIcon, Wand2 } from 'lucide-react';
import { AndroidDeliveryKit } from './components/AndroidDeliveryKit';
import { GenieWorldPlayer } from './components/GenieWorldPlayer';
import { MoviePlayerModal } from './components/MoviePlayerModal';
import { MusicPlayerStudio } from './components/MusicPlayerStudio';
import { OwnerAdminConsole } from './components/OwnerAdminConsole';
import { PasswordlessAuthGate, type AuthenticatedOtpUser } from './components/PasswordlessAuthGate';
import {
  ProfileAndMembership,
  type AuthorizedDeviceItem,
} from './components/ProfileAndMembership';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallBanner';
import { StoryToAnimeStudio } from './components/StoryToAnimeStudio';
import { StreamingCatalog, type CatalogSection } from './components/StreamingCatalog';
import { resolveInitialViewFromSearch } from './lib/pwaHelpers';
import {
  isOwnerAccount,
  type AdminAuditLogEntry,
  type MembershipLedgerEntry,
  type MembershipPlan,
  type MembershipStatus,
  type MovieTitle,
  type MusicTrackItem,
  type PaymentTransactionItem,
  type PricingSettings,
  type ShadowCharacterPreset,
  type ShadowFunctionItem,
  type ShadowMemoryItem,
  type TakedownReportItem,
  type UploadRequestItem,
  type WatchlistEntry,
} from './lib/domain';
import {
  auth,
  db,
  ensureUserProfileInFirestore,
  handleFirestoreError,
  OperationType,
  signOutAccount,
} from './lib/firebase';
import {
  ORIGINAL_SHADOW_CHARACTER,
  SEED_MOVIES,
  SEED_MUSIC_TRACKS,
  SEED_PENDING_UPLOADS,
  SEED_SHADOW_FUNCTIONS,
  SEED_SHADOW_MEMORIES,
} from './lib/seedData';

type MainView =
  | 'browse'
  | 'story'
  | 'worlds'
  | 'music'
  | 'membership'
  | 'profile'
  | 'android'
  | 'owner_admin';

function readStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [otpUser, setOtpUser] = useState<AuthenticatedOtpUser | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);
  const [adminAuthorized, setAdminAuthorized] = useState(false);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [mainView, setMainView] = useState<MainView>(() =>
    resolveInitialViewFromSearch(typeof window !== 'undefined' ? window.location.search : '')
  );
  const [catalogSection, setCatalogSection] = useState<CatalogSection>('home');
  const [activeMovie, setActiveMovie] = useState<MovieTitle | null>(null);

  const [movies, setMovies] = useState<MovieTitle[]>(() =>
    readStoredJson('mm_movies_v1', SEED_MOVIES)
  );
  const [watchlist, setWatchlist] = useState<Record<string, WatchlistEntry>>(() =>
    readStoredJson('mm_watchlist_v1', {})
  );
  const [uploads, setUploads] = useState<UploadRequestItem[]>(() =>
    readStoredJson('mm_uploads_v1', SEED_PENDING_UPLOADS)
  );
  const [takedowns, setTakedowns] = useState<TakedownReportItem[]>(() =>
    readStoredJson('mm_takedowns_v1', [])
  );
  const [tracks, setTracks] = useState<MusicTrackItem[]>(() =>
    readStoredJson('mm_tracks_v1', SEED_MUSIC_TRACKS)
  );
  const [pricing, setPricing] = useState<PricingSettings>(() =>
    readStoredJson('mm_pricing_v1', {
      monthlyPriceInr: 100,
      threeMonthPriceInr: 400,
      adMobEnabled: true,
      maintenanceMode: false,
    })
  );
  const [categories, setCategories] = useState<string[]>(() =>
    readStoredJson('mm_categories_v1', ['Movies', 'Anime', 'Hindi Dubbed', 'Web Series'])
  );
  const [devices, setDevices] = useState<AuthorizedDeviceItem[]>(() =>
    readStoredJson('mm_devices_v1', [
      {
        id: 'dev-browser',
        deviceName: 'Current Web Session',
        platform: 'web',
        trusted: true,
        revoked: false,
        lastActive: 'Active now',
      },
    ])
  );

  const [membershipPlan, setMembershipPlan] = useState<MembershipPlan>('free');
  const [membershipStatus, setMembershipStatus] = useState<MembershipStatus>('none');
  const [freeWordsUsed, setFreeWordsUsed] = useState<number>(() =>
    readStoredJson('mm_free_words_v1', 0)
  );

  // Owner-only SHADOW state
  const [shadowCharacters, setShadowCharacters] = useState<ShadowCharacterPreset[]>(() =>
    readStoredJson('mm_shadow_chars_v1', [ORIGINAL_SHADOW_CHARACTER])
  );
  const [shadowMemories, setShadowMemories] = useState<ShadowMemoryItem[]>(() =>
    readStoredJson('mm_shadow_memories_v1', SEED_SHADOW_MEMORIES)
  );
  const [shadowFunctions, setShadowFunctions] = useState<ShadowFunctionItem[]>(() =>
    readStoredJson('mm_shadow_functions_v1', SEED_SHADOW_FUNCTIONS)
  );
  const [emergencyLock, setEmergencyLock] = useState(false);
  const [transactions, setTransactions] = useState<PaymentTransactionItem[]>(() =>
    readStoredJson('mm_transactions_v1', [])
  );
  const [memberLedger, setMemberLedger] = useState<MembershipLedgerEntry[]>(() =>
    readStoredJson('mm_member_ledger_v1', [])
  );
  const [adminAuditLog, setAdminAuditLog] = useState<AdminAuditLogEntry[]>(() =>
    readStoredJson('mm_admin_audit_v1', [])
  );

  // CRITICAL: Owner & SHADOW privileges NEVER come from User OTP login alone.
  // Requires BOTH separate Server-Side Admin Authorization cookie AND verified Owner Google Firebase ID token.
  const isOwner =
    adminAuthorized && isOwnerAccount(firebaseUser?.email, firebaseUser?.emailVerified);

  // Persist local state cleanly
  useEffect(() => {
    localStorage.setItem('mm_movies_v1', JSON.stringify(movies));
  }, [movies]);
  useEffect(() => {
    localStorage.setItem('mm_watchlist_v1', JSON.stringify(watchlist));
  }, [watchlist]);
  useEffect(() => {
    localStorage.setItem('mm_uploads_v1', JSON.stringify(uploads));
  }, [uploads]);
  useEffect(() => {
    localStorage.setItem('mm_takedowns_v1', JSON.stringify(takedowns));
  }, [takedowns]);
  useEffect(() => {
    localStorage.setItem('mm_tracks_v1', JSON.stringify(tracks));
  }, [tracks]);
  useEffect(() => {
    localStorage.setItem('mm_pricing_v1', JSON.stringify(pricing));
  }, [pricing]);
  useEffect(() => {
    localStorage.setItem('mm_categories_v1', JSON.stringify(categories));
  }, [categories]);
  useEffect(() => {
    localStorage.setItem('mm_devices_v1', JSON.stringify(devices));
  }, [devices]);
  useEffect(() => {
    localStorage.setItem('mm_free_words_v1', JSON.stringify(freeWordsUsed));
  }, [freeWordsUsed]);
  useEffect(() => {
    localStorage.setItem('mm_shadow_chars_v1', JSON.stringify(shadowCharacters));
  }, [shadowCharacters]);
  useEffect(() => {
    localStorage.setItem('mm_shadow_memories_v1', JSON.stringify(shadowMemories));
  }, [shadowMemories]);
  useEffect(() => {
    localStorage.setItem('mm_shadow_functions_v1', JSON.stringify(shadowFunctions));
  }, [shadowFunctions]);
  useEffect(() => {
    localStorage.setItem('mm_transactions_v1', JSON.stringify(transactions));
  }, [transactions]);
  useEffect(() => {
    localStorage.setItem('mm_member_ledger_v1', JSON.stringify(memberLedger));
  }, [memberLedger]);
  useEffect(() => {
    localStorage.setItem('mm_admin_audit_v1', JSON.stringify(adminAuditLog));
  }, [adminAuditLog]);

  // Restore existing verified OTP session (so subsequent visits skip OTP until logout/expiry)
  useEffect(() => {
    let active = true;
    void fetch('/api/auth/session', { credentials: 'include' })
      .then((res) => res.json())
      .then((data: { authenticated?: boolean; adminAuthorized?: boolean; user?: AuthenticatedOtpUser }) => {
        if (!active) return;
        if (data.authenticated && data.user) {
          setOtpUser(data.user);
          setAdminAuthorized(Boolean(data.adminAuthorized));
        } else {
          setOtpUser(null);
          setAdminAuthorized(false);
        }
      })
      .catch(() => {
        if (active) setOtpUser(null);
      })
      .finally(() => {
        if (active) setSessionChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Auth listener & Firestore Readiness Gate (Owner Google Firebase verification)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user?.emailVerified) {
        void ensureUserProfileInFirestore(user);
      } else if (mainView === 'owner_admin') {
        setMainView('browse');
      }
    });
    return unsubscribe;
  }, []);

  // Load user's Firestore watchlist & uploads only when authenticated & verified
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;
    const uid = firebaseUser.uid;

    const watchlistQuery = query(
      collection(db, `users/${uid}/watchlist`),
      limit(50)
    );
    const unsubWatchlist = onSnapshot(
      watchlistQuery,
      (snap) => {
        if (snap.empty) return;
        const next: Record<string, WatchlistEntry> = {};
        snap.docs.forEach((d) => {
          const data = d.data();
          next[d.id] = {
            movieId: String(data.movieId || d.id),
            title: String(data.title || ''),
            isFavorite: Boolean(data.isFavorite),
            progressSeconds: Number(data.progressSeconds || 0),
            durationSeconds: Number(data.durationSeconds || 0),
            updatedAt: new Date().toISOString(),
          };
        });
        setWatchlist((prev) => ({ ...prev, ...next }));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, `users/${uid}/watchlist`);
      }
    );

    const loadOwnUploads = async () => {
      try {
        const uq = isOwnerAccount(firebaseUser.email, firebaseUser.emailVerified)
          ? query(collection(db, 'uploadRequests'), limit(50))
          : query(collection(db, 'uploadRequests'), where('ownerId', '==', uid), limit(50));
        const res = await getDocs(uq);
        if (!res.empty) {
          const remote = res.docs.map((d) => {
            const x = d.data();
            return {
              id: d.id,
              ownerId: String(x.ownerId),
              uploaderName: String(x.uploaderName),
              title: String(x.title),
              description: String(x.description),
              category: x.category,
              language: String(x.language),
              durationLabel: String(x.durationLabel),
              storyWordCount: Number(x.storyWordCount || 0),
              mediaUrl: String(x.mediaUrl),
              copyrightConfirmed: Boolean(x.copyrightConfirmed),
              status: x.status,
              reviewNote: x.reviewNote ? String(x.reviewNote) : undefined,
              createdAt: new Date().toISOString(),
            } as UploadRequestItem;
          });
          setUploads((prev) => {
            const byId = new Map(prev.map((p) => [p.id, p]));
            remote.forEach((r) => byId.set(r.id, r));
            return Array.from(byId.values());
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'uploadRequests');
      }
    };
    void loadOwnUploads();

    return () => {
      unsubWatchlist();
    };
  }, [authReady, firebaseUser?.uid, firebaseUser?.emailVerified]);

  // Handlers
  const syncWatchlistDoc = async (entry: WatchlistEntry) => {
    if (!firebaseUser || !firebaseUser.emailVerified) return;
    const path = `users/${firebaseUser.uid}/watchlist/${entry.movieId}`;
    try {
      await setDoc(doc(db, path), {
        ownerId: firebaseUser.uid,
        movieId: entry.movieId,
        title: entry.title.slice(0, 160),
        isFavorite: entry.isFavorite,
        progressSeconds: Math.max(0, Math.floor(entry.progressSeconds)),
        durationSeconds: Math.max(0, Math.floor(entry.durationSeconds)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  };

  const handleToggleWatchlist = (movie: MovieTitle) => {
    setWatchlist((prev) => {
      const existing = prev[movie.id];
      if (existing) {
        const clone = { ...prev };
        delete clone[movie.id];
        if (firebaseUser && firebaseUser.emailVerified) {
          const path = `users/${firebaseUser.uid}/watchlist/${movie.id}`;
          void deleteDoc(doc(db, path)).catch((err) =>
            handleFirestoreError(err, OperationType.DELETE, path)
          );
        }
        return clone;
      }
      const created: WatchlistEntry = {
        movieId: movie.id,
        title: movie.title,
        isFavorite: false,
        progressSeconds: 0,
        durationSeconds: movie.durationSeconds,
        updatedAt: new Date().toISOString(),
      };
      void syncWatchlistDoc(created);
      return { ...prev, [movie.id]: created };
    });
  };

  const handleToggleFavorite = (movie: MovieTitle) => {
    setWatchlist((prev) => {
      const existing = prev[movie.id];
      const next: WatchlistEntry = {
        movieId: movie.id,
        title: movie.title,
        isFavorite: !(existing?.isFavorite ?? false),
        progressSeconds: existing?.progressSeconds ?? 0,
        durationSeconds: movie.durationSeconds,
        updatedAt: new Date().toISOString(),
      };
      void syncWatchlistDoc(next);
      return { ...prev, [movie.id]: next };
    });
  };

  const handleSaveProgress = (movie: MovieTitle, progressSeconds: number) => {
    setWatchlist((prev) => {
      const existing = prev[movie.id];
      const next: WatchlistEntry = {
        movieId: movie.id,
        title: movie.title,
        isFavorite: existing?.isFavorite ?? false,
        progressSeconds,
        durationSeconds: movie.durationSeconds,
        updatedAt: new Date().toISOString(),
      };
      void syncWatchlistDoc(next);
      return { ...prev, [movie.id]: next };
    });
  };

  const handlePlayMovie = (movie: MovieTitle) => {
    setMovies((prev) =>
      prev.map((m) => (m.id === movie.id ? { ...m, viewsCount: m.viewsCount + 1 } : m))
    );
    setActiveMovie(movie);
  };

  const handleRecordDownload = (movie: MovieTitle) => {
    setMovies((prev) =>
      prev.map((m) => (m.id === movie.id ? { ...m, downloadsCount: m.downloadsCount + 1 } : m))
    );
  };

  const handleSubmitUpload = (payload: Omit<UploadRequestItem, 'id' | 'createdAt' | 'status'>) => {
    const id = `upload-${Date.now()}`;
    const item: UploadRequestItem = {
      ...payload,
      id,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setUploads((prev) => [item, ...prev]);

    if (firebaseUser && firebaseUser.emailVerified) {
      void setDoc(doc(db, 'uploadRequests', id), {
        ownerId: firebaseUser.uid,
        uploaderName: payload.uploaderName.slice(0, 80),
        title: payload.title.slice(0, 160),
        description: payload.description.slice(0, 1200),
        category: payload.category,
        language: payload.language.slice(0, 40),
        durationLabel: payload.durationLabel.slice(0, 24),
        storyWordCount: payload.storyWordCount,
        mediaUrl: payload.mediaUrl.slice(0, 500),
        copyrightConfirmed: true,
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch((err) => handleFirestoreError(err, OperationType.CREATE, `uploadRequests/${id}`));
    }
  };

  const handleDecideUpload = (id: string, decision: 'approved' | 'rejected', note?: string) => {
    if (!isOwner) return;
    const target = uploads.find((u) => u.id === id);
    setUploads((prev) =>
      prev.map((u) => (u.id === id ? { ...u, status: decision, reviewNote: note } : u))
    );
    if (decision === 'approved' && target) {
      const published: MovieTitle = {
        id: `pub-${target.id}`,
        title: target.title,
        description: target.description,
        category: target.category,
        genres: ['Community Approved', target.category === 'anime' ? 'Anime' : 'Feature'],
        languages: [target.language],
        subtitles: ['English', 'Hindi'],
        qualities: ['720p', '1080p'],
        posterUrl: '/src/assets/images/poster_aether_chronicles_1797335497909.jpg',
        streamUrl: target.mediaUrl,
        durationSeconds: 540,
        releaseYear: 2026,
        isFeatured: false,
        isPopular: false,
        isLatest: true,
        viewsCount: 0,
        downloadsCount: 0,
        licenseNotice: `Approved User Original by ${target.uploaderName}`,
        createdBy: firebaseUser?.uid || 'owner',
      };
      setMovies((prev) => [published, ...prev]);
    }
  };

  const handleSubmitTakedown = (movie: MovieTitle, reason: string) => {
    const item: TakedownReportItem = {
      id: `td-${Date.now()}`,
      reporterId: firebaseUser?.uid || 'viewer',
      movieId: movie.id,
      movieTitle: movie.title,
      reason,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    setTakedowns((prev) => [item, ...prev]);
  };

  const appendOwnerAudit = async (action: string, detail: string) => {
    const entry: AdminAuditLogEntry = {
      id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      actorEmail: firebaseUser?.email || 'owner',
      action,
      detail,
      timestamp: new Date().toISOString(),
    };
    setAdminAuditLog((prev) => [entry, ...prev].slice(0, 100));
    if (isOwner && firebaseUser) {
      try {
        const token = await firebaseUser.getIdToken();
        await fetch('/api/owner/audit', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'MYMOVIES-SPA',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'include',
          body: JSON.stringify({ action, detail }),
        });
      } catch {
        // non-blocking audit mirror
      }
    }
  };

  const handleExportBackup = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      movies,
      uploads,
      takedowns,
      pricing,
      categories,
      shadowCharacters,
      shadowMemories,
      shadowFunctions,
      transactions,
      memberLedger,
      adminAuditLog,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `my-movies-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    void appendOwnerAudit('Export Backup', 'Downloaded full platform JSON snapshot');
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'X-Requested-With': 'MYMOVIES-SPA' },
        credentials: 'include',
      });
    } finally {
      if (firebaseUser) {
        void signOutAccount();
      }
      setOtpUser(null);
      setAdminAuthorized(false);
      setActiveMovie(null);
      setMainView('browse');
    }
  };

  const userUploads = uploads.filter(
    (u) => u.ownerId === (otpUser?.uid || firebaseUser?.uid || 'guest-viewer')
  );

  // Hard Content Gate: Main application content NEVER opens without verified OTP session
  if (!sessionChecked) {
    return (
      <div className="min-h-screen bg-[#090d16] text-[#9aa8c4] flex items-center justify-center text-sm">
        Checking verified session...
      </div>
    );
  }

  if (!otpUser) {
    return (
      <PasswordlessAuthGate
        onAuthenticated={({ user }) => {
          setOtpUser(user);
          setMainView('browse');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#090d16] text-[#f3f5fa] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 h-14 bg-[#090d16]/90 backdrop-blur-md border-b border-[#192235]">
        <div className="max-w-7xl mx-auto h-full px-4 md:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setMainView('browse');
              setCatalogSection('home');
            }}
            className="text-lg font-extrabold tracking-tight text-white font-display whitespace-nowrap shrink-0"
          >
            MY MOVIES
          </button>

          {/* Zone 2: 5 concise single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#9aa8c4]" aria-label="Main navigation">
            {(
              [
                { id: 'browse', label: 'Browse' },
                { id: 'story', label: 'Story to Anime' },
                { id: 'worlds', label: 'Playable Worlds' },
                { id: 'music', label: 'Music' },
                { id: 'membership', label: 'Membership' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setMainView(item.id)}
                className={`whitespace-nowrap shrink-0 transition-colors hover:text-white ${
                  mainView === item.id ? 'text-white underline underline-offset-8 decoration-[#6d5efc] decoration-2' : ''
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Primary Action (PWA Install + Owner Console ONLY if separately authorized; otherwise My Profile) */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact showAlwaysOnWeb />
            {isOwner ? (
              <button
                type="button"
                onClick={() => setMainView('owner_admin')}
                className="px-4 py-2 rounded-lg bg-[#6d5efc] hover:bg-[#5c4deb] text-white text-xs font-semibold whitespace-nowrap shrink-0 min-h-[38px]"
              >
                Owner &amp; SHADOW
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setMainView('profile')}
                className="px-4 py-2 rounded-lg bg-[#161f33] hover:bg-[#1f2b47] border border-[#273552] text-white text-xs font-semibold whitespace-nowrap shrink-0 min-h-[38px]"
              >
                My Profile
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 md:px-6 py-6 pb-20 md:pb-10">
        {emergencyLock && !isOwner ? (
          <div className="bg-[#101624] border border-[#702d3e] rounded-2xl p-8 text-center space-y-2">
            <h1 className="text-xl font-bold text-white">Platform Temporarily Locked by Owner</h1>
            <p className="text-sm text-[#9aa8c4]">
              Emergency security lock is active. Normal streaming will resume once the Owner clears the alert.
            </p>
          </div>
        ) : (
          <>
            {mainView === 'browse' && (
              <StreamingCatalog
                movies={movies}
                watchlist={watchlist}
                activeSection={catalogSection}
                onSelectSection={setCatalogSection}
                onPlayMovie={handlePlayMovie}
                onToggleWatchlist={handleToggleWatchlist}
                onToggleFavorite={handleToggleFavorite}
              />
            )}

            {mainView === 'story' && (
              <StoryToAnimeStudio
                freeWordsUsed={freeWordsUsed}
                membershipPlan={membershipPlan}
                isOwner={isOwner}
                userName={otpUser.displayName || otpUser.maskedIdentifier}
                userId={otpUser.uid}
                onConsumeFreeWords={(w) => setFreeWordsUsed((prev) => prev + w)}
                onSubmitForApproval={handleSubmitUpload}
                onRequireUpgrade={() => setMainView('membership')}
              />
            )}

            {mainView === 'worlds' && <GenieWorldPlayer />}

            {mainView === 'music' && (
              <MusicPlayerStudio
                tracks={tracks}
                onToggleFavoriteTrack={(id) =>
                  setTracks((prev) =>
                    prev.map((t) => (t.id === id ? { ...t, isFavorite: !t.isFavorite } : t))
                  )
                }
                onAddUserTrack={(track) => setTracks((prev) => [track, ...prev])}
              />
            )}

            {(mainView === 'membership' || mainView === 'profile') && (
              <ProfileAndMembership
                section={mainView}
                otpUser={otpUser}
                firebaseUser={firebaseUser}
                isOwner={isOwner}
                adminAuthorized={adminAuthorized}
                onAdminAuthorizedChange={setAdminAuthorized}
                onLogout={handleLogout}
                membershipPlan={isOwner ? 'owner_unlimited' : membershipPlan}
                membershipStatus={isOwner ? 'active' : membershipStatus}
                pricing={pricing}
                devices={devices}
                onRevokeDevice={(id) =>
                  setDevices((prev) =>
                    prev.map((d) => (d.id === id ? { ...d, revoked: true, trusted: false } : d))
                  )
                }
                onAddCurrentDevice={(deviceName, platform) =>
                  setDevices((prev) => [
                    ...prev,
                    {
                      id: `dev-${Date.now()}`,
                      deviceName,
                      platform,
                      trusted: true,
                      revoked: false,
                      lastActive: 'Just authorized',
                    },
                  ])
                }
                onSubmitUserUpload={handleSubmitUpload}
                userUploads={userUploads}
                onSelectMembershipPlan={(plan) => {
                  setMembershipPlan(plan);
                  setMembershipStatus('active');
                  const userId = otpUser.uid;
                  const userLabel = otpUser.maskedIdentifier;
                  const nowIso = new Date().toISOString();
                  setMemberLedger((prev) => [
                    { userId, userLabel, plan, status: 'active', updatedAt: nowIso },
                    ...prev.filter((m) => m.userId !== userId),
                  ]);
                  if (plan === 'monthly' || plan === 'quarterly') {
                    const amountInr = plan === 'monthly' ? pricing.monthlyPriceInr : pricing.threeMonthPriceInr;
                    setTransactions((prev) => [
                      {
                        id: `tx-${Date.now()}`,
                        userId,
                        userLabel,
                        plan,
                        amountInr,
                        status: 'settled',
                        provider: 'google_play_billing',
                        createdAt: nowIso,
                      },
                      ...prev,
                    ]);
                  }
                }}
                onOpenView={(view) => setMainView(view)}
              />
            )}

            {mainView === 'android' && <AndroidDeliveryKit />}

            {mainView === 'owner_admin' && isOwner && firebaseUser && (
              <OwnerAdminConsole
                firebaseUser={firebaseUser}
                movies={movies}
                uploads={uploads}
                takedowns={takedowns}
                pricing={pricing}
                categories={categories}
                shadowCharacters={shadowCharacters}
                shadowMemories={shadowMemories}
                shadowFunctions={shadowFunctions}
                emergencyLock={emergencyLock}
                transactions={transactions}
                memberLedger={memberLedger}
                adminAuditLog={adminAuditLog}
                onDecideUpload={(id, decision, note) => {
                  handleDecideUpload(id, decision, note);
                  void appendOwnerAudit(`Upload ${decision}`, `Upload ID ${id}${note ? ` (${note})` : ''}`);
                }}
                onAddMovie={(m) => {
                  setMovies((prev) => [m, ...prev]);
                  void appendOwnerAudit('Movie Published', m.title);
                }}
                onDeleteMovie={(id) => {
                  setMovies((prev) => prev.filter((m) => m.id !== id));
                  void appendOwnerAudit('Movie Deleted', `ID ${id}`);
                }}
                onAddCategory={(name) => {
                  setCategories((prev) => (prev.includes(name) ? prev : [...prev, name]));
                  void appendOwnerAudit('Category Created', name);
                }}
                onUpdatePricing={(next) => {
                  setPricing(next);
                  void appendOwnerAudit(
                    'Pricing Updated',
                    `Monthly ₹${next.monthlyPriceInr}, 3-Month ₹${next.threeMonthPriceInr}`
                  );
                }}
                onResolveTakedown={(id, status) => {
                  setTakedowns((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
                  void appendOwnerAudit(`Takedown ${status}`, `Report ${id}`);
                }}
                onSaveShadowCharacter={(char) => {
                  setShadowCharacters((prev) => [
                    ...prev.map((c) => ({ ...c, isActive: false })),
                    char,
                  ]);
                  void appendOwnerAudit('SHADOW Character Created', char.name);
                }}
                onSwitchShadowCharacter={(id) =>
                  setShadowCharacters((prev) =>
                    prev.map((c) => ({ ...c, isActive: c.id === id }))
                  )
                }
                onRestoreOriginalShadow={() =>
                  setShadowCharacters((prev) =>
                    prev.map((c) => ({ ...c, isActive: c.isOriginal }))
                  )
                }
                onUpsertShadowMemory={(mem) => {
                  setShadowMemories((prev) => [mem, ...prev.filter((m) => m.id !== mem.id)]);
                  void appendOwnerAudit('SHADOW Memory Saved', mem.title);
                }}
                onDeleteShadowMemory={(id) => {
                  setShadowMemories((prev) => prev.filter((m) => m.id !== id));
                  void appendOwnerAudit('SHADOW Memory Deleted', id);
                }}
                onUpsertShadowFunction={(fn) => {
                  setShadowFunctions((prev) => {
                    const exists = prev.some((f) => f.id === fn.id);
                    return exists ? prev.map((f) => (f.id === fn.id ? fn : f)) : [fn, ...prev];
                  });
                  if (fn.approvalStatus === 'approved') {
                    void appendOwnerAudit('SHADOW Function Approved', fn.name);
                  }
                }}
                onToggleEmergencyLock={() => {
                  setEmergencyLock((v) => {
                    const nextVal = !v;
                    void appendOwnerAudit(
                      nextVal ? 'Emergency Lock Enabled' : 'Emergency Lock Disabled',
                      nextVal ? 'Public streaming locked' : 'Normal streaming resumed'
                    );
                    return nextVal;
                  });
                }}
                onUpdateMemberEntry={(entry, recordSettlement) => {
                  const nowIso = new Date().toISOString();
                  setMemberLedger((prev) => [
                    { ...entry, updatedAt: nowIso },
                    ...prev.filter((m) => m.userId !== entry.userId),
                  ]);
                  if (
                    recordSettlement &&
                    entry.status === 'active' &&
                    (entry.plan === 'monthly' || entry.plan === 'quarterly')
                  ) {
                    const amountInr =
                      entry.plan === 'monthly' ? pricing.monthlyPriceInr : pricing.threeMonthPriceInr;
                    setTransactions((prev) => [
                      {
                        id: `tx-${Date.now()}`,
                        userId: entry.userId,
                        userLabel: entry.userLabel,
                        plan: entry.plan as 'monthly' | 'quarterly',
                        amountInr,
                        status: 'settled',
                        provider: 'owner_manual_ledger',
                        createdAt: nowIso,
                      },
                      ...prev,
                    ]);
                  }
                  void appendOwnerAudit(
                    'Membership Updated',
                    `${entry.userLabel} -> ${entry.plan} (${entry.status})`
                  );
                }}
                onRefundTransaction={(txId) => {
                  setTransactions((prev) =>
                    prev.map((tx) => (tx.id === txId ? { ...tx, status: 'refunded' } : tx))
                  );
                  void appendOwnerAudit('Payment Refunded', `Transaction ${txId}`);
                }}
                onExportBackup={handleExportBackup}
              />
            )}
          </>
        )}
      </main>

      {/* Clean Footer with Android APK/AAB Source Kit & Profile links */}
      <footer className="hidden md:block border-t border-[#192235] py-5 px-6 text-xs text-[#8f9dbb]">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <span>MY MOVIES · Mobile &amp; Android TV Streaming Platform</span>
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setMainView('profile')}
              className="hover:text-white transition-colors"
            >
              Profile &amp; Uploads
            </button>
            <button
              type="button"
              onClick={() => setMainView('android')}
              className="hover:text-white transition-colors"
            >
              Android APK &amp; AAB Project Kit
            </button>
            {isOwner && (
              <button
                type="button"
                onClick={() => setMainView('owner_admin')}
                className="inline-flex items-center gap-1 text-[#a79dff] hover:text-white"
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Owner Console
              </button>
            )}
          </div>
        </div>
      </footer>

      {/* Mobile Compact Bottom Tab Bar (stays within 15% sticky height cap) */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-[#090d16]/95 backdrop-blur-md border-t border-[#192235] grid grid-cols-5 items-center"
        aria-label="Mobile navigation"
      >
        {(
          [
            { id: 'browse', label: 'Home', Icon: Film },
            { id: 'story', label: 'Anime', Icon: Wand2 },
            { id: 'worlds', label: 'Worlds', Icon: Globe2 },
            { id: 'music', label: 'Music', Icon: Music },
            { id: 'profile', label: 'Profile', Icon: UserIcon },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = mainView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setMainView(id)}
              className={`h-full flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active ? 'text-[#a79dff]' : 'text-[#8f9dbb]'
              }`}
            >
              <Icon className="w-4 h-4" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Streaming Player Modal */}
      {activeMovie && (
        <MoviePlayerModal
          movie={activeMovie}
          watchlistEntry={watchlist[activeMovie.id]}
          onClose={() => setActiveMovie(null)}
          onSaveProgress={handleSaveProgress}
          onToggleWatchlist={handleToggleWatchlist}
          onToggleFavorite={handleToggleFavorite}
          onRecordDownload={handleRecordDownload}
          onSubmitTakedown={handleSubmitTakedown}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
