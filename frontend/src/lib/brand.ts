// The four OpenTB logo colour schemes (STB green / black / white). The
// user picks one in Settings; it drives the in-app logo, the browser-tab
// icon and the web-app manifest. Assets live in public/brand/ and
// public/manifest-<style>.webmanifest.
//
// The installed home-screen icon comes from the manifest in effect when
// the app is installed; browsers don't reliably update it afterwards.

export type LogoStyle = 'a' | 'b' | 'c' | 'd';

export const LOGO_STYLES: Array<{ value: LogoStyle; label: string }> = [
  { value: 'a', label: 'A · Black, green O' },
  { value: 'b', label: 'B · Green, white O' },
  { value: 'c', label: 'C · White, black O' },
  { value: 'd', label: 'D · Black, white O' },
];

export const DEFAULT_LOGO_STYLE: LogoStyle = 'b';

export const logoUrl = (style: LogoStyle) => `/brand/logo-${style}.svg`;
export const homeIconUrl = (style: LogoStyle) => `/brand/icon-${style}-192.png`;

function setLink(rel: string, href: string) {
  let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!link) {
    link = document.createElement('link');
    link.rel = rel;
    document.head.appendChild(link);
  }
  if (link.getAttribute('href') !== href) link.href = href;
}

export function applyBrand(style: LogoStyle) {
  setLink('icon', `/brand/favicon-${style}.svg`);
  setLink('apple-touch-icon', `/brand/icon-${style}-apple-180.png`);
  setLink('manifest', `/manifest-${style}.webmanifest`);
}
