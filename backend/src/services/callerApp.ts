import type { Context } from 'hono';

/** The app and version a call came from ("android 0.6.3", "web 0.6.3"), as the admin lists show it. */
export function appOf(c: Context): string | null {
  const appV = /OpenTBAndroid\/([\w.-]{1,20})/.exec(c.req.header('user-agent') ?? '')?.[1];
  const webV = c.req.header('x-opentb-version');
  return appV ? `android ${appV}` : webV && /^[\w.+-]{1,20}$/.test(webV) ? `web ${webV}` : null;
}
