import fs from 'node:fs';

// Writes a file that must never be replaced, all at once: the data goes to
// a temporary file first and is linked to the name only when complete, so
// a full disk or a stop mid-write never leaves a half file under the name
// (synced first, so a power cut can't either).
// Throws EEXIST when the file is already there, like flag 'wx'.
export async function writeOnce(file: string, data: string | Buffer): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    const fh = await fs.promises.open(tmp, 'w');
    try { await fh.writeFile(data); await fh.sync(); } finally { await fh.close(); }
    await fs.promises.link(tmp, file);
  } finally {
    await fs.promises.unlink(tmp).catch(() => {});
  }
}
