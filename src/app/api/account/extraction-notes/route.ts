import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/** GET /api/account/extraction-notes — a Client Admin reads their company's reading notes. Staff get 403 (the invoice screen hides the card). */
export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'CLIENT_ADMIN' || !session.clientId) {
    return NextResponse.json({ error: 'Only a client admin can read or change the extraction notes' }, { status: 403 });
  }
  const client = await prisma.client.findUnique({ where: { id: session.clientId }, select: { extractionNotes: true } });
  return NextResponse.json({ notes: client?.extractionNotes ?? '' }, { headers: { 'Cache-Control': 'no-store' } });
}

/** PUT /api/account/extraction-notes — only a Client Admin can set the notes (up to 2,000 characters). */
export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'CLIENT_ADMIN' || !session.clientId) {
    return NextResponse.json({ error: 'Only a client admin can read or change the extraction notes' }, { status: 403 });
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
