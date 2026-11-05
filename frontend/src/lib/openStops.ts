// Several stops open together (MapPage): each gets a letter and a colour,
// in the order they were opened, worn by its card in the arrivals panel,
// the band over its arrivals and the tag beside it on the map, so which
// times belong to which stop reads at a glance. The colours stay clear of
// the mode colours (tram red, trolleybus green, bus blue, regional purple)
// and of the metro lines'.
export const OPEN_STOP_COLORS = ['#E6007E', '#00A3D9', '#84CC16', '#8B5CF6'] as const;

export function openStopTag(i: number): { letter: string; color: string } {
  return { letter: String.fromCharCode(65 + i), color: OPEN_STOP_COLORS[i % OPEN_STOP_COLORS.length] };
}
