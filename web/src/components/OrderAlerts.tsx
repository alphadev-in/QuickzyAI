'use client';

import React, { useEffect, useRef, useState } from 'react';
import { BellRing, BellOff } from 'lucide-react';
import { DriverNotification } from '@/types/delivery';
import { AlertState, getAlertState, requestAlertPermission, showOrderAlert } from '@/lib/alerts';

// Fires a browser/PWA notification for each unread item that arrives after this screen mounted.
// Existing items are never re-announced on page load.
export function useNewOrderAlerts(items: DriverNotification[]) {
  const mountedAt = useRef(new Date().toISOString());
  const announced = useRef(new Set<string>());

  useEffect(() => {
    for (const n of items) {
      if (announced.current.has(n.id)) continue;
      announced.current.add(n.id);
      if (n.read || n.createdAt < mountedAt.current) continue;
      void showOrderAlert(n.title, n.message, '/');
    }
  }, [items]);
}

// Small control: shows the alert state and asks for permission on tap.
export const OrderAlertsButton: React.FC = () => {
  const [state, setState] = useState<AlertState>('default');

  useEffect(() => setState(getAlertState()), []);

  if (state === 'unsupported') return null;

  if (state === 'granted') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400">
        <BellRing className="w-3.5 h-3.5" /> Alerts on
      </span>
    );
  }

  if (state === 'denied') {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-neutral-400" title="Turn notifications on in your browser settings">
        <BellOff className="w-3.5 h-3.5" /> Alerts blocked
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={async () => setState(await requestAlertPermission())}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/25 text-[11px] font-bold transition"
    >
      <BellRing className="w-3.5 h-3.5" /> Turn on alerts
    </button>
  );
};
