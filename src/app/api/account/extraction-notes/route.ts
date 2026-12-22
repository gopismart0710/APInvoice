import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/** GET /api/account/extraction-notes — the signed-in client's reading notes. */
export async function GET() {
  const session = await getSession();
  if (!session || !session.clientId) {
    return NextResponse.json({ error: 'Sign in to a client account' }, { status: 403 });
  }
  const client = await prisma.client.findUnique({ where: { id: session.clientId }, select: { extractionNotes: true } });
  return NextResponse.json({ notes: client?.extractionNotes ?? '' }, { headers: { 'Cache-Control': 'no-store' } });
}

/** PUT /api/account/extraction-notes — any signed-in user of the client can set the notes (up to 2,000 characters). */
export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || !session.clientId) {
    return NextResponse.json({ error: 'Sign in to a client account' }, { status: 403 });
  }
  const body = await req.json();
  const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 2000) : '';
  const client = await prisma.client.update({
    where: { id: session.clientId },
    data: { extractionNotes: notes || null },
    select: { extractionNotes: true },
  });
  return NextResponse.json({ notes: client.extractionNotes ?? '' });
}
