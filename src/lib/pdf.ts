import { spawn } from 'child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

/**
 * Runs a command and keeps only the first `headBytes` of its stderr. Poppler prints one line per
 * broken glyph, so a broken PDF can print megabytes; execFile would buffer all of it and fail with
 * "stderr maxBuffer length exceeded". Only the start is needed for the font check.
 */
function runWithStderrHead(cmd: string, args: string[], headBytes = 256 * 1024): Promise<{ stderrHead: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let head = '';
    let kept = 0;
    child.stderr.on('data', (chunk: Buffer) => {
      if (kept < headBytes) {
        const part = chunk.subarray(0, headBytes - kept);
        head += part.toString('utf8');
        kept += part.length;
      }
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stderrHead: head });
      else reject(new Error(`${cmd} exited with code ${code}: ${head.slice(0, 300)}`));
    });
  });
}

/**
 * Renders each page of a PDF invoice to a PNG image using poppler-utils (pdftoppm),
 * so a multi-page invoice can be sent to Gemini one page at a time (extraction.ts).
 * Requires `poppler-utils` on the host — installed in the Dockerfile.
 */
/**
 * Poppler prints these when the PDF's fonts are broken or missing. The page picture is then
 * often blank or wrong, so staff are told to check the original PDF.
 */
const FONT_PROBLEM = /font|language pack/i;

export async function pdfToPageImagesWithReport(
  pdfBuffer: Buffer,
): Promise<{ images: { base64: string; mimeType: string }[]; fontProblem: boolean }> {
  const dir = await mkdtemp(path.join(tmpdir(), 'tinvoice-'));
  const pdfPath = path.join(dir, 'input.pdf');
  const outPrefix = path.join(dir, 'page');

  try {
    await writeFile(pdfPath, pdfBuffer);
    // -r 200: 200 DPI is a good balance of legibility vs. payload size for Gemini
    const { stderrHead } = await runWithStderrHead('pdftoppm', ['-png', '-r', '200', pdfPath, outPrefix]);
    const fontProblem = FONT_PROBLEM.test(stderrHead);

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
    return { images, fontProblem };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Same as pdfToPageImagesWithReport, without the font report. */
export async function pdfToPageImages(
  pdfBuffer: Buffer,
): Promise<{ base64: string; mimeType: string }[]> {
  return (await pdfToPageImagesWithReport(pdfBuffer)).images;
}

/** Single-image (JPEG/PNG) invoices skip PDF rendering entirely. */
export function singleImagePage(base64: string, mimeType: string) {
  return [{ base64, mimeType }];
}
