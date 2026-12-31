import { resolveLineTaxes } from './line-tax';
import { checkInvoiceDiscount } from './fidelity';
import { isChargeLine } from './charge-line';
import { GoogleGenAI, Type } from '@google/genai';

// Separate Gemini key from Kanaku's — set GOOGLE_AI_API_KEY in TInvoice's own .env
const ai = new GoogleGenAI({ apiKey: process.env.GOOGLE_AI_API_KEY || '' });

export interface ExtractedLineItem {
  vendorItemCode: string;
  description: string;
  hsn: string;
  qty: string;
  rate: string;
  mrp: string;            // printed MRP, if this invoice shows one per line, else ""
  taxable: string;
  discount: string;      // line discount AMOUNT (Dis% + CD% both applied), "" if none
  discountPercent: string; // printed Dis% for this row, "" if none
  cdPercent: string;       // printed CD% (cash discount) for this row, "" if none
  gstRate: string;
  cgst: string;
  sgst: string;
  igst: string;
  total: string;
  isCharge?: boolean;      // the reader marked this row as a charge (LineType "CHARGE"): packing, freight, platform charges
}

export interface ExtractedPage {
  // Header fields are only trusted from page 1 in a multi-page invoice, but we ask every
  // page in case a vendor repeats the header on continuation pages — mergeInvoicePages()
  // reconciles this.
  invoiceNumber: string;
  invoiceDate: string;
  poNumber: string;
  vendorGstin: string;
  vendorName: string;
  buyerGstin: string;
  billToAddress: string;   // recipient's billing address, as printed
  shipToAddress: string;   // delivery address, as printed (often identical to bill-to)
  irn?: string;            // IRN (e-invoice reference number) printed on the invoice header, "" if none
  ewayBillNo?: string;     // e-way bill number printed on the invoice header, "" if none
  shipFromZip?: string;    // 6-digit pincode of the supplier's address (Supplier.Address), "" if none
  invoiceLevelDiscount: string;  // "" if discount is line-item wise instead
  printedSubTotal: string;       // Sub Total as printed, before tax and discount. "" if not printed
  amountInWords: string;          // amount in words as printed under the totals. "" if not printed
  printedTotalQty: string;       // total quantity printed for the item table ("Total Qty"). "" if not printed
  printedItemsTotal: string;     // total of the item amounts printed before GST ("Total Amount"). "" if not printed
  taxableAmount: string;
  cgst: string;
  sgst: string;
  igst: string;
  totalAmount: string;
  lineItems: ExtractedLineItem[];
  raw?: unknown;          // the reader's full reply for this page, saved with the invoice
  extraInvoices?: number; // invoices in the reply after the first (only the first is loaded)
}

export interface MergedInvoice extends Omit<ExtractedPage, 'lineItems'> {
  lineItems: (ExtractedLineItem & { pageNumber: number })[];
  pageCount: number;
  rawResponse?: unknown[]; // every page's full reply, in page order
  layout?: string;          // how line totals relate to invoice totals (see line-tax.ts)
  layoutWarnings?: string[];
}

