import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { lrReport, parseAmountToPaise, type Lr, type Allocation } from '@/lib/lr-allocation';

const WRITE_ROLES = ['SUPER_ADMIN', 'CLIENT_ADMIN', 'CLIENT_STAFF'];

/** GET — LR register (open and closed), with allocated, balance and invoices per LR. */
export async function GET() {
  const session = await getSession();
  if (!session?.clientId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });

  const lrs = await prisma.lorryReceipt.findMany({
    where: { clientId: session.clientId },
    include: { allocations: true },
    orderBy: { createdAt: 'desc' },
  });
  const allocations: Allocation[] = lrs.flatMap((lr) =>
    lr.allocations.map((a) => ({
      id: a.id,
      lrId: a.lrId,
      invoiceId: a.invoiceId,
      amountPaise: a.amountPaise,
      status: a.status as Allocation['status'],
      enteredBy: a.enteredBy ?? '',
      approvedBy: a.approvedBy,
    })),
  );
  const plain: Lr[] = lrs.map((lr) => ({
    id: lr.id,
    lrNumber: lr.lrNumber,
    transporter: lr.transporterName,
    transporterCode: lr.transporterCode,
    amountPaise: lr.amountPaise,
    status: lr.paymentType as Lr['status'],
    boxes: lr.boxes,
  }));
  const lrRecords = lrs.map((lr) => ({ id: lr.id, lrNumber: lr.lrNumber, transporterName: lr.transporterName }));
  return NextResponse.json({ rows: lrReport(plain, allocations), allocations, lrRecords });
}

/** POST — create an LR. body: { lrNumber, lrDate?, transporterName, amount, paymentType, boxes? } */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.clientId) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (!WRITE_ROLES.includes(session.role)) return NextResponse.json({ error: 'Not allowed' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const amountPaise = parseAmountToPaise(String(body.amount ?? ''));
  if (!body.lrNumber || !body.transporterName || amountPaise === null || amountPaise <= 0) {
    return NextResponse.json({ error: 'LR number, transporter and a valid amount are required.' }, { status: 400 });
  }
  if (!['PAID', 'TO_PAY'].includes(body.paymentType)) {
    return NextResponse.json({ error: 'Payment type must be PAID or TO_PAY.' }, { status: 400 });
  }
  const lrNumber = String(body.lrNumber).trim();
  const transporterName = String(body.transporterName).trim();
  const exists = await prisma.lorryReceipt.findFirst({
    where: { clientId: session.clientId, lrNumber, transporterName },
  });
  if (exists) return NextResponse.json({ error: 'This LR is already entered for this transporter.' }, { status: 409 });

  const lr = await prisma.lorryReceipt.create({
    data: {
      clientId: session.clientId,
      lrNumber,
      lrDate: body.lrDate || null,
      transporterName,
      transporterCode: body.transporterCode ? String(body.transporterCode).trim() : null,
      amountPaise,
      paymentType: body.paymentType,
      boxes: Math.max(0, Math.floor(Number(body.boxes) || 0)),
      createdBy: session.name ?? null,
    },
  });
  return NextResponse.json({ lr }, { status: 201 });
}
