import { expect, it, vi } from 'vitest';

vi.mock('./fleetRegistry.js', () => ({ noteMobiBusData: () => undefined, noteMobiDataset: () => undefined }));
const { noteTrails, stayAt } = await import('./mobi.js');

const now = Math.floor(Date.now() / 60_000);
const START = [44.4, 26.1] as const;
// Minutes ago and longitude, oldest first; 0.01 is about 800 m.
const drive = (id: string, ...way: Array<[number, number]>) => {
  for (const [ago, lon] of way) {
    noteTrails([{ vehicle: { timestamp: (now - ago) * 60, vehicle: { id }, position: { latitude: 44.4, longitude: lon } } }]);
  }
  return stayAt(id, START);
};
const ms = (ago: number) => (now - ago) * 60_000;

it('tells since when a vehicle is at a terminus', () => {
  // Moving up in the queue is not leaving.
  expect(drive('1', [20, 26.12], [18, 26.102], [9, 26.1], [1, 26.099])).toEqual({ here: ms(18), gone: null });
  // Already there when the trail begins: longer than anyone knows.
  expect(drive('2', [9, 26.1], [1, 26.1])).toEqual({ here: 0, gone: null });
  expect(drive('3', [9, 26.2], [1, 26.2])).toEqual({ here: null, gone: null });
  expect(stayAt('4', START)).toBeNull();
});

it('tells when it left, by its first stay: a line may pass its first stop again', () => {
  expect(drive('5', [12, 26.12], [9, 26.1], [8, 26.1], [7, 26.11], [3, 26.1], [2, 26.09]))
    .toEqual({ here: null, gone: { came: ms(9), left: ms(8) } });
  // Too long ago to matter.
  expect(drive('6', [40, 26.1], [30, 26.2], [1, 26.3])).toEqual({ here: null, gone: null });
});