// Reads an amount written in words (Indian style: lakh, crore) into a number. Returns null if any word is unknown.
const WORD_UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18,
  nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const wordsToWholeNumber = (text: string): number | null => {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  let total = 0;
  let current = 0;
  for (const w of words) {
    if (w in WORD_UNITS) current += WORD_UNITS[w];
    else if (w === 'hundred') current = (current || 1) * 100;
    else if (w === 'thousand') { total += (current || 1) * 1000; current = 0; }
    else if (w === 'lakh' || w === 'lakhs') { total += (current || 1) * 100000; current = 0; }
    else if (w === 'crore' || w === 'crores') { total += (current || 1) * 10000000; current = 0; }
    else return null;
  }
  return total + current;
};
export const amountInWordsToNumber = (text: string): number | null => {
  const cleaned = text.toLowerCase().replace(/[.,-]/g, ' ').replace(/\b(inr|rupees?|rs|only)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  const withPaise = cleaned.match(/^(.*?)\s*\band\b\s*(.*?)\s*\bpaise\b\s*$/);
  const rupees = withPaise ? withPaise[1] : cleaned;
  const paise = withPaise ? wordsToWholeNumber(withPaise[2]) : 0;
  const whole = wordsToWholeNumber(rupees);
  if (whole === null || paise === null) return null;
  return whole + paise / 100;
};

import { DEFAULT_VENDOR_RULES, findVendorRule, type VendorRuleSpec } from './vendor-rules';

export const EXTRACTION_PROMPT = (vendorHint?: string) => `You are an expert Indian AP (Accounts Payable) invoice parser reading ONE PAGE of a possibly multi-page invoice.

${vendorHint ? `Known vendor layout hints (use these to locate fields faster, but still verify against what's actually on the page):\n${vendorHint}\n` : ''}

Return ONLY a JSON object with these fields:

HEADER (leave "" if not present on THIS page — continuation pages often omit the header):
- invoiceNumber, invoiceDate (DD-MM-YYYY), poNumber
- vendorGstin (seller's GSTIN), vendorName
- buyerGstin (recipient's GSTIN — used to cross-check against our own company's GSTIN)
- billToAddress: the "Bill To" address block, as printed (may be labeled "Billed to", "Invoice to", "Customer Address", etc.)
- shipToAddress: the "Ship To"/"Delivered To" address block, as printed. Often identical to billToAddress — capture it separately anyway rather than assuming they match.
- irn: the IRN (Invoice Reference Number, a long 64-character code, usually printed near the QR code and labelled "IRN"), copied exactly. Leave "" if not printed.
- ewayBillNo: the e-way bill number (usually 12 digits, labelled "E-Way Bill No", "EWB No" or "E-Way Bill Number") printed on the invoice header, copied exactly. Leave "" if not printed. Take it from the invoice header only; the separate e-way bill page is described below.
- invoiceLevelDiscount: a discount amount that applies to the WHOLE invoice, if stated as a single line (e.g. "Trade Discount: 500"). A deduction printed in the totals block as "Discount Allowed", "Less: Discount" or "(-) Discount" counts too: give its amount as a positive number (e.g. "(-)10,283.12" gives "10283.12"). Leave "" if discount is only ever shown per line item instead.
- printedSubTotal: the Sub Total / Total before tax as printed on the invoice, copied exactly. Leave "" if not printed. Never calculate it.
- amountInWords: the amount in words printed under the totals (e.g. "INR Fifteen Thousand One and Eight paise Only"), copied exactly. Leave "" if not printed.
- taxableAmount, cgst, sgst, igst, totalAmount: invoice-level totals if printed on this page (often only on the last page), else "".
- printedTotalQty: the total quantity printed for the item table, e.g. "Total Qty : 127.0" gives "127.0". "" if not printed.
- printedItemsTotal: the total of the item amounts printed before GST, e.g. "Total Amount Rs/- 68415.44" gives "68415.44". "" if not printed.
- GST columns (CGST, SGST, IGST) are tax, never a discount. Do not put a GST amount in invoiceLevelDiscount.

LINE ITEMS (every row in the item table on THIS page):
- CHARGE ROWS: packing, forwarding, freight, courier or platform charges printed in the tax area or below the goods rows (often beside OUTPUT CGST/SGST, or under the sub-total, with an HSN such as 9967xx and an amount) are LINE ITEMS: description = the printed text, taxable = the printed amount, gstRate = the GST % shown. Qty and rate are 0 unless a quantity is printed for that row. Never put them into round off. Round off is only the small rounding figure.
- HSN-WISE TAX SUMMARY IS NOT LINE ITEMS: an HSN/SAC-wise tax analysis or tax summary table (columns such as HSN/SAC, Taxable Value, CGST, SGST, Total Tax) printed at the end of an invoice, or on its own page, is never goods. Do not output any of its rows as lineItems, even though each row has an HSN code and an amount. Use its Total row only for the invoice-level taxableAmount, cgst, sgst and igst.
- E-WAY BILL PAGES: some invoices have an e-way bill printed in the same PDF (a page titled "e-Way Bill" with an e-way bill number, "Generated Date", "Valid Upto", "Approx Distance" and its own goods list). That page is NOT part of the invoice. On such a page return lineItems as an empty array [] and leave all header and total fields "", so its goods are never read as invoice lines.
- lineItems: array of objects:
  - vendorItemCode: part no./SKU/item code exactly as printed (could be labeled "Part No", "Item Code", "SKU", "Cat No" — capture whatever is used)
  - description, hsn
  - qty, rate, taxable (plain numbers)
  - mrp: the printed MRP (Maximum Retail Price) column for this row, if the invoice has one (often labeled "MRP", "M.R.P.", "MRP/Unit"). Leave "" if this invoice has no MRP column.
  - discountPercent: the printed Dis% (discount percentage) for this row, as a plain number (e.g. 39). Leave "" if no Dis% column.
  - cdPercent: the printed CD% (cash discount percentage) for this row, as a plain number (e.g. 2). Leave "" if no CD% column.
  - discount: the discount AMOUNT for this row if printed as an amount. Leave "" if only percentages are shown.
  - taxable: the row's taxable value AFTER Dis% and CD% are applied. If the invoice prints it, copy it exactly. Never leave it blank or 0 when qty and rate are present.
  - gstRate, cgst, sgst, igst: ONLY fill these in if THIS invoice actually PRINTS a GST breakdown against each individual line/row (a per-row "GST%", "CGST", "SGST" or "IGST" column in the item table itself). Many Indian invoices only show GST once, as a summary block or HSN-wise table elsewhere on the invoice (page totals, "CGST @9%: ...", an HSN-wise tax summary) — that is an INVOICE-LEVEL total, not a per-line figure. In that case, do NOT calculate, split, or back-infer a per-line GST amount from it — leave gstRate, cgst, sgst, igst as "0" for every line on this page, consistently. Never invent a per-line split that the invoice itself does not print — the invoice-level cgst/sgst/igst/taxableAmount fields (below) are what carry the authoritative GST figures in that case.
  - total: the row's own printed total column (e.g. "Total Rs.P", "Amount") exactly as printed — do not add GST to it unless the invoice's own printed line total already includes GST.

Use "" for any text field not found, "0" for any numeric field not found. Extract EVERY row in the table, even if there are 50+ rows — do not summarize or truncate.`;

// Forcing structured output via responseSchema (rather than just asking nicely in the
// prompt) is what actually guarantees field names and types stay stable across model
// versions/upgrades — this is what broke silently when we moved to gemini-3.6-flash:
// the model returned valid JSON, just with different header handling than the prompt
// alone produced. Every field is typed STRING here so numbers can never sneak back in.
const LINE_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    vendorItemCode: { type: Type.STRING },
    description: { type: Type.STRING },
    hsn: { type: Type.STRING },
    qty: { type: Type.STRING },
    rate: { type: Type.STRING },
    mrp: { type: Type.STRING },
    taxable: { type: Type.STRING },
    discount: { type: Type.STRING },
    discountPercent: { type: Type.STRING },
    cdPercent: { type: Type.STRING },
    gstRate: { type: Type.STRING },
    cgst: { type: Type.STRING },
    sgst: { type: Type.STRING },
    igst: { type: Type.STRING },
    total: { type: Type.STRING },
  },
  required: ['vendorItemCode', 'description', 'qty', 'rate', 'taxable', 'total'],
};

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    invoiceNumber: { type: Type.STRING },
    invoiceDate: { type: Type.STRING },
    poNumber: { type: Type.STRING },
    vendorGstin: { type: Type.STRING },
    vendorName: { type: Type.STRING },
    buyerGstin: { type: Type.STRING },
    billToAddress: { type: Type.STRING },
    shipToAddress: { type: Type.STRING },
    irn: { type: Type.STRING },
    ewayBillNo: { type: Type.STRING },
    invoiceLevelDiscount: { type: Type.STRING },
    printedSubTotal: { type: Type.STRING },
    amountInWords: { type: Type.STRING },
    printedTotalQty: { type: Type.STRING },
    printedItemsTotal: { type: Type.STRING },
    taxableAmount: { type: Type.STRING },
    cgst: { type: Type.STRING },
    sgst: { type: Type.STRING },
    igst: { type: Type.STRING },
    totalAmount: { type: Type.STRING },
    lineItems: { type: Type.ARRAY, items: LINE_ITEM_SCHEMA },
  },
  required: ['invoiceNumber', 'lineItems'],
};

// gemini-2.0-flash was retired by Google (404 as of Sep 2026) — gemini-3.6-flash is
// their stated replacement, so we no longer have a choice of model here. The 503s we
// saw on this model earlier were most likely a capacity-tier issue tied to this GCP
// project not having billing enabled yet (new/unbilled API keys get a much smaller
// capacity allocation) — confirm billing is ON for this project's Google Cloud console.
// The retry-with-backoff below absorbs any transient 503s that still occur.
// Model and "thinking" level are server settings so cost/accuracy can be tuned without a
// code change (set GEMINI_MODEL / GEMINI_THINKING_LEVEL in env/tinvoice.env). Unset =
// exactly the previous behaviour (gemini-3.6-flash, Google's default thinking level).
export const MODEL = (process.env.GEMINI_MODEL || '').trim() || 'gemini-3.6-flash';
const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'];
export const THINKING_LEVEL = THINKING_LEVELS.includes((process.env.GEMINI_THINKING_LEVEL || '').trim().toLowerCase())
  ? (process.env.GEMINI_THINKING_LEVEL as string).trim().toLowerCase()
  : '';
const MAX_RETRIES = 5;

// Optional second provider. Set EXTRACTION_PROVIDER=anthropic (and ANTHROPIC_API_KEY) to read
// pages with Claude instead of Gemini. Unset = Gemini, exactly as before.
export const PROVIDER = (process.env.EXTRACTION_PROVIDER || 'gemini').trim().toLowerCase();
const ANTHROPIC_MODEL = (process.env.ANTHROPIC_MODEL || '').trim() || 'claude-haiku-5-5';
// The model name to record in the usage log for invoice extraction.
export const USED_MODEL = PROVIDER === 'anthropic' ? ANTHROPIC_MODEL : MODEL;

export async function callAnthropic(base64Data: string, mimeType: string, prompt: string): Promise<{ text: string; usage?: { input_tokens?: number; output_tokens?: number }; stopReason?: string }> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY || '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 16000,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mimeType, data: base64Data } },
          { type: 'text', text: prompt + ' Return ONLY the JSON object. No commentary and no markdown code fences.' },
        ],
      }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${(await res.text()).slice(0, 500)}`);
  const json = await res.json();
  const text = (json.content ?? [])
    .filter((b: { type: string }) => b.type === 'text')
    .map((b: { text: string }) => b.text)
    .join('');
  return { text, usage: json.usage, stopReason: json.stop_reason };
}

function isRetryable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
    || msg.includes('529') || msg.includes('overloaded');
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Gemini sometimes returns numeric fields (qty, rate, cgst, etc.) as native JSON
 * numbers instead of strings, even though our prompt asks for them as-is. Our Prisma
 * schema stores every extracted value as String? (so we never lose original formatting
 * like "1,234.50"), so every field MUST be coerced to a string here, regardless of what
 * type Gemini hands back — this is what failed before and broke the DB write.
 */
function str(v: unknown, fallback = ''): string {
  if (v === null || v === undefined) return fallback;
  return String(v);
}

/**
 * Gemini's flash models occasionally return 503 UNAVAILABLE under load — this is a
 * transient capacity issue on Google's side, not an error in our request. Retrying
 * with backoff resolves it in practice almost every time within 1-2 attempts, so a
 * retailer's staff never sees a raw 503 for what is, from their side, a normal upload.
 */
async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryable(err) || attempt === MAX_RETRIES - 1) throw err;
      await sleep(1500 * 2 ** attempt); // 1.5s, 3s, 6s, 12s, 24s
    }
  }
  throw lastErr;
}

