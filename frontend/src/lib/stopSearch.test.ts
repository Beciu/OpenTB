import { describe, expect, it } from 'vitest';
import type { Stop } from '../types';
import { normalise, searchStations, stationsOf } from './stopSearch';

const stop = (id: string, name: string): Stop => ({ stop_id: id, stop_name: name, stop_lat: 44.43, stop_lon: 26.1 }) as Stop;

describe('stop search', () => {
  it('reads diacritics, the old cedillas and initials alike', () => {
    expect(normalise('Piața Sfânta Încercare')).toEqual(normalise('PIATA Sfanta Incercare'));
    expect(normalise('Şoseaua Ţepeş')).toEqual(normalise('Șoseaua Țepeș'));
    expect(normalise('C.F.R.')).toEqual(['cfr']);
  });

  it('groups a list of stops once, and a new list again', () => {
    const stops = [stop('1', 'Lunca Jariștei'), stop('2', 'Lunca Jariștei')];
    const stations = stationsOf(stops);
    expect(stations).toHaveLength(1);
    expect(stationsOf(stops)).toBe(stations);
    expect(stationsOf([...stops, stop('3', 'Romprim')])).toHaveLength(2);
    expect(searchStations(stations, 'jaristei', { near: null })[0].station.name).toBe('Lunca Jariștei');
  });
});
