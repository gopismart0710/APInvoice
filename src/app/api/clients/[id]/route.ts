import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

/**
 * PATCH /api/clients/:id — SUPER_ADMIN only. This is what makes "requires approval"
 * (Q7) and output mode admin-configurable per client, instead of only settable by
 * hand-editing the database.
 */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session || session.role !== 'SUPER_ADMIN') {
    return NextResponse.json({ error: 'Admin access required' }, { status: 403 });
  }

  const body = await req.json();
  const data: Record<string, unknown> = {};
  if (typeof body.name === 'string' && body.name.trim()) data.name = body.name.trim();
  if (typeof body.requiresApproval === 'boolean') data.requiresApproval = body.requiresApproval;
  if (body.outputMode && ['EXCEL', 'ERP', 'BOTH'].includes(body.outputMode)) data.outputMode = body.outputMode;
  if (typeof body.erpType === 'string') data.erpType = body.erpType || null;

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
  }

  const client = await prisma.client.update({ where: { id: params.id }, data });
  return NextResponse.json({ client });
}
