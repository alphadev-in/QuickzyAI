'use client';

import React, { useState } from 'react';
import { CheckCircle2, Clock, Wallet } from 'lucide-react';
import { QuickzyOrder } from '@/types/delivery';
import { markPaidByPharmacy } from '@/lib/partnerOrders';

interface PharmacyPaymentsProps {
  orders: QuickzyOrder[];
  email: string;
}

// Shown to the pharmacy owner for orders received from Pharmone: delivery fee, bank details, and "I have paid".
export const PharmacyPayments: React.FC<PharmacyPaymentsProps> = ({ orders, email }) => {
  const partnerOrders = orders.filter((o) => o.source === 'pharmone');
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (partnerOrders.length === 0) return null;

  const pay = async (orderId: string) => {
    setBusyId(orderId);
    setError('');
    try {
      await markPaidByPharmacy(orderId, refs[orderId] || '', email);
    } catch (err: any) {
      setError(err?.message || 'Could not record the payment. Try again.');
    } finally {
      setBusyId(null);
    }
  };

  const bank = {
    name: process.env.NEXT_PUBLIC_QUICKZY_BANK_ACCOUNT_NAME,
    sort: process.env.NEXT_PUBLIC_QUICKZY_BANK_SORT_CODE,
    account: process.env.NEXT_PUBLIC_QUICKZY_BANK_ACCOUNT_NUMBER,
  };

  return (
    <div className="p-4 rounded-2xl bg-neutral-900 border border-neutral-800 space-y-3">
      <p className="text-xs font-black text-white flex items-center gap-2">
        <Wallet className="w-4 h-4 text-emerald-400" /> Delivery fees to pay
      </p>
      {error && <p className="text-xs text-red-400">{error}</p>}
      {partnerOrders.map((o) => {
        const paid = o.paymentStatus === 'PAYMENT_CONFIRMED';
        const sent = o.paymentStatus === 'PAID_BY_PHARMACY';
        return (
          <div key={o.id} className="p-3 rounded-xl bg-neutral-950 border border-neutral-800 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-white">Order {o.sourceOrderId || o.id}</span>
              <span className="font-black text-emerald-400">£{(o.priceGbp || 0).toFixed(2)}</span>
            </div>
            {paid ? (
              <p className="text-emerald-400 flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" /> Payment confirmed</p>
            ) : sent ? (
              <p className="text-amber-300 flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" /> Transfer sent. Waiting for Quickzy to confirm.</p>
            ) : (
              <>
                <p className="text-neutral-400">
                  Pay £{(o.priceGbp || 0).toFixed(2)} by bank transfer to{' '}
                  <span className="text-neutral-200">{bank.name || 'Quickzy'}</span>
                  {bank.sort && <> · sort code {bank.sort}</>}
                  {bank.account && <> · account {bank.account}</>}. Use reference <span className="font-mono text-neutral-200">{o.id}</span>.
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={refs[o.id] || ''}
                    onChange={(e) => setRefs({ ...refs, [o.id]: e.target.value })}
                    placeholder="Your transfer reference"
                    className="flex-1 min-h-[44px] bg-neutral-900 border border-neutral-700 rounded-xl px-3 text-white"
                  />
                  <button
                    type="button"
                    disabled={busyId === o.id || !(refs[o.id] || '').trim()}
                    onClick={() => pay(o.id)}
                    className="min-h-[44px] px-4 rounded-xl bg-emerald-500 text-neutral-950 font-black disabled:opacity-40"
                  >
                    I have paid
                  </button>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
};
