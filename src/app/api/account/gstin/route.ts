import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { isValidGstin } from '@/lib/gst-checks';

/** PATCH /api/account/gstin — a Client Admin sets their own company GSTIN (one per account). */
export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'CLIENT_ADMIN' || !session.clientId) {
    return NextResponse.json({ error: 'Only a client admin can change the company GSTIN' }, { status: 403 });
  }
  const { gstin } = await req.json();
  const g = String(gstin ?? '').trim().toUpperCase();
  if (g && !isValidGstin(g)) {
    return NextResponse.json({ error: 'That GSTIN is not valid (15 characters, correct state code and check digit).' }, { status: 400 });
  }
  const client = await prisma.client.update({ where: { id: session.clientId }, data: { gstin: g || null } });
  return NextResponse.json({ gstin: client.gstin });
}
