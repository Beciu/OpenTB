import { create } from 'zustand';
import { fetchAccess, postDeviceName, watchAccessRefusals } from '../api';
import { forgetPreviousDeviceId, previousDeviceId } from './deviceId';
import { useSettings } from '../store';

// Whether this device may use the server (backend services/access): let
// in (ok), needs a user invite from an admin (invite), or was asked by an
// admin for a new name (rename, with the admin's message). AccessGate
// shows the screen for the last two. Checked as the app opens, and again
// whenever the server refuses a call for either reason.

export type AccessState = {
  access: 'checking' | 'ok' | 'invite' | 'rename';
  message: string | null;
  by: string | null;
};
export const useAccess = create<AccessState>(() => ({ access: 'checking', message: null, by: null }));

export async function checkAccess(): Promise<void> {
  try {
    let r = await fetchAccess();
    // The Android app taking over from this browser: the browser's id was
    // let in, so its handover lets the app's in too (backend routes/devices).
    const was = previousDeviceId();
    const s = useSettings.getState();
    if (r.access === 'invite' && was && s.deviceNameConfirmed && s.deviceName) {
      await postDeviceName(s.deviceName, was).then(forgetPreviousDeviceId).catch(() => undefined);
      r = await fetchAccess();
    }
    useAccess.setState({ access: r.access, message: r.message ?? null, by: r.by ?? null });
  } catch {
    // An older server, or none reachable: nothing to block on.
    useAccess.setState({ access: 'ok', message: null, by: null });
  }
}

export function startAccessWatch(): void {
  watchAccessRefusals((code) => {
    const want = code === 'RENAME_REQUIRED' ? 'rename' : 'invite';
    if (useAccess.getState().access !== want) void checkAccess();
  });
  void checkAccess();
}

// The invite link's code ("#opentb-invite=XXXX-XXXX-XXXX"), taken out of
// the address as the page opens, for the invite screen to fill in.
const INVITE = 'opentb-invite=';
let invite: string | null = null;
export const pendingUserInvite = () => invite;
export const userInviteUrl = (code: string) => `${location.origin}/#${INVITE}${encodeURIComponent(code)}`;
(function takeInvite() {
  const parts = location.hash.replace(/^#/, '').split('&');
  const mine = parts.find((p) => p.startsWith(INVITE));
  if (!mine) return;
  const rest = parts.filter((p) => p !== mine).join('&');
  history.replaceState(history.state, '', location.pathname + location.search + (rest ? `#${rest}` : ''));
  try { invite = decodeURIComponent(mine.slice(INVITE.length)); } catch { /* bad encoding */ }
})();
