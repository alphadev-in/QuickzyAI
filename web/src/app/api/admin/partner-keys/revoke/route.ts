import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebaseAdmin';
import { requireAdmin } from '@/lib/adminAuth';
import { PARTNER_KEYS } from '@/lib/integration/auth';

// Admin only. Revoking stops the key working immediately; the record is kept for audit.
export async function POST(req: NextRequest) {
  try {
    await requireAdmin(req.headers.get('authorization'));
  } catch (err: any) {
    return NextResponse.json({ error: err?.message === 'FORBIDDEN' ? 'Admins only' : 'Sign in as admin' }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  const id = String(body?.id || '');
  if (!/^[a-f0-9]{64}$/.test(id)) return NextResponse.json({ error: 'Invalid key id' }, { status: 400 });
  await getAdminDb().collection(PARTNER_KEYS).doc(id).update({ active: false, revokedAt: new Date().toISOString() });
  return NextResponse.json({ success: true });
}
