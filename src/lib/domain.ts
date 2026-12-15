export const OWNER_EMAIL = 'gursharansingh0989@gmail.com';
export const FREE_STORY_WORD_LIMIT = 5000;

export type CategorySlug = 'movies' | 'anime' | 'hindi_dubbed' | 'web_series';
export type MembershipPlan = 'free' | 'monthly' | 'quarterly' | 'owner_unlimited';
export type MembershipStatus = 'active' | 'expired' | 'none';

export interface MovieTitle {
  id: string;
  title: string;
  description: string;
  category: CategorySlug;
  genres: string[];
  languages: string[];
  subtitles: string[];
  qualities: ('480p' | '720p' | '1080p')[];
  posterUrl: string;
  bannerUrl?: string;
  streamUrl: string;
  durationSeconds: number;
  releaseYear: number;
  isFeatured: boolean;
  isPopular: boolean;
  isLatest: boolean;
  viewsCount: number;
  downloadsCount: number;
  licenseNotice: string;
  createdBy: string;
}

export interface WatchlistEntry {
  movieId: string;
  title: string;
  isFavorite: boolean;
  progressSeconds: number;
  durationSeconds: number;
  updatedAt: string;
}

export interface UploadRequestItem {
  id: string;
  ownerId: string;
  uploaderName: string;
  title: string;
  description: string;
  category: CategorySlug;
  language: string;
  durationLabel: string;
  storyWordCount: number;
  mediaUrl: string;
  copyrightConfirmed: boolean;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
  createdAt: string;
}

export interface TakedownReportItem {
  id: string;
  reporterId: string;
  movieId: string;
  movieTitle: string;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  createdAt: string;
}

export interface MusicTrackItem {
  id: string;
  ownerId: string;
  title: string;
  artist: string;
  licenseType: 'licensed_royalty_free' | 'user_owned';
  durationSeconds: number;
  tempoBpm: number;
  rootHz: number;
  audioUrl?: string;
  isFavorite?: boolean;
  isPublic: boolean;
}

export interface ShadowCharacterPreset {
  id: string;
  name: string;
  species: 'human' | 'animal' | 'fantasy' | 'robot';
  hair: string;
  eyes: string;
  outfit: string;
  voiceStyle: string;
  personality: string;
  avatarUrl: string;
  isActive: boolean;
  isOriginal: boolean;
}

export interface ShadowMemoryItem {
  id: string;
  category: 'preference' | 'context' | 'character' | 'music' | 'management';
  title: string;
  content: string;
  pinned: boolean;
  updatedAt: string;
}

export interface ShadowFunctionItem {
  id: string;
  name: string;
  description: string;
  proposedCode: string;
  testStatus: 'untested' | 'passed' | 'failed';
  approvalStatus: 'draft' | 'approved' | 'rejected';
  enabled: boolean;
  createdAt: string;
}

export interface PricingSettings {
  monthlyPriceInr: number;
  threeMonthPriceInr: number;
  adMobEnabled: boolean;
  maintenanceMode: boolean;
}

export interface MovieFilterCriteria {
  section?: 'home' | 'movies' | 'anime' | 'hindi_dubbed' | 'web_series' | 'latest' | 'popular';
  language?: string;
  genre?: string;
  query?: string;
}

