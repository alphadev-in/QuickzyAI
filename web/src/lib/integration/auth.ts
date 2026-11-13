import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { getAdminDb } from '@/lib/firebaseAdmin';

// Partner API keys live in Firestore: partner_api_keys/{sha256 of the key}.
// Only the hash is stored. The full key is shown once, when admin creates it.
export const PARTNER_KEYS = 'partner_api_keys';

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function generatePartnerKey(): string {
  return `qzk_live_${randomBytes(32).toString('base64url')}`;
}

export interface PartnerAuth {
  keyId: string;
  partner: string;
  ownerEmail: string;
}

// Returns the partner for a valid, active key; null otherwise
export async function authenticatePartner(authorization: string | null): Promise<PartnerAuth | null> {
  if (!authorization?.startsWith('Bearer ')) return null;
  const key = authorization.slice(7).trim();
  if (!key.startsWith('qzk_live_')) return null;

  const keyId = hashKey(key);
  const snap = await getAdminDb().collection(PARTNER_KEYS).doc(keyId).get();
  if (!snap.exists) return null;

  const data = snap.data()!;
  // Constant-time comparison of the stored hash, in case the lookup path ever changes
  const a = Buffer.from(keyId);
  const b = Buffer.from(String(data.keyHash || ''));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (data.active !== true) return null;

  // Best-effort usage stamp; never blocks the request
  snap.ref.update({ lastUsedAt: new Date().toISOString() }).catch(() => undefined);
  return { keyId, partner: String(data.partner), ownerEmail: String(data.ownerEmail).toLowerCase() };
}
