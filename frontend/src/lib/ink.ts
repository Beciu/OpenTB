// Which ink stays readable on a coloured chip.
//
// Line badges paint the route's own STB colour. Most of them (the reds,
// greens, blues and violets) carry white comfortably, but M1's yellow and
// M5's orange do not — white on #F8C301 is 1.8:1. The threshold below is
// the one ArrivalsPanel has always used; this is just the shared copy so
// every coloured chip in the app agrees.
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '#FFFFFF';
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? '#1C2027' : '#FFFFFF';
}
