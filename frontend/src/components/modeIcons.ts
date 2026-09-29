import type { SurfaceMode } from './mapConfig';

// Front-view vehicle pictograms for the map's mode badges, drawn like the
// tab bar icons: chunky filled shapes on a 24-unit grid. White on the
// badge colour, with windows and lights cut out in that colour. The tram
// is told apart by its pantograph and rail, the trolleybus by its two
// poles, the metro train by its flat, full-width front and third rail.

const W = '#FFFFFF';

function busFront(top: number, bg: string): string {
  const h = 21 - top - 3;
  return `
    <rect x="5" y="${top}" width="14" height="${h}" rx="3" fill="${W}"/>
    <rect x="9" y="${top + 1.1}" width="6" height="1.2" rx="0.6" fill="${bg}"/>
    <rect x="7" y="${top + 3}" width="10" height="${h * 0.34}" rx="1.2" fill="${bg}"/>
    <circle cx="8.6" cy="${top + h - 2.3}" r="1.15" fill="${bg}"/>
    <circle cx="15.4" cy="${top + h - 2.3}" r="1.15" fill="${bg}"/>
    <rect x="6.5" y="${top + h - 0.5}" width="3" height="3" rx="1" fill="${W}"/>
    <rect x="14.5" y="${top + h - 0.5}" width="3" height="3" rx="1" fill="${W}"/>`;
}

export type IconMode = SurfaceMode | 'metro';

function body(mode: IconMode, bg: string): string {
  switch (mode) {
    case 'metro':
      return `
        <rect x="4.2" y="2.6" width="15.6" height="16.4" rx="3.4" fill="${W}"/>
        <rect x="6.2" y="5" width="11.6" height="5.8" rx="1.2" fill="${bg}"/>
        <rect x="10.9" y="5" width="2.2" height="5.8" fill="${W}"/>
        <rect x="9.4" y="12.7" width="5.2" height="1.3" rx="0.65" fill="${bg}"/>
        <circle cx="7.9" cy="15.6" r="1.15" fill="${bg}"/>
        <circle cx="16.1" cy="15.6" r="1.15" fill="${bg}"/>
        <path d="M7.4 19v1.8M16.6 19v1.8" stroke="${W}" stroke-width="2" stroke-linecap="round"/>
        <path d="M3.5 22h17" stroke="${W}" stroke-width="1.4" stroke-linecap="round"/>`;
    case 'bus':
      return busFront(2.5, bg);
    case 'trolleybus':
      return `
        <path d="M10.2 7 7.2 1.6M14.6 7 11.6 1.6" stroke="${W}" stroke-width="1.7" stroke-linecap="round"/>
        ${busFront(7, bg)}`;
    case 'tram':
      return `
        <path d="M8.6 1.8h6.8M12 1.8 9.8 4.4 12 6.9" stroke="${W}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
        <rect x="5.2" y="6.9" width="13.6" height="12.1" rx="2.4" fill="${W}"/>
        <rect x="6.9" y="8.9" width="10.2" height="5" rx="1" fill="${bg}"/>
        <circle cx="8.7" cy="16.4" r="1.1" fill="${bg}"/>
        <circle cx="15.3" cy="16.4" r="1.1" fill="${bg}"/>
        <path d="M8 19v1.6M16 19v1.6" stroke="${W}" stroke-width="2" stroke-linecap="round"/>
        <path d="M3.5 22h17" stroke="${W}" stroke-width="1.4" stroke-linecap="round"/>`;
  }
}

export function modeIconSvg(mode: IconMode, bg: string, size: number): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${body(mode, bg)}</svg>`;
}
