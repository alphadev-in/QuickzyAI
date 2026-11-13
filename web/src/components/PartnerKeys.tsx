'use client';

import React, { useEffect, useState } from 'react';
import { auth } from '@/lib/firebase';
import { Copy, KeyRound, ShieldOff } from 'lucide-react';

interface PartnerKey {
  id: string;
  partner: string;
  label: string;
  ownerEmail: string;
  keyPrefix: string;
  active: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

// Admin: create and revoke API keys for partners such as Pharmone. The full key is shown once.
async function adminFetch(path: string, init?: RequestInit) {
  const user = auth.currentUser;
  if (!user) throw new Error('Your admin sign-in has expired. Sign in again.');
  const token = await user.getIdToken();
  const res = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init?.headers || {}) },
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
  return json;
}

export const PartnerKeys: React.FC = () => {
  const [keys, setKeys] = useState<PartnerKey[]>([]);
  const [partner, setPartner] = useState('pharmone');
  const [label, setLabel] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const json = await adminFetch('/api/admin/partner-keys');
      setKeys(json.keys || []);
    } catch (err: any) {
      setError(err?.message || 'Could not load keys');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setNewKey(null);
    try {
      const json = await adminFetch('/api/admin/partner-keys', {
        method: 'POST',
        body: JSON.stringify({ partner, label, ownerEmail }),
      });
      setNewKey(json.key);
      setCopied(false);
      setLabel('');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Key could not be created');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    if (!window.confirm('Revoke this key? The partner will stop being able to send orders with it.')) return;
    try {
      await adminFetch('/api/admin/partner-keys/revoke', { method: 'POST', body: JSON.stringify({ id }) });
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not revoke key');
    }
  };

  const copy = async () => {
    if (!newKey) return;
    await navigator.clipboard.writeText(newKey);
    setCopied(true);
  };

  const input = 'w-full min-h-[44px] px-3 rounded-xl bg-neutral-950 border border-neutral-700 text-xs text-white';

  return (
    <div className="p-5 rounded-3xl bg-neutral-900 border border-neutral-800 space-y-4">
      <div>
        <h3 className="text-sm font-black text-white flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-emerald-400" /> Partner API keys
        </h3>
        <p className="text-xs text-neutral-400">
          Create a key for the partner to use when sending orders. The key is shown once, so copy it straight away.
        </p>
      </div>

      <form onSubmit={create} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        <input className={input} value={partner} onChange={(e) => setPartner(e.target.value)} placeholder="Partner (e.g. pharmone)" aria-label="Partner" />
        <input className={input} type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} placeholder="Pharmacy owner email" aria-label="Owner email" required />
        <input className={input} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (e.g. Live)" aria-label="Label" required />
        <button type="submit" disabled={busy} className="min-h-[44px] rounded-xl bg-emerald-500 text-neutral-950 font-black text-xs disabled:opacity-40">
          Create key
        </button>
      </form>

      {newKey && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/40 space-y-2">
          <p className="text-xs font-bold text-amber-300">Copy this key now. It will not be shown again.</p>
          <code className="block break-all text-xs text-white bg-neutral-950 rounded-lg p-3">{newKey}</code>
          <button type="button" onClick={copy} className="min-h-[44px] px-4 rounded-xl bg-neutral-800 text-xs font-bold text-white flex items-center gap-2">
            <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy key'}
          </button>
        </div>
      )}

      {error && <p className="text-xs text-red-400">{error}</p>}

      <div className="space-y-2">
        {keys.length === 0 && <p className="text-xs text-neutral-500">No keys yet.</p>}
        {keys.map((k) => (
          <div key={k.id} className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <p className="text-white font-bold">{k.label} · {k.partner} · {k.ownerEmail}</p>
              <p className="text-neutral-500 font-mono">{k.keyPrefix}… · created {new Date(k.createdAt).toLocaleDateString('en-GB')} · last used {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString('en-GB') : 'never'}</p>
            </div>
            {k.active ? (
              <button type="button" onClick={() => revoke(k.id)} className="min-h-[44px] px-3 rounded-xl bg-red-500/15 text-red-300 font-bold flex items-center gap-1.5">
                <ShieldOff className="w-3.5 h-3.5" /> Revoke
              </button>
            ) : (
              <span className="text-neutral-500 font-bold">Revoked</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
