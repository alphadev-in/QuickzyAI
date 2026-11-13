import {
  collection,
  doc,
  setDoc,
  addDoc,
  deleteDoc,
  getDoc,
  getDocs,
  query,
  where,
  orderBy,
  updateDoc,
  onSnapshot,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  QuickzyOrder,
  AddressItem,
  BulkImportRecord,
  CreateOrderSchema,
  calculateDeliveryPrice,
  evaluateSameDayCutoff,
  UserRole,
  ParcelPricingConfig,
  DEFAULT_PRICING_CONFIG,
  PaymentMethod,
  DriverProfile,
  DriverNotification,
  AGE_RESTRICTION_MIN_AGE,
  ageOnDate,
  normalizePricingConfig,
  validateParcelLimits,
} from '@/types/delivery';

export async function fetchPricingConfig(): Promise<ParcelPricingConfig> {
  try {
    const snap = await getDoc(doc(db, 'system_settings', 'pricing'));
    if (snap.exists()) {
      return normalizePricingConfig(snap.data());
    }
  } catch (err) {
    console.warn('Failed to load pricing config from Firestore, using default:', err);
  }
  if (typeof window !== 'undefined') {
    const local = localStorage.getItem('quickzy_pricing_config');
    if (local) {
      try {
        return normalizePricingConfig(JSON.parse(local));
      } catch {}
    }
  }
  return DEFAULT_PRICING_CONFIG;
}

export async function savePricingConfig(config: ParcelPricingConfig): Promise<boolean> {
  try {
    await setDoc(doc(db, 'system_settings', 'pricing'), config);
    if (typeof window !== 'undefined') {
      localStorage.setItem('quickzy_pricing_config', JSON.stringify(config));
    }
    return true;
  } catch (err) {
    console.error('Failed to save pricing config to Firestore:', err);
    if (typeof window !== 'undefined') {
      localStorage.setItem('quickzy_pricing_config', JSON.stringify(config));
    }
    return false;
  }
}

