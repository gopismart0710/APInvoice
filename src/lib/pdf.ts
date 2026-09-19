import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

const execFileAsync = promisify(execFile);

/**
 * Renders each page of a PDF invoice to a PNG image using poppler-utils (pdftoppm),
 * so a multi-page invoice can be sent to Gemini one page at a time (extraction.ts).
 * Requires `poppler-utils` on the host — installed in the Dockerfile.
 */
export async function pdfToPageImages(
  pdfBuffer: Buffer,
): Promise<{ base64: string; mimeType: string }[]> {
  const dir = await mkdtemp(path.join(tmpdir(), 'tinvoice-'));
  const pdfPath = path.join(dir, 'input.pdf');
  const outPrefix = path.join(dir, 'page');

  try {
    await writeFile(pdfPath, pdfBuffer);
    // -r 200: 200 DPI is a good balance of legibility vs. payload size for Gemini
    await execFileAsync('pdftoppm', ['-png', '-r', '200', pdfPath, outPrefix]);

    const files = (await readdir(dir))
      .filter((f) => f.startsWith('page') && f.endsWith('.png'))
      .sort(); // pdftoppm names them page-1.png, page-2.png, ... which sort correctly

    if (files.length === 0) throw new Error('pdftoppm produced no pages');

    const images = await Promise.all(
      files.map(async (f) => ({
        base64: (await readFile(path.join(dir, f))).toString('base64'),
        mimeType: 'image/png',
      })),
    );
    return images;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Single-image (JPEG/PNG) invoices skip PDF rendering entirely. */
export function singleImagePage(base64: string, mimeType: string) {
  return [{ base64, mimeType }];
}
