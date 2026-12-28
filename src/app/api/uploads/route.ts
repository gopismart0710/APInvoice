import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { runUploadJobs } from '@/lib/upload-jobs';

export const dynamic = 'force-dynamic';

/**
 * POST /api/uploads  { clientId?, rows: [{ name, sha256?, parts: [{ base64, mimeType }] }] } → { jobId }
 * Starts a batch upload. The server reads the rows in the background, one at a time.
 *
 * GET /api/uploads → { jobId } of this client's upload still running, or null (for reopening the page).
 */
const MAX_BYTES = 150 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const clientId = session.role !== 'SUPER_ADMIN' ? session.clientId : body.clientId;
  if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });

  const rows: { name: string; sha256?: string | null; parts: { base64: string; mimeType: string }[] }[] =
    Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) return NextResponse.json({ error: 'At least one file is required' }, { status: 400 });
  if (rows.some((r) => !Array.isArray(r.parts) || r.parts.length === 0 || r.parts.some((p) => !p.base64 || !p.mimeType))) {
    return NextResponse.json({ error: 'Each file needs base64 and mimeType' }, { status: 400 });
  }
  const bytes = rows.reduce((sum, r) => sum + r.parts.reduce((s, p) => s + Buffer.byteLength(p.base64, 'base64'), 0), 0);
  if (bytes > MAX_BYTES) return NextResponse.json({ error: 'Upload too large (max 150MB in one go)' }, { status: 413 });

  const client = await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
  if (!client) return NextResponse.json({ error: 'Unknown clientId' }, { status: 404 });

  const job = await prisma.uploadJob.create({
    data: {
      clientId,
      userId: session.userId,
      role: session.role,
      status: 'RUNNING',
      files: {
        create: rows.map((r, i) => ({
          seq: i + 1,
          name: r.name,
          sha256: r.sha256 && /^[a-f0-9]{64}$/.test(r.sha256) ? r.sha256 : null,
          status: 'WAITING',
          data: Buffer.from(JSON.stringify({ parts: r.parts }), 'utf8'),
        })),
      },
    },
    select: { id: true },
  });
  void runUploadJobs();
  return NextResponse.json({ jobId: job.id });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const active = { status: { in: ['RUNNING', 'MAPPING'] } };
  // Each login sees only its own running batch.
  const where = session.role === 'SUPER_ADMIN' ? { ...active, userId: session.userId } : { ...active, userId: session.userId, clientId: session.clientId ?? '' };
  const job = await prisma.uploadJob.findFirst({ where, orderBy: { createdAt: 'desc' }, select: { id: true } });
  return NextResponse.json({ jobId: job?.id ?? null }, { headers: { 'Cache-Control': 'no-store' } });
}
