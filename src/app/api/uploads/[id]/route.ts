import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/**
 * GET /api/uploads/:id → the job's status, each file's result, and the invoices saved so far
 * (in file order). The browser polls this while the server reads the files.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const job = await prisma.uploadJob.findFirst({
    where: session.role === 'SUPER_ADMIN' ? { id: params.id } : { id: params.id, userId: session.userId, clientId: session.clientId ?? '' },
    select: { id: true, status: true, files: { orderBy: { seq: 'asc' }, select: { id: true, seq: true, name: true, status: true, detail: true, invoiceIds: true } } },
  });
  if (!job) return NextResponse.json({ error: 'Upload not found' }, { status: 404 });

  const ids = job.files.flatMap((f) => f.invoiceIds);
  const rows = ids.length
    ? await prisma.invoice.findMany({
        where: { id: { in: ids } },
        select: {
          id: true,
          invoiceNumber: true,
          invoiceDate: true,
          totalAmount: true,
          vendor: { select: { name: true } },
          lineItems: { select: { qty: true } },
        },
      })
    : [];
  // Each invoice once, with what happened to it in this batch
  const statusText: Record<string, string> = { SAVED: 'Saved', SKIPPED: 'Already saved', DUPLICATE: 'Already on file, not replaced' };
  const statusById = new Map<string, string>();
  for (const f of job.files) for (const id of f.invoiceIds) if (!statusById.has(id)) statusById.set(id, statusText[f.status] ?? f.status);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const invoices = [...statusById.keys()]
    .map((id) => (byId.get(id) ? { ...byId.get(id)!, batchStatus: statusById.get(id) } : null))
    .filter((r): r is NonNullable<typeof r> => !!r);

  return NextResponse.json(
    {
      status: job.status,
      files: job.files.map((f) => ({ id: f.id, seq: f.seq, name: f.name, status: f.status, detail: f.detail, invoiceIds: f.invoiceIds })),
      invoices,
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
