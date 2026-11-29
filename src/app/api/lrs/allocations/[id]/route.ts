import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

const APPROVE_ROLES = ['SUPER_ADMIN', 'CLIENT_ADMIN'];

/** PATCH — approve or reject a pending allocation. body: { status: 'APPROVED' | 'REJECTED' } */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session?.clientId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!APPROVE_ROLES.includes(session.role)) return NextResponse.json({ error: 'Only an admin can approve allocations.' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  if (!['APPROVED', 'REJECTED'].includes(body.status)) return NextResponse.json({ error: 'Status must be APPROVED or REJECTED.' }, { status: 400 });

  const row = await prisma.lrAllocation.findFirst({ where: { id: params.id, lr: { clientId: session.clientId } } });
  if (!row) return NextResponse.json({ error: 'Allocation not found' }, { status: 404 });
  if (row.status !== 'PENDING') return NextResponse.json({ error: 'Only pending allocations can be changed.' }, { status: 409 });

  const updated = await prisma.lrAllocation.update({
    where: { id: row.id },
    data: { status: body.status, approvedBy: session.name ?? null, approvedAt: new Date() },
  });
  return NextResponse.json({ allocation: updated });
}
