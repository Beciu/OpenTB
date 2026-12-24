import { describe, expect, it } from 'vitest';
import { migrateSettings } from './settingsMigration';

describe('settings from an earlier version', () => {
  it('the vehicle movement: on goes to the new one, off stays off', () => {
    expect(migrateSettings({ vehicleGlide: true }, 1).vehicleMotion).toBe('route');
    expect(migrateSettings({ vehicleGlide: false }, 1).vehicleMotion).toBe('off');
    expect(migrateSettings({}, 1).vehicleMotion).toBe('route');
    expect('vehicleGlide' in migrateSettings({ vehicleGlide: true }, 1)).toBe(false);
  });

  it('a choice made since is kept', () => {
    expect(migrateSettings({ vehicleMotion: 'glide' }, 2).vehicleMotion).toBe('glide');
  });

  it('a stored English goes back to the device’s language only from the first version', () => {
    expect(migrateSettings({ language: 'en' }, 0).language).toBe('system');
    expect(migrateSettings({ language: 'en' }, 1).language).toBe('en');
    expect(migrateSettings({ language: 'ro' }, 0).language).toBe('ro');
  });
});
