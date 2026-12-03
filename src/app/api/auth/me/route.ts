import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { syncClientLifecycle } from '@/lib/subscription-server';
import { refreshSessionIfStale } from '@/lib/session-refresh';
import { isOverrideActive } from '@/lib/subscription';

// This endpoint answers "who is logged in right now" from the request's cookie — it
// must NEVER be cached by the browser. Without this header, a browser can (and, per a
// real report, did) serve a stale cached response from a previous user's session after
// logging out and logging back in as someone else — e.g. showing a Trustline admin's
// view while actually logged in as a client's own staff.
const NO_STORE = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ user: null }, { status: 401, headers: NO_STORE });

  // Look up the client's current name fresh (not from the JWT) so a rename is reflected
  // without waiting for the staff member's session to expire.
  let clientName: string | null = null;
  let clientStatus = session.clientStatus;
  let trialEndsAt = session.trialEndsAt ?? null;
  let graceEndsAt = session.graceEndsAt ?? null;
  let subscriptionOverride = session.subscriptionOverride ?? false;
  let planTier: string | null = null;
  let currentPeriodEnd: string | null = null;
  let currentPeriodStart: string | null = null;
  let overrideEndsAt: string | null = null;
  let invoiceLimit: number | null = null;
  let clientGstin: string | null = null;
  let liveClient: Awaited<ReturnType<typeof prisma.client.findUnique>> = null;
  if (session.clientId) {
    let client = await prisma.client.findUnique({ where: { id: session.clientId } });
    if (client) client = await syncClientLifecycle(client);
    liveClient = client;
    planTier = client?.planTier ?? null;
    currentPeriodEnd = client?.currentPeriodEnd?.toISOString() ?? null;
    currentPeriodStart = client?.currentPeriodStart?.toISOString() ?? null;
    overrideEndsAt = client?.overrideEndsAt?.toISOString() ?? null;
    invoiceLimit = client?.invoiceLimit ?? null;
    clientGstin = client?.gstin ?? null;
    subscriptionOverride = client ? isOverrideActive(client) : false;
    clientName = client?.name ?? null;
    clientStatus = (client?.status as typeof clientStatus) ?? clientStatus;
    trialEndsAt = client?.trialEndsAt?.toISOString() ?? null;
    graceEndsAt = client?.graceEndsAt?.toISOString() ?? null;
  }

  const res = NextResponse.json(
    {
      user: {
        ...session,
        clientName,
        clientStatus,
        trialEndsAt,
        graceEndsAt,
        subscriptionOverride,
        planTier,
        currentPeriodEnd,
        currentPeriodStart,
        overrideEndsAt,
        invoiceLimit,
        clientGstin,
        // What the login cookie itself says (the live values are the fields above) — if
        // these two differ the cookie was stale; handy when diagnosing a lock-out.
        sessionClientStatus: session.clientStatus ?? null,
      },
    },
    { headers: NO_STORE },
  );
  if (liveClient) await refreshSessionIfStale(res, session, liveClient);
  return res;
}
