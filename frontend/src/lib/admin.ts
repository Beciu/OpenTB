import { useEffect, useState } from 'react';
import { fetchAdminMe, type AdminMe } from '../api';
import { ADMIN_CHANGED } from './adminAuth';

// Whether this device is signed in as an admin on this server (backend
// routes/admins), as whom, and whether its session is fresh. Asked again
// whenever Settings opens, the connection comes back, the app returns to
// the front or the sign-in changes (lib/adminAuth).
const NONE: AdminMe = { admin: false, person: null, session: null, passkeys: 0, passkeys_here: 0, unclaimed: false };
let last: AdminMe = NONE;

export function useAdminMe(): AdminMe {
  const [me, setMe] = useState(last);
  useEffect(() => {
    let live = true;
    const ask = () => fetchAdminMe().catch(() => NONE).then((v) => {
      last = v;
      if (live) setMe(v);
    });
    const onVisible = () => { if (document.visibilityState === 'visible') ask(); };
    ask();
    window.addEventListener('online', ask);
    window.addEventListener(ADMIN_CHANGED, ask);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      window.removeEventListener('online', ask);
      window.removeEventListener(ADMIN_CHANGED, ask);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return me;
}

export const useIsAdmin = (): boolean => useAdminMe().admin;

/** What a device uses, from its id ("a…" the Android app, "w…" a browser). */
export const deviceKind = (id: string | null | undefined): 'apk' | 'pwa' | null =>
  id?.startsWith('a') ? 'apk' : id?.startsWith('w') ? 'pwa' : null;
export const KIND_LABEL = { apk: 'APK', pwa: 'PWA' } as const;
