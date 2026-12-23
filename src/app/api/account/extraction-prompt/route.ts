import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { EXTRACTION_PROMPT } from '@/lib/extraction';

const MAX_PROMPT = 30000;

/** GET /api/account/extraction-prompt — a Client Admin reads their reading prompt (blank = built-in) and the built-in text. */
export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'CLIENT_ADMIN' || !session.clientId) {
    return NextResponse.json({ error: 'Only a client admin can read the extraction prompt' }, { status: 403 });
  }
  const client = await prisma.client.findUnique({ where: { id: session.clientId }, select: { extractionPrompt: true } });
  return NextResponse.json(
    { prompt: client?.extractionPrompt ?? '', builtIn: EXTRACTION_PROMPT('') },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}

/** PUT /api/account/extraction-prompt — a Client Admin sets their reading prompt. Empty = use the built-in prompt. */
export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'CLIENT_ADMIN' || !session.clientId) {
    return NextResponse.json({ error: 'Only a client admin can change the extraction prompt' }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, MAX_PROMPT) : '';
  const client = await prisma.client.update({
    where: { id: session.clientId },
    data: { extractionPrompt: prompt || null },
    select: { extractionPrompt: true },
  });
  return NextResponse.json({ prompt: client.extractionPrompt ?? '' });
}
