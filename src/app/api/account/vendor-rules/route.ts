import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { DEFAULT_VENDOR_RULES } from '@/lib/vendor-rules';

async function clientAdminClientId(): Promise<string | null> {
  const session = await getSession();
  if (!session || session.role !== 'CLIENT_ADMIN' || !session.clientId) return null;
  return session.clientId;
}

async function listResponse(clientId: string) {
  const rows = await prisma.vendorRule.findMany({ where: { clientId }, orderBy: { name: 'asc' } });
  // With no rules saved, the built-in defaults are in use; the admin page shows them and offers to save them.
  return NextResponse.json({
    rules: rows,
    usingDefaults: rows.length === 0,
    defaults: DEFAULT_VENDOR_RULES.map((d) => ({ ...d, id: '' })),
  }, { headers: { 'Cache-Control': 'no-store' } });
}

/** GET /api/account/vendor-rules — the company's vendor rules (or the built-in defaults in use). */
export async function GET() {
  const clientId = await clientAdminClientId();
  if (!clientId) return NextResponse.json({ error: 'Only a client admin can read the vendor rules' }, { status: 403 });
  return listResponse(clientId);
}

/**
 * POST /api/account/vendor-rules — add or change a rule for a GSTIN.
 * Body: { gstin, name, hint, firstCopyOnly, noHeaderDiscount, linesFromPrintedTaxable }
 * or { action: 'seedDefaults' } to save the built-in rules as this company's own list.
 */
export async function POST(req: NextRequest) {
  const clientId = await clientAdminClientId();
  if (!clientId) return NextResponse.json({ error: 'Only a client admin can change the vendor rules' }, { status: 403 });
  const body = await req.json().catch(() => ({}));

  if (body.action === 'seedDefaults') {
    await prisma.vendorRule.createMany({
      data: DEFAULT_VENDOR_RULES.map((d) => ({ clientId, ...d })),
      skipDuplicates: true,
    });
    return listResponse(clientId);
  }

  const gstin = String(body.gstin ?? '').replace(/\s/g, '').toUpperCase();
  if (!/^[0-9A-Z]{15}$/.test(gstin)) {
    return NextResponse.json({ error: 'The GSTIN must be 15 letters and digits' }, { status: 400 });
  }
  const name = String(body.name ?? '').trim().slice(0, 120);
  if (!name) return NextResponse.json({ error: 'Give the vendor a name' }, { status: 400 });
  const data = {
    name,
    hint: String(body.hint ?? '').trim().slice(0, 8000),
    firstCopyOnly: !!body.firstCopyOnly,
    noHeaderDiscount: !!body.noHeaderDiscount,
    linesFromPrintedTaxable: !!body.linesFromPrintedTaxable,
  };
  const rule = await prisma.vendorRule.upsert({
    where: { clientId_gstin: { clientId, gstin } },
    create: { clientId, gstin, ...data },
    update: data,
  });
  return NextResponse.json({ rule });
}

/** DELETE /api/account/vendor-rules?id=… — remove one rule. */
export async function DELETE(req: NextRequest) {
  const clientId = await clientAdminClientId();
  if (!clientId) return NextResponse.json({ error: 'Only a client admin can change the vendor rules' }, { status: 403 });
  const id = req.nextUrl.searchParams.get('id') ?? '';
  await prisma.vendorRule.deleteMany({ where: { id, clientId } });
  return NextResponse.json({ ok: true });
}
