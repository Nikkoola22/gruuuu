import { promises as fs } from 'node:fs';
import path from 'node:path';

const ROOT_DIR = path.resolve('public', 'bip', 'output');
const OUTPUT_FILE = path.join(ROOT_DIR, 'bip-rag-index.json');
const OUTPUT_JSONL_FILE = path.join(ROOT_DIR, 'bip-rag-index.jsonl');
const OUTPUT_FILE_NAME = 'bip-rag-index.json';

function toDisplayLabel(segment) {
  return segment
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractHierarchyFromSourceName(sourceName) {
  const parts = sourceName.split('_').filter(Boolean);
  if (parts.length <= 1) {
    return { chapitre: '', sousPartie: '' };
  }

  const withoutCode = parts.slice(0, -1);
  const chapitre = toDisplayLabel(withoutCode[0] || '');
  const sousPartie = withoutCode.length > 1
    ? toDisplayLabel(withoutCode.slice(1).join(' > ')).replace(/\s>\s/g, ' > ')
    : '';

  return { chapitre, sousPartie };
}

function extractTitleAndSectionFromChunkText(content) {
  const lines = content.split('\n').map((line) => line.trim()).filter(Boolean);
  const title = lines[0] || '';
  const sectionLine = lines.find((line) => /^Section:\s*/i.test(line));
  const section = sectionLine ? sectionLine.replace(/^Section:\s*/i, '').trim() : '';
  return { title, section };
}

async function walkJsonFiles(dirPath) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkJsonFiles(fullPath)));
      continue;
    }

    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.json')) {
      continue;
    }

    if (entry.name === OUTPUT_FILE_NAME) {
      continue;
    }

    files.push(fullPath);
  }

  return files;
}

function toWebPath(filePath) {
  const relative = path.relative(path.resolve('public'), filePath);
  return `/${relative.split(path.sep).join('/')}`;
}

function extractDirInfo(filePath) {
  const rel = path.relative(ROOT_DIR, filePath).split(path.sep).join('/');
  const dirFull = rel.split('/')[0] || '';
  const match = dirFull.match(/^bip_fiches_rag_(.+)_(\d{8}_\d{6})$/);
  return {
    dirName: match ? match[1] : dirFull,
    dirStamp: match ? match[2] : '',
  };
}

function getCanonicalScore(filePath) {
  const { dirName, dirStamp } = extractDirInfo(filePath);
  const firstSegment = path.basename(filePath, '.json').split('_')[0] || '';
  const dirMatchesPrefix =
    dirName &&
    firstSegment &&
    (dirName === firstSegment ||
      dirName.startsWith(`${firstSegment}-`) ||
      firstSegment.startsWith(`${dirName}-`))
      ? 1
      : 0;
  return { dirMatchesPrefix, dirStamp };
}

async function deduplicateJsonFiles(jsonFiles) {
  const byCode = new Map();
  let skippedEmpty = 0;

  for (const filePath of jsonFiles) {
    const raw = await fs.readFile(filePath, 'utf8');
    let chunks;
    try {
      chunks = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!Array.isArray(chunks) || chunks.length === 0) {
      skippedEmpty += 1;
      continue;
    }

    const sourceName = path.basename(filePath, '.json');
    const code = (sourceName.split('_').filter(Boolean).pop() || sourceName).toLowerCase();
    const candidate = { filePath, chunks, rawLen: raw.length, ...getCanonicalScore(filePath) };

    if (!byCode.has(code)) {
      byCode.set(code, candidate);
      continue;
    }

    const existing = byCode.get(code);
    let pickCandidate = false;
    if (candidate.dirMatchesPrefix !== existing.dirMatchesPrefix) {
      pickCandidate = candidate.dirMatchesPrefix > existing.dirMatchesPrefix;
    } else if (candidate.dirStamp !== existing.dirStamp) {
      pickCandidate = candidate.dirStamp.localeCompare(existing.dirStamp) > 0;
    } else {
      pickCandidate = candidate.rawLen > existing.rawLen;
    }

    if (pickCandidate) {
      byCode.set(code, candidate);
    }
  }

  return {
    uniqueFiles: Array.from(byCode.values()),
    duplicateCount: jsonFiles.length - skippedEmpty - byCode.size,
  };
}

async function main() {
  const jsonFiles = await walkJsonFiles(ROOT_DIR);
  const { uniqueFiles, duplicateCount } = await deduplicateJsonFiles(jsonFiles);
  const aggregated = [];
  let globalId = 1;

  for (const { filePath, chunks } of uniqueFiles) {
    const sourcePath = toWebPath(filePath);
    const sourceName = path.basename(filePath, '.json');
    const hierarchy = extractHierarchyFromSourceName(sourceName);
    let fileLevelTitle = '';
    let fileLevelSection = '';

    for (const chunk of chunks) {
      if (!chunk || typeof chunk.content !== 'string') {
        continue;
      }

      const content = chunk.content.trim();
      if (!content) {
        continue;
      }

      const extracted = extractTitleAndSectionFromChunkText(content);
      const chunkTitle = (typeof chunk.title === 'string' && chunk.title.trim()) || extracted.title;
      const chunkSection = (typeof chunk.section === 'string' && chunk.section.trim()) || extracted.section;
      const chunkCode =
        (typeof chunk.code === 'string' && chunk.code.trim()) ||
        sourceName.split('_').filter(Boolean).pop() ||
        '';
      const sectionHeading =
        (typeof chunk.sectionHeading === 'string' && chunk.sectionHeading.trim()) || '';

      if (/^oops!\s+an\s+error\s+occurred$/i.test(chunkTitle)) {
        continue;
      }

      if (!fileLevelTitle && chunkTitle) {
        fileLevelTitle = chunkTitle;
      }
      if (!fileLevelSection && chunkSection) {
        fileLevelSection = chunkSection;
      }

      aggregated.push({
        id: globalId,
        sourceFile: sourcePath,
        sourceName,
        code: chunkCode.toLowerCase(),
        title: fileLevelTitle || chunkTitle,
        section: fileLevelSection || chunkSection,
        sectionHeading,
        chapitre: hierarchy.chapitre,
        sousPartie: hierarchy.sousPartie,
        chunkId: typeof chunk.id === 'number' ? chunk.id : null,
        content,
        length: content.length,
      });
      globalId += 1;
    }
  }

  await fs.writeFile(OUTPUT_FILE, `${JSON.stringify(aggregated, null, 2)}\n`, 'utf8');
  const jsonl = aggregated.map((entry) => JSON.stringify(entry)).join('\n');
  await fs.writeFile(OUTPUT_JSONL_FILE, `${jsonl}\n`, 'utf8');
  console.log(`Indexed ${aggregated.length} chunks from ${uniqueFiles.length} unique files (${duplicateCount} duplicates merged) into ${OUTPUT_FILE} and ${OUTPUT_JSONL_FILE}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
