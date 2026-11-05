import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

// The panel every page opens over the map (a stop's arrivals, a vehicle,
// a ticket office, the ways to buy a ticket), the same everywhere: on
// phones a bottom sheet with a pull tab, on desktop a column beside the
// map. Folding by hand, as in InfoTB: on phones drag the header down to
// leave only the header, up (or tap the tab) to bring it back, and
// further up to fill the screen; on release it settles at the nearest of
// the three heights. On desktop drag the header right with the mouse to
// fold the panel into a strip, click the strip (or drag it left) to bring
// it back. While dragging, the sheet follows the finger or mouse.

// How far a drag has to go before it folds or unfolds the panel, px.
const SHEET_SNAP_PX = 56;
// The phone sheet's open height, as its max-h-[60dvh].
const SHEET_OPEN_FRACTION = 0.6;
// How long the let-go sheet takes to slide to its height, ms.
const GLIDE_MS = 220;

const isPhone = () => window.innerWidth < 768;

// The phone sheet's three heights: folded to its header, open (60% of
// the screen), and full (all the room above the tab bar, no map).
type SheetStop = 'folded' | 'open' | 'full';

// Folded and full-screen, kept by the page so they survive the panel
// changing (MapPage, LineDetailPage).
export type SheetFold = {
  minimized?: boolean;
  onMinimizedChange?: (minimized: boolean) => void;
  // Phones: dragged all the way up, the sheet fills the screen and the
  // map no longer shows. Folding it goes back to the usual height first.
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
};

function useSheetDrag(
  minimized: boolean,
  onChange: ((m: boolean) => void) | undefined,
  expanded: boolean,
  onExpand: ((e: boolean) => void) | undefined,
) {
  const asideRef = useRef<HTMLElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const start = useRef<{ x: number; y: number; h: number; id: number; moved: boolean; phone: boolean; handle: boolean } | null>(null);
  // Live drag: the sheet's height on phones, its sideways shift on desktop.
  // `glide`: let go, the sheet slides to the height it settles at.
  const [live, setLive] = useState<{ height?: number; shift?: number; glide?: boolean } | null>(null);
  const glideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (glideTimer.current) clearTimeout(glideTimer.current); }, []);

  // The heights the phone sheet settles at. Full is the area the sheet
  // floats in (the page's map column, above the tab bar).
  const heights = () => {
    const area = asideRef.current?.parentElement?.parentElement?.getBoundingClientRect().height ?? window.innerHeight;
    return {
      folded: headerRef.current?.getBoundingClientRect().height ?? 72,
      open: Math.min(area, window.innerHeight * SHEET_OPEN_FRACTION),
      full: area,
    };
  };
  const settle = (to: SheetStop) => {
    onExpand?.(to === 'full');
    onChange?.(to === 'folded');
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (!onChange || e.button !== 0) return;
    const el = e.target as Element;
    // Buttons and links inside the header keep their clicks.
    if (el.closest('button, a') && !el.closest('[data-sheet-handle]')) return;
    const aside = asideRef.current;
    if (!aside) return;
    start.current = {
      x: e.clientX, y: e.clientY, h: aside.getBoundingClientRect().height, id: e.pointerId,
      moved: false, phone: isPhone(), handle: !!el.closest('[data-sheet-handle]'),
    };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || e.pointerId !== s.id) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (!s.moved && Math.hypot(dx, dy) < 6) return;
    s.moved = true;
    if (s.phone) {
      const { folded, full, open } = heights();
      setLive({ height: Math.max(folded, Math.min(onExpand ? full : open, s.h - dy)) });
    } else if (!minimized) {
      setLive({ shift: Math.max(0, dx) });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || e.pointerId !== s.id) return;
    start.current = null;
    if (!onChange) { setLive(null); return; }
    if (!(s.phone && s.moved)) setLive(null);
    if (!s.moved) {
      // A tap: the tab (or a folded panel's header) toggles; on a full
      // sheet it goes back to the usual height.
      if (expanded && s.handle) settle('open');
      else if (s.handle || minimized) onChange(!minimized);
      return;
    }
    if (s.phone) {
      // The nearest height to where the finger let go, once the drag
      // has gone far enough to count (else back where it was), and the
      // sheet slides there from under the finger.
      const dy = e.clientY - s.y;
      const h = s.h - dy;
      const at = heights();
      const stops: SheetStop[] = onExpand ? ['folded', 'open', 'full'] : ['folded', 'open'];
      const was: SheetStop = minimized ? 'folded' : expanded ? 'full' : 'open';
      const to = Math.abs(dy) < SHEET_SNAP_PX / 2
        ? was
        : stops.reduce((a, b) => (Math.abs(at[b] - h) < Math.abs(at[a] - h) ? b : a));
      // Open is as tall as its content, up to 60% of the screen.
      const content = asideRef.current?.scrollHeight ?? at.open;
      const target = to === 'folded' ? at.folded : to === 'full' ? at.full : Math.min(content, at.open);
      setLive({ height: target, glide: true });
      if (to !== was) settle(to);
      if (glideTimer.current) clearTimeout(glideTimer.current);
      glideTimer.current = setTimeout(() => setLive(null), GLIDE_MS);
      return;
    }
    const along = s.x - e.clientX;
    // Desktop: left opens, right folds.
    if (minimized && along > SHEET_SNAP_PX / 2) onChange(false);
    else if (!minimized && along < -SHEET_SNAP_PX) onChange(true);
  };
  const handlers = { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
  return { asideRef, headerRef, live, handlers };
}

