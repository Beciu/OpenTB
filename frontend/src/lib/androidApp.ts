// Inside the OpenTB Android app (android/: GeckoView shell), whose browser
// engine adds "OpenTBAndroid/<version>" to the user agent.
export const isAndroidApp = (): boolean =>
  typeof navigator !== 'undefined' && /OpenTBAndroid\//.test(navigator.userAgent);

// Opens the app's own server-address screen (MainActivity catches it).
export const ANDROID_SERVER_SETTINGS = 'opentb-app://settings';
