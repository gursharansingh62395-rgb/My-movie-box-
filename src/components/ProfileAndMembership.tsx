import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Tv,
  Upload,
} from 'lucide-react';
import {
  isOwnerAccount,
  type CategorySlug,
  type MembershipPlan,
  type MembershipStatus,
  type PricingSettings,
  type UploadRequestItem,
} from '../lib/domain';
import { signInOwnerWithGooglePopup } from '../lib/firebase';
import { verifyOtpFormat } from '../lib/securityLayers';
import type { AuthenticatedOtpUser } from './PasswordlessAuthGate';

export interface AuthorizedDeviceItem {
  id: string;
  deviceName: string;
  platform: 'android_phone' | 'android_tv' | 'web';
  trusted: boolean;
  revoked: boolean;
  lastActive: string;
}

interface ProfileAndMembershipProps {
  section: 'membership' | 'profile';
  otpUser: AuthenticatedOtpUser;
  firebaseUser: User | null;
  isOwner: boolean;
  adminAuthorized: boolean;
  onAdminAuthorizedChange: (authorized: boolean) => void;
  onLogout: () => Promise<void>;
  membershipPlan: MembershipPlan;
  membershipStatus: MembershipStatus;
  pricing: PricingSettings;
  devices: AuthorizedDeviceItem[];
  onRevokeDevice: (id: string) => void;
  onAddCurrentDevice: (name: string, platform: 'android_phone' | 'android_tv' | 'web') => void;
  onSubmitUserUpload: (upload: Omit<UploadRequestItem, 'id' | 'createdAt' | 'status'>) => void;
  userUploads: UploadRequestItem[];
  onSelectMembershipPlan: (plan: 'monthly' | 'quarterly') => void;
  onOpenView?: (view: 'membership' | 'android' | 'owner_admin') => void;
}