export function isOwnerAccount(email?: string | null, emailVerified?: boolean): boolean {
  return Boolean(email && emailVerified === true && email.toLowerCase() === OWNER_EMAIL.toLowerCase());
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export interface StoryQuotaEvaluation {
  wordCount: number;
  totalProjectedWords: number;
  freeRemainingBefore: number;
  freeRemainingAfter: number;
  allowed: boolean;
  requiresPaidMembership: boolean;
  reason?: string;
}

export function evaluateStoryQuota(
  storyText: string,
  previousFreeWordsUsed: number,
  plan: MembershipPlan,
  isOwner: boolean
): StoryQuotaEvaluation {
  const wordCount = countWords(storyText);
  const safePrev = Math.max(0, Math.floor(previousFreeWordsUsed));
  const freeRemainingBefore = Math.max(0, FREE_STORY_WORD_LIMIT - safePrev);
  const totalProjectedWords = safePrev + wordCount;
  const freeRemainingAfter = Math.max(0, FREE_STORY_WORD_LIMIT - totalProjectedWords);

  if (wordCount === 0) {
    return {
      wordCount: 0,
      totalProjectedWords: safePrev,
      freeRemainingBefore,
      freeRemainingAfter,
      allowed: false,
      requiresPaidMembership: false,
      reason: 'Please enter your original story before generating an anime breakdown.',
    };
  }

  if (isOwner || plan === 'monthly' || plan === 'quarterly' || plan === 'owner_unlimited') {
    return {
      wordCount,
      totalProjectedWords,
      freeRemainingBefore,
      freeRemainingAfter,
      allowed: true,
      requiresPaidMembership: false,
    };
  }

  if (totalProjectedWords > FREE_STORY_WORD_LIMIT) {
    return {
      wordCount,
      totalProjectedWords,
      freeRemainingBefore,
      freeRemainingAfter: 0,
      allowed: false,
      requiresPaidMembership: true,
      reason: `Free tier covers up to ${FREE_STORY_WORD_LIMIT.toLocaleString()} words (${freeRemainingBefore.toLocaleString()} remaining). Upgrade to Monthly or 3-Month Membership for longer stories.`,
    };
  }

  return {
    wordCount,
    totalProjectedWords,
    freeRemainingBefore,
    freeRemainingAfter,
    allowed: true,
    requiresPaidMembership: false,
  };
}

export function hasPremiumAccess(plan: MembershipPlan, status: MembershipStatus, isOwner: boolean): boolean {
  if (isOwner || plan === 'owner_unlimited') return true;
  return (plan === 'monthly' || plan === 'quarterly') && status === 'active';
}

export function filterMovies(movies: MovieTitle[], criteria: MovieFilterCriteria): MovieTitle[] {
  const q = (criteria.query ?? '').trim().toLowerCase();
  const lang = (criteria.language ?? 'all').toLowerCase();
  const genre = (criteria.genre ?? 'all').toLowerCase();

  return movies.filter((movie) => {
    if (criteria.section === 'movies' && movie.category !== 'movies') return false;
    if (criteria.section === 'anime' && movie.category !== 'anime') return false;
    if (criteria.section === 'hindi_dubbed' && movie.category !== 'hindi_dubbed' && !movie.languages.some((l) => l.toLowerCase() === 'hindi')) return false;
    if (criteria.section === 'web_series' && movie.category !== 'web_series') return false;
    if (criteria.section === 'latest' && !movie.isLatest) return false;
    if (criteria.section === 'popular' && !movie.isPopular) return false;

    if (lang !== 'all' && !movie.languages.some((l) => l.toLowerCase() === lang)) return false;
    if (genre !== 'all' && !movie.genres.some((g) => g.toLowerCase() === genre)) return false;

    if (q) {
      const haystack = `${movie.title} ${movie.description} ${movie.genres.join(' ')} ${movie.languages.join(' ')}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export interface RealReportSummary {
  totalCatalogTitles: number;
  totalViews: number;
  totalDownloads: number;
  pendingUploads: number;
  approvedUploads: number;
  rejectedUploads: number;
  openTakedowns: number;
  securityAlerts: number;
}

export function computeRealDatabaseMetrics(params: {
  movies: MovieTitle[];
  uploads: UploadRequestItem[];
  takedowns: TakedownReportItem[];
  securityAlertsCount: number;
}): RealReportSummary {
  return {
    totalCatalogTitles: params.movies.length,
    totalViews: params.movies.reduce((sum, m) => sum + Math.max(0, m.viewsCount), 0),
    totalDownloads: params.movies.reduce((sum, m) => sum + Math.max(0, m.downloadsCount), 0),
    pendingUploads: params.uploads.filter((u) => u.status === 'pending').length,
    approvedUploads: params.uploads.filter((u) => u.status === 'approved').length,
    rejectedUploads: params.uploads.filter((u) => u.status === 'rejected').length,
    openTakedowns: params.takedowns.filter((t) => t.status === 'open').length,
    securityAlerts: params.securityAlertsCount,
  };
}

export interface PaymentTransactionItem {
  id: string;
  userId: string;
  userLabel: string;
  plan: Exclude<MembershipPlan, 'free' | 'owner_unlimited'>;
  amountInr: number;
  status: 'settled' | 'pending' | 'refunded' | 'failed';
  provider: 'google_play_billing' | 'owner_manual_ledger';
  createdAt: string;
}

export interface MembershipLedgerEntry {
  userId: string;
  userLabel: string;
  plan: MembershipPlan;
  status: MembershipStatus;
  updatedAt: string;
  expiresAt?: string;
}

export interface AdminAuditLogEntry {
  id: string;
  actorEmail: string;
  action: string;
  detail: string;
  timestamp: string;
}

export interface RealFinancialReport {
  totalRevenueInr: number;
  dailyRevenueInr: number;
  monthlyRevenueInr: number;
  subscriptionIncomeInr: number;
  refundedAmountInr: number;
  activeMembersCount: number;
  expiredMembersCount: number;
  refundedCount: number;
  pendingPaymentsCount: number;
  settledTransactionsCount: number;
}

export function computeRealFinancialReport(params: {
  transactions: PaymentTransactionItem[];
  members: MembershipLedgerEntry[];
  now?: Date;
}): RealFinancialReport {
  const now = params.now ?? new Date();
  const todayUtc = now.toISOString().slice(0, 10);
  const currentMonthUtc = now.toISOString().slice(0, 7);

  let totalRevenueInr = 0;
  let dailyRevenueInr = 0;
  let monthlyRevenueInr = 0;
  let refundedAmountInr = 0;
  let refundedCount = 0;
  let pendingPaymentsCount = 0;
  let settledTransactionsCount = 0;

  for (const tx of params.transactions) {
    const safeAmount = Math.max(0, Number(tx.amountInr) || 0);
    if (tx.status === 'settled') {
      settledTransactionsCount += 1;
      totalRevenueInr += safeAmount;
      if (tx.createdAt.slice(0, 10) === todayUtc) {
        dailyRevenueInr += safeAmount;
      }
      if (tx.createdAt.slice(0, 7) === currentMonthUtc) {
        monthlyRevenueInr += safeAmount;
      }
    } else if (tx.status === 'refunded') {
      refundedCount += 1;
      refundedAmountInr += safeAmount;
    } else if (tx.status === 'pending') {
      pendingPaymentsCount += 1;
    }
  }

  const activeMembersCount = params.members.filter(
    (m) => m.status === 'active' && m.plan !== 'free'
  ).length;
  const expiredMembersCount = params.members.filter((m) => m.status === 'expired').length;

  return {
    totalRevenueInr,
    dailyRevenueInr,
    monthlyRevenueInr,
    subscriptionIncomeInr: totalRevenueInr,
    refundedAmountInr,
    activeMembersCount,
    expiredMembersCount,
    refundedCount,
    pendingPaymentsCount,
    settledTransactionsCount,
  };
}

export interface AndroidReleaseConfig {
  packageName: string;
  latestVersionCode: number;
  latestVersionName: string;
  minSupportedVersionCode: number;
  updateMode: 'flexible' | 'immediate';
  releaseNotes: string;
  apkDownloadUrl: string;
  playStoreUrl: string;
  updatedAt: string;
}

export function evaluateAndroidUpdate(params: {
  installedVersionCode: number;
  release: AndroidReleaseConfig;
}): {
  status: 'up_to_date' | 'flexible_update' | 'immediate_update';
  targetVersionCode: number;
  targetVersionName: string;
} {
  const installed = Math.max(0, Math.floor(params.installedVersionCode));
  const { latestVersionCode, latestVersionName, minSupportedVersionCode, updateMode } = params.release;
  if (installed >= latestVersionCode) {
    return {
      status: 'up_to_date',
      targetVersionCode: latestVersionCode,
      targetVersionName: latestVersionName,
    };
  }
  if (installed < minSupportedVersionCode || updateMode === 'immediate') {
    return {
      status: 'immediate_update',
      targetVersionCode: latestVersionCode,
      targetVersionName: latestVersionName,
    };
  }
  return {
    status: 'flexible_update',
    targetVersionCode: latestVersionCode,
    targetVersionName: latestVersionName,
  };
}


