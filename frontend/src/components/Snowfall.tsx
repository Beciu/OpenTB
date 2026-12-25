import { useEffect, useRef } from 'react';
import { useSettings } from '../store';
import { snowSeason } from '../lib/snowSeason';
import { ShakeDetector, type Shake } from '../lib/shake';
import { savingPower } from '../lib/powerSave';
import { frameIn } from '../lib/pace';

// Light snow over the whole app while the season lasts (lib/snowSeason),
// and a snow globe when the phone is shaken: a burst of flakes thrown the
// way of the shake, swirling, then settling and melting away. The canvas
// never takes a tap. Off with Settings → Appearance → Snow, when the
// phone asks for less motion, and (the light snow) when saving battery.

type Flake = {
  x: number; y: number; r: number;
  vx: number; vy: number;
  // Sideways sway: phase and how far.
  phase: number; sway: number;
  alpha: number;
  // Globe flakes swirl and melt; the light snow falls for ever.
  life: number; // seconds left, Infinity for light snow
};

// One light flake per this many CSS pixels of screen, within the bounds.
const AREA_PER_FLAKE = 24_000;
const MIN_FLAKES = 16;
const MAX_FLAKES = 60;
const GLOBE_FLAKES = 170;
const MAX_GLOBE = 420;
// The light snow falls 1 or 2 px between two pictures; a globe gets every frame.
const LIGHT_FRAME_MS = 45;
const TOUCH_STILL_MS = 300;

const rand = (a: number, b: number) => a + Math.random() * (b - a);

function lightFlake(w: number, h: number, anywhere: boolean): Flake {
  return {
    x: rand(0, w), y: anywhere ? rand(0, h) : rand(-20, -4), r: rand(1, 2.6),
    vx: 0, vy: rand(14, 34), phase: rand(0, Math.PI * 2), sway: rand(6, 18),
    alpha: rand(0.45, 0.85), life: Infinity,
  };
}

function globeFlakes(w: number, h: number, s: Shake): Flake[] {
  const n = Math.round(GLOBE_FLAKES * Math.min(2, Math.max(0.8, s.strength)));
  // The phone's axes put y up; the screen's put it down.
  const push = 320 * Math.min(1.6, s.strength);
  return Array.from({ length: n }, () => {
    const a = rand(0, Math.PI * 2);
    const speed = rand(60, 380);
    return {
      x: rand(0, w), y: rand(0, h), r: rand(1.2, 3.4),
      vx: Math.cos(a) * speed + s.dx * push,
      vy: Math.sin(a) * speed - s.dy * push,
      phase: rand(0, Math.PI * 2), sway: rand(4, 14),
      alpha: rand(0.55, 0.95), life: rand(6, 10),
    };
  });
}

// The screen turned sideways turns the phone's axes with it.
function toScreen(s: Shake): Shake {
  const angle = (screen.orientation?.angle ?? 0) * Math.PI / 180;
  const c = Math.cos(angle);
  const n = Math.sin(angle);
  return { ...s, dx: s.dx * c + s.dy * n, dy: -s.dx * n + s.dy * c };
}