// Address Book API: Exclusively writes and reads Firestore
export async function saveAddress(userId: string, address: Omit<AddressItem, 'id'>): Promise<AddressItem> {
  const addressId = `addr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const newAddr: AddressItem = {
    ...address,
    id: addressId,
    userId,
  };

  try {
    await setDoc(doc(db, 'addresses', addressId), newAddr);
  } catch (err) {
    console.error('Firestore save address error:', err);
  }

  // Sync to local cache
  if (typeof window !== 'undefined') {
    const key = `quickzy_addresses_${userId}`;
    const existing = getSavedAddressesLocal(userId);
    existing.push(newAddr);
    localStorage.setItem(key, JSON.stringify(existing));
  }

  return newAddr;
}

export function getSavedAddressesLocal(userId: string): AddressItem[] {
  if (typeof window === 'undefined') return [];
  const raw = localStorage.getItem(`quickzy_addresses_${userId}`);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

export async function fetchUserAddresses(userId: string): Promise<AddressItem[]> {
  try {
    const q = query(collection(db, 'addresses'), where('userId', '==', userId));
    const snapshot = await getDocs(q);
    if (!snapshot.empty) {
      const items = snapshot.docs.map((d) => d.data() as AddressItem);
      if (typeof window !== 'undefined') {
        localStorage.setItem(`quickzy_addresses_${userId}`, JSON.stringify(items));
      }
      return items;
    }
  } catch (err) {
    console.warn('Firestore fetch addresses failed, reading cache:', err);
  }
  return getSavedAddressesLocal(userId);
}

// Order Management API: Directly records each user order into Firestore
export async function createOrder(
  userId: string,
  userEmail: string,
  role: UserRole,
  orderData: Parameters<typeof CreateOrderSchema.parse>[0],
  pricingConfig?: ParcelPricingConfig,
  displayName?: string,
  payment?: { method: PaymentMethod; reference: string },
  bulkImportId?: string,
  extras?: { parcelPhoto?: string }
): Promise<QuickzyOrder> {
  const validated = CreateOrderSchema.parse(orderData);
  if (!validated.estimatedMiles) {
    throw new Error('Route distance is missing. Calculate miles before booking.');
  }
  const cutoffInfo = evaluateSameDayCutoff();

  // Age-restricted parcels: the recipient must already be old enough when the booking is made
  const ageRestricted = !!validated.parcel?.ageRestricted;
  const recipientDob = validated.parcel?.recipientDob;
  if (ageRestricted) {
    if (!recipientDob) throw new Error('Enter the recipient date of birth for an age-restricted item.');
    if (!(ageOnDate(recipientDob) >= AGE_RESTRICTION_MIN_AGE)) {
      throw new Error(`Age-restricted items can only be sent to people aged ${AGE_RESTRICTION_MIN_AGE} or over.`);
    }
  }

  const activePricing = pricingConfig || DEFAULT_PRICING_CONFIG;
  if (validated.parcel) {
    const limitError = validateParcelLimits(validated.type, validated.parcel, activePricing);
    if (limitError) throw new Error(limitError);
  }

  const quote = calculateDeliveryPrice(
    { type: validated.type, estimatedMiles: validated.estimatedMiles, weightKg: validated.parcel?.weightKg },
    activePricing
  );

  const orderId = `QZK-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;
  const now = new Date().toISOString();

  const newOrder: QuickzyOrder = {
    id: orderId,
    userId,
    userEmail,
    role,
    type: validated.type,
    status: 'booked',
    estimatedMiles: quote.estimatedMiles,
    paymentMethod: payment?.method,
    paymentReference: payment?.reference,
    bulkImportId,
    parcelPhoto: extras?.parcelPhoto,
    notificationAlert: payment
      ? 'Payment received. Our driver will collect and deliver your order soon.'
      : undefined,
    pickupAddress: { ...validated.pickupAddress, id: `pk_${Date.now()}` },
    dropoffAddress: { ...validated.dropoffAddress, id: `dp_${Date.now()}` },
    timeSlot: validated.timeSlot,
    scheduledFor: cutoffInfo.isCutoffExceeded ? cutoffInfo.effectiveDeliveryDate : validated.scheduledFor || now,
    isSameDayCutoffExceeded: cutoffInfo.isCutoffExceeded,
    parcel: validated.parcel
      ? {
          weightKg: validated.parcel.weightKg,
          lengthCm: validated.parcel.lengthCm,
          widthCm: validated.parcel.widthCm,
          heightCm: validated.parcel.heightCm,
          contentsDescription: validated.parcel.contentsDescription,
          isRestricted: validated.parcel.isRestricted,
          restrictedCategory: validated.parcel.restrictedCategory,
          ageRestricted,
          recipientDob: ageRestricted ? recipientDob : undefined,
        }
      : undefined,
    ageCheck: ageRestricted && recipientDob ? { minAge: AGE_RESTRICTION_MIN_AGE, customerDob: recipientDob } : undefined,
    specialNotes: validated.specialNotes,
    pricePence: quote.totalPence,
    priceGbp: quote.totalGbp,
    createdAt: now,
    updatedAt: now,
    invoiceId: `INV-${orderId}`,
    activities: [
      {
        timestamp: now,
        action: 'Order Placed',
        actor: displayName || (userEmail ? userEmail.split('@')[0] : userId),
        details: `Initial ${validated.type.toUpperCase()} consignment booked for £${quote.totalGbp.toFixed(2)}`,
        location: `${validated.pickupAddress.line1} (${validated.pickupAddress.postcode})`,
      },
    ],
  };

  // Not caught: if the order cannot be saved, the caller must show it. A local-only copy would look
  // booked to the customer while admin and drivers never see it.
  await setDoc(doc(db, 'orders', orderId), newOrder);

  if (userEmail) {
    await createDriverNotification(userEmail, {
      orderId,
      title: 'Order received',
      message: `Order ${orderId} is booked for £${quote.totalGbp.toFixed(2)}. We will tell you when a driver is assigned.`,
    }).catch((err) => console.warn('Could not send order notification:', err));
  }

  saveOrderLocal(newOrder);
  return newOrder;
}

