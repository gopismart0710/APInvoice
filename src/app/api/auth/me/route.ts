import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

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
  if (session.clientId) {
    const client = await prisma.client.findUnique({ where: { id: session.clientId } });
    clientName = client?.name ?? null;
  }

  return NextResponse.json({ user: { ...session, clientName } }, { headers: NO_STORE });
}
