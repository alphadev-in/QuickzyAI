// Browser geolocation helpers shared by the customer booking flow and the driver cockpit.
import { isValidLondonPostcode } from '@/types/delivery';

export interface GeoFix {
  lat: number;
  lng: number;
  accuracy: number;
}

export type GeoErrorCode = 'unsupported' | 'denied' | 'unavailable' | 'timeout';

export class GeoError extends Error {
  code: GeoErrorCode;
  constructor(code: GeoErrorCode, message: string) {
    super(message);
    this.name = 'GeoError';
    this.code = code;
  }
}

export const GEO_ERROR_MESSAGES: Record<GeoErrorCode, string> = {
  unsupported: 'This device cannot share its location.',
  denied: 'Location access is blocked. Allow it in your browser or phone settings, then try again.',
  unavailable: 'Your location is unavailable right now. Try again or type the postcode.',
  timeout: 'Finding your location took too long. Try again near a window or with GPS on.',
};

// Resolves the device position once. Rejects with GeoError so callers can show a precise message.
export function getCurrentLocation(options: PositionOptions = {}): Promise<GeoFix> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new GeoError('unsupported', GEO_ERROR_MESSAGES.unsupported));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => {
        // GeolocationPositionError codes: 1 = denied, 2 = unavailable, 3 = timeout
        const code: GeoErrorCode = err.code === 1 ? 'denied' : err.code === 3 ? 'timeout' : 'unavailable';
        reject(new GeoError(code, GEO_ERROR_MESSAGES[code]));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000, ...options }
    );
  });
}

export function describeGeoError(err: unknown): string {
  if (err instanceof GeoError) return err.message;
  return GEO_ERROR_MESSAGES.unavailable;
}

// Turns coordinates into a London postcode using OpenStreetMap's public geocoder.
// Returns null when the spot has no full London postcode (e.g. outside London or a park).
export async function reverseLondonPostcode(fix: GeoFix): Promise<{ postcode: string; line1: string } | null> {
  const params = new URLSearchParams({
    format: 'jsonv2',
    lat: fix.lat.toFixed(6),
    lon: fix.lng.toFixed(6),
    addressdetails: '1',
    zoom: '18',
    'accept-language': 'en-GB',
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/reverse?${params.toString()}`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error('Could not look up your address. Type the postcode instead.');
  const data = (await res.json()) as {
    address?: Record<string, string | undefined>;
  };
  const addr = data.address || {};
  const postcode = (addr.postcode || '').toUpperCase().trim();
  if (!postcode || !isValidLondonPostcode(postcode)) return null;
  const line1 = [addr.house_number, addr.road].filter(Boolean).join(' ') || addr.neighbourhood || addr.suburb || '';
  return { postcode, line1 };
}