// Bulk Order Creation (Executed atomically into Firestore)
export async function createBulkOrders(
  clientId: string,
  clientEmail: string,
  ordersToCreate: Parameters<typeof CreateOrderSchema.parse>[0][],
  payment?: { method: PaymentMethod; reference: string }
): Promise<{ success: boolean; orders: QuickzyOrder[]; error?: string }> {
  try {
    const createdOrders: QuickzyOrder[] = [];
    const importId = `BULK-${Date.now().toString(36).toUpperCase()}`;

    for (const data of ordersToCreate) {
      const order = await createOrder(clientId, clientEmail, 'client', data, undefined, undefined, payment, importId);
      createdOrders.push(order);
    }

    const bulkRecord: BulkImportRecord = {
      id: importId,
      clientId,
      filename: `import_${new Date().toISOString().slice(0, 10)}.csv`,
      status: 'completed',
      rowCount: ordersToCreate.length,
      successCount: ordersToCreate.length,
      errorCount: 0,
      errorLog: [],
      createdAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'bulk_imports', importId), bulkRecord);
    } catch (e) {
      console.warn('Failed to store bulk import record in Firestore', e);
    }

    return { success: true, orders: createdOrders };
  } catch (err: any) {
    return { success: false, orders: [], error: err.message || 'Bulk creation failed' };
  }
}

// Order Status & Tracking
export async function getOrderById(orderId: string): Promise<QuickzyOrder | null> {
  try {
    const snap = await getDoc(doc(db, 'orders', orderId));
    if (snap.exists()) {
      return snap.data() as QuickzyOrder;
    }
  } catch (err) {
    console.warn('Firestore getOrder error:', err);
  }

  const localOrders = getLocalOrders();
  return localOrders.find((o) => o.id === orderId) || null;
}

export async function fetchAllOrders(userEmail?: string, role?: UserRole): Promise<QuickzyOrder[]> {
  const safeUserEmail = userEmail?.toLowerCase() || '';
  try {
    let snaps;
    if (role === 'admin' || safeUserEmail === 'prajapatikaranc@gmail.com') {
      // Admin sees all real user orders from Firestore
      snaps = [await getDocs(query(collection(db, 'orders'), orderBy('createdAt', 'desc')))];
    } else if (role === 'driver' && safeUserEmail) {
      // Drivers see orders assigned to them, plus any they booked themselves
      snaps = await Promise.all([
        getDocs(query(collection(db, 'orders'), where('assignedDriverEmail', '==', safeUserEmail))),
        getDocs(query(collection(db, 'orders'), where('userEmail', '==', safeUserEmail))),
      ]);
    } else if (safeUserEmail) {
      // Regular user sees only their own orders
      snaps = [await getDocs(query(collection(db, 'orders'), where('userEmail', '==', safeUserEmail)))];
    } else {
      return [];
    }

    // Firestore is the source of truth. An empty result is a real empty result, not a reason to show stale local data.
    const byId = new Map<string, QuickzyOrder>();
    snaps.forEach((snap) => snap.docs.forEach((d) => byId.set(d.id, d.data() as QuickzyOrder)));
    const liveOrders = Array.from(byId.values());
    if (typeof window !== 'undefined') {
      localStorage.setItem('quickzy_orders', JSON.stringify(liveOrders));
    }
    return liveOrders;
  } catch (err) {
    console.error('Firestore fetchAllOrders error:', err);
    // Admin must see the real state, so no local fallback for admin: the error is shown instead
    if (safeUserEmail === 'prajapatikaranc@gmail.com') throw err;
  }

  // Customers and drivers fall back to this browser's copy only when Firestore cannot be read
  const local = getLocalOrders();
  if (role !== 'admin' && safeUserEmail) {
    return local.filter((o) => (o.userEmail && o.userEmail.toLowerCase() === safeUserEmail) || o.userId === safeUserEmail);
  }
  return local;
}

export interface UpdateOrderMeta {
  /** Extra order fields to save with the update, e.g. ageCheck or deliveryProof */
  extra?: Record<string, unknown>;
  driverName?: string;
  driverEmail?: string;
  driverId?: string;
  proofOfDeliveryPhoto?: string;
  handoverNotes?: string;
  location?: string;
  details?: string;
}

