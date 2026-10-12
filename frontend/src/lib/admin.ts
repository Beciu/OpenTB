import { useEffect, useState } from 'react';
import { fetchAdminMe } from '../api';

// Whether this device has admin privileges on this server (backend
// services/admin): the owner's own phone, on the server's own network.
// Admin devices see the owner's pages in Settings; asked once per visit.
let asked: Promise<boolean> | null = null;
export function adminAccess(): Promise<boolean> {
  asked ??= fetchAdminMe().then((r) => r.admin, () => false);
  return asked;
}

export function useIsAdmin(): boolean {
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let live = true;
    adminAccess().then((v) => live && setAdmin(v));
    return () => { live = false; };
  }, []);
  return admin;
}
