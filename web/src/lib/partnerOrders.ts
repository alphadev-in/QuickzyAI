import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';

// Payment steps for pharmacy (partner) orders. The delivery fee is paid by bank transfer:
// 1. pharmacy owner marks it paid with their transfer reference -> PAID_BY_PHARMACY
// 2. admin checks the bank statement and confirms -> PAYMENT_CONFIRMED (dispatch is then allowed)

async function appendActivity(orderId: string, action: string, actor: string, details: string) {
  const ref = doc(db, 'orders', orderId);
  const snap = await getDoc(ref);
  const existing = snap.exists() ? snap.data().activities || [] : [];
  const now = new Date().toISOString();
  await updateDoc(ref, {
    activities: [...existing, { timestamp: now, action, actor, details, location: null }],
    updatedAt: now,
  });
}

export async function markPaidByPharmacy(orderId: string, transferReference: string, ownerEmail: string): Promise<void> {
  const reference = transferReference.trim().slice(0, 100);
  if (!reference) throw new Error('Enter the bank transfer reference.');
  await updateDoc(doc(db, 'orders', orderId), { paymentStatus: 'PAID_BY_PHARMACY', paymentReference: reference });
  await appendActivity(orderId, 'Payment Sent by Pharmacy', ownerEmail, `Bank transfer reference ${reference}. Waiting for Quickzy to confirm.`);
}

export async function confirmPartnerPayment(orderId: string, adminEmail: string): Promise<void> {
  await updateDoc(doc(db, 'orders', orderId), { paymentStatus: 'PAYMENT_CONFIRMED' });
  await appendActivity(orderId, 'Payment Confirmed', adminEmail, 'Delivery fee confirmed by Quickzy. The order can now be dispatched.');
}
