import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { sendPasswordResetEmail } from '@/lib/mail';

const GENERIC_MESSAGE = "If an account exists with that email, we've sent a password reset link.";
const ONE_HOUR_MS = 60 * 60 * 1000;

/**
 * POST /api/auth/forgot-password
 * body: { email }
 *
 * Always returns the same generic message regardless of whether the email matched a
 * user — never reveal which emails have accounts. If it did match, email a one-time
 * reset link that expires in an hour.
 */
export async function POST(req: NextRequest) {
  const { email } = await req.json();
  if (!email) return NextResponse.json({ error: 'Email is required' }, { status: 400 });

  const user = await prisma.user.findUnique({ where: { email: String(email).toLowerCase().trim() } });

  if (user) {
    const token = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: { userId: user.id, token, expiresAt: new Date(Date.now() + ONE_HOUR_MS) },
    });

    // req.nextUrl.origin can resolve to Railway's internal hostname rather than the
    // public domain, which produces a reset link the browser can't reach. Prefer an
    // explicit APP_BASE_URL (set this in Railway to your real domain), then fall back
    // to the public-facing host Railway's edge proxy reports via x-forwarded-host.
    const forwardedHost = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
    const baseUrl = process.env.APP_BASE_URL || (forwardedHost ? `https://${forwardedHost}` : req.nextUrl.origin);
    const resetUrl = `${baseUrl}/reset-password?token=${token}`;
    try {
      await sendPasswordResetEmail(user.email, resetUrl);
    } catch (err) {
      console.error('[forgot-password] email send failed', err);
      // Still return the generic success message — don't leak whether sending failed,
      // and don't block the response on it.
    }
  }

  return NextResponse.json({ message: GENERIC_MESSAGE });
}