export function Snowfall() {
  const on = useSettings((s) => s.snow);
  const theme = useSettings((s) => s.theme);
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!on || !canvas || !snowSeason()) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    const resize = () => {
      // One dot per CSS pixel: flakes may be soft, and a sharp canvas is
      // four to nine times as much to draw over the whole screen.
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    };
    resize();
    const lightCount = () => (savingPower() ? 0
      : Math.max(MIN_FLAKES, Math.min(MAX_FLAKES, Math.round((w * h) / AREA_PER_FLAKE))));
    let flakes: Flake[] = Array.from({ length: lightCount() }, () => lightFlake(w, h, true));
    const colour = theme === 'light' ? '148, 163, 184' : '255, 255, 255';

    let cancel = () => {};
    let stillUntil = 0;
    let last = performance.now();
    let t = 0;
    const frame = (now: number) => {
      // A long gap (a frame dropped, the tab back) isn't a jump in time.
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      ctx.clearRect(0, 0, w, h);
      const keep = lightCount();
      let light = 0;
      const next: Flake[] = [];
      for (const f of flakes) {
        if (f.life === Infinity) {
          f.y += f.vy * dt;
          f.x += Math.sin(t * 0.8 + f.phase) * f.sway * dt;
          // Thrown by a shake: slows back down to falling.
          f.vx *= Math.pow(0.2, dt);
          f.x += f.vx * dt;
          if (f.y > h + 6 || f.x < -20 || f.x > w + 20) {
            if (light >= keep) continue;
            Object.assign(f, lightFlake(w, h, false));
          }
          light++;
        } else {
          // The globe: drag slows the throw, a slow swirl round the
          // middle keeps it moving, and a little weight brings it down.
          const drag = Math.pow(0.35, dt);
          f.vx = f.vx * drag + (-(f.y - h / 2) / h) * 40 * dt;
          f.vy = f.vy * drag + ((f.x - w / 2) / w) * 40 * dt + 22 * dt;
          f.x += f.vx * dt + Math.sin(t + f.phase) * f.sway * dt;
          f.y += f.vy * dt;
          f.life -= dt;
          // Off one edge, back in at the other, as inside a glass ball.
          if (f.x < -10) f.x += w + 20; else if (f.x > w + 10) f.x -= w + 20;
          if (f.y < -10) f.y += h + 20; else if (f.y > h + 10) f.y -= h + 20;
          if (f.life <= 0) continue;
        }
        next.push(f);
        const fade = f.life < 2 ? f.life / 2 : 1;
        ctx.fillStyle = `rgba(${colour}, ${f.alpha * fade})`;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      for (; light < keep; light++) next.push(lightFlake(w, h, false));
      flakes = next;
      wait();
    };
    // Hidden, or a finger moving the map or a list: the light snow (all but)
    // stands still, then goes on from where it was. Not by `touchend`: a row
    // that a refresh takes away under the finger never sends one.
    const wait = () => {
      cancel();
      const globe = flakes.some((f) => f.life !== Infinity);
      if (document.hidden) return;
      cancel = frameIn(globe ? 0 : Math.max(LIGHT_FRAME_MS, stillUntil - performance.now()), frame);
    };
    const onVisible = () => { last = performance.now(); wait(); };
    const onTouch = () => { stillUntil = performance.now() + TOUCH_STILL_MS; };
    wait();

    const detector = new ShakeDetector();
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (a?.x == null || a.y == null || a.z == null) return;
      const s = detector.sample({ x: a.x, y: a.y, z: a.z }, e.timeStamp || performance.now());
      if (!s) return;
      const shake = toScreen(s);
      // The snow already falling is thrown too.
      for (const f of flakes) if (f.life === Infinity) f.vx += shake.dx * rand(150, 350);
      flakes = [...flakes, ...globeFlakes(w, h, shake)].slice(-(MAX_GLOBE + MAX_FLAKES));
      wait();
    };

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('touchmove', onTouch, { passive: true, capture: true });
    return () => {
      cancel();
      window.removeEventListener('touchmove', onTouch, { capture: true });
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('devicemotion', onMotion);
      ctx.clearRect(0, 0, w, h);
    };
  }, [on, theme]);

  if (!on || !snowSeason()) return null;
  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      data-testid="snowfall"
      className="fixed inset-0 w-full h-full pointer-events-none z-[2000]"
    />
  );
}

// iPhones and iPads ask before a page may read the motion sensors, and
// only from a tap (Settings → Appearance → Snow).
type MotionPermission = { requestPermission?: () => Promise<'granted' | 'denied'> };
export const motionNeedsPermission = (): boolean =>
  typeof DeviceMotionEvent !== 'undefined' && typeof (DeviceMotionEvent as unknown as MotionPermission).requestPermission === 'function';
export async function askMotionPermission(): Promise<boolean> {
  try {
    return (await (DeviceMotionEvent as unknown as MotionPermission).requestPermission!()) === 'granted';
  } catch {
    return false;
  }
}
