import { execFile } from 'child_process';
import { promisify } from 'util';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';

const execFileAsync = promisify(execFile);

// Reads each page's text layer with pypdf. Poppler cannot map some PDFs' fonts, but the text
// is still in the file. Output: JSON array with one string per page.
const SCRIPT = `
import json, logging, os, sys
# pypdf prints one warning per font glyph to stderr. Send stderr to nothing (OS level, so the
# logging handlers are covered too) so the Node side never buffers megabytes of it.
os.dup2(os.open(os.devnull, os.O_WRONLY), 2)
logging.disable(logging.CRITICAL)
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
out = []
for p in r.pages:
    try:
        out.append(p.extract_text() or "")
    except Exception:
        out.append("")
print(json.dumps(out))
`;

/** Returns the text of each PDF page, or null if the text could not be read. */
export async function pdfPageTexts(pdfBuffer: Buffer): Promise<string[] | null> {
  const dir = await mkdtemp(path.join(tmpdir(), 'tinvoice-txt-'));
  const pdfPath = path.join(dir, 'input.pdf');
  try {
    await writeFile(pdfPath, pdfBuffer);
    const { stdout } = await execFileAsync('python3', ['-I', '-c', SCRIPT, pdfPath], { maxBuffer: 10 * 1024 * 1024, timeout: 60_000 });
    const pages = JSON.parse(String(stdout)) as string[];
    // Too little text means there is no usable text layer.
    const chars = pages.reduce((n, t) => n + t.trim().length, 0);
    return chars >= 200 ? pages : null;
  } catch (e) {
    console.error('[extract] PDF text layer read failed:', e instanceof Error ? e.message : e);
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
