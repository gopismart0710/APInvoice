import { GoogleGenAI, Type } from '@google/genai';
import { MODEL } from '@/lib/extraction';

// Same client setup and model as AP invoice extraction (see extraction.ts).
const ai = new GoogleGenAI({ apiKey: process.env.GOOGLE_AI_API_KEY || '' });

export interface LrFields {
  transporterName: string;
  lrNumber: string;
  lrDate: string;
  amount: string;        // as printed, digits and decimal point only
  paymentType: 'PAID' | 'TO_PAY' | 'UNKNOWN';
  boxes: string;         // number of packages / boxes received
  confidenceNote: string; // anything the model is unsure about, shown to staff
}

const LR_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transporterName: { type: Type.STRING },
    lrNumber: { type: Type.STRING },
    lrDate: { type: Type.STRING },
    amount: { type: Type.STRING },
    paymentType: { type: Type.STRING, enum: ['PAID', 'TO_PAY', 'UNKNOWN'] },
    boxes: { type: Type.STRING },
    confidenceNote: { type: Type.STRING },
  },
  required: ['transporterName', 'lrNumber', 'lrDate', 'amount', 'paymentType', 'boxes', 'confidenceNote'],
};

const LR_PROMPT = `You are reading an Indian lorry receipt (LR / transport receipt / consignment note).
Extract these fields exactly as printed:
- transporterName: the transport company name (the carrier, not the consignor or consignee)
- lrNumber: the LR / consignment number
- lrDate: the date of the LR, as printed
- amount: the freight amount in rupees, digits and a decimal point only (no commas or ₹)
- paymentType: PAID if the freight is marked paid / prepaid / "freight paid"; TO_PAY if marked "to pay" / "to be paid" / "freight to pay"; otherwise UNKNOWN
- boxes: the number of packages / boxes / cartons (pkgs) received, digits only
- confidenceNote: short note on anything unclear (e.g. "amount hard to read", "payment type not marked"). Empty string if all clear.

Pay close attention to the digits 6 and 8, which are easy to confuse in handwriting and print. If a digit is unclear, say so in confidenceNote.
Return empty strings for anything not visible. Do not invent values.`;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Reads one LR image or PDF. Returns fields for staff to check before saving. */
export async function extractLr(base64Data: string, mimeType: string): Promise<LrFields> {
  const response = await ai.models.generateContent({
    model: MODEL,
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: base64Data } }, { text: LR_PROMPT }] }],
    config: { responseMimeType: 'application/json', responseSchema: LR_SCHEMA },
  });
  const raw = response.text ?? '';
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) throw new Error('No JSON in Gemini response for LR');
  const p = JSON.parse(match[0]);
  const paymentType = ['PAID', 'TO_PAY'].includes(p.paymentType) ? p.paymentType : 'UNKNOWN';
  return {
    transporterName: str(p.transporterName),
    lrNumber: str(p.lrNumber),
    lrDate: str(p.lrDate),
    amount: str(p.amount).replace(/[,₹\s]/g, ''),
    paymentType,
    boxes: str(p.boxes).replace(/\D/g, ''),
    confidenceNote: str(p.confidenceNote),
  };
}

/** Normalises a transporter name for matching against the vendor master. */
export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
