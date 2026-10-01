import { Resend } from 'resend';

let client: Resend | null = null;

function getResend(): Resend {
  if (!client) {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) throw new Error('RESEND_API_KEY is not set');
    client = new Resend(apiKey);
  }
  return client;
}

const FROM = process.env.RESEND_FROM || 'no-reply@mail.trustline.solutions';

export async function sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
  const resend = getResend();
  await resend.emails.send({
    from: `TInvoice <${FROM}>`,
    to,
    subject: 'Reset your TInvoice password',
    html: `
      <div style="font-family: system-ui, sans-serif; max-width: 480px; margin: 0 auto;">
        <h2 style="color: #0b2545;">Reset your TInvoice password</h2>
        <p>We received a request to reset the password for this account. Click the button below to choose a new one — this link expires in 1 hour.</p>
        <p style="margin: 24px 0;">
          <a href="${resetUrl}" style="background: #0b2545; color: #fff; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">Reset password</a>
        </p>
        <p style="color: #777; font-size: 13px;">If you didn't request this, you can safely ignore this email — your password won't change.</p>
        <p style="color: #999; font-size: 12px; margin-top: 32px;">TInvoice — Powered by Trustline</p>
      </div>
    `,
  });
}