/** Running token totals for one invoice extraction, filled in as each page is read. */
export interface UsageCollector {
  /** Which engine read each page: 'Claude' or 'Gemini'. */
  engines: string[];
  calls: number;
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
}
export const newUsageCollector = (): UsageCollector => ({ engines: [], calls: 0, promptTokens: 0, outputTokens: 0, thinkingTokens: 0, totalTokens: 0 });

interface RawUsage { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; totalTokenCount?: number }

function recordUsage(c: UsageCollector | undefined, u: RawUsage | undefined) {
  if (!c) return;
  c.calls += 1;
  if (!u) return;
  const prompt = u.promptTokenCount ?? 0;
  const output = u.candidatesTokenCount ?? 0;
  const total = u.totalTokenCount ?? prompt + output;
  // Thinking tokens are billed like output; if Google doesn't report them separately,
  // whatever the total has beyond prompt + output is thinking.
  const thinking = u.thoughtsTokenCount ?? Math.max(0, total - prompt - output);
  c.promptTokens += prompt;
  c.outputTokens += output;
  c.thinkingTokens += thinking;
  c.totalTokens += total;
}

/**
 * Direct REST call — used only when GEMINI_THINKING_LEVEL is set, because the pinned
 * Google SDK version predates the thinking-level setting.
 */