export function Sheet({
  minimized = false, onMinimizedChange, expanded = false, onExpandedChange,
  title, showLabel, hideLabel, headerClassName, header, actions, headerExtra, topKey, children,
}: SheetFold & {
  // The name the folded desktop strip shows, read top to bottom.
  title: string;
  // What the tab and the strip say to screen readers.
  showLabel: string;
  hideLabel: string;
  // The header row's padding and alignment.
  headerClassName: string;
  // Left of the header: the titles. Right: its buttons (star, close).
  header: ReactNode;
  actions: ReactNode;
  // Inside the header after the rest, e.g. the refresh bar.
  headerExtra?: ReactNode;
  // When this changes the panel scrolls back to its top.
  topKey?: unknown;
  children: ReactNode;
}) {
  const { asideRef, headerRef, live, handlers } = useSheetDrag(minimized, onMinimizedChange, expanded, onExpandedChange);
  useLayoutEffect(() => { asideRef.current?.scrollTo({ top: 0 }); }, [topKey, asideRef]);
  const foldable = !!onMinimizedChange;
  // Full screen only while open on a phone (md: ignores it).
  const fullScreen = expanded && !minimized;
  // While dragging, the content shows so it slides into view.
  const folded = minimized && !live;
  return (
    <aside
      ref={asideRef}
      style={live?.height != null
        ? { height: live.height, maxHeight: 'none', overflow: 'hidden' }
        : live?.shift != null ? { transform: `translateX(${live.shift}px)` } : undefined}
      className={`
        opentb-scroll
        pointer-events-auto z-10
        bg-[color:var(--color-canvas-2)]
        border-t border-[color:var(--color-line)] md:border-t-0 md:border-l
        text-[color:var(--color-text-1)]
        w-full ${minimized ? 'md:w-[52px]' : 'md:w-[420px]'} md:h-full
        ${fullScreen ? 'max-md:h-full max-md:max-h-none max-md:rounded-none max-md:pt-[env(safe-area-inset-top)]' : 'max-h-[60dvh] rounded-t-2xl'} md:max-h-none
        ${folded ? 'overflow-hidden' : 'overflow-y-auto'} overscroll-contain
        md:rounded-none
        shadow-[0_-12px_32px_-8px_rgba(0,0,0,0.6)] md:shadow-none
        pb-[env(safe-area-inset-bottom)] md:pb-0
        ${live?.glide ? 'transition-[height] duration-200 ease-out' : live ? '' : 'transition-[width,transform] duration-200'}
      `}
    >
      {minimized && (
        // Desktop: the folded panel is a strip; click or drag it left.
        <button
          type="button"
          {...handlers}
          onClick={() => onMinimizedChange?.(false)}
          aria-label={showLabel}
          title={showLabel}
          className="
            hidden md:flex h-full w-full flex-col items-center gap-3 pt-4
            hover:bg-[color:var(--color-surface)] transition-colors cursor-pointer
          "
        >
          <SideChevron dir="left" />
          <span className="[writing-mode:vertical-rl] text-[14px] font-semibold text-[color:var(--color-text-1)] truncate max-h-[70%]">
            {title}
          </span>
        </button>
      )}
      <header
        ref={headerRef}
        {...handlers}
        className={`
          sticky top-0 z-10
          bg-[color:var(--color-canvas-2)]
          ${folded ? '' : 'border-b'} border-[color:var(--color-line-soft)]
          ${minimized ? 'flex md:hidden' : 'flex'} justify-between
          relative
          ${headerClassName}
          ${foldable ? 'max-md:pt-3.5 max-md:touch-none select-none md:cursor-grab md:active:cursor-grabbing' : ''}
        `}
      >
        {foldable && (
          // Phones: the pull tab. Tapping it folds or unfolds too.
          <span
            data-sheet-handle
            role="button"
            tabIndex={0}
            aria-label={minimized ? showLabel : hideLabel}
            aria-expanded={!minimized}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onMinimizedChange(!minimized); } }}
            className="md:hidden absolute left-1/2 -translate-x-1/2 top-0 w-16 h-4 flex items-center justify-center cursor-grab"
          >
            <span className="block w-10 h-1.5 rounded-full bg-[color:var(--color-line)]" />
          </span>
        )}
        {header}
        <div className="shrink-0 -mr-1 flex items-center">
          {foldable && (
            <button
              type="button"
              onClick={() => onMinimizedChange(true)}
              aria-label={hideLabel}
              title={hideLabel}
              className="
                hidden md:flex shrink-0 w-9 h-9 rounded-full
                text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
                hover:bg-[color:var(--color-surface)] transition-colors
                items-center justify-center
              "
            >
              <SideChevron dir="right" />
            </button>
          )}
          {actions}
        </div>
        {headerExtra}
      </header>
      <div className={folded ? 'hidden' : ''}>{children}</div>
    </aside>
  );
}

// Points the way the desktop panel folds (right) or unfolds (left).
function SideChevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d={dir === 'right' ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} />
    </svg>
  );
}