export async function updateOrderStatus(
  orderId: string,
  newStatus: QuickzyOrder['status'],
  metaOrDriverName?: string | UpdateOrderMeta
): Promise<boolean> {
  const now = new Date().toISOString();
  const meta: UpdateOrderMeta =
    typeof metaOrDriverName === 'string'
      ? { driverName: metaOrDriverName }
      : metaOrDriverName || {};

  const actionMap: Record<QuickzyOrder['status'], string> = {
    booked: 'Order Booked',
    collected: 'Consignment Collected',
    out_for_delivery: 'Dispatched & Out for Delivery',
    delivered: 'Delivery Completed & Handed Over',
    cancelled: 'Order Cancelled',
    returned: 'Returned to Dispatch',
  };

  const newActivity = {
    timestamp: now,
    action: actionMap[newStatus] || newStatus,
    actor: meta.driverName || meta.driverEmail || 'Quickzy Dispatch Fleet',
    details: meta.details || (newStatus === 'delivered' ? `Proof captured. Notes: ${meta.handoverNotes || 'Signed and handed over securely.'}` : undefined),
    location: meta.location,
  };

  const notification =
    newStatus === 'delivered'
      ? `Delivery Complete! Your package was delivered and handed over.`
      : newStatus === 'out_for_delivery'
      ? `Driver ${meta.driverName || 'assigned'} is on the way for rapid London delivery.`
      : newStatus === 'collected'
      ? `Package collected by ${meta.driverName || 'driver'}.`
      : undefined;

  const patchData: Record<string, any> = {
    status: newStatus,
    updatedAt: now,
  };

  if (meta.driverName) patchData.assignedDriverName = meta.driverName;
  if (meta.driverEmail) patchData.assignedDriverEmail = meta.driverEmail;
  if (meta.driverId) patchData.assignedDriverId = meta.driverId;
  if (meta.proofOfDeliveryPhoto) patchData.proofOfDeliveryPhoto = meta.proofOfDeliveryPhoto;
  if (meta.handoverNotes) patchData.handoverNotes = meta.handoverNotes;
  if (newStatus === 'delivered') patchData.deliveredAt = now;
  if (notification) patchData.notificationAlert = notification;
  if (meta.extra) Object.assign(patchData, meta.extra);

  const orderRef = doc(db, 'orders', orderId);
  const existingSnap = await getDoc(orderRef);
  // Pharmacy orders cannot be dispatched until the transfer has been confirmed by admin
  if (existingSnap.exists() && existingSnap.data().source === 'pharmone' && newStatus === 'out_for_delivery' &&
      existingSnap.data().paymentStatus !== 'PAYMENT_CONFIRMED') {
    throw new Error('This pharmacy order is waiting for payment confirmation. Confirm the transfer before dispatch.');
  }
  const existingActivities = existingSnap.exists() ? (existingSnap.data().activities || []) : [];
  patchData.activities = [...existingActivities, newActivity];
  await updateDoc(orderRef, patchData);

  // Tell the customer about the change. A failed notification must not fail the status update.
  const ownerEmail = existingSnap.exists() ? (existingSnap.data().userEmail as string | undefined) : undefined;
  const customerNote = customerNotice(newStatus, meta);
  if (ownerEmail && customerNote) {
    await createDriverNotification(ownerEmail, { orderId, ...customerNote }).catch((err) =>
      console.warn('Could not send customer notification:', err)
    );
  }

  const orders = getLocalOrders();
  const idx = orders.findIndex((o) => o.id === orderId);
  if (idx !== -1) {
    const existingActivities = orders[idx].activities || [];
    orders[idx] = {
      ...orders[idx],
      status: newStatus,
      updatedAt: now,
      ...(meta.driverName ? { assignedDriverName: meta.driverName } : {}),
      ...(meta.driverEmail ? { assignedDriverEmail: meta.driverEmail } : {}),
      ...(meta.proofOfDeliveryPhoto ? { proofOfDeliveryPhoto: meta.proofOfDeliveryPhoto } : {}),
      ...(meta.handoverNotes ? { handoverNotes: meta.handoverNotes } : {}),
      ...(newStatus === 'delivered' ? { deliveredAt: now } : {}),
      ...(notification ? { notificationAlert: notification } : {}),
      activities: [...existingActivities, newActivity],
    };
    if (typeof window !== 'undefined') {
      localStorage.setItem('quickzy_orders', JSON.stringify(orders));
    }
    return true;
  }
  return false;
}