async function callGeminiRest(parts: unknown[], withSchema = true): Promise<{ text: string; usage?: RawUsage }> {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GOOGLE_AI_API_KEY || '' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseMimeType: 'application/json',
        ...(withSchema ? { responseSchema: RESPONSE_SCHEMA } : {}),
        thinkingConfig: { thinkingLevel: THINKING_LEVEL },
      },
    }),
  });
  if (!res.ok) throw new Error(`Gemini REST ${res.status}: ${(await res.text()).slice(0, 500)}`);
  const json = await res.json();
  const candParts: { text?: string; thought?: boolean }[] = json?.candidates?.[0]?.content?.parts ?? [];
  const text = candParts.filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  return { text, usage: json?.usageMetadata };
}

export async function extractPage(
  base64Data: string,
  mimeType: string,
  vendorHint?: string,
  usage?: UsageCollector,
  forceGemini = false,
  customPrompt?: string,
): Promise<ExtractedPage> {
  // A page sent as text/plain is the PDF's own text layer (the picture of that page was blank).
  // Its base64 data holds the text. Only Gemini reads text pages.
  const isTextPage = mimeType === 'text/plain';
  // The client's own prompt when it has saved one; otherwise the built-in prompt, unchanged.
  const promptText = customPrompt ? buildCustomPrompt(customPrompt, vendorHint) : EXTRACTION_PROMPT(vendorHint);
  const withSchema = !customPrompt;
  const parts = isTextPage
    ? [{ text: promptText + '\n\nTHE TEXT BELOW IS THIS PAGE\'S OWN TEXT LAYER from the PDF (the page picture was blank). Letters spaced apart (e.g. "D H AN AM") are ordinary words. Read the invoice from it.\n\n' + Buffer.from(base64Data, 'base64').toString('utf8') }]
    : [
        { inlineData: { mimeType, data: base64Data } },
        { text: promptText },
      ];

  let raw = '';
  let done = false;
  let engine = '';
  if (PROVIDER === 'anthropic' && !forceGemini && !isTextPage) {
    // If Claude fails (outage, key, timeout) after its retries, the page falls back to Gemini below.
    // A reply that is not valid JSON gets one more Claude try, with a stricter instruction, before Gemini.
    const retryPrompt = promptText + ' Your previous reply was not valid JSON. Return the same invoice again as compact, valid JSON only: no line breaks inside strings, no trailing commas, no text outside the object.';
    for (let attempt = 1; attempt <= 2 && !done; attempt++) {
      let lastStop = '';
      try {
        const r = await withRetry(() => callAnthropic(base64Data, mimeType, attempt === 1 ? promptText : retryPrompt));
        lastStop = r.stopReason ?? '';
        if (usage) {
          const inTok = r.usage?.input_tokens ?? 0;
          const outTok = r.usage?.output_tokens ?? 0;
          usage.calls += 1;
          usage.promptTokens += inTok;
          usage.outputTokens += outTok;
          usage.totalTokens += inTok + outTok;
        }
        const candidate = r.text.match(/\{[\s\S]*\}/);
        JSON.parse(candidate ? candidate[0] : r.text);
        raw = r.text;
        done = true;
        engine = 'Claude';
      } catch (err) {
        if (!(err instanceof SyntaxError)) {
          // Outage, key or timeout: no point retrying Claude, go to Gemini.
          console.error('[extract] Claude read failed, using Gemini for this page:', err instanceof Error ? err.message : err);
          break;
        }
        console.error(`[extract] Claude reply not valid JSON (attempt ${attempt}, stop_reason ${lastStop || 'unknown'}): ${err.message}`);
      }
    }
    if (!done) console.error('[extract] Claude gave no valid JSON after retry, using Gemini for this page');
  }
  if (!done && THINKING_LEVEL) {
    try {
      const r = await withRetry(() => callGeminiRest(parts, withSchema));
      raw = r.text;
      recordUsage(usage, r.usage);
      done = true;
    } catch (err) {
      // A 400 means Google rejected the thinking setting (e.g. a model that doesn't
      // support that level) — fall back to the standard call rather than failing uploads.
      if (!(err instanceof Error && err.message.startsWith('Gemini REST 400'))) throw err;
      console.error('[extract] thinking level rejected, falling back to default:', err.message);
    }
  }
  if (!done) {
    const response = await withRetry(() => ai.models.generateContent({
      model: MODEL,
      contents: [{ role: 'user', parts }],
      config: { responseMimeType: 'application/json', ...(withSchema ? { responseSchema: RESPONSE_SCHEMA } : {}) },
    }));
    raw = response.text ?? '';
    recordUsage(usage, (response as unknown as { usageMetadata?: RawUsage }).usageMetadata);
  }

  if (usage) usage.engines.push(engine || 'Gemini');
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('No JSON in model response for page');

  const parsed = JSON.parse(jsonMatch[0]);
  if (customPrompt) return { ...adaptCustomResponse(parsed), raw: parsed };
  return {
    invoiceNumber: str(parsed.invoiceNumber),
    invoiceDate: str(parsed.invoiceDate),
    poNumber: str(parsed.poNumber),
    vendorGstin: str(parsed.vendorGstin),
    vendorName: str(parsed.vendorName),
    buyerGstin: str(parsed.buyerGstin),
    billToAddress: str(parsed.billToAddress),
    shipToAddress: str(parsed.shipToAddress),
    irn: str(parsed.irn),
    ewayBillNo: str(parsed.ewayBillNo),
    invoiceLevelDiscount: str(parsed.invoiceLevelDiscount),
    printedSubTotal: str(parsed.printedSubTotal),
    amountInWords: str(parsed.amountInWords),
    printedTotalQty: str(parsed.printedTotalQty),
    printedItemsTotal: str(parsed.printedItemsTotal),
    taxableAmount: str(parsed.taxableAmount),
    cgst: str(parsed.cgst),
    sgst: str(parsed.sgst),
    igst: str(parsed.igst),
    totalAmount: str(parsed.totalAmount),
    lineItems: (parsed.lineItems ?? []).map((li: Record<string, unknown>) => ({
      vendorItemCode: str(li.vendorItemCode),
      description: str(li.description),
      hsn: str(li.hsn),
      qty: str(li.qty),
      rate: str(li.rate),
      mrp: str(li.mrp),
      // Raw model figures. Taxable and discount are resolved once the whole invoice is merged
      // (see line-tax.ts), using the invoice's own printed totals.
      taxable: str(li.taxable),
      discount: str(li.discount),
      discountPercent: str(li.discountPercent),
      cdPercent: str(li.cdPercent),
      gstRate: str(li.gstRate),
      cgst: str(li.cgst, '0'),
      sgst: str(li.sgst, '0'),
      igst: str(li.igst, '0'),
      total: str(li.total),
    })),
    raw: parsed,
  };
}

