// Slim countdown bar that drains from full → empty over `refreshMs`,
// restarting whenever `dataUpdatedAt` changes. Pure CSS animation, no
// per-frame work.
//
// When the bar mounts mid-cycle (e.g. user opens the vehicle info
// panel while the arrivals bar was already half-drained), we offset
// the animation via a negative `animation-delay` so it picks up at
// the current point instead of starting from full. The animation then
// continues to drain in step with the other panel's bar.
//
// Positioned absolutely; the parent must be `relative` and reserve
// space at the bottom.

type Props = {
  dataUpdatedAt: number;
  refreshMs: number;
};

export function RefreshProgressBar({ dataUpdatedAt, refreshMs }: Props) {
  const elapsed = Math.max(0, Date.now() - dataUpdatedAt);
  return (
    <div
      className="absolute left-0 right-0 bottom-0 h-0.5 overflow-hidden bg-transparent"
      aria-hidden
    >
      <div
        // Re-key on each refresh so the animation restarts from scratch.
        key={dataUpdatedAt}
        className="h-full w-full origin-left bg-[color:var(--color-primary)]"
        style={{
          animation: `natb-refresh-tick ${refreshMs}ms linear forwards`,
          animationDelay: `-${elapsed}ms`,
        }}
      />
    </div>
  );
}
