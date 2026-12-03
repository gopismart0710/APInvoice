import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { PART_RULE_DESCRIPTION_PREFIX } from '@/lib/partNo';

/**
 * POST /api/vendors/:id/part-rule   body: { rule: 'DESCRIPTION_PREFIX' | null }
 * Turns the "part no. from the start of the description" rule on or off for one vendor.
 * Applies to the next extraction or re-read of that vendor's invoices.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const rule = body.rule === null || body.rule === undefined ? null : String(body.rule);
  if (rule !== null && rule !== PART_RULE_DESCRIPTION_PREFIX && rule !== 'OFF') {
    return NextResponse.json({ error: 'Unknown rule' }, { status: 400 });
  }

  const vendor = await prisma.vendor.findUnique({ where: { id: params.id } });
  if (!vendor) return NextResponse.json({ error: 'Vendor not found' }, { status: 404 });
  if (session.role !== 'SUPER_ADMIN' && vendor.clientId !== session.clientId) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  const updated = await prisma.vendor.update({ where: { id: vendor.id }, data: { partNoRule: rule } });
  return NextResponse.json({ vendor: updated });
}
