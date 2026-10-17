// Which phone the app runs on, for handing over to its own apps (app
// stores, the weather app). Null on anything else, including desktops.
export function phoneOs(): 'android' | 'ios' | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'android';
  // iPadOS reports itself as a Mac with a touch screen.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  return null;
}

// The Android phone's maker, where the browser lets it show: in the user
// agent of the makers' own browsers and older ones, or in the model that
// Chrome-based browsers give on request (secure pages only). Firefox and
// today's Chrome user agent hide it. Only the makers whose weather app a
// browser can open (WeatherStrip) are told apart.
export type PhoneMaker = 'samsung' | 'xiaomi' | 'huawei';

export function makerOf(s: string): PhoneMaker | null {
  if (/SamsungBrowser|\bSAMSUNG\b|\bSM-[A-Z]\d|Galaxy/i.test(s)) return 'samsung';
  // Xiaomi, Redmi and POCO names, or Xiaomi model numbers ("23090RA98G", "M2101K6G").
  if (/Xiaomi|Redmi|POCO|MiuiBrowser|\bMi \d/i.test(s) || /\b2\d{3}[0-9A-Z]{3,5}[A-Z]\b|\bM2\d{3}[A-Z0-9]{1,3}[A-Z]\b/.test(s)) return 'xiaomi';
  // Huawei names, or its model numbers ("ELS-NX9", "VOG-L29"), which Honor shares.
  if (/HUAWEI|HuaweiBrowser|\b[A-Z]{3}-(?:[A-Z]{1,2}\d{1,2}|\d{2}[A-Z]?)\b/.test(s)) return 'huawei';
  return null;
}

type UaData = { getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string }> };

export async function phoneMaker(): Promise<PhoneMaker | null> {
  if (typeof navigator === 'undefined') return null;
  const fromUa = makerOf(navigator.userAgent);
  if (fromUa) return fromUa;
  const uaData = (navigator as Navigator & { userAgentData?: UaData }).userAgentData;
  try {
    const model = (await uaData?.getHighEntropyValues?.(['model']))?.model;
    return model ? makerOf(model) : null;
  } catch {
    return null;
  }
}
