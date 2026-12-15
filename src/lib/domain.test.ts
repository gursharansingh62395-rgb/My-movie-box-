import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRealDatabaseMetrics,
  computeRealFinancialReport,
  countWords,
  evaluateAndroidUpdate,
  evaluateStoryQuota,
  filterMovies,
  hasPremiumAccess,
  isOwnerAccount,
  type MovieTitle,
} from './domain';
import {
  inspectRequestPayload,
  SlidingWindowRateLimiter,
  validateShadowFunctionCode,
  verifyOtpFormat,
} from './securityLayers';
import { getAndroidProjectFiles } from './androidProjectGenerator';
import { detectInstallPlatform, resolveInitialViewFromSearch } from './pwaHelpers';

const sampleMovies: MovieTitle[] = [
  {
    id: 'm1',
    title: 'Crimson Horizon',
    description: 'Sci-fi action.',
    category: 'movies',
    genres: ['Sci-Fi', 'Action'],
    languages: ['Hindi', 'English'],
    subtitles: ['English', 'Hindi'],
    qualities: ['480p', '720p', '1080p'],
    posterUrl: '/poster1.jpg',
    streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
    durationSeconds: 3600,
    releaseYear: 2026,
    isFeatured: true,
    isPopular: true,
    isLatest: true,
    viewsCount: 120,
    downloadsCount: 14,
    licenseNotice: 'Public domain / CC sample',
    createdBy: 'owner',
  },
  {
    id: 'm2',
    title: 'Aether Chronicles',
    description: 'Anime film.',
    category: 'anime',
    genres: ['Anime', 'Fantasy'],
    languages: ['Japanese', 'Hindi'],
    subtitles: ['English'],
    qualities: ['720p', '1080p'],
    posterUrl: '/poster2.jpg',
    streamUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',
    durationSeconds: 2400,
    releaseYear: 2025,
    isFeatured: false,
    isPopular: true,
    isLatest: false,
    viewsCount: 80,
    downloadsCount: 6,
    licenseNotice: 'Public domain / CC sample',
    createdBy: 'owner',
  },
];

test('isOwnerAccount requires exact owner email and emailVerified === true', () => {
  assert.equal(isOwnerAccount('gursharansingh0989@gmail.com', true), true);
  assert.equal(isOwnerAccount('gursharansingh0989@gmail.com', false), false);
  assert.equal(isOwnerAccount('other@example.com', true), false);
  assert.equal(isOwnerAccount(null, true), false);
});

test('evaluateStoryQuota enforces 5,000 word free limit and grants unlimited to members & owner', () => {
  assert.equal(countWords('one two   three\nfour'), 4);

  const freeOk = evaluateStoryQuota('hello world story', 100, 'free', false);
  assert.equal(freeOk.allowed, true);
  assert.equal(freeOk.freeRemainingAfter, 4897);

  const freeExceeded = evaluateStoryQuota('word '.repeat(200), 4900, 'free', false);
  assert.equal(freeExceeded.allowed, false);
  assert.equal(freeExceeded.requiresPaidMembership, true);

  const paidOk = evaluateStoryQuota('word '.repeat(6000), 4900, 'monthly', false);
  assert.equal(paidOk.allowed, true);

  const ownerOk = evaluateStoryQuota('word '.repeat(8000), 5000, 'free', true);
  assert.equal(ownerOk.allowed, true);
});

test('hasPremiumAccess validates membership and owner override', () => {
  assert.equal(hasPremiumAccess('free', 'none', false), false);
  assert.equal(hasPremiumAccess('monthly', 'expired', false), false);
  assert.equal(hasPremiumAccess('monthly', 'active', false), true);
  assert.equal(hasPremiumAccess('free', 'none', true), true);
});

test('filterMovies filters by section, language, and search query', () => {
  assert.equal(filterMovies(sampleMovies, { section: 'anime' }).length, 1);
  assert.equal(filterMovies(sampleMovies, { section: 'hindi_dubbed' }).length, 2);
  assert.equal(filterMovies(sampleMovies, { query: 'crimson' })[0]?.id, 'm1');
});

