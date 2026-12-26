import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { extractForSession } from '@/lib/extract-invoice';

/**
 * POST /api/extract
 * The login check, then the extraction pipeline in lib/extract-invoice.ts (the same pipeline the
 * background upload worker uses). See that file for what happens to each upload.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const body = await req.json();
  return extractForSession(session, body);
}