const isoToDmy = (d: string): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : d.trim();
};

const asObj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {});

/** Fills the client's prompt: {{VENDOR_HINTS}} is replaced; without it the hints are added at the end. */
export function buildCustomPrompt(template: string, vendorHint?: string): string {
  const hints = (vendorHint ?? '').trim();
  if (template.includes('{{VENDOR_HINTS}}')) return template.split('{{VENDOR_HINTS}}').join(hints);
  return hints ? `${template}\n\n${hints}` : template;
}

/** The pincode at the end of an address: the last 6-digit number in it ("... COIMBATORE-641016" gives 641016). */
function pincodeOf(address: string): string {
  const found = address.match(/\b\d{6}\b/g);
  return found ? found[found.length - 1] : '';
}

/**
 * Maps the reply of a client prompt (nested per invoice: Supplier, Buyer, Totals, Lines) to the flat page
 * shape used by the rest of the pipeline. Only the first invoice in the reply is mapped; the count of the
 * others is kept in extraInvoices, and the whole reply is saved with the invoice.
 */
export function adaptCustomResponse(parsed: unknown): ExtractedPage {
  const root = asObj(parsed);
  const invs: Record<string, any>[] = Array.isArray(root.Invoices) ? root.Invoices.map(asObj) : [root];
  const inv = invs[0] ?? {};
  const sup = asObj(inv.Supplier);
  const buy = asObj(inv.Buyer);
  const ship = asObj(inv.ShipTo);
  const tot = asObj(inv.Totals);
  const lines: Record<string, any>[] = Array.isArray(inv.Lines) ? inv.Lines.map(asObj) : [];
  return {
    invoiceNumber: str(inv.InvoiceNo),
    invoiceDate: isoToDmy(str(inv.InvoiceDate)),
    poNumber: str(inv.BuyerOrderNo),
    vendorGstin: str(sup.GSTIN),
    vendorName: str(sup.Name),
    buyerGstin: str(buy.GSTIN),
    billToAddress: str(buy.Address),
    shipToAddress: str(ship.Address),
    shipFromZip: pincodeOf(str(sup.Address)),
    invoiceLevelDiscount: str(tot.DocDiscountAmount),
    printedSubTotal: '',
    amountInWords: str(tot.AmountInWords),
    printedTotalQty: str(tot.TotalQty),
    printedItemsTotal: str(tot.GrossAmount),
    taxableAmount: str(tot.TaxableValue),
    cgst: str(tot.CGST),
    sgst: str(tot.SGST),
    igst: str(tot.IGST),
    totalAmount: str(tot.GrandTotal),
    extraInvoices: Math.max(0, invs.length - 1),
    lineItems: lines.map((li) => ({
      vendorItemCode: str(li.PartNo),
      description: str(li.Description),
      hsn: str(li.HSN),
      qty: str(li.Qty),
      rate: str(li.Rate),
      mrp: str(li.MRP),
      taxable: str(li.TaxableAmount),
      discount: str(li.DiscountAmount),
      discountPercent: str(li.DiscountPercent),
      cdPercent: '',
      gstRate: str(li.GSTRate),
      cgst: str(li.CGSTAmount, '0'),
      sgst: str(li.SGSTAmount, '0'),
      igst: str(li.IGSTAmount, '0'),
      total: str(li.LineTotal),
      isCharge: str(li.LineType).trim().toUpperCase() === 'CHARGE',
    })),
  };
}

/**
 * Extracts every page of a multi-page invoice (each page pre-rendered to a base64 image
 * upstream — see pdfToPageImages()) and merges them into one invoice record.
 * Header fields: first non-empty value found wins (page 1 usually has it; totals often
 * only appear on the last page). Line items from every page are concatenated in order.
 */