test('computeRealDatabaseMetrics sums real records without fabrication', () => {
  const report = computeRealDatabaseMetrics({
    movies: sampleMovies,
    uploads: [
      {
        id: 'u1',
        ownerId: 'uid1',
        uploaderName: 'User',
        title: 'Test',
        description: 'Desc',
        category: 'anime',
        language: 'Hindi',
        durationLabel: '05:00',
        storyWordCount: 300,
        mediaUrl: 'pending',
        copyrightConfirmed: true,
        status: 'pending',
        createdAt: '2026-12-15',
      },
    ],
    takedowns: [],
    securityAlertsCount: 2,
  });
  assert.equal(report.totalViews, 200);
  assert.equal(report.totalDownloads, 20);
  assert.equal(report.pendingUploads, 1);
  assert.equal(report.securityAlerts, 2);
});

test('computeRealFinancialReport computes zero without records and exact settled/refunded totals', () => {
  const empty = computeRealFinancialReport({ transactions: [], members: [] });
  assert.equal(empty.totalRevenueInr, 0);
  assert.equal(empty.dailyRevenueInr, 0);
  assert.equal(empty.monthlyRevenueInr, 0);
  assert.equal(empty.activeMembersCount, 0);

  const now = new Date('2026-12-15T12:00:00.000Z');
  const populated = computeRealFinancialReport({
    now,
    transactions: [
      {
        id: 'tx1',
        userId: 'u1',
        userLabel: 'a***@example.com',
        plan: 'monthly',
        amountInr: 100,
        status: 'settled',
        provider: 'google_play_billing',
        createdAt: '2026-12-15T08:00:00.000Z',
      },
      {
        id: 'tx2',
        userId: 'u2',
        userLabel: 'b***@example.com',
        plan: 'quarterly',
        amountInr: 400,
        status: 'settled',
        provider: 'google_play_billing',
        createdAt: '2026-12-02T10:00:00.000Z',
      },
      {
        id: 'tx3',
        userId: 'u3',
        userLabel: 'c***@example.com',
        plan: 'monthly',
        amountInr: 100,
        status: 'settled',
        provider: 'owner_manual_ledger',
        createdAt: '2026-11-20T10:00:00.000Z',
      },
      {
        id: 'tx4',
        userId: 'u4',
        userLabel: 'd***@example.com',
        plan: 'monthly',
        amountInr: 100,
        status: 'refunded',
        provider: 'google_play_billing',
        createdAt: '2026-12-15T09:00:00.000Z',
      },
      {
        id: 'tx5',
        userId: 'u5',
        userLabel: 'e***@example.com',
        plan: 'quarterly',
        amountInr: 400,
        status: 'pending',
        provider: 'google_play_billing',
        createdAt: '2026-12-15T09:30:00.000Z',
      },
    ],
    members: [
      { userId: 'u1', userLabel: 'a***@example.com', plan: 'monthly', status: 'active', updatedAt: '2026-12-15' },
      { userId: 'u2', userLabel: 'b***@example.com', plan: 'quarterly', status: 'active', updatedAt: '2026-12-02' },
      { userId: 'u4', userLabel: 'd***@example.com', plan: 'monthly', status: 'expired', updatedAt: '2026-12-15' },
      { userId: 'u6', userLabel: 'f***@example.com', plan: 'free', status: 'active', updatedAt: '2026-12-15' },
    ],
  });

  assert.equal(populated.totalRevenueInr, 600);
  assert.equal(populated.dailyRevenueInr, 100);
  assert.equal(populated.monthlyRevenueInr, 500);
  assert.equal(populated.subscriptionIncomeInr, 600);
  assert.equal(populated.refundedAmountInr, 100);
  assert.equal(populated.activeMembersCount, 2);
  assert.equal(populated.expiredMembersCount, 1);
  assert.equal(populated.refundedCount, 1);
  assert.equal(populated.pendingPaymentsCount, 1);
  assert.equal(populated.settledTransactionsCount, 3);
});

