import { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  showAlwaysOnWeb?: boolean;
}

export function PWAInstallButton({
  compact = false,
  showAlwaysOnWeb = false,
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, platform, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  // Hide when already running inside the installed standalone app on phone/TV/desktop
  if (isInstalled) {
    return null;
  }

  // Native Chromium / Android / Desktop install prompt ready
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 rounded-lg bg-[#1a5c44] hover:bg-[#227557] border border-[#2ecc91]/60 text-[#e9fff6] font-semibold whitespace-nowrap shrink-0 transition-colors ${
          compact ? 'px-3 py-1.5 text-xs min-h-[36px]' : 'px-4 py-2 text-xs min-h-[38px]'
        }`}
      >
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        Install App
      </button>
    );
  }

  if (!isIOS && !showAlwaysOnWeb) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuideModal(true)}
        className={`inline-flex items-center gap-1.5 rounded-lg bg-[#161f33] hover:bg-[#1f2c47] border border-[#2b3b5e] text-[#cbd5eb] hover:text-white font-semibold whitespace-nowrap shrink-0 transition-colors ${
          compact ? 'px-3 py-1.5 text-xs min-h-[36px]' : 'px-4 py-2 text-xs min-h-[38px]'
        }`}
      >
        <Smartphone className="w-3.5 h-3.5 text-[#86efac]" aria-hidden="true" />
        {isIOS ? 'Install on iPhone' : 'Install on Mobile'}
      </button>

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Install MY MOVIES on Phone"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuideModal(false);
          }}
        >
          <div className="w-full max-w-md bg-[#101624] border border-[#243047] rounded-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="MY MOVIES App Icon"
                  className="w-12 h-12 rounded-xl border border-[#2b3b5e]"
                />
                <div>
                  <h2 className="text-lg font-bold text-white">Install MY MOVIES App</h2>
                  <p className="text-xs text-[#9aa8c4]">
                    Add to Home Screen — Movies &amp; Videos in Full Screen
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Close install instructions"
                className="min-w-[36px] min-h-[36px] rounded-lg bg-[#161f33] text-[#cbd5eb] hover:text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {isIOS ? (
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-4 space-y-2 text-xs text-[#cbd5eb] leading-relaxed">
                <p className="font-semibold text-white">iPhone / iPad (Safari):</p>
                <ol className="list-decimal pl-4 space-y-1">
                  <li>
                    Safari के नीचे <strong>Share</strong> आइकन (ऊपर तीर वाला बॉक्स) पर टैप करें।
                  </li>
                  <li>
                    नीचे स्क्रॉल करके <strong>Add to Home Screen</strong> चुनें।
                  </li>
                  <li>
                    ऊपर दाएँ <strong>Add</strong> दबाएँ — MY MOVIES ऐप आइकन फोन में इंस्टॉल हो जाएगा।
                  </li>
                </ol>
              </div>
            ) : (
              <div className="bg-[#090d16] border border-[#1f293d] rounded-xl p-4 space-y-2 text-xs text-[#cbd5eb] leading-relaxed">
                <p className="font-semibold text-white">
                  {platform === 'android' ? 'Android Phone (Chrome / Edge):' : 'Mobile & Desktop Browser:'}
                </p>
                <ol className="list-decimal pl-4 space-y-1">
                  <li>
                    ब्राउज़र के ऊपर दाएँ <strong>3-dot menu (⋮)</strong> पर टैप करें।
                  </li>
                  <li>
                    <strong>Install app</strong> या <strong>Add to Home screen</strong> पर टैप करें।
                  </li>
                  <li>
                    अब MY MOVIES बाकी ऐप्स की तरह आपके मोबाइल होम स्क्रीन में आ जाएगा और आप सीधे मूवी व वीडियो देख सकेंगे।
                  </li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full py-2.5 rounded-xl bg-[#6d5efc] hover:bg-[#5c4deb] text-white text-sm font-semibold min-h-[44px]"
            >
              Got It
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-16 md:bottom-4 left-4 z-50 inline-flex items-center gap-2 rounded-xl bg-[#2a1f10] border border-[#d97706] px-3.5 py-2 text-xs font-medium text-[#fde68a] shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>Offline Mode — Cached app shell active</span>
    </div>
  );
}
