import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ user: null }, { status: 401 });

  // Look up the client's current name fresh (not from the JWT) so a rename is reflected
  // without waiting for the staff member's session to expire.
  let clientName: string | null = null;
  if (session.clientId) {
    const client = await prisma.client.findUnique({ where: { id: session.clientId } });
    clientName = client?.name ?? null;
  }

  return NextResponse.json({ user: { ...session, clientName } });
}