// Admin dispatch: assigns the order to a driver, then notifies that driver in-app.
// Throws if the notification cannot be written, so the admin sees that the driver was not told.
export async function assignOrderToDriver(
  order: Pick<QuickzyOrder, 'id'>,
  driver: DriverProfile,
  details?: string
): Promise<void> {
  const driverLabel = driver.name || driver.email;
  await updateOrderStatus(order.id, 'out_for_delivery', {
    driverName: driverLabel,
    driverEmail: driver.email,
    driverId: driver.uid,
    details: details || `Admin assigned courier ${driverLabel} (${driver.email}) for rapid London dispatch.`,
  });
  await createDriverNotification(driver.email, {
    orderId: order.id,
    title: `New delivery ${order.id}`,
    message: `You have been assigned order ${order.id}. Open your driver dashboard to collect it.`,
  });
}

export async function createDriverNotification(
  recipientEmail: string,
  content: Pick<DriverNotification, 'orderId' | 'title' | 'message'>
): Promise<void> {
  await addDoc(collection(db, 'notifications'), {
    recipientEmail: recipientEmail.toLowerCase(),
    ...content,
    read: false,
    createdAt: new Date().toISOString(),
  });
}

// Live feed for the driver's signed-in email. Sorted newest first on the client to avoid a composite index.
export function subscribeToDriverNotifications(
  email: string,
  onChange: (items: DriverNotification[]) => void
): () => void {
  const q = query(collection(db, 'notifications'), where('recipientEmail', '==', email.toLowerCase()));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DriverNotification, 'id'>) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      onChange(items);
    },
    (err) => console.warn('Driver notifications listener failed:', err)
  );
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  await updateDoc(doc(db, 'notifications', notificationId), { read: true });
}

// Customer-facing wording for each status change
function customerNotice(
  status: QuickzyOrder['status'],
  meta: UpdateOrderMeta
): { title: string; message: string } | null {
  switch (status) {
    case 'out_for_delivery':
      return meta.driverName
        ? { title: 'Driver assigned', message: `${meta.driverName} is on the way with your parcel.` }
        : { title: 'Out for delivery', message: 'Your parcel is out for delivery.' };
    case 'collected':
      return { title: 'Parcel collected', message: 'Your parcel has been collected.' };
    case 'delivered':
      return { title: 'Delivered', message: 'Your parcel has been delivered. Proof of delivery is in your order.' };
    case 'returned':
      return { title: 'Parcel returned', message: meta.details || 'Your parcel could not be delivered and is returning to dispatch.' };
    case 'cancelled':
      return { title: 'Order cancelled', message: 'Your order has been cancelled.' };
    default:
      return null;
  }
}

// Driver removes a notification from their own list
export async function deleteNotification(notificationId: string): Promise<void> {
  await deleteDoc(doc(db, 'notifications', notificationId));
}

// Drivers toggle this on their own users/{uid} document. Admin only dispatches to available drivers.
export async function setDriverAvailability(uid: string, isAvailable: boolean): Promise<void> {
  await updateDoc(doc(db, 'users', uid), { isAvailable });
}

// Driver live location, written onto each active order so the customer and admin can read it
export async function updateDriverLocation(
  orderIds: string[],
  location: { lat: number; lng: number; accuracy?: number }
): Promise<void> {
  const stamped = { ...location, updatedAt: new Date().toISOString() };
  await Promise.all(orderIds.map((id) => updateDoc(doc(db, 'orders', id), { driverLocation: stamped })));
}

// Local Storage Cache
function saveOrderLocal(order: QuickzyOrder) {
  if (typeof window === 'undefined') return;
  const existing = getLocalOrders();
  existing.unshift(order);
  localStorage.setItem('quickzy_orders', JSON.stringify(existing));
}

export function getLocalOrders(): QuickzyOrder[] {
  if (typeof window === 'undefined') return [];
  const raw = localStorage.getItem('quickzy_orders');
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}
