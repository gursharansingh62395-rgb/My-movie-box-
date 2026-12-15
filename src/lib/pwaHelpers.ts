export type ShortcutView = 'browse' | 'story' | 'worlds' | 'music' | 'membership' | 'profile';

const ALLOWED_VIEWS: ReadonlySet<ShortcutView> = new Set([
  'browse',
  'story',
  'worlds',
  'music',
  'membership',
  'profile',
]);

export function resolveInitialViewFromSearch(search: string): ShortcutView {
  try {
    const params = new URLSearchParams(search);
    const v = params.get('view');
    if (v && ALLOWED_VIEWS.has(v as ShortcutView)) {
      return v as ShortcutView;
    }
  } catch {
    // ignore malformed query strings
  }
  return 'browse';
}

export type InstallPlatform = 'standalone' | 'ios' | 'android' | 'desktop';

export function detectInstallPlatform(userAgent: string, isStandalone: boolean): InstallPlatform {
  if (isStandalone) return 'standalone';
  const ua = userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
}
