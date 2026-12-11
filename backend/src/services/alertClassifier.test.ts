import { describe, expect, it } from 'vitest';
import {
  classifyAlert,
  deriveLineState,
  linesInText,
  type AlertForAggregation,
} from './alertClassifier.js';

describe('classifyAlert', () => {
  it('flags blockages and deviations, with or without diacritics', () => {
    expect(classifyAlert('Linia 21 este blocată')).toBe('likely');
    expect(classifyAlert('Linia 21 este blocata')).toBe('likely');
    expect(classifyAlert(null, 'Tramvaiele liniei 1 sunt deviate')).toBe('likely');
  });

  it('treats "funcționează normal" as resolved, even when the deviation is mentioned too', () => {
    expect(classifyAlert('Linia 21 funcționează normal')).toBe('unlikely');
    expect(classifyAlert(null, 'Circulația a fost reluată după ce linia a fost blocată')).toBe('unlikely');
  });

  it('decodes HTML entities STB puts in messages', () => {
    expect(classifyAlert(null, 'Linia 21 func&#539;ioneaz&#259; normal')).toBe('unlikely');
  });

  it('does not read future tense as already normal', () => {
    expect(classifyAlert('Linia 21 va funcționa normal de la ora 18:00')).toBe('unknown');
  });

  it('returns unknown for empty or unrelated text', () => {
    expect(classifyAlert(null, null)).toBe('unknown');
    expect(classifyAlert('Program de sărbători')).toBe('unknown');
  });
});

describe('linesInText', () => {
  it('reads line lists after a line word', () => {
    expect(linesInText('Liniile 1, 85 și 90 sunt deviate').sort()).toEqual(['1', '85', '90']);
    expect(linesInText(null, 'linia de noapte N109')).toEqual(['N109']);
    expect(linesInText(null, 'Linia 331 (respectiv 331B)').sort()).toEqual(['331', '331B']);
    expect(linesInText(null, 'STB scrie linei 605')).toEqual(['605']);
  });

  it('ignores times, dates and street numbers', () => {
    expect(linesInText(null, 'Începând cu ora 18:00, pe 12.12, la nr. 45')).toEqual([]);
  });
});

describe('deriveLineState', () => {
  const hour = 3_600_000;
  const alert = (title: string, ageHours: number): AlertForAggregation => ({
    title,
    message: null,
    lines: null,
    deviationState: classifyAlert(title),
    createdAt: Date.now() - ageHours * hour,
  });

  it('is unlikely with no alerts', () => {
    expect(deriveLineState([])).toBe('unlikely');
  });

  it('stays deviated until a resumption arrives', () => {
    const blocked = alert('Linia 21 este blocată pe Calea Moșilor', 2);
    expect(deriveLineState([blocked])).toBe('likely');
    expect(deriveLineState([blocked, alert('Linia 21 funcționează normal', 1)])).toBe('unlikely');
  });

  it('order comes from createdAt, not array order', () => {
    const blocked = alert('Linia 21 este blocată pe Calea Moșilor', 2);
    const resumed = alert('Linia 21 funcționează normal', 1);
    expect(deriveLineState([resumed, blocked])).toBe('unlikely');
  });

  it('forgets an open deviation nothing has been said about for over 36 hours', () => {
    expect(deriveLineState([alert('Linia 21 este blocată pe Calea Moșilor', 40)])).toBe('unlikely');
  });

  it('is unknown when only unclassifiable alerts exist', () => {
    expect(deriveLineState([alert('Program de sărbători', 1)])).toBe('unknown');
  });
});
