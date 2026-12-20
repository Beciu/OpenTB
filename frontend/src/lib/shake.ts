// Tells a shake of the phone from its motion readings (devicemotion,
// m/s², gravity included). A shake is several hard jolts that change
// direction within a second; one bump, walking or a bus ride is not.

const JOLT = 12; // m/s² above gravity
const REVERSALS = 3;
const WINDOW_MS = 1000;
const COOLDOWN_MS = 1500;

export type Motion = { x: number; y: number; z: number };
// strength: about 1 for a firm shake, more for a harder one. dx, dy: the
// direction of the last jolt, in the phone's axes (x right, y up).
export type Shake = { strength: number; dx: number; dy: number };

export class ShakeDetector {
  private gravity: Motion | null = null;
  private jolts: Array<{ at: number; sign: number }> = [];
  private quietUntil = 0;
  private peak = 0;

  sample(a: Motion, at: number): Shake | null {
    // Gravity is what stays: a slow average, taken off each reading.
    const g = this.gravity ?? a;
    this.gravity = { x: g.x * 0.8 + a.x * 0.2, y: g.y * 0.8 + a.y * 0.2, z: g.z * 0.8 + a.z * 0.2 };
    const x = a.x - this.gravity.x;
    const y = a.y - this.gravity.y;
    if (at < this.quietUntil) return null;
    const ax = Math.abs(x) >= Math.abs(y) ? x : y;
    if (Math.abs(ax) < JOLT) return null;

    this.jolts = this.jolts.filter((j) => at - j.at <= WINDOW_MS);
    if (this.jolts.length === 0) this.peak = 0;
    const sign = Math.sign(ax);
    const last = this.jolts.at(-1);
    if (last && last.sign === sign) return null;
    this.jolts.push({ at, sign });
    this.peak = Math.max(this.peak, Math.hypot(x, y));
    if (this.jolts.length <= REVERSALS) return null;

    const strength = this.peak / (JOLT * 1.5);
    const len = Math.hypot(x, y) || 1;
    this.jolts = [];
    this.peak = 0;
    this.quietUntil = at + COOLDOWN_MS;
    return { strength, dx: x / len, dy: y / len };
  }
}