test('Ten-layer security blocks XSS/SQLi payloads and rate limits abusive bursts', () => {
  assert.equal(inspectRequestPayload({ title: 'Safe Movie' }).allowed, true);
  assert.equal(inspectRequestPayload({ title: '<script>alert(1)</script>' }).allowed, false);
  assert.equal(inspectRequestPayload({ q: "'; DROP TABLE movies; --" }).allowed, false);

  const limiter = new SlidingWindowRateLimiter({ maxRequests: 3, windowMs: 1000, blockDurationMs: 5000 });
  assert.equal(limiter.check('1.2.3.4', 100).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 200).allowed, true);
  assert.equal(limiter.check('1.2.3.4', 300).allowed, true);
  const blocked = limiter.check('1.2.3.4', 400);
  assert.equal(blocked.allowed, false);
  assert.equal(limiter.getBlockedCount(450), 1);
});

test('SHADOW function validator blocks unsafe primitives and accepts clean functions', () => {
  assert.equal(verifyOtpFormat('482910'), true);
  assert.equal(verifyOtpFormat('abc123'), false);
  assert.equal(validateShadowFunctionCode('eval("x")').valid, false);
  assert.equal(validateShadowFunctionCode('export function summarizePending(items) { return items.length; }').valid, true);
});

test('evaluateAndroidUpdate determines up_to_date, flexible, or immediate update status', () => {
  const release = {
    packageName: 'com.mymovies.app',
    latestVersionCode: 3,
    latestVersionName: '1.2.0',
    minSupportedVersionCode: 2,
    updateMode: 'flexible' as const,
    releaseNotes: 'ExoPlayer ABR + Play Billing update',
    apkDownloadUrl: '',
    playStoreUrl: '',
    updatedAt: '2026-12-15T14:00:00.000Z',
  };

  assert.equal(evaluateAndroidUpdate({ installedVersionCode: 3, release }).status, 'up_to_date');
  assert.equal(evaluateAndroidUpdate({ installedVersionCode: 2, release }).status, 'flexible_update');
  assert.equal(evaluateAndroidUpdate({ installedVersionCode: 1, release }).status, 'immediate_update');
});

test('getAndroidProjectFiles includes Gradle, Kotlin, CI workflows, and Play Store metadata', () => {
  const files = getAndroidProjectFiles('test-project-123');
  const paths = new Set(files.map((f) => f.path));
  assert.equal(paths.has('settings.gradle.kts'), true);
  assert.equal(paths.has('app/build.gradle.kts'), true);
  assert.equal(paths.has('.github/workflows/android-release.yml'), true);
  assert.equal(paths.has('play-store/LISTING_EN_HI.md'), true);
  const guide = files.find((f) => f.path === 'docs/FIREBASE_AND_PLAY_STORE_GUIDE.md');
  assert.equal(guide?.content.includes('test-project-123'), true);
});

test('PWA helpers route home screen shortcuts and detect mobile install platforms', () => {
  assert.equal(resolveInitialViewFromSearch('?view=story'), 'story');
  assert.equal(resolveInitialViewFromSearch('?view=music'), 'music');
  assert.equal(resolveInitialViewFromSearch('?view=unknown'), 'browse');
  assert.equal(resolveInitialViewFromSearch(''), 'browse');

  assert.equal(detectInstallPlatform('Mozilla/5.0 (Linux; Android 14)', true), 'standalone');
  assert.equal(detectInstallPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)', false), 'ios');
  assert.equal(detectInstallPlatform('Mozilla/5.0 (Linux; Android 14)', false), 'android');
  assert.equal(detectInstallPlatform('Mozilla/5.0 (X11; Linux x86_64)', false), 'desktop');
});




