import { NextRequest, NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebaseAdmin';
import { authenticatePartner } from '@/lib/integration/auth';
import { PharmoneOrderSchema } from '@/lib/integration/pharmoneSchema';
import { getUKDrivingDistance, PostcodeNotFoundError } from '@/lib/ukDrivingDistance';
import { withRouteBuffer } from '@/lib/distance';
import {
  calculateDeliveryPrice,
  isValidLondonPostcode,
  normalizePricingConfig,
  validateParcelLimits,
  DEFAULT_PRICING_CONFIG,
} from '@/types/delivery';

// POST /api/integrations/orders
// A pharmacy (Pharmone) sends a prepared order. Quickzy prices the delivery itself, stores the order
// as waiting for payment, and returns the fee. The pharmacy owner pays by bank transfer, and admin
// confirms it before the order can be dispatched.

function errorResponse(status: number, error: string, details?: unknown) {
  return NextResponse.json({ success: false, error, details }, { status });
}

export async function POST(req: NextRequest) {
  const auth = await authenticatePartner(req.headers.get('authorization'));
  if (!auth) return errorResponse(401, 'Invalid or missing API key');
  const { partner, ownerEmail } = auth;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse(400, 'Request body must be JSON');
  }

  const parsed = PharmoneOrderSchema.safeParse(body);
  if (!parsed.success) {
    return errorResponse(
      400,
      'Invalid order',
      parsed.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }))
    );
  }
  const order = parsed.data;

  const pickupPostcode = order.pickup.address.postcode.trim().toUpperCase();
  const dropoffPostcode = order.dropoff.address.postcode.trim().toUpperCase();
  if (!isValidLondonPostcode(pickupPostcode)) return errorResponse(422, `Pickup postcode ${pickupPostcode} is outside London coverage`);
  if (!isValidLondonPostcode(dropoffPostcode)) return errorResponse(422, `Delivery postcode ${dropoffPostcode} is outside London coverage`);

  const db = getAdminDb();
  const orderId = `PH-${order.sourceOrderId}`;

  // Duplicate submissions return the existing booking rather than creating a second one
  const existing = await db.collection('orders').doc(orderId).get();
  if (existing.exists) {
    const data = existing.data()!;
    return NextResponse.json(
      { success: true, duplicate: true, deliveryReference: orderId, deliveryFeeGbp: data.priceGbp, paymentStatus: data.paymentStatus },
      { status: 200 }
    );
  }

  // Price on the server only. The pricing settings are the ones admin saved.
  let pricing = DEFAULT_PRICING_CONFIG;
  const pricingDoc = await db.collection('system_settings').doc('pricing').get();
  if (pricingDoc.exists) pricing = normalizePricingConfig(pricingDoc.data());

  const weightKg = order.parcel?.weightKg ?? 1;
  const limitError = validateParcelLimits('pharmacy', { weightKg, lengthCm: 0, widthCm: 0, heightCm: 0 }, pricing);
  if (limitError) return errorResponse(422, limitError);

  let miles: number;
  try {
    const route = await getUKDrivingDistance(pickupPostcode, dropoffPostcode);
    if (!route.routeFound || route.distanceMiles == null) return errorResponse(422, 'No driving route found for these postcodes');
    miles = withRouteBuffer(route.distanceMiles);
  } catch (err) {
    if (err instanceof PostcodeNotFoundError) return errorResponse(422, err.message);
    return errorResponse(503, 'Route could not be calculated. Try again shortly.');
  }

  const quote = calculateDeliveryPrice({ type: 'pharmacy', estimatedMiles: miles, weightKg }, pricing);
  const now = new Date().toISOString();

  const newOrder = {
    id: orderId,
    source: 'pharmone',
    sourceOrderId: order.sourceOrderId,
    pharmacyId: partner,
    pharmacyLocationId: order.pickup.locationId,
    // Pharmacy owner sees the order under their own email, like a customer's booking
    userId: ownerEmail,
    userEmail: ownerEmail,
    role: 'client',
    type: 'pharmacy',
    status: 'booked',
    paymentStatus: 'PENDING_PAYMENT',
    paymentReference: null,
    estimatedMiles: quote.estimatedMiles,
    priceGbp: quote.totalGbp,
    pricePence: quote.totalPence,
    timeSlot: 'same_day_asap',
    scheduledFor: now,
    isSameDayCutoffExceeded: false,
    pickupAddress: { line1: order.pickup.address.line1, postcode: pickupPostcode, city: order.pickup.address.city, label: order.pickup.name },
    dropoffAddress: { line1: order.dropoff.address.line1, postcode: dropoffPostcode, city: order.dropoff.address.city, label: 'Patient' },
    pickupContactPhone: order.pickup.contactPhone,
    // Patient details: shown to Quickzy staff and the assigned driver only
    patient: {
      name: order.dropoff.customerName,
      phone: order.dropoff.contactPhone,
      notes: order.patientNotes || null,
    },
    parcel: { weightKg, lengthCm: 0, widthCm: 0, heightCm: 0, contentsDescription: order.parcel?.contentsDescription || 'Pharmacy order', isRestricted: false },
    notificationAlert: 'Delivery booked. Pay the delivery fee by bank transfer to confirm your order.',
    activities: [
      {
        timestamp: now,
        action: 'Order Received from Pharmacy',
        actor: partner,
        details: `Pharmacy order ${order.sourceOrderId} received. Delivery fee £${quote.totalGbp.toFixed(2)}.`,
        location: `${order.pickup.name} (${pickupPostcode})`,
      },
    ],
    createdAt: now,
    updatedAt: now,
    serverCreatedAt: FieldValue.serverTimestamp(),
  };

  try {
    // create() fails if the document already exists, so two simultaneous requests cannot both succeed
    await db.collection('orders').doc(orderId).create(newOrder);
  } catch (err: any) {
    if (err?.code === 6) return NextResponse.json({ success: true, duplicate: true, deliveryReference: orderId }, { status: 200 });
    throw err;
  }

  await db.collection('notifications').add({
    recipientEmail: ownerEmail,
    orderId,
    title: 'Delivery booked',
    message: `Order ${order.sourceOrderId} is booked. Delivery fee £${quote.totalGbp.toFixed(2)}. Pay by bank transfer, then mark it as paid.`,
    read: false,
    createdAt: now,
  });

  return NextResponse.json(
    {
      success: true,
      duplicate: false,
      deliveryReference: orderId,
      sourceOrderId: order.sourceOrderId,
      deliveryFeeGbp: quote.totalGbp,
      paymentStatus: 'PENDING_PAYMENT',
      paymentInstructions: {
        method: 'BANK_TRANSFER',
        accountName: process.env.QUICKZY_BANK_ACCOUNT_NAME || null,
        sortCode: process.env.QUICKZY_BANK_SORT_CODE || null,
        accountNumber: process.env.QUICKZY_BANK_ACCOUNT_NUMBER || null,
        reference: orderId,
      },
    },
    { status: 201 }
  );
}