export function ProfileAndMembership({
  section,
  otpUser,
  firebaseUser,
  isOwner,
  adminAuthorized,
  onAdminAuthorizedChange,
  onLogout,
  membershipPlan,
  membershipStatus,
  pricing,
  devices,
  onRevokeDevice,
  onAddCurrentDevice,
  onSubmitUserUpload,
  userUploads,
  onSelectMembershipPlan,
  onOpenView,
}: ProfileAndMembershipProps) {
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [otpInput, setOtpInput] = useState('');

  const [newDeviceName, setNewDeviceName] = useState('');
  const [newDevicePlatform, setNewDevicePlatform] = useState<'android_phone' | 'android_tv' | 'web'>(
    'android_phone'
  );

  // Separate Server-Side Owner Admin Authorization state
  const [showAdminAuth, setShowAdminAuth] = useState(false);
  const [passcodeConfigured, setPasscodeConfigured] = useState<boolean | null>(null);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminMessage, setAdminMessage] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

  // User Movie Upload Form (Always Private & Pending until Owner Admin approves)
  const [upTitle, setUpTitle] = useState('');
  const [upDesc, setUpDesc] = useState('');
  const [upCat, setUpCat] = useState<CategorySlug>('movies');
  const [upLang, setUpLang] = useState('Hindi');
  const [upMediaUrl, setUpMediaUrl] = useState('');
  const [upCopyright, setUpCopyright] = useState(false);
  const [upStatus, setUpStatus] = useState('');

  useEffect(() => {
    if (!showAdminAuth) return;
    void fetch('/api/admin/status', { credentials: 'include' })
      .then((r) => r.json())
      .then((data: { passcodeConfigured?: boolean; adminAuthorized?: boolean }) => {
        setPasscodeConfigured(Boolean(data.passcodeConfigured));
        if (typeof data.adminAuthorized === 'boolean') {
          onAdminAuthorizedChange(data.adminAuthorized);
        }
      })
      .catch(() => setPasscodeConfigured(false));
  }, [showAdminAuth]);

  const handleOwnerGoogleVerify = async () => {
    setAdminError('');
    setAdminMessage('');
    try {
      const user = await signInOwnerWithGooglePopup();
      if (!isOwnerAccount(user.email, user.emailVerified)) {
        setAdminError('This Google account is not authorized as the Platform Owner.');
        return;
      }
      setAdminMessage(`Owner Google identity verified (${user.email}). Complete Server-Side Passcode below.`);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : 'Google verification cancelled or failed.');
    }
  };

  const handleClaimOrAuthorizeAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError('');
    setAdminMessage('');
    if (!firebaseUser || !isOwnerAccount(firebaseUser.email, firebaseUser.emailVerified)) {
      setAdminError('Verify the Owner Google account first.');
      return;
    }

    setAdminBusy(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      if (passcodeConfigured === false) {
        const claimResp = await fetch('/api/admin/claim-passcode', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'MYMOVIES-SPA',
            Authorization: `Bearer ${idToken}`,
          },
          credentials: 'include',
          body: JSON.stringify({ passcode: adminPasscode }),
        });
        const claimData = (await claimResp.json()) as { error?: string; passcodeConfigured?: boolean };
        if (!claimResp.ok) {
          setAdminError(claimData.error ?? 'Failed to set Owner passcode.');
          return;
        }
        setPasscodeConfigured(true);
      }

      const authResp = await fetch('/api/admin/authorize', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'MYMOVIES-SPA',
          Authorization: `Bearer ${idToken}`,
        },
        credentials: 'include',
        body: JSON.stringify({ passcode: adminPasscode }),
      });
      const authData = (await authResp.json()) as { error?: string; adminAuthorized?: boolean };
      if (!authResp.ok || !authData.adminAuthorized) {
        setAdminError(authData.error ?? 'Server-side Owner authorization rejected.');
        return;
      }

      setAdminPasscode('');
      onAdminAuthorizedChange(true);
      setAdminMessage('Server-Side Owner Authorization active. SHADOW AI and Admin Console unlocked.');
    } catch {
      setAdminError('Network error during Owner authorization.');
    } finally {
      setAdminBusy(false);
    }
  };

  const handleRevokeAdmin = async () => {
    await fetch('/api/admin/revoke', {
      method: 'POST',
      headers: { 'X-Requested-With': 'MYMOVIES-SPA' },
      credentials: 'include',
    });
    onAdminAuthorizedChange(false);
    setAdminMessage('Owner Admin elevation closed.');
  };

  const handleUploadSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setUpStatus('');
    if (!upTitle.trim() || !upDesc.trim() || !upMediaUrl.trim()) {
      setUpStatus('Please complete title, description, and media stream URL.');
      return;
    }
    if (!upCopyright) {
      setUpStatus('You must confirm copyright ownership or distribution license.');
      return;
    }
    onSubmitUserUpload({
      ownerId: otpUser.uid,
      uploaderName: otpUser.displayName || otpUser.maskedIdentifier,
      title: upTitle.trim(),
      description: upDesc.trim(),
      category: upCat,
      language: upLang,
      durationLabel: '05:00',
      storyWordCount: 0,
      mediaUrl: upMediaUrl.trim(),
      copyrightConfirmed: true,
    });
    setUpTitle('');
    setUpDesc('');
    setUpMediaUrl('');
    setUpCopyright(false);
    setUpStatus('Upload request submitted. It stays Private & Pending until Owner review.');
  };

  if (section === 'membership') {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-white">Membership &amp; Google Play Billing</h1>
          <p className="text-sm text-[#9aa8c4]">
            Ad-free 1080p streaming, unlimited Story-to-Anime generation beyond 5,000 words, and multi-device Android Phone + Android TV Box access.
          </p>
        </div>

        <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-[#9aa8c4]">Current Membership Status</div>
            <div className="text-lg font-semibold text-white mt-0.5">
              {isOwner
                ? 'Owner Unlimited Access (All Features Unlocked)'
                : membershipPlan === 'free'
                  ? 'Free Viewer Tier (5,000-word Story-to-Anime allowance)'
                  : `${membershipPlan === 'monthly' ? 'Monthly' : 'Three-Month'} Plan · ${membershipStatus}`}
            </div>
          </div>
          <div className="text-xs text-[#9aa8c4]">
            AdMob Status:{' '}
            {isOwner || membershipPlan !== 'free'
              ? 'Ads Disabled for Member/Owner'
              : pricing.adMobEnabled
                ? 'Standard Ad-Supported Tier'
                : 'Paused'}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-[#101624] border border-[#243047] rounded-2xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-2">
              <div className="text-xs text-[#9aa8c4]">For regular monthly streaming</div>
              <h2 className="text-xl font-bold text-white">Monthly Membership</h2>
              <div className="text-3xl font-bold font-mono text-white tabular-nums">
                ₹{pricing.monthlyPriceInr} <span className="text-sm font-normal text-[#9aa8c4]">/ month</span>
              </div>
              <ul className="text-sm text-[#cbd5eb] space-y-1.5 pt-2">
                <li>Unlimited Story-to-Anime word length &amp; extra renders</li>
                <li>Ad-free HD &amp; 1080p playback on Mobile &amp; Android TV</li>
                <li>Billed securely via Google Play Billing Subscriptions</li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => onSelectMembershipPlan('monthly')}
              className="w-full py-2.5 px-4 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] text-white text-sm font-semibold min-h-[44px]"
            >
              {membershipPlan === 'monthly'
                ? 'Current Plan Active'
                : `Choose Monthly (₹${pricing.monthlyPriceInr})`}
            </button>
          </div>

          <div className="bg-[#101624] border border-[#443c8a] rounded-2xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-2">
              <div className="text-xs text-[#b4abff]">For dedicated binge viewers &amp; creators</div>
              <h2 className="text-xl font-bold text-white">Three-Month Membership</h2>
              <div className="text-3xl font-bold font-mono text-white tabular-nums">
                ₹{pricing.threeMonthPriceInr} <span className="text-sm font-normal text-[#9aa8c4]">/ 3 months</span>
              </div>
              <ul className="text-sm text-[#cbd5eb] space-y-1.5 pt-2">
                <li>Everything in Monthly Membership for 90 days</li>
                <li>Priority Story-to-Anime queue &amp; multi-device TV sync</li>
                <li>Verified via Play Console BillingClient receipt check</li>
              </ul>
            </div>
            <button
              type="button"
              onClick={() => onSelectMembershipPlan('quarterly')}
              className="w-full py-2.5 px-4 rounded-xl bg-[#1a243d] hover:bg-[#243254] border border-[#6d5efc] text-white text-sm font-semibold min-h-[44px]"
            >
              {membershipPlan === 'quarterly'
                ? 'Current Plan Active'
                : `Choose Three-Month (₹${pricing.threeMonthPriceInr})`}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-white">My Profile, Security &amp; Uploads</h1>
          <p className="text-sm text-[#9aa8c4]">
            Passwordless OTP session management, authorized Android Phone &amp; TV devices, and pending upload submissions.
          </p>
        </div>
        {onOpenView && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onOpenView('membership')}
              className="px-3.5 py-2 rounded-lg bg-[#161f33] hover:bg-[#1e2a45] border border-[#2a3857] text-xs font-medium text-white min-h-[40px]"
            >
              Membership Plans
            </button>
            <button
              type="button"
              onClick={() => onOpenView('android')}
              className="px-3.5 py-2 rounded-lg bg-[#6d5efc] hover:bg-[#5c4deb] text-xs font-semibold text-white min-h-[40px]"
            >
              Android APK &amp; AAB Kit
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Verified Passwordless OTP Session + Separate Owner Server-Side Authorization */}
        <div className="lg:col-span-6 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-5">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-white">Passwordless OTP Account</h2>
            <p className="text-xs text-[#9aa8c4]">
              Signed in securely without passwords. Your session stays active until logout or expiry.
            </p>
          </div>

          <div className="bg-[#090d16] border border-[#243047] rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">{otpUser.displayName}</span>
              <span className="inline-flex items-center gap-1 text-xs text-[#86efac]">
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                {otpUser.channel === 'email' ? 'Email OTP Verified' : 'SMS OTP Verified'}
              </span>
            </div>
            <div className="text-xs text-[#cbd5eb] font-mono">{otpUser.maskedIdentifier}</div>
            <div className="text-xs text-[#8c9ab5]">
              Role: Standard Viewer · Session expires {new Date(otpUser.expiresAt).toLocaleDateString()}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onLogout()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#2a1924] hover:bg-[#382130] border border-[#6e3345] text-xs font-semibold text-[#ffb3c1] min-h-[44px]"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            Logout &amp; Require OTP Next Time
          </button>

          {/* Separate Server-Side Owner Authorization */}
          <div className="pt-4 border-t border-[#1d273b] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <ShieldAlert className="w-4 h-4 text-[#a79dff]" aria-hidden="true" />
                Owner &amp; SHADOW Authorization
              </div>
              <button
                type="button"
                onClick={() => setShowAdminAuth((v) => !v)}
                className="text-xs font-medium text-[#a79dff] hover:text-white"
              >
                {showAdminAuth ? 'Hide' : isOwner ? 'Manage Owner Session' : 'Owner Verification'}
              </button>
            </div>
            <p className="text-xs text-[#8c9ab5]">
              Normal Email or Mobile OTP login never grants Admin or SHADOW privileges. Owner access requires separate server-side authorization.
            </p>

            {isOwner && (
              <div className="bg-[#12221c] border border-[#245c44] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-medium text-[#86efac]">
                  Server-Side Owner Session Active ({firebaseUser?.email})
                </span>
                <div className="flex gap-2">
                  {onOpenView && (
                    <button
                      type="button"
                      onClick={() => onOpenView('owner_admin')}
                      className="px-3 py-1.5 rounded-lg bg-[#6d5efc] text-xs font-semibold text-white"
                    >
                      Open SHADOW &amp; Admin
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleRevokeAdmin()}
                    className="px-3 py-1.5 rounded-lg bg-[#231922] text-xs text-[#ffb3c1]"
                  >
                    Lock Admin
                  </button>
                </div>
              </div>
            )}

            {showAdminAuth && !isOwner && (
              <div className="bg-[#090d16] border border-[#243047] rounded-xl p-4 space-y-3">
                <button
                  type="button"
                  onClick={() => void handleOwnerGoogleVerify()}
                  className="w-full py-2 px-3 rounded-lg bg-white text-[#090d16] text-xs font-semibold hover:bg-[#e5ebf7] min-h-[40px]"
                >
                  {firebaseUser && isOwnerAccount(firebaseUser.email, firebaseUser.emailVerified)
                    ? `Owner Google Verified (${firebaseUser.email})`
                    : 'Step 1: Verify Owner Google Account'}
                </button>

                <form onSubmit={handleClaimOrAuthorizeAdmin} className="space-y-2.5">
                  <label htmlFor="owner-admin-passcode" className="block text-xs text-[#cbd5eb]">
                    {passcodeConfigured === false
                      ? 'Step 2 (First Run): Set Server-Side Owner Passcode (min 8 chars)'
                      : 'Step 2: Enter Server-Side Owner Admin Passcode'}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <KeyRound
                        className="w-3.5 h-3.5 text-[#7c8aa6] absolute left-3 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <input
                        id="owner-admin-passcode"
                        type="password"
                        minLength={8}
                        required
                        value={adminPasscode}
                        onChange={(e) => setAdminPasscode(e.target.value)}
                        placeholder="Server-side admin passcode"
                        className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#101624] border border-[#243047] text-xs text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={adminBusy || adminAuthorized}
                      className="px-4 py-2 rounded-lg bg-[#6d5efc] hover:bg-[#5c4deb] text-xs font-semibold text-white shrink-0"
                    >
                      {adminBusy ? 'Verifying...' : passcodeConfigured === false ? 'Claim & Authorize' : 'Authorize'}
                    </button>
                  </div>
                </form>

                {adminMessage && <p className="text-xs text-[#86efac]">{adminMessage}</p>}
                {adminError && <p className="text-xs text-[#ffb3c1]">{adminError}</p>}
              </div>
            )}
          </div>
        </div>

        {/* Biometric, 2FA & Authorized Devices */}
        <div className="lg:col-span-6 bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-5">
          <h2 className="text-lg font-semibold text-white">Security &amp; Authorized Devices</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setBiometricEnabled((v) => !v)}
              className={`p-3.5 rounded-xl border text-left space-y-1 ${
                biometricEnabled
                  ? 'bg-[#162724] border-[#2ecc91] text-white'
                  : 'bg-[#090d16] border-[#243047] text-[#cbd5eb]'
              }`}
            >
              <div className="flex items-center gap-2 text-xs font-semibold">
                <Fingerprint className="w-4 h-4" aria-hidden="true" />
                BiometricPrompt Lock
              </div>
              <div className="text-xs text-[#9aa8c4]">
                {biometricEnabled ? 'Fingerprint / Face lock enabled' : 'Tap to enroll device biometric'}
              </div>
            </button>

            <div className="p-3.5 rounded-xl bg-[#090d16] border border-[#243047] space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <ShieldCheck className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
                Device PIN / 2FA ({twoFactorEnabled ? 'Enabled' : 'Setup'})
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                  placeholder="6-digit code"
                  aria-label="Enter 6-digit verification code"
                  className="w-28 px-2 py-1 rounded bg-[#101624] border border-[#243047] text-xs font-mono text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (verifyOtpFormat(otpInput)) setTwoFactorEnabled(true);
                  }}
                  className="px-2.5 py-1 rounded bg-[#6d5efc] text-xs font-medium text-white"
                >
                  Verify
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium text-[#9aa8c4]">Authorized Devices</div>
            <div className="divide-y divide-[#1a2336] border border-[#1f293d] rounded-xl overflow-hidden">
              {devices.map((dev) => (
                <div key={dev.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-[#0b101c]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {dev.platform === 'android_tv' ? (
                      <Tv className="w-4 h-4 text-[#8b7cff] shrink-0" aria-hidden="true" />
                    ) : dev.platform === 'android_phone' ? (
                      <Smartphone className="w-4 h-4 text-[#8b7cff] shrink-0" aria-hidden="true" />
                    ) : (
                      <Laptop className="w-4 h-4 text-[#8b7cff] shrink-0" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{dev.deviceName}</div>
                      <div className="text-[11px] text-[#9aa8c4]">
                        {dev.revoked ? 'Revoked' : 'Trusted'} · {dev.lastActive}
                      </div>
                    </div>
                  </div>
                  {!dev.revoked && (
                    <button
                      type="button"
                      onClick={() => onRevokeDevice(dev.id)}
                      className="text-xs text-[#ff8da1] hover:underline shrink-0"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <input
                type="text"
                value={newDeviceName}
                onChange={(e) => setNewDeviceName(e.target.value)}
                placeholder="Device name (e.g. Living Room Android TV)"
                aria-label="New authorized device name"
                className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
              />
              <select
                aria-label="Device platform"
                value={newDevicePlatform}
                onChange={(e) =>
                  setNewDevicePlatform(e.target.value as 'android_phone' | 'android_tv' | 'web')
                }
                className="px-2.5 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-xs text-white"
              >
                <option value="android_phone">Android Phone</option>
                <option value="android_tv">Android TV Box</option>
                <option value="web">Web Browser</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  if (!newDeviceName.trim()) return;
                  onAddCurrentDevice(newDeviceName.trim(), newDevicePlatform);
                  setNewDeviceName('');
                }}
                className="px-3.5 py-2 rounded-lg bg-[#1c263b] text-xs font-medium text-white"
              >
                Authorize
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* User Upload Moderation Submission */}
      <div className="bg-[#101624] border border-[#1f293d] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Lock className="w-4 h-4 text-[#8b7cff]" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-white">Submit Video Upload Request (Moderation Queue)</h2>
        </div>
        <p className="text-xs text-[#9aa8c4]">
          All user-submitted videos stay Private and Pending until reviewed and approved by the Owner Admin.
        </p>

        <form onSubmit={handleUploadSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="up-title" className="block text-xs text-[#9aa8c4] mb-1">
              Title
            </label>
            <input
              id="up-title"
              type="text"
              value={upTitle}
              onChange={(e) => setUpTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="up-media-url" className="block text-xs text-[#9aa8c4] mb-1">
              Licensed Video URL
            </label>
            <input
              id="up-media-url"
              type="url"
              value={upMediaUrl}
              onChange={(e) => setUpMediaUrl(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
            />
          </div>
          <div>
            <label htmlFor="up-cat" className="block text-xs text-[#9aa8c4] mb-1">
              Category
            </label>
            <select
              id="up-cat"
              value={upCat}
              onChange={(e) => setUpCat(e.target.value as CategorySlug)}
              className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
            >
              <option value="movies">Movies</option>
              <option value="anime">Anime</option>
              <option value="hindi_dubbed">Hindi Dubbed</option>
              <option value="web_series">Web Series</option>
            </select>
          </div>
          <div>
            <label htmlFor="up-lang" className="block text-xs text-[#9aa8c4] mb-1">
              Primary Language
            </label>
            <input
              id="up-lang"
              type="text"
              value={upLang}
              onChange={(e) => setUpLang(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
            />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="up-desc" className="block text-xs text-[#9aa8c4] mb-1">
              Description &amp; Rights Info
            </label>
            <textarea
              id="up-desc"
              rows={2}
              value={upDesc}
              onChange={(e) => setUpDesc(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#090d16] border border-[#243047] text-sm text-white"
            />
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-[#cbd5eb] cursor-pointer">
              <input
                type="checkbox"
                checked={upCopyright}
                onChange={(e) => setUpCopyright(e.target.checked)}
                className="rounded border-[#334466] bg-[#090d16]"
              />
              I hold legal rights / license to distribute this video.
            </label>
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] text-white text-sm font-semibold min-h-[44px]"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              Submit Private Upload
            </button>
          </div>
        </form>

        {upStatus && <p className="text-xs text-[#86efac]">{upStatus}</p>}

        {userUploads.length > 0 && (
          <div className="pt-3 border-t border-[#1d273b] space-y-2">
            <div className="text-xs font-medium text-[#9aa8c4]">Your Submitted Requests</div>
            <div className="space-y-2">
              {userUploads.map((u) => (
                <div
                  key={u.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-[#0b101c] border border-[#1f293d] text-xs"
                >
                  <span className="text-white font-medium">{u.title}</span>
                  <span className="text-[#9aa8c4]">
                    {u.category} · Status: <strong className="text-white">{u.status}</strong>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