export async function extractMultiPageInvoice(
  pageImages: { base64: string; mimeType: string }[],
  vendorHint?: string,
  usage?: UsageCollector,
  forceGemini = false,
  customPrompt?: string,
  rules: VendorRuleSpec[] = DEFAULT_VENDOR_RULES,
  onProgress?: (done: number, total: number) => void,
): Promise<MergedInvoice> {
  // onProgress reports each page as it finishes, so the screen can show "Reading page 3 of 6".
  let finished = 0;
  const pages = await Promise.all(
    pageImages.map((p) =>
      extractPage(p.base64, p.mimeType, vendorHint, usage, forceGemini, customPrompt).then((r) => {
        finished += 1;
        if (onProgress) onProgress(finished, pageImages.length);
        return r;
      }),
    ),
  );

  const firstNonEmpty = (key: keyof ExtractedPage): string => {
    for (const p of pages) {
      const v = p[key];
      if (typeof v === 'string' && v.trim()) return v;
    }
    return '';
  };
  // Totals/discount are most reliable from the LAST page (summary usually printed there)
  const lastNonEmpty = (key: keyof ExtractedPage): string => {
    for (let i = pages.length - 1; i >= 0; i--) {
      const v = pages[i][key];
      if (typeof v === 'string' && v.trim()) return v;
    }
    return '';
  };

  // Drop rows that are not goods lines. Typically the HSN-wise tax analysis printed at the end of an
  // invoice: it has an HSN code and tax amounts, but no item code, description or quantity.
  // A real goods line always has at least one of these, so it is kept.
  const num = (v: unknown) => Number(String(v ?? '').replace(/,/g, '')) || 0;
  // Also drops the "Round Off" row that some invoices print in the item table. Its amount is already
  // part of the invoice total, so it is not a goods line.
  // HSN-wise tax summary rows: no quantity or rate, a bare HSN code as the HSN and/or as the item code or description.
  const isHsnTaxRow = (li: ExtractedLineItem) => {
    const hsn = String(li.hsn ?? '').replace(/\s/g, '');
    const code = String(li.vendorItemCode ?? '').trim();
    const desc = String(li.description ?? '').trim();
    const bareCode = (v: string) => /^\d{4,8}$/.test(v);
    return num(li.qty) === 0 && num(li.rate) === 0 && bareCode(hsn) &&
      (!code || code === hsn || bareCode(code)) &&
      (!desc || desc === hsn || desc === code || bareCode(desc));
  };
  // A row the model could not read: a quantity but no item code, rate or amount, and a made-up description
  // ("description not printed"). It is dropped rather than shown as a goods line.
  const isUnreadablePlaceholderRow = (li: ExtractedLineItem) =>
    num(li.qty) > 0 && !String(li.vendorItemCode ?? '').trim() && num(li.rate) === 0 && num(li.total) === 0 &&
    /description not printed|as per invoice/i.test(String(li.description ?? ''));
  const isSummaryRow = (li: ExtractedLineItem) =>
    isHsnTaxRow(li) ||
    isUnreadablePlaceholderRow(li) ||
    (!String(li.vendorItemCode ?? '').trim() &&
      !String(li.description ?? '').trim() &&
      num(li.qty) === 0) ||
    (/^round[\s-]*off\b/i.test(String(li.description ?? '').trim()) && num(li.qty) === 0);
  // Some PDFs print the same invoice twice, e.g. an "Original" page and a "Duplicate" page. A page
  // whose line list is an exact copy of an earlier page's list is that extra copy, so its lines
  // are skipped. Real pages with different goods never match this.
  const lineSignature = (lines: ExtractedLineItem[]) =>
    lines
      .filter((li) => !isSummaryRow(li))
      .map((li) => [li.vendorItemCode, li.description, li.qty, li.rate, li.total].map((v) => String(v ?? '').trim()).join('|'))
      .join('\n');
  const seenSignatures = new Set<string>();
  const pageLines = pages.flatMap((p, idx) => {
    const sig = lineSignature(p.lineItems);
    if (sig && seenSignatures.has(sig)) return [];
    if (sig) seenSignatures.add(sig);
    return p.lineItems
      .filter((li) => !isSummaryRow(li))
      .map((li) => ({ ...li, pageNumber: idx + 1 }));
  });

  // Some copies are not word-for-word identical (the model reads them slightly differently). Use the
  // invoice's printed totals instead: a repeated line is dropped only if keeping it would push the
  // quantity or the item amount past what is printed. Lines that still fit are always kept.
  const printedQty = num(lastNonEmpty('printedTotalQty'));
  const printedItems = num(lastNonEmpty('printedItemsTotal'));
  const kept: (typeof pageLines)[number][] = [];
  let keptQty = 0;
  let keptAmount = 0;
  let repeatsRemoved = 0;
  for (const li of pageLines) {
    const lq = num(li.qty);
    const la = num(li.total);
    const repeat = kept.some(
      (k) => k.vendorItemCode.trim() === li.vendorItemCode.trim() && num(k.qty) === lq && num(k.total) === la,
    );
    const exceeds =
      (printedQty > 0 && keptQty + lq > printedQty + 0.001) ||
      (printedItems > 0 && keptAmount + la > printedItems + 1);
    if (repeat && exceeds) {
      repeatsRemoved++;
      continue;
    }
    kept.push(li);
    keptQty += lq;
    keptAmount += la;
  }
  // GRG prints each line's B.D/C % and A.D/C % discount inside its Taxable Value already. Use the printed
  // taxable as the line total and drop the percentages, so the discount is not taken off a second time.
  // The vendor rule for this seller (by the GSTIN on the invoice). Replaces the hardcoded GRG checks.
  const vendorRule = findVendorRule(rules, lastNonEmpty('vendorGstin'));
  const isGrgLines = !!vendorRule?.linesFromPrintedTaxable;
  const rawLineItems = isGrgLines
    ? kept.map((li) => ({ ...li, total: li.taxable, discount: '', discountPercent: '', cdPercent: '' }))
    : kept;

  // Taxable amount: use the printed item total only when the kept lines add up to it. If the printed
  // figure includes GST, the lines will not add up to it and the model's taxable figure is kept.
  // The printed item total is before any whole-invoice discount, so that discount is taken off it.
  const printedItemsUsable = printedItems > 0 && Math.abs(keptAmount - printedItems) <= 1;
  // GRG Global Ventures prints no invoice-level discount (its per-line discounts are already in the taxable
  // value). For that GSTIN any discount the model returns is ignored, so the taxable total is not reduced.
  // Seller GSTINs whose invoices print no invoice-level discount: GRG Global Ventures, Force Motors.
  const isGrgInvoice = !!vendorRule?.noHeaderDiscount;
  const headerDiscount = isGrgInvoice ? '' : lastNonEmpty('invoiceLevelDiscount');
  const invoiceDiscount = num(headerDiscount);
  // Lines that carry their own discount (total is gross, taxable is net): when the gross less the line
  // discounts equals the taxable on each line, the header taxable is the sum of the line taxables.
  // Without this the line discount was never taken off, and round-off absorbed it.
  const lineDiscountTotal = kept.reduce((sum, li) => sum + num(li.discount), 0);
  const lineTaxableSum = kept.reduce((sum, li) => sum + num(li.taxable), 0);
  const lineNetUsable =
    kept.length > 0 &&
    lineDiscountTotal > 0 &&
    kept.every((li) => li.taxable.trim() !== '') &&
    Math.abs(keptAmount - lineDiscountTotal - lineTaxableSum) <= 1;
  const headerTaxable = lineNetUsable
    ? (lineTaxableSum - invoiceDiscount).toFixed(2)
    : printedItemsUsable
      ? (printedItems - invoiceDiscount).toFixed(2)
      : lastNonEmpty('taxableAmount');
  // Round-off = total - taxable - GST. Anything over Rs 1 is flagged for review.
  const headerTax = ['cgst', 'sgst', 'igst'].reduce((sum, k) => sum + num(lastNonEmpty(k as keyof ExtractedPage)), 0);
  const roundOff = num(lastNonEmpty('totalAmount')) - num(headerTaxable) - headerTax;
  const roundOffWarnings =
    num(lastNonEmpty('totalAmount')) > 0 && num(headerTaxable) > 0 && Math.abs(roundOff) > 1
      ? [`Round-off works out to ${roundOff.toFixed(2)} (should be within Rs 1). Check the taxable amount and the line items.`]
      : [];

  // Work out taxable and discount per line from the invoice's own printed totals.
  const resolved = resolveLineTaxes(
    {
      taxableAmount: headerTaxable,
      cgst: lastNonEmpty('cgst'),
      sgst: lastNonEmpty('sgst'),
      igst: lastNonEmpty('igst'),
      totalAmount: lastNonEmpty('totalAmount'),
    },
    rawLineItems,
  );
  // A charge row (packing, freight, platform charges) often prints no tax or total of its own. When its
  // taxable and GST rate are printed, its tax is taxable x rate, split as the invoice's tax is split
  // (IGST, or CGST and SGST), so the line total is complete and the printed invoice tax still adds up.
  const headerCgst = num(lastNonEmpty('cgst'));
  const headerIgst = num(lastNonEmpty('igst'));
  const fillChargeTax = <T extends (typeof rawLineItems)[number]>(li: T): T => {
    if (!isChargeLine(li)) return li;
    const taxable = num(li.taxable);
    const rate = num(li.gstRate);
    const hasTax = num(li.cgst) + num(li.sgst) + num(li.igst) > 0;
    if (taxable <= 0 || rate <= 0 || hasTax || li.total.trim() !== '') return li;
    if (headerIgst > 0 && headerCgst === 0) {
      const igst = (Math.round((taxable * rate) / 100 * 100) / 100).toFixed(2);
      return { ...li, cgst: '0.00', sgst: '0.00', igst, total: (taxable + Number(igst)).toFixed(2) };
    }
    const half = (Math.round((taxable * rate) / 200 * 100) / 100).toFixed(2);
    return { ...li, cgst: half, sgst: half, igst: '0.00', total: (taxable + 2 * Number(half)).toFixed(2) };
  };
  const lineItems = rawLineItems.map((li, i) => {
    const r = resolved.lines[i];
    return fillChargeTax({
      ...li,
      taxable: r ? r.taxable.toFixed(2) : li.taxable,
      discount: r && r.discount !== null && r.discount > 0 ? r.discount.toFixed(2) : '',
    });
  });
  const layoutNote = resolved.layout;
  // Data-fidelity checkpoint: the invoice discount must be proven by the printed figures.
  const fid = checkInvoiceDiscount({
    discount: headerDiscount,
    printedSubTotal: lastNonEmpty('printedSubTotal'),
    taxable: headerTaxable,
  });

  const lineSumNow = lineItems.reduce((sum, li) => sum + num(li.taxable), 0);
  const discountExplainsGap = invoiceDiscount > 0 && Math.abs(lineSumNow - (num(headerTaxable) + invoiceDiscount)) <= 1;
  // --- Read-only checks: warnings only, no extracted value is changed here ---
  const checkWarnings: string[] = [];
  const extraInvoiceCount = pages.reduce((n, p) => n + (p.extraInvoices ?? 0), 0);
  if (extraInvoiceCount > 0) {
    checkWarnings.push(`The reader found ${extraInvoiceCount} more invoice(s) in this document; only the first was loaded. The full reply is saved with the invoice.`);
  }
  const grandTotal = num(lastNonEmpty('totalAmount'));
  // V1: qty x rate less the printed discounts should equal the printed taxable value. Skipped for GRG, whose
  // discount columns are dropped because its taxable column is already after discount.
  if (!isGrgLines) {
    const v1Lines: number[] = [];
    rawLineItems.forEach((li, i) => {
      const qty = num(li.qty);
      const rate = num(li.rate);
      const taxable = num(li.taxable);
      if (qty <= 0 || rate <= 0 || taxable <= 0) return;
      const expected = qty * rate * (1 - num(li.discountPercent) / 100) * (1 - num(li.cdPercent) / 100);
      if (Math.abs(expected - taxable) > 1) v1Lines.push(i + 1);
    });
    if (v1Lines.length > 0) {
      checkWarnings.push(
        `V1: ${v1Lines.length} line(s) do not match quantity × rate less discount (line ${v1Lines.slice(0, 5).join(', ')}${v1Lines.length > 5 ? ' and more' : ''}). Check the quantities, rates and taxable values.`,
      );
    }
  }
  // V3: the GST on the invoice should be a standard rate on the taxable value, with CGST equal to SGST.
  const taxableNumber = num(headerTaxable);
  const cgstNumber = num(lastNonEmpty('cgst'));
  const sgstNumber = num(lastNonEmpty('sgst'));
  const taxNumber = cgstNumber + sgstNumber + num(lastNonEmpty('igst'));
  if (taxableNumber > 0 && taxNumber > 0) {
    const gstPercent = (taxNumber / taxableNumber) * 100;
    const standardRates = [0, 0.1, 0.25, 1.5, 3, 5, 12, 18, 28];
    if (!standardRates.some((r) => Math.abs(gstPercent - r) <= 0.3)) {
      checkWarnings.push(`V3: the GST works out to ${gstPercent.toFixed(2)}% of the taxable value, which is not a standard rate. Check the tax amounts.`);
    }
    if (cgstNumber > 0 && sgstNumber > 0 && Math.abs(cgstNumber - sgstNumber) > 1) {
      checkWarnings.push(`V3: CGST ${cgstNumber.toFixed(2)} and SGST ${sgstNumber.toFixed(2)} differ.`);
    }
  }
  // V6: the grand total should agree with the amount written in words, when both are read.
  const wordsValue = amountInWordsToNumber(lastNonEmpty('amountInWords'));
  if (wordsValue !== null && grandTotal > 0 && Math.abs(wordsValue - grandTotal) > 1) {
    checkWarnings.push(`V6: the amount in words reads ${wordsValue.toFixed(2)} but the total is ${grandTotal.toFixed(2)}.`);
  }
  // INFERRED: line taxable values we worked out from the printed totals (not read straight from the table).
  const inferredLines = lineItems.filter((li, i) => Math.abs(num(li.taxable) - num(rawLineItems[i]?.taxable)) > 1).length;
  if (inferredLines > 0) {
    checkWarnings.push(
      `INFERRED: ${inferredLines} line taxable value(s) were worked out from the printed totals (${resolved.layout} layout), not read directly. Check them against the scan.`,
    );
  }

  return {
    invoiceNumber: firstNonEmpty('invoiceNumber'),
    invoiceDate: firstNonEmpty('invoiceDate'),
    poNumber: firstNonEmpty('poNumber'),
    vendorGstin: firstNonEmpty('vendorGstin'),
    vendorName: firstNonEmpty('vendorName'),
    buyerGstin: firstNonEmpty('buyerGstin'),
    billToAddress: firstNonEmpty('billToAddress'),
    shipToAddress: firstNonEmpty('shipToAddress'),
    irn: firstNonEmpty('irn'),
    ewayBillNo: firstNonEmpty('ewayBillNo'),
    shipFromZip: firstNonEmpty('shipFromZip'),
    invoiceLevelDiscount: fid.discount,
    printedSubTotal: lastNonEmpty('printedSubTotal'),
    printedTotalQty: lastNonEmpty('printedTotalQty'),
    printedItemsTotal: lastNonEmpty('printedItemsTotal'),
    amountInWords: lastNonEmpty('amountInWords'),
    taxableAmount: headerTaxable,
    cgst: lastNonEmpty('cgst'),
    sgst: lastNonEmpty('sgst'),
    igst: lastNonEmpty('igst'),
    totalAmount: lastNonEmpty('totalAmount'),
    lineItems,
    layout: layoutNote,
    layoutWarnings: [
      ...resolved.warnings.filter(
        // The printed lines add up to the figure before the invoice-level discount, and the header taxable is
        // that figure less the discount. So a gap equal to the discount is expected, not a misread line.
        (w) => !(discountExplainsGap && w.startsWith('Line taxable values add up')),
      ),
      ...fid.warnings,
      ...roundOffWarnings,
      ...checkWarnings,
      ...(repeatsRemoved > 0
        ? [`${repeatsRemoved} repeated line(s) removed: the printed totals show they are extra copies of the same invoice.`]
        : []),
    ],
    pageCount: pages.length,
    rawResponse: pages.map((p) => p.raw ?? null),
  };
}

