import { prisma } from './prisma';

/**
 * Exact-match only (Q6 — no fuzzy matching). Matches a vendor's printed item code/part no.
 * against the client's item master, keyed on whatever unique attribute they configured.
 * Unmatched lines are flagged (matched: false) for a manual-mapping queue rather than
 * blocking the whole invoice.
 */
export async function matchItemCode(
  clientId: string,
  vendorItemCode: string,
): Promise<{ matched: boolean; internalCode?: string; internalDesc?: string }> {
  if (!vendorItemCode) return { matched: false };

  const hit = await prisma.itemMaster.findUnique({
    where: { clientId_matchAttribute: { clientId, matchAttribute: vendorItemCode.trim() } },
  });

  if (!hit) return { matched: false };
  return { matched: true, internalCode: hit.internalCode, internalDesc: hit.internalDesc };
}

export async function matchLineItems(
  clientId: string,
  lineItems: { vendorItemCode: string }[],
) {
  return Promise.all(
    lineItems.map(async (li) => {
      const match = await matchItemCode(clientId, li.vendorItemCode);
      return { ...li, ...match };
    }),
  );
}

/**
 * Resolves (or creates a stub for) the vendor by GSTIN — the dedup key (Q12).
 * A brand-new vendor gets no layoutTemplate yet, so the extraction prompt runs
 * "cold" the first time (Q4); once someone confirms the extraction is correct,
 * layoutTemplate can be populated to speed up / stabilize future invoices from
 * this vendor.
 */
export async function resolveVendor(clientId: string, gstin: string, name: string) {
  if (!gstin) return null;
  return prisma.vendor.upsert({
    where: { clientId_gstin: { clientId, gstin } },
    update: {},
    create: { clientId, gstin, name: name || 'Unknown vendor' },
  });
}

/** Q3: cross-check the buyer GSTIN found on the invoice against the client's own GSTIN. */
export function crossCheckBuyerGstin(extractedBuyerGstin: string, clientOwnGstin: string) {
  if (!extractedBuyerGstin || !clientOwnGstin) return null; // can't verify — insufficient data
  return extractedBuyerGstin.trim().toUpperCase() === clientOwnGstin.trim().toUpperCase();
}
