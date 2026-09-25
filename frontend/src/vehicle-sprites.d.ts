// Generated at build time from public/vehicles/ by the vehicle-sprites
// plugin in vite.config.ts. Keyed by filename without extension.
// bodyTop / bodyHeight locate the vehicle body (roof to wheels, poles
// and pantographs excluded) in the sprite's own pixels.
declare module 'virtual:vehicle-sprites' {
  const sprites: Record<string, { url: string; w: number; h: number; bodyTop: number; bodyHeight: number }>;
  export default sprites;
}
