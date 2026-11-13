import { getAdminAuth } from '@/lib/firebaseAdmin';

const ADMIN_EMAIL = 'prajapatikaranc@gmail.com';

// Checks the caller's Firebase ID token (sent as a Bearer token) belongs to the admin account
export async function requireAdmin(authorization: string | null): Promise<string> {
  if (!authorization?.startsWith('Bearer ')) throw new Error('UNAUTHENTICATED');
  const decoded = await getAdminAuth().verifyIdToken(authorization.slice(7).trim());
  if ((decoded.email || '').toLowerCase() !== ADMIN_EMAIL || decoded.email_verified === false) {
    throw new Error('FORBIDDEN');
  }
  return ADMIN_EMAIL;
}
