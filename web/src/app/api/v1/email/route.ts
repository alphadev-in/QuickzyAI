import { NextRequest, NextResponse } from 'next/server';
import { sendWelcomeEmail, sendOrderConfirmationEmail } from '@/lib/email';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { kind, to } = body || {};

    if (!to || typeof to !== 'string' || !to.includes('@')) {
      return NextResponse.json({ error: 'Valid recipient email is required' }, { status: 400 });
    }

    if (kind === 'welcome') {
      const result = await sendWelcomeEmail(to.trim(), body.name);
      return NextResponse.json({ success: true, ...result });
    }

    if (kind === 'order_confirmation') {
      const result = await sendOrderConfirmationEmail({
        to: to.trim(),
        orderId: String(body.orderId || 'QZK-ORDER'),
        priceGbp: Number(body.priceGbp || 0),
        type: String(body.type || 'parcel'),
        pickupPostcode: body.pickupPostcode,
        dropoffPostcode: body.dropoffPostcode,
      });
      return NextResponse.json({ success: true, ...result });
    }

    return NextResponse.json({ error: 'Unsupported email kind' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Failed to process email' }, { status: 500 });
  }
}
