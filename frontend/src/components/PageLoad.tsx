import { Component, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { updateReady } from '../lib/appUpdate';
import { useT } from '../lib/i18n';

// The tabs other than the map load their code on first open. After an
// update, a page that was already open still runs the old build, and the
// new service worker has dropped the old build's files, which the server
// no longer has either: opening such a tab failed and left a black
// screen until the app was closed (iPhones most of all; other browsers
// often still had the file in their cache). Reloading picks up the new
// build at the same address.
const RELOADED_AT = 'opentb-page-reload-at';

export function loadPage<T>(load: () => Promise<T>): () => Promise<T> {
  return () => load().catch((err: unknown) => {
    // One reload per 30 s at most, so a page that really is missing
    // shows its error instead of reloading for ever.
    try {
      if (Date.now() - (Number(sessionStorage.getItem(RELOADED_AT)) || 0) < 30_000) throw err;
      sessionStorage.setItem(RELOADED_AT, String(Date.now()));
    } catch {
      throw err;
    }
    location.reload();
    return new Promise<T>(() => {});
  });
}

// A tab that still fails shows why, under the tab bar, instead of
// taking the whole app down with it; another tab clears it. A change of
// page while a new version waits (lib/appUpdate) loads it in that version.
export function PageLoad({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const shown = useRef(pathname);
  useEffect(() => {
    if (pathname !== shown.current && updateReady()) location.reload();
    shown.current = pathname;
  }, [pathname]);
  return (
    <Boundary path={pathname}>
      <Suspense fallback={null}>{children}</Suspense>
    </Boundary>
  );
}

type Props = { path: string; children: ReactNode };
type State = { path: string; failed: boolean };

class Boundary extends Component<Props, State> {
  state: State = { path: this.props.path, failed: false };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> {
    return props.path === state.path ? {} : { path: props.path, failed: false };
  }

  render() {
    return this.state.failed ? <LoadFailed /> : this.props.children;
  }
}

function LoadFailed() {
  const t = useT();
  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <div className="max-w-md mx-auto px-4 pt-10">
        <div className="card p-5 text-center space-y-3">
          <p className="text-[14px] text-[color:var(--color-text-2)]">
            {t('This page didn’t load. Check your connection and try again.')}
          </p>
          <button type="button" onClick={() => location.reload()} className="btn-primary inline-flex px-4 py-2 text-[13px]">
            {t('Try again')}
          </button>
        </div>
      </div>
    </div>
  );
}