/**
 * Multi-invoice PDFs: reads one page and reports which invoice it belongs to. Used only to
 * group pages before extraction (Anthropic provider only). Returns the printed invoice number
 * ('' if none is visible) and whether the page continues the previous invoice.
 */
export async function classifyPage(
  base64Data: string,
  mimeType: string,
  usage?: UsageCollector,
): Promise<{ invoiceNumber: string; continuation: boolean }> {
  const prompt =
    'This is one page of a scanned document that may contain several separate invoices. ' +
    'Return a JSON object: {"invoiceNumber": "<the invoice number printed on this page exactly as printed, or empty string if none is visible>", ' +
    '"continuation": <true only if this page is clearly the next page of the invoice before it (for example a page marked 2 of 3, or a totals page with no new invoice heading), otherwise false>}.';
  const r = await withRetry(() => callAnthropic(base64Data, mimeType, prompt));
  if (usage) {
    usage.calls += 1;
    usage.promptTokens += r.usage?.input_tokens ?? 0;
    usage.outputTokens += r.usage?.output_tokens ?? 0;
    usage.totalTokens += (r.usage?.input_tokens ?? 0) + (r.usage?.output_tokens ?? 0);
  }
  const cleaned = r.text.replace(/```json|```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as { invoiceNumber?: unknown; continuation?: unknown };
  return {
    invoiceNumber: typeof parsed.invoiceNumber === 'string' ? parsed.invoiceNumber : '',
    continuation: parsed.continuation === true,
  };
}

/** The engine label saved on an invoice: 'Claude', 'Gemini', or 'Claude + Gemini'. */
export const engineLabel = (engines: string[]): string | null => {
  const uniq = [...new Set(engines.filter(Boolean))];
  return uniq.length ? uniq.join(' + ') : null;
};
