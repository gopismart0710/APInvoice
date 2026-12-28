import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { canActOn } from '@/lib/invoice-access';

/**
 * PUT /api/invoices/:id/vendor — body: { vendorId }
 * Sets the vendor on an invoice that could not be given a vendor from its GSTIN (for example the
 * Southern Automobiles Excel layout, which has no vendor name or GSTIN). The vendor must belong to
 * the same client. Not allowed once the invoice is exported.
 */
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  if (session.role === 'SCANNER') return NextResponse.json({ error: 'Scanner logins can only capture invoices' }, { status: 403 });

  const invoice = await prisma.invoice.findUnique({ where: { id: params.id } });
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (!canActOn(session, invoice)) {
    return NextResponse.json({ error: 'Not authorized for this client' }, { status: 403 });
  }
  if (invoice.status === 'EXPORTED') {
    return NextResponse.json({ error: 'Invoice already exported' }, { status: 409 });
  }

  const body = await req.json().catch(() => ({}));
  const vendorId = String(body.vendorId ?? '').trim();
  const erpVendorCode = String(body.erpVendorCode ?? '').trim();

  let vendor: { id: string; gstin: string } | null = null;
  if (erpVendorCode) {
    // Picked from the ERP vendor master: take the ERP name and code, keyed on the GSTIN chosen
    const gstin = String(body.gstin ?? '').trim().toUpperCase();
    if (!gstin) return NextResponse.json({ error: 'gstin is required with erpVendorCode' }, { status: 400 });
    const erp = await prisma.erpVendor.findUnique({
      where: { clientId_vendorCode: { clientId: invoice.clientId, vendorCode: erpVendorCode } },
    });
    if (!erp) return NextResponse.json({ error: 'ERP vendor not found for this client' }, { status: 404 });
    const erpGstins = erp.gstins ? erp.gstins.split(',') : [];
    if (!erpGstins.includes(gstin)) {
      return NextResponse.json({ error: 'That GSTIN is not on this ERP vendor' }, { status: 400 });
    }
    // A local (PO-matching) vendor becomes standard once it is linked to an ERP vendor. Staff must confirm that switch.
    const existing = await prisma.vendor.findUnique({
      where: { clientId_gstin: { clientId: invoice.clientId, gstin } },
      select: { vendorType: true },
    });
    if (existing?.vendorType === 'LOCAL' && body.confirmSwitchFromLocal !== true) {
      return NextResponse.json(
        { error: 'This vendor is a local PO vendor. Confirm the switch to a standard ERP vendor to continue.', needsConfirm: true },
        { status: 409 },
      );
    }
    vendor = await prisma.vendor.upsert({
      where: { clientId_gstin: { clientId: invoice.clientId, gstin } },
      update: { name: erp.vendorName, vendorCode: erp.vendorCode, vendorType: 'STANDARD' },
      create: { clientId: invoice.clientId, gstin, name: erp.vendorName, vendorCode: erp.vendorCode, vendorType: 'STANDARD' },
    });
  } else {
    if (!vendorId) return NextResponse.json({ error: 'vendorId or erpVendorCode is required' }, { status: 400 });
    vendor = await prisma.vendor.findFirst({ where: { id: vendorId, clientId: invoice.clientId } });
    if (!vendor) return NextResponse.json({ error: 'Vendor not found for this client' }, { status: 404 });
  }

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { vendorId: vendor.id, vendorGstin: vendor.gstin },
    include: { vendor: true, lineItems: { orderBy: { id: 'asc' } } },
  });
  return NextResponse.json({ invoice: updated });
}
