import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { PLAN_INVOICE_LIMIT, normalizeTier } from '@/lib/razorpay';
import { isValidGstin } from '@/lib/gst-checks';
import { cleanBaseUrl, cleanHeader, encryptKey, hostAllowed, publicErp, readStored, Stored } from '@/lib/erp-config';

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
  if (typeof body.autoPushGrpo === 'boolean') data.autoPushGrpo = body.autoPushGrpo;
  if (typeof body.extractionNotes === 'string') data.extractionNotes = body.extractionNotes.trim().slice(0, 2000) || null;
  if (typeof body.extraScanners === 'number' && Number.isInteger(body.extraScanners) && body.extraScanners >= 0 && body.extraScanners <= 50) {
    data.extraScanners = body.extraScanners;
  }
  if (body.outputMode && ['EXCEL', 'ERP', 'BOTH'].includes(body.outputMode)) data.outputMode = body.outputMode;
  if (typeof body.erpType === 'string') data.erpType = body.erpType || null;

  // Subscription overrides — SUPER_ADMIN only, for manual account management (e.g. a
  // client who paid outside Razorpay, a comped account, or a support override).
  if (body.planTier && ['PACK_200', 'PACK_500', 'PACK_1000', 'PACK_2000', 'STANDARD', 'PREMIUM'].includes(body.planTier)) {
    const tier = normalizeTier(body.planTier);
    data.planTier = tier;
    // Changing the pack also sets its invoice allowance, unless the admin set one explicitly.
    if (body.invoiceLimit === undefined) data.invoiceLimit = PLAN_INVOICE_LIMIT[tier];
  }
  if (typeof body.gstin === 'string') {
    const g = body.gstin.trim().toUpperCase();
    if (g && !isValidGstin(g)) return NextResponse.json({ error: 'That GSTIN is not valid (15 characters, correct state code and check digit).' }, { status: 400 });
    data.gstin = g || null;
  }
  if (typeof body.topUpInvoices === 'number' && body.topUpInvoices >= 0) data.topUpInvoices = Math.floor(body.topUpInvoices);
  if (body.status && ['TRIAL', 'GRACE_PERIOD', 'PENDING_PAYMENT', 'ACTIVE', 'SUSPENDED'].includes(body.status)) data.status = body.status;
  if (typeof body.subscriptionOverride === 'boolean') data.subscriptionOverride = body.subscriptionOverride;
  if (body.invoiceLimit === null || typeof body.invoiceLimit === 'number') data.invoiceLimit = body.invoiceLimit;
  if (body.extendDays && typeof body.extendDays === 'number') {
    const current = await prisma.client.findUnique({ where: { id: params.id } });
    const base = current?.currentPeriodEnd && current.currentPeriodEnd > new Date() ? current.currentPeriodEnd : new Date();
    data.currentPeriodEnd = new Date(base.getTime() + body.extendDays * 24 * 60 * 60 * 1000);
  }

  // Extend the free trial (SUPER_ADMIN). Adds days to the trial end; a client already past the
  // trial keeps its status, so this is for clients still on TRIAL.
  if (body.extendTrialDays && typeof body.extendTrialDays === 'number' && body.extendTrialDays > 0 && body.extendTrialDays <= 90) {
    const current = await prisma.client.findUnique({ where: { id: params.id } });
    if (!current) return NextResponse.json({ error: 'Client not found' }, { status: 404 });
    if (current.status !== 'TRIAL') {
      return NextResponse.json({ error: 'Trial can only be extended for a client still on the trial.' }, { status: 409 });
    }
    const base = current.trialEndsAt && current.trialEndsAt > new Date() ? current.trialEndsAt : new Date();
    data.trialEndsAt = new Date(base.getTime() + body.extendTrialDays * 24 * 60 * 60 * 1000);
  }

  // ERP connection for this client. The key is encrypted before it is saved and is never returned.
  if (body.erpBaseUrl !== undefined || body.erpHeader !== undefined || body.erpKey !== undefined) {
    const current = await prisma.client.findUnique({ where: { id: params.id } });
    let next: Stored = { ...readStored(current?.erpConfig) };
    if (body.erpBaseUrl !== undefined) {
      const raw = String(body.erpBaseUrl || '').trim();
      if (!raw) {
        next = {};
      } else {
        const base = cleanBaseUrl(raw);
        if (!base) return NextResponse.json({ error: 'The ERP address must start with http:// or https:// and must not contain a login.' }, { status: 400 });
        if (!(await hostAllowed(new URL(base).hostname))) return NextResponse.json({ error: 'That ERP address is not public. Use the address your ERP team gives you.' }, { status: 400 });
        next.baseUrl = base;
      }
    }
    if (body.erpHeader !== undefined) {
      const h = cleanHeader(body.erpHeader);
      if (!h) return NextResponse.json({ error: 'The header name can use letters, digits and dashes only.' }, { status: 400 });
      next.header = h;
    }
    if (typeof body.erpKey === 'string' && body.erpKey.trim()) {
      try { next.keyEnc = encryptKey(body.erpKey.trim()); }
      catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
    }
    data.erpConfig = next;
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
  }

  const updated = await prisma.client.update({ where: { id: params.id }, data });
  const { erpConfig, ...rest } = updated;
  return NextResponse.json({ client: { ...rest, ...publicErp(erpConfig) } });
}
