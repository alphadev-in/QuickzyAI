import nodemailer from 'nodemailer';

export interface EmailPayload {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

function getTransporter() {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!host || !user || !pass) {
    return null;
  }

  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE !== 'false' && port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });
}

export async function sendEmail(payload: EmailPayload): Promise<{ sent: boolean; skipped?: boolean; error?: string }> {
  const transporter = getTransporter();
  if (!transporter) {
    return { sent: false, skipped: true };
  }

  try {
    const from = process.env.SMTP_FROM || process.env.SMTP_USER || 'noreply@quickzy.co.uk';
    await transporter.sendMail({
      from,
      to: payload.to,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
    });
    return { sent: true };
  } catch (err: any) {
    console.error('[email] Failed to send email:', err?.message || err);
    return { sent: false, error: err?.message || 'Failed to send email' };
  }
}

export async function sendWelcomeEmail(to: string, name?: string) {
  const displayName = name?.trim() || 'there';
  return sendEmail({
    to,
    subject: 'Welcome to Quickzy — Same-Day London Courier',
    text: `Hi ${displayName},\n\nWelcome to Quickzy! Your account is ready for same-day pharmacy, food, and parcel deliveries across Greater London.\n\nVisit https://quickzy.co.uk to book your first delivery.\n\n— The Quickzy Team`,
    html: `<p>Hi ${displayName},</p><p>Welcome to <strong>Quickzy</strong>! Your account is ready for same-day pharmacy, food, and parcel deliveries across Greater London.</p><p><a href="https://quickzy.co.uk">Book your first delivery</a></p><p>— The Quickzy Team</p>`,
  });
}

export async function sendOrderConfirmationEmail(params: {
  to: string;
  orderId: string;
  priceGbp: number;
  type: string;
  pickupPostcode?: string;
  dropoffPostcode?: string;
}) {
  const { to, orderId, priceGbp, type, pickupPostcode, dropoffPostcode } = params;
  const routeLine =
    pickupPostcode && dropoffPostcode ? `\nRoute: ${pickupPostcode} → ${dropoffPostcode}` : '';
  return sendEmail({
    to,
    subject: `Quickzy Order Confirmed (${orderId})`,
    text: `Thank you for booking with Quickzy!\n\nOrder ID: ${orderId}\nService: ${type}${routeLine}\nTotal: £${priceGbp.toFixed(2)}\n\nWe will notify you as your courier progresses.\n\n— The Quickzy Team`,
    html: `<p>Thank you for booking with <strong>Quickzy</strong>!</p><p><strong>Order ID:</strong> ${orderId}<br/><strong>Service:</strong> ${type}${
      pickupPostcode && dropoffPostcode ? `<br/><strong>Route:</strong> ${pickupPostcode} &rarr; ${dropoffPostcode}` : ''
    }<br/><strong>Total:</strong> &pound;${priceGbp.toFixed(2)}</p><p>We will notify you as your courier progresses.</p><p>— The Quickzy Team</p>`,
  });
}
