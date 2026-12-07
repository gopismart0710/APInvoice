import { PROVIDER, UsageCollector, classifyPage } from './extraction';

const normalise = (n: string) => n.replace(/\s+/g, '').toUpperCase();

/**
 * Groups the pages of one uploaded PDF into separate invoices. Returns lists of page indexes
 * (0-based), in order, covering every page exactly once.
 *
 * A new group starts when a page shows a different invoice number from the current group and
 * is not marked as a continuation. A page with no visible number joins the current group, so
 * an unreadable page never creates a stray invoice.
 *
 * Falls back to one group (today's behaviour) unless the Anthropic provider is in use and every
 * page could be read.
 */
export async function groupPagesIntoInvoices(
  pageImages: { base64: string; mimeType: string }[],
  usage?: UsageCollector,
): Promise<number[][]> {
  const all = pageImages.map((_, i) => i);
  if (PROVIDER !== 'anthropic' || pageImages.length < 2) return [all];

  let results: { invoiceNumber: string; continuation: boolean }[];
  try {
    results = await Promise.all(pageImages.map((p) => classifyPage(p.base64, p.mimeType, usage)));
  } catch (e) {
    console.error('[split] could not classify pages, keeping one invoice', e);
    return [all];
  }

  const groups: number[][] = [];
  let curNum = '';
  results.forEach((r, i) => {
    const num = normalise(r.invoiceNumber);
    if (groups.length === 0) {
      groups.push([i]);
      curNum = num;
      return;
    }
    const current = groups[groups.length - 1];
    // The group so far has no number yet (its first page was unreadable): adopt this page's number.
    if (curNum === '' || r.continuation || num === '' || num === curNum) {
      current.push(i);
      if (curNum === '' && num !== '') curNum = num;
      return;
    }
    groups.push([i]);
    curNum = num;
  });
  return groups;
}
