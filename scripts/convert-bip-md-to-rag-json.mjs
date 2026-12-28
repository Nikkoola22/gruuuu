import { promises as fs } from 'node:fs';
import path from 'node:path';
import { cleanBipMarkdown, chunkBipDocument } from './bip-cleaner.mjs';

const DEFAULT_ROOT = path.resolve('public', 'bip', 'output');
const MAX_CHUNK_SIZE = 1800;

function extractCodeAndHierarchy(mdPath) {
  const base = path.basename(mdPath, '.md');
  const parts = base.split('_').filter(Boolean);
  const code = parts.length > 0 ? parts[parts.length - 1] : '';
  const hierarchyLabel = parts
    .slice(0, -1)
    .map((segment) => segment.replace(/-/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join(' > ');
  return { code, hierarchyLabel };
}

async function walkMarkdownFiles(dirPath) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkMarkdownFiles(fullPath)));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      files.push(fullPath);
    }
  }

  return files;
}

async function convertFile(mdPath) {
  const raw = await fs.readFile(mdPath, 'utf8');
  const { code, hierarchyLabel } = extractCodeAndHierarchy(mdPath);
  const cleaned = cleanBipMarkdown(raw, code);
  const chunks = cleaned.isError
    ? []
    : chunkBipDocument(cleaned, { maxChunkSize: MAX_CHUNK_SIZE, hierarchyLabel });

  const jsonPath = mdPath.replace(/\.md$/i, '.json');
  await fs.writeFile(jsonPath, `${JSON.stringify(chunks, null, 2)}\n`, 'utf8');
  return { skipped: cleaned.isError, empty: !cleaned.isError && chunks.length === 0, chunkCount: chunks.length };
}

async function main() {
  const root = path.resolve(process.argv[2] || DEFAULT_ROOT);
  const mdFiles = await walkMarkdownFiles(root);

  let validFiles = 0;
  let skippedErrorFiles = 0;
  let emptyValidFiles = 0;
  let totalChunks = 0;

  for (const mdFile of mdFiles) {
    const res = await convertFile(mdFile);
    if (res.skipped) {
      skippedErrorFiles += 1;
    } else {
      validFiles += 1;
      if (res.empty) {
        emptyValidFiles += 1;
        console.warn(`WARN empty body after cleaning: ${mdFile}`);
      }
      totalChunks += res.chunkCount;
    }
  }

  console.log(
    `Converted ${validFiles} valid BIP markdown files into ${totalChunks} semantic chunks (${skippedErrorFiles} error pages cleared, ${emptyValidFiles} empty valid files) in ${root}`
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
