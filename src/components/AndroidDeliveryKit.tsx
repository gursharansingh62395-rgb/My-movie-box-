import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderTree,
  Globe,
  Play,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { exportAndroidProjectZip, getAndroidProjectFiles } from '../lib/androidProjectGenerator';
import type { AndroidReleaseConfig } from '../lib/domain';
import { firebaseProjectId } from '../lib/firebase';
import { SEED_MOVIES } from '../lib/seedData';

type KitTab = 'build' | 'playstore' | 'tests' | 'seo';

interface TestCheckResult {
  id: string;
  label: string;
  detail: string;
  passed: boolean;
}

const PLAY_STORE_SHORT_DESC =
  'Stream licensed movies, anime, Hindi dubbed films & original web series on TV.';

const PLAY_STORE_FULL_DESC_EN = `MY MOVIES brings legally licensed movies, anime, Hindi dubbed cinema, and original web series to your Android phone, tablet, and Android TV box.

Key Highlights:
• Curated & Licensed Streaming: Watch 480p/720p/1080p HD streams with Hindi, English & Japanese audio tracks and multi-language subtitles.
• Android Mobile & Android TV Box Ready: Adaptive phone layout plus full D-pad Leanback TV interface.
• Story-to-Anime Studio & Original Music: Turn original user scripts into animated episode blueprints and stream royalty-free cinema soundtracks.
• Passwordless OTP Login: Sign in fast and safely using Email OTP or Country-Code SMS OTP with salted cryptographic hashing and device management.
• Automatic App Updates: Built-in Google Play In-App Updates and secure Google Play Billing subscriptions.`;

const PLAY_STORE_FULL_DESC_HI = `MY MOVIES आपके Android मोबाइल और Android TV बॉक्स पर कानूनी रूप से लाइसेंस प्राप्त फिल्में, एनीमे, हिंदी डब सिनेमा और ओरिजिनल वेब सीरीज़ स्ट्रीम करने का आधुनिक प्लेटफॉर्म है।

मुख्य विशेषताएँ:
• मल्टी-ऑडियो (Hindi, English, Japanese) और सबटाइटल के साथ 480p/720p/1080p स्ट्रीमिंग।
• Android फ़ोन और Android TV बॉक्स (D-Pad सपोर्ट) के लिए अनुकूलित अनुभव।
• पासवर्डलेस Email OTP और मोबाइल SMS OTP लॉगिन, और सुरक्षित डिवाइस प्रबंधन।
• ऑटोमैटिक इन-ऐप अपडेट्स और Google Play Billing सब्सक्रिप्शन।`;

