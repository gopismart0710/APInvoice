import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { validateAllocation, balancePaise, parseAmountToPaise, type Lr, type Allocation } from '@/lib/lr-allocation';

const WRITE_ROLES = ['SUPER_ADMIN', 'CLIENT_ADMIN', 'CLIENT_STAFF'];

/** POST — allocate part of an LR to an invoice. body: { invoiceId, amount } (amount as typed by staff). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session?.clientId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!WRITE_ROLES.includes(session.role)) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const lrRow = await prisma.lorryReceipt.findFirst({
    where: { id: params.id, clientId: session.clientId },
    include: { allocations: true },
  });
  if (!lrRow) return NextResponse.json({ error: 'LR not found' }, { status: 404 });

  const invoice = await prisma.invoice.findFirst({ where: { id: String(body.invoiceId ?? ''), clientId: session.clientId } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });

  const amountPaise = parseAmountToPaise(String(body.amount ?? ''));
  if (amountPaise === null) return NextResponse.json({ error: 'Enter the amount as a number, e.g. 1500 or 1,500.50.' }, { status: 400 });

  const lr: Lr = { id: lrRow.id, lrNumber: lrRow.lrNumber, transporter: lrRow.transporterName, transporterCode: lrRow.transporterCode, amountPaise: lrRow.amountPaise, status: lrRow.paymentType as Lr['status'], boxes: lrRow.boxes };
  const existing: Allocation[] = lrRow.allocations.map((a) => ({ id: a.id, lrId: a.lrId, invoiceId: a.invoiceId, amountPaise: a.amountPaise, status: a.status as Allocation['status'], enteredBy: a.enteredBy ?? '' }));

  const check = validateAllocation(lr, existing, { invoiceId: invoice.id, amountPaise });
  if (!check.ok) return NextResponse.json({ error: check.reason }, { status: 400 });

  const row = await prisma.lrAllocation.create({
    data: { lrId: lr.id, invoiceId: invoice.id, amountPaise, status: 'PENDING', enteredBy: session.name ?? null, erpStatus: 'NOT_SENT' },
  });
  const balance = balancePaise(lr, [...existing, { id: row.id, lrId: lr.id, invoiceId: invoice.id, amountPaise, status: 'PENDING', enteredBy: '' }]);
  return NextResponse.json({ allocation: row, balancePaise: balance }, { status: 201 });
}

