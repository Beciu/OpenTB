import { useEffect, useState } from 'react';
import { fetchAdminMe, type AdminMe } from '../api';
import { ADMIN_CHANGED } from './adminKey';

// Whether this device sees the admin pages on this server, and how
// (backend services/admin): as an admin person's client (lib/adminKey),
// from anywhere, or with ADMIN_LAN on, on the server's own network. Asked
// again whenever Settings opens, the connection comes back, the app
// returns to the front or this client's admin key changes.
const NONE: AdminMe = { admin: false, via: null, person: null, client: null, can_claim: false, own_network: false, lan_admin: false };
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
