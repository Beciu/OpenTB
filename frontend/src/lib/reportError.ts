import type { Translate } from './i18n';

// Map the backend's UPPER_SNAKE error codes into readable text: a bad
// number, a device without a name, the daily caps (per device: 2 reports
// about one vehicle, 20 in all); the rest map to generic "try again" copy.
export function friendlyError(code: string | null, t: Translate): string {
  switch (code) {
    case 'MALFORMED_REQUEST':
      return t('That doesn\'t look like a valid vehicle number.');
    case 'NAME_REQUIRED':
    case 'DEVICE_REQUIRED':
      return t('This device needs a name to send reports.');
    case 'VEHICLE_DAILY_LIMIT':
      return t('You’ve reported this vehicle twice today. Try again tomorrow.');
    case 'ALREADY_REPORTED':
      return t('You already sent this answer for this vehicle today. It counts once.');
    case 'REPORTING_BLOCKED':
      return t('An admin stopped reports from this device. The rest of the app still works.');
    case 'DAILY_LIMIT':
      return t('You’ve sent 20 reports today, the daily limit. Try again tomorrow.');
    case 'PAYLOAD_TOO_LARGE':
      return t('Request rejected (too large).');
    default:
      return t('Couldn\'t submit. Try again.');
  }
}
