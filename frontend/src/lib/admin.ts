import { useEffect, useState } from 'react';
import { fetchAdminMe } from '../api';

// Whether this device sees the admin pages on this server (backend
// services/admin): every device on the server's own network does, in the
// app or a browser, whichever address it uses. Asked again whenever
// Settings opens, the connection comes back or the app returns to the
// front, so the pages follow the phone between home Wi-Fi and mobile data.
let last = false;

export function useIsAdmin(): boolean {
  const [admin, setAdmin] = useState(last);
  useEffect(() => {
    let live = true;
    const ask = () => fetchAdminMe().then((r) => r.admin, () => false).then((v) => {
      last = v;
      if (live) setAdmin(v);
    });
    const onVisible = () => { if (document.visibilityState === 'visible') ask(); };
    ask();
    window.addEventListener('online', ask);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      window.removeEventListener('online', ask);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return admin;
}