export function AndroidDeliveryKit() {
  const files = getAndroidProjectFiles(firebaseProjectId);
  const [activeTab, setActiveTab] = useState<KitTab>('build');
  const [selectedPath, setSelectedPath] = useState(files[0].path);
  const [downloading, setDownloading] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [releaseInfo, setReleaseInfo] = useState<AndroidReleaseConfig | null>(null);
  const [testRunning, setTestRunning] = useState(false);
  const [testResults, setTestResults] = useState<TestCheckResult[]>([]);

  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];

  useEffect(() => {
    void fetch('/api/app/version')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setReleaseInfo(data as AndroidReleaseConfig);
      })
      .catch(() => {});
  }, []);

  const handleDownloadZip = async () => {
    setDownloading(true);
    try {
      const blob = await exportAndroidProjectZip(firebaseProjectId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'MY_MOVIES_Android_PlayStore_Kit.zip';
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setDownloading(false);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(''), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const runPreReleaseTests = async () => {
    setTestRunning(true);
    const checks: TestCheckResult[] = [];
    try {
      // 1. Backend Health
      const healthResp = await fetch('/api/health');
      const healthOk = healthResp.ok;
      checks.push({
        id: 'health',
        label: '1. Backend API & Firebase Config',
        detail: healthOk ? 'GET /api/health responded 200 OK' : `HTTP ${healthResp.status}`,
        passed: healthOk,
      });

      // 2. Automatic Update Endpoint
      const verResp = await fetch('/api/app/version');
      const verJson = verResp.ok ? ((await verResp.json()) as AndroidReleaseConfig) : null;
      checks.push({
        id: 'updates',
        label: '2. Automatic Update Endpoint (/api/app/version)',
        detail: verJson
          ? `v${verJson.latestVersionName} (Build ${verJson.latestVersionCode}, mode: ${verJson.updateMode})`
          : `HTTP ${verResp.status}`,
        passed: Boolean(verJson && verJson.packageName === 'com.mymovies.app'),
      });

      // 3. Passwordless OTP Session Endpoint
      const sessResp = await fetch('/api/auth/session', { credentials: 'include' });
      const sessJson = sessResp.ok ? await sessResp.json() : null;
      checks.push({
        id: 'otp_session',
        label: '3. Passwordless OTP Session Verification',
        detail: sessJson?.authenticated
          ? `Verified active OTP session (${sessJson.user?.channel?.toUpperCase()})`
          : 'Session endpoint active (no bypass)',
        passed: sessResp.ok,
      });

      // 4. Owner / SHADOW AI RBAC Isolation Check (verifies OTP session never grants Admin without separate Owner auth)
      const adminStatusResp = await fetch('/api/admin/status', { credentials: 'include' });
      const adminStatusJson = adminStatusResp.ok ? await adminStatusResp.json() : null;
      const roleIsolated =
        Boolean(sessJson?.authenticated) &&
        sessJson?.user?.role === 'viewer' &&
        (sessJson?.adminAuthorized === false || Boolean(adminStatusJson?.adminEmail));
      checks.push({
        id: 'rbac',
        label: '4. SHADOW AI Admin-Only RBAC Isolation',
        detail: sessJson?.adminAuthorized
          ? `Server-side Owner Admin authorized (${adminStatusJson?.adminEmail || 'Owner'})`
          : 'Standard OTP viewer locked to role=viewer (adminAuthorized=false)',
        passed: roleIsolated || (!sessJson?.authenticated && adminStatusJson?.adminAuthorized === false),
      });

      // 5. Licensed HTTPS Stream Verification
      const allHttpsLicensed = SEED_MOVIES.every(
        (m) => m.streamUrl.startsWith('https://') && Boolean(m.licenseNotice)
      );
      checks.push({
        id: 'streams',
        label: '5. Legal & HTTPS Licensed Media Streams',
        detail: `${SEED_MOVIES.length} catalog titles verified with HTTPS URLs & license notices`,
        passed: allHttpsLicensed,
      });

      // 6. Official Website, Sitemap & Play Store Graphics
      const [officialResp, sitemapResp, iconResp, bannerResp] = await Promise.all([
        fetch('/official.html'),
        fetch('/sitemap.xml'),
        fetch('/playstore/app-icon-512.jpg'),
        fetch('/playstore/feature-graphic.jpg'),
      ]);
      const seoReady = officialResp.ok && sitemapResp.ok && iconResp.ok && bannerResp.ok;
      checks.push({
        id: 'seo_assets',
        label: '6. Official Website, Google Search Sitemap & Play Store Art',
        detail: seoReady
          ? '/official.html, /sitemap.xml, App Icon (512x512) & Feature Graphic verified'
          : 'One or more SEO/Play Store assets missing',
        passed: seoReady,
      });
    } finally {
      setTestResults(checks);
      setTestRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-white">
            Android APK, Play Store AAB &amp; Publishing Center
          </h1>
          <p className="text-sm text-[#9aa8c4]">
            Package ID <span className="font-mono text-white">com.mymovies.app</span> ·{' '}
            {releaseInfo
              ? `Live Release v${releaseInfo.latestVersionName} (Build ${releaseInfo.latestVersionCode})`
              : 'Release v1.0.0'}
            . Download the complete Kotlin + Gradle + CI build kit, Play Store icons, screenshots, descriptions, and SEO assets.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={downloading}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] text-white text-sm font-semibold whitespace-nowrap shrink-0 min-h-[44px]"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          {downloading ? 'Packaging Full Kit...' : 'Download Android + Play Store ZIP'}
        </button>
      </div>

      {/* Shareable Direct Download Links */}
      <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-white">Direct Shareable Download Links</div>
          <a
            href="/download.html"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-[#a79dff] hover:text-white"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            Open Public Download Center
          </a>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {[
            {
              key: 'zip_url',
              label: 'Direct Android Kit ZIP Link',
              path: '/api/android-kit/download',
            },
            {
              key: 'dl_page',
              label: 'Public Download Page Link',
              path: '/download.html',
            },
          ].map((item) => {
            const fullUrl =
              typeof window !== 'undefined' ? `${window.location.origin}${item.path}` : item.path;
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#090d16] border border-[#1f293d]"
              >
                <div className="min-w-0">
                  <div className="text-[11px] text-[#9aa8c4]">{item.label}</div>
                  <div className="text-xs font-mono text-white truncate">{fullUrl}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void copyText(item.key, fullUrl)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#161f33] hover:bg-[#1f2c47] text-xs font-medium text-[#cbd5eb] shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  {copiedKey === item.key ? 'Copied' : 'Copy'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'build', label: '1. APK & AAB Build Kit' },
            { id: 'playstore', label: '2. Play Store Assets & Copy' },
            { id: 'tests', label: '3. Pre-Release Tests' },
            { id: 'seo', label: '4. Official Website & SEO' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 min-h-[40px] ${
              activeTab === t.id ? 'bg-[#6d5efc] text-white' : 'bg-[#131b2c] text-[#9aa8c4] hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: APK & AAB SOURCE KIT */}
      {activeTab === 'build' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4 space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Smartphone className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
                Phone, Tablet &amp; Android TV Ready
              </div>
              <p className="text-xs text-[#9aa8c4]">
                Responsive Jetpack Compose layouts + Leanback Android TV D-pad navigation + Media3 ExoPlayer (480p–1080p, multi-audio &amp; subtitles).
              </p>
            </div>
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4 space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <FolderTree className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
                Cloud APK &amp; Release AAB Pipelines
              </div>
              <p className="text-xs text-[#9aa8c4]">
                Includes <code className="font-mono">.github/workflows/android-release.yml</code>,{' '}
                <code className="font-mono">.gitlab-ci.yml</code>, and <code className="font-mono">codemagic.yaml</code> so GitHub/GitLab/Codemagic compile signed APK &amp; AAB files in the cloud directly from your mobile browser.
              </p>
            </div>
            <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4 space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <FileCode2 className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
                Auto-Update &amp; Play Billing Wired
              </div>
              <p className="text-xs text-[#9aa8c4]">
                Includes <code className="font-mono">InAppUpdateManager.kt</code> (Play Flexible/Immediate +{' '}
                <code className="font-mono">/api/app/version</code> check), Play Integrity, and Passwordless OTP auth.
              </p>
            </div>
          </div>

          <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-4 text-xs text-[#cbd5eb] leading-relaxed">
            <strong className="text-white">How to generate the installable APK &amp; Play Store AAB:</strong>{' '}
            This web container builds and hosts the backend &amp; web platform (Android SDK is not pre-installed in Node runtime). Download the ZIP above, push it to a GitHub/GitLab repository or open in Android Studio, add your Firebase <code className="font-mono">google-services.json</code> + release keystore secrets, and run <code className="font-mono">./gradlew assembleRelease bundleRelease</code> (or trigger the included CI workflow from your phone) to download your signed <code className="font-mono">app-release.apk</code> and <code className="font-mono">app-release.aab</code>.
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-4 bg-[#101624] border border-[#1f293d] rounded-2xl p-3 space-y-1 max-h-[520px] overflow-y-auto">
              {files.map((file) => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => setSelectedPath(file.path)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg text-xs font-mono transition-colors ${
                    selectedPath === file.path
                      ? 'bg-[#6d5efc] text-white'
                      : 'text-[#cbd5eb] hover:bg-[#161f33]'
                  }`}
                >
                  {file.path}
                </button>
              ))}
            </div>

            <div className="lg:col-span-8 bg-[#101624] border border-[#1f293d] rounded-2xl overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-[#1d273b] flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-mono font-semibold text-white truncate">
                    {activeFile.path}
                  </div>
                  <div className="text-xs text-[#9aa8c4] truncate">{activeFile.description}</div>
                </div>
              </div>
              <pre className="p-4 text-xs font-mono text-[#d8e1f5] bg-[#080c14] overflow-auto max-h-[460px] leading-relaxed">
                {activeFile.content}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PLAY STORE ASSETS & DESCRIPTIONS */}
      {activeTab === 'playstore' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
            <div className="md:col-span-4 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">App Icon (Play Store)</h2>
                <a
                  href="/playstore/app-icon-512.jpg"
                  download="MY_MOVIES_Icon_512.jpg"
                  className="inline-flex items-center gap-1 text-xs text-[#a79dff] hover:text-white"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Save
                </a>
              </div>
              <img
                src="/playstore/app-icon-512.jpg"
                alt="MY MOVIES App Icon"
                className="w-40 h-40 mx-auto rounded-3xl object-cover border border-[#243047]"
              />
            </div>

            <div className="md:col-span-8 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Feature Graphic Banner</h2>
                <a
                  href="/playstore/feature-graphic.jpg"
                  download="MY_MOVIES_Feature_Graphic.jpg"
                  className="inline-flex items-center gap-1 text-xs text-[#a79dff] hover:text-white"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Save
                </a>
              </div>
              <img
                src="/playstore/feature-graphic.jpg"
                alt="MY MOVIES Feature Graphic"
                className="w-full h-44 object-cover rounded-xl border border-[#243047]"
              />
            </div>
          </div>

          <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-semibold text-white">Verified App Screenshots for Play Console</h2>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: 'Desktop / TV Home', src: '/playstore/screenshot-desktop-home.png', file: 'MY_MOVIES_Home.png' },
                { label: 'Mobile Phone Home', src: '/playstore/screenshot-mobile-home.png', file: 'MY_MOVIES_Mobile.png' },
                { label: 'Multi-Audio Player', src: '/playstore/screenshot-player.png', file: 'MY_MOVIES_Player.png' },
                { label: 'Story to Anime', src: '/playstore/screenshot-story-anime.png', file: 'MY_MOVIES_Story.png' },
              ].map((shot) => (
                <div key={shot.src} className="bg-[#090d16] border border-[#1f293d] rounded-xl p-2.5 space-y-2">
                  <img src={shot.src} alt={shot.label} className="w-full h-28 object-cover rounded-lg" />
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#cbd5eb] truncate">{shot.label}</span>
                    <a
                      href={shot.src}
                      download={shot.file}
                      className="text-[#a79dff] hover:text-white shrink-0"
                    >
                      Download
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">Play Store Listing (English)</h2>
                <button
                  type="button"
                  onClick={() => void copyText('en', `${PLAY_STORE_SHORT_DESC}\n\n${PLAY_STORE_FULL_DESC_EN}`)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#a79dff] hover:text-white"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  {copiedKey === 'en' ? 'Copied' : 'Copy Listing'}
                </button>
              </div>
              <div className="text-xs text-[#9aa8c4]">
                <strong className="text-white">Short Description:</strong> {PLAY_STORE_SHORT_DESC}
              </div>
              <pre className="p-3 rounded-xl bg-[#090d16] border border-[#1f293d] text-xs text-[#cbd5eb] whitespace-pre-wrap font-sans leading-relaxed">
                {PLAY_STORE_FULL_DESC_EN}
              </pre>
            </div>

            <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">Play Store Listing (Hindi)</h2>
                <button
                  type="button"
                  onClick={() => void copyText('hi', PLAY_STORE_FULL_DESC_HI)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#a79dff] hover:text-white"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  {copiedKey === 'hi' ? 'Copied' : 'Copy Listing'}
                </button>
              </div>
              <pre className="p-3 rounded-xl bg-[#090d16] border border-[#1f293d] text-xs text-[#cbd5eb] whitespace-pre-wrap font-sans leading-relaxed">
                {PLAY_STORE_FULL_DESC_HI}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: PRE-RELEASE SELF-TESTS */}
      {activeTab === 'tests' && (
        <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white">Pre-Release Verification Suite</h2>
              <p className="text-xs text-[#9aa8c4]">
                Tests live backend endpoints, OTP session checks, SHADOW Admin isolation, licensed HTTPS streams, and SEO/Play Store assets before release.
              </p>
            </div>
            <button
              type="button"
              onClick={runPreReleaseTests}
              disabled={testRunning}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] text-white text-xs font-semibold min-h-[40px]"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {testRunning ? 'Running Checks...' : 'Run Pre-Release Checks'}
            </button>
          </div>

          {testResults.length === 0 ? (
            <p className="text-xs text-[#9aa8c4]">
              Click &ldquo;Run Pre-Release Checks&rdquo; to verify all live release gates.
            </p>
          ) : (
            <div className="divide-y divide-[#1a2336]">
              {testResults.map((res) => (
                <div key={res.id} className="py-3 flex items-center justify-between gap-4">
                  <div className="flex items-start gap-2.5">
                    {res.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-[#2ecc91] shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <XCircle className="w-4 h-4 text-[#ff647c] shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div>
                      <div className="text-sm font-medium text-white">{res.label}</div>
                      <div className="text-xs text-[#9aa8c4]">{res.detail}</div>
                    </div>
                  </div>
                  <span
                    className={`text-xs font-mono font-semibold ${
                      res.passed ? 'text-[#2ecc91]' : 'text-[#ff647c]'
                    }`}
                  >
                    {res.passed ? 'PASS' : 'FAIL'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: OFFICIAL WEBSITE & GOOGLE SEARCH SEO */}
      {activeTab === 'seo' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#2ecc91]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-white">Official Google-Searchable Website</h2>
            </div>
            <p className="text-xs text-[#9aa8c4] leading-relaxed">
              MY MOVIES publishes a public, crawler-accessible official landing page at{' '}
              <code className="font-mono text-white">/official.html</code> with <code className="font-mono">/sitemap.xml</code>,{' '}
              <code className="font-mono">/robots.txt</code>, OpenGraph &amp; Twitter Cards, and Schema.org{' '}
              <code className="font-mono">SoftwareApplication</code> JSON-LD so Google Search indexes MY MOVIES cleanly without exposing user streams or Owner tools.
            </p>
            <div className="flex flex-wrap gap-2.5 pt-1">
              <a
                href="/official.html"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6d5efc] text-xs font-semibold text-white"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                Open Official Website
              </a>
              <a
                href="/sitemap.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#161f33] text-xs font-medium text-[#cbd5eb]"
              >
                View Sitemap XML
              </a>
            </div>
          </div>

          <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[#a79dff]" aria-hidden="true" />
              <h2 className="text-base font-semibold text-white">Search Engine &amp; Play Store Checklist</h2>
            </div>
            <ul className="text-xs text-[#cbd5eb] space-y-1.5 list-disc pl-4">
              <li>Submit <code className="font-mono">/sitemap.xml</code> in Google Search Console to accelerate Google indexing.</li>
              <li>Register <code className="font-mono">com.mymovies.app</code> in Google Play Console and upload <code className="font-mono">app-release.aab</code>.</li>
              <li>Attach your privacy policy link (<code className="font-mono">/official.html</code>) in Play Console App Content.</li>
              <li>Use Owner Control Center &rarr; Real-Time Reports &rarr; Android Release to bump versions for automatic app updates.</li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
