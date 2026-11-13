import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebaseAdmin';
import { requireAdmin } from '@/lib/adminAuth';
import { PARTNER_KEYS, generatePartnerKey, hashKey } from '@/lib/integration/auth';

// Admin only. Lists keys (never the key itself) and creates new ones.
function adminError(err: any) {
  if (err?.message === 'FORBIDDEN') return NextResponse.json({ error: 'Admins only' }, { status: 403 });
  return NextResponse.json({ error: 'Sign in as admin to manage partner keys' }, { status: 401 });
}

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req.headers.get('authorization'));
  } catch (err) {
    return adminError(err);
  }
  const snap = await getAdminDb().collection(PARTNER_KEYS).orderBy('createdAt', 'desc').get();
  const keys = snap.docs.map((d) => {
    const data = d.data();
    return {
      id: d.id,
      partner: data.partner,
      label: data.label,
      ownerEmail: data.ownerEmail,
      keyPrefix: data.keyPrefix,
      active: data.active === true,
      createdAt: data.createdAt,
      lastUsedAt: data.lastUsedAt || null,
    };
  });
  return NextResponse.json({ keys });
}

export async function POST(req: NextRequest) {
  try {
    await requireAdmin(req.headers.get('authorization'));
  } catch (err) {
    return adminError(err);
  }

  const body = await req.json().catch(() => null);
  const partner = String(body?.partner || '').trim().toLowerCase();
  const label = String(body?.label || '').trim().slice(0, 100);
  const ownerEmail = String(body?.ownerEmail || '').trim().toLowerCase();

  if (!/^[a-z0-9-]{2,32}$/.test(partner)) return NextResponse.json({ error: 'Partner name: lowercase letters, numbers and - only' }, { status: 400 });
  if (!ownerEmail.includes('@')) return NextResponse.json({ error: 'Enter the pharmacy owner email' }, { status: 400 });
  if (!label) return NextResponse.json({ error: 'Enter a label, e.g. "Pharmone live"' }, { status: 400 });

  const key = generatePartnerKey();
  const keyId = hashKey(key);
  const now = new Date().toISOString();
  await getAdminDb().collection(PARTNER_KEYS).doc(keyId).create({
    keyHash: keyId,
    keyPrefix: key.slice(0, 16),
    partner,
    label,
    ownerEmail,
    active: true,
    createdAt: now,
    lastUsedAt: null,
  });

  // The full key is returned only this once. It cannot be shown again.
  return NextResponse.json({ key, id: keyId, keyPrefix: key.slice(0, 16) }, { status: 201 });
}
