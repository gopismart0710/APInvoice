import { suggestItem } from './item-suggest';
import { prisma } from './prisma';
import { PART_RULE_DESCRIPTION_PREFIX, PART_RULE_NO_SPACE, PART_RULE_DROP_WAREHOUSE, descriptionPartCandidates } from './partNo';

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
  lineItems: { vendorItemCode: string; description?: string }[],
  partNoRule?: string | null,
) {
  return Promise.all(
    lineItems.map(async (li) => {
      const code = (li.vendorItemCode || '').trim();
      const exact = code ? await prisma.itemMaster.findUnique({
        where: { clientId_matchAttribute: { clientId, matchAttribute: code } },
      }) : null;
      if (exact) {
        return {
          matched: true,
          internalCode: exact.internalCode,
          internalDesc: exact.internalDesc,
          matchStatus: 'EXACT',
          matchReason: null as string | null,
          matchOptions: null as unknown,
        };
      }
      // Vendor rule: the printed code has a line-wrap space inside it. Try it without spaces.
      // Only a code already in the item master counts, so no new item master entries are made.
      if (partNoRule === PART_RULE_NO_SPACE && code) {
        const compact = code.replace(/\s+/g, '');
        if (compact !== code) {
          const hit = await prisma.itemMaster.findUnique({
            where: { clientId_matchAttribute: { clientId, matchAttribute: compact } },
          });
          if (hit) {
            return {
              matched: true,
              internalCode: hit.internalCode,
              internalDesc: hit.internalDesc,
              matchStatus: 'RULE_MATCH',
              matchReason: `Spaces removed from printed code: ${compact}`,
              matchOptions: null as unknown,
            };
          }
        }
      }
      // Vendor rule: the first 3 characters are a warehouse prefix. Try the code without them.
      if (partNoRule === PART_RULE_DROP_WAREHOUSE && code) {
        const compact = code.replace(/\s+/g, '');
        const withoutPrefix = compact.slice(3);
        if (withoutPrefix.length >= 4 && withoutPrefix !== code) {
          const hit = await prisma.itemMaster.findUnique({
            where: { clientId_matchAttribute: { clientId, matchAttribute: withoutPrefix } },
          });
          if (hit) {
            return {
              matched: true,
              internalCode: hit.internalCode,
              internalDesc: hit.internalDesc,
              matchStatus: 'RULE_MATCH',
              matchReason: `Warehouse prefix ${compact.slice(0, 3)} removed: ${withoutPrefix}`,
              matchOptions: null as unknown,
            };
          }
        }
      }
      // Vendor rule: take the part number from the start of the description. Only a code that
      // is already in the item master counts, so this never creates new item master entries.
      if (partNoRule === PART_RULE_DESCRIPTION_PREFIX) {
        for (const cand of descriptionPartCandidates(li.description || '')) {
          const hit = await prisma.itemMaster.findUnique({
            where: { clientId_matchAttribute: { clientId, matchAttribute: cand } },
          });
          if (hit) {
            return {
              matched: true,
              internalCode: hit.internalCode,
              internalDesc: hit.internalDesc,
              matchStatus: 'RULE_MATCH',
              matchReason: `Part no. read from description: ${cand}`,
              matchOptions: null as unknown,
            };
          }
        }
      }
      // Partial code: ERP codes that start with the printed code (see item-suggest.ts).
      const candidates = code.length >= 6
        ? await prisma.itemMaster.findMany({
            where: { clientId, matchAttribute: { startsWith: code, mode: 'insensitive' } },
            take: 50,
          })
        : [];
      const sug = suggestItem(code, li.description || '', candidates);
      switch (sug.status) {
        case 'SUGGESTED':
          if (sug.confidence === 'HIGH') {
            // High confidence (code start matches and description agrees): accept without a click,
            // and save the mapping so the next invoice from this vendor matches exactly.
            await prisma.itemMaster.upsert({
              where: { clientId_matchAttribute: { clientId, matchAttribute: code } },
              create: { clientId, matchAttribute: code, internalCode: sug.internalCode, internalDesc: sug.internalDesc },
              update: {},
            });
            return {
              matched: true,
              internalCode: sug.internalCode,
              internalDesc: sug.internalDesc,
              matchStatus: 'AUTO_ACCEPTED',
              matchReason: `Auto-accepted: ${sug.reason}`,
              matchOptions: null as unknown,
            };
          }
          return {
            matched: false,
            internalCode: sug.internalCode,
            internalDesc: sug.internalDesc,
            matchStatus: 'SUGGESTED_LOW',
            matchReason: sug.reason,
            matchOptions: null as unknown,
          };
        case 'ALERT_DESCRIPTION_MISMATCH':
          return {
            matched: false,
            internalCode: sug.internalCode,
            internalDesc: sug.internalDesc,
            matchStatus: 'ALERT_DESCRIPTION_MISMATCH',
            matchReason: sug.reason,
            matchOptions: null as unknown,
          };
        case 'CHOOSE':
          return {
            matched: false,
            internalCode: null as string | null,
            internalDesc: null as string | null,
            matchStatus: 'CHOOSE',
            matchReason: sug.reason,
            matchOptions: sug.options as unknown,
          };
        default:
          return {
            matched: false,
            internalCode: null as string | null,
            internalDesc: null as string | null,
            matchStatus: 'UNMATCHED',
            matchReason: sug.status === 'UNMATCHED' ? sug.reason : null,
            matchOptions: null as unknown,
          };
      }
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
  const v = await prisma.vendor.upsert({
    where: { clientId_gstin: { clientId, gstin } },
    update: {},
    create: { clientId, gstin, name: name || 'Unknown vendor' },
  });
  // Take the ERP name and code when the GSTIN is on exactly one ERP vendor (see erp-vendors.ts)
  const { linkErpName } = await import('@/lib/erp-vendors');
  return linkErpName(clientId, v);
}

/** Q3: cross-check the buyer GSTIN found on the invoice against the client's own GSTIN. */
export function crossCheckBuyerGstin(extractedBuyerGstin: string, clientOwnGstin: string) {
  if (!extractedBuyerGstin || !clientOwnGstin) return null; // can't verify — insufficient data
  return extractedBuyerGstin.trim().toUpperCase() === clientOwnGstin.trim().toUpperCase();
}
