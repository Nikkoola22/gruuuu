/**
 * Nettoyage et découpage sémantique des fiches BIP (CIG Petite Couronne).
 * Supprime les fils d'Ariane ("Accueil Fiches ..."), titres de fiches voisines,
 * menus parasites, sommaires dupliqués et pieds de page vides ("Fiches/Textes en référence"),
 * puis découpe le texte par sections logiques (I., II., A), 1-) avec contexte d'en-tête.
 */

const NAV_NOISE_RE = /^(Recherche par mots-clés|Accès par thèmes|Glossaire|Afficher en liste|Modèles d'actes)$/i;
const ROMAN_HEADING_RE = /^([IVX]{1,5})\.\s+(.+)$/;
const SUB_HEADING_RE = /^([A-Z]\)|[1-9]\d?\s*-)\s+(.+)$/;
const FOOTER_RE = /\n?(?:Fiches en référence|Textes en référence)[\s\S]*$/i;

function normCmp(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function extractBipMetadata(rawMarkdown) {
  const lines = String(rawMarkdown || '').split(/\r?\n/);
  const head = lines.slice(0, 15);
  let title = '';
  let url = '';
  let section = '';
  let date = '';

  for (const line of head) {
    if (!title && line.startsWith('# ')) {
      title = line.replace(/^#+\s+/, '').trim();
    } else if (!url && /\*\*URL:\*\*/i.test(line)) {
      url = line.replace(/^.*\*\*URL:\*\*\s*/i, '').trim();
    } else if (!section && /\*\*Section:\*\*/i.test(line)) {
      section = line.replace(/^.*\*\*Section:\*\*\s*/i, '').trim();
    } else if (!date && /\*\*Date:\*\*/i.test(line)) {
      date = line.replace(/^.*\*\*Date:\*\*\s*/i, '').trim();
    }
  }

  const isError = /^oops!\s+an\s+error\s+occurred$/i.test(title);
  return { title, url, section, date, isError };
}

function stripInlineMarkdown(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/^\s*---\s*$/gm, '');
}

/**
 * Nettoie une fiche BIP Markdown brute et retourne :
 * { title, url, section, date, code, isError, toc, body }
 */
export function cleanBipMarkdown(rawMarkdown, codeHint = '') {
  const meta = extractBipMetadata(rawMarkdown);
  const code = String(codeHint || '').trim().toUpperCase();

  if (meta.isError) {
    return { ...meta, code, toc: [], body: '' };
  }

  const contentMatch = String(rawMarkdown || '').match(/##\s+Contenu\s*\r?\n([\s\S]*)$/i);
  let rawBody = contentMatch ? contentMatch[1] : String(rawMarkdown || '');

  if (!contentMatch) {
    rawBody = rawBody
      .replace(/^---[\s\S]*?---\s*/m, '')
      .replace(/^#\s+.*$/m, '')
      .replace(/^\*\*(?:URL|Section|Date):\*\*.*$/gim, '');
  }

  rawBody = rawBody.replace(FOOTER_RE, '');
  rawBody = stripInlineMarkdown(rawBody);

  let lines = rawBody
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  // 1. Retirer les fiches voisines et le fil d'Ariane ("Accueil Fiches ...")
  const accueilIdx = lines.slice(0, 12).findIndex((line) => /^Accueil\s+Fiches\b/i.test(line));
  if (accueilIdx >= 0) {
    lines = lines.slice(accueilIdx + 1);
  }

  // 2. Retirer le bruit de navigation en tête (pages sommaires type PPCR)
  while (lines.length > 0 && NAV_NOISE_RE.test(lines[0])) {
    lines.shift();
  }

  // 3. Retirer le titre dupliqué et le code fiche isolé juste sous le fil d'Ariane
  const normTitle = normCmp(meta.title);
  let guard = 0;
  while (lines.length > 0 && guard < 5) {
    guard += 1;
    const first = lines[0];
    const normFirst = normCmp(first);
    const isDupTitle =
      Boolean(normTitle) &&
      (normFirst === normTitle || normFirst === `${normTitle} ${normCmp(code)}`.trim());
    const isCodeLine =
      (Boolean(code) && first.toUpperCase() === code) ||
      (/^[A-Z0-9]{3,10}$/.test(first) && !/^[IVX]+$/.test(first));
    if (isDupTitle || isCodeLine || NAV_NOISE_RE.test(first)) {
      lines.shift();
    } else {
      break;
    }
  }

  // 4. Retirer le sommaire dupliqué en tête (suite de "I. ...", "II. ...", "III. ..." consécutifs)
  const toc = [];
  if (lines.length >= 2 && /^I\.\s+/.test(lines[0])) {
    let tocEnd = 0;
    while (tocEnd < lines.length && ROMAN_HEADING_RE.test(lines[tocEnd])) {
      tocEnd += 1;
    }
    if (tocEnd >= 1) {
      const firstHeadingNorm = normCmp(lines[0]);
      const repeatsLater = lines
        .slice(tocEnd)
        .some((line) => ROMAN_HEADING_RE.test(line) && normCmp(line) === firstHeadingNorm);
      const nextRomanLater = lines.slice(tocEnd).some((line) => /^I\.\s+/.test(line));
      if (repeatsLater || (tocEnd >= 2 && nextRomanLater)) {
        for (let i = 0; i < tocEnd; i += 1) {
          toc.push(lines[i]);
        }
        lines = lines.slice(tocEnd);
      }
    }
  }

  const body = lines.join('\n').trim();
  return {
    ...meta,
    code,
    toc,
    body,
  };
}

/**
 * Découpe un texte long sur une frontière propre (paragraphe, ligne, phrase).
 */
function splitTextCleanly(text, maxLen) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const parts = [];
  let cursor = 0;

  while (cursor < clean.length) {
    const remaining = clean.length - cursor;
    if (remaining <= maxLen) {
      const tail = clean.slice(cursor).trim();
      if (tail) parts.push(tail);
      break;
    }

    const win = clean.slice(cursor, cursor + maxLen);
    const minCut = Math.floor(maxLen * 0.45);

    let cut = win.lastIndexOf('\n\n');
    if (cut < minCut) cut = win.lastIndexOf('\n');
    if (cut < minCut) {
      const sentenceMatches = [...win.matchAll(/[.!?]\s+/g)];
      const lastSentence =
        sentenceMatches.length > 0 ? sentenceMatches[sentenceMatches.length - 1] : null;
      if (lastSentence && lastSentence.index >= minCut) {
        cut = lastSentence.index + 1;
      }
    }
    if (cut < minCut) cut = win.lastIndexOf('; ');
    if (cut < minCut) cut = win.lastIndexOf(' ');
    if (cut < minCut) cut = maxLen;

    const piece = clean.slice(cursor, cursor + cut).trim();
    if (piece) parts.push(piece);

    cursor += cut;
    while (cursor < clean.length && /\s/.test(clean[cursor])) {
      cursor += 1;
    }
  }

  return parts;
}

/**
 * Découpe le corps nettoyé d'une fiche BIP en sections logiques (Introduction, I., II., A), 1-)
 * et produit des chunks contextualisés (titre + code + partie) adaptés au RAG.
 */
export function chunkBipDocument(cleaned, { maxChunkSize = 1800, hierarchyLabel = '' } = {}) {
  if (!cleaned || cleaned.isError || !cleaned.body) {
    return [];
  }

  const lines = cleaned.body.split('\n');
  const sections = [];
  let currentHeading = 'Présentation générale';
  let buffer = [];

  const flush = () => {
    const text = buffer.join('\n').trim();
    if (text) {
      sections.push({ heading: currentHeading, text });
    }
    buffer = [];
  };

  for (const line of lines) {
    if (ROMAN_HEADING_RE.test(line)) {
      flush();
      currentHeading = line;
    } else {
      buffer.push(line);
    }
  }
  flush();

  const refinedSections = [];
  for (const sec of sections) {
    if (sec.text.length <= maxChunkSize) {
      refinedSections.push(sec);
      continue;
    }

    const secLines = sec.text.split('\n');
    let subHeading = '';
    let subBuf = [];
    const subParts = [];

    const flushSub = () => {
      const txt = subBuf.join('\n').trim();
      if (txt) {
        const heading = subHeading ? `${sec.heading} › ${subHeading}` : sec.heading;
        subParts.push({ heading, text: txt });
      }
      subBuf = [];
    };

    for (const line of secLines) {
      if (SUB_HEADING_RE.test(line)) {
        flushSub();
        subHeading = line;
      } else {
        subBuf.push(line);
      }
    }
    flushSub();

    for (const part of subParts) {
      const pieces = splitTextCleanly(part.text, maxChunkSize);
      pieces.forEach((piece, idx) => {
        const suffix = pieces.length > 1 ? ` (suite ${idx + 1}/${pieces.length})` : '';
        refinedSections.push({
          heading: `${part.heading}${suffix}`,
          text: piece,
        });
      });
    }
  }

  const codeTag = cleaned.code ? ` (${cleaned.code})` : '';
  const metaLine = [
    cleaned.section ? `Section: ${cleaned.section}` : '',
    hierarchyLabel ? `Rubrique: ${hierarchyLabel}` : '',
  ]
    .filter(Boolean)
    .join(' | ');

  return refinedSections.map((sec, index) => {
    const headerLines = [
      `Fiche BIP : ${cleaned.title}${codeTag}`,
      metaLine,
      `Partie : ${sec.heading}`,
    ].filter(Boolean);

    const content = `${headerLines.join('\n')}\n\n${sec.text}`.trim();
    return {
      id: index + 1,
      code: cleaned.code,
      title: cleaned.title,
      section: cleaned.section,
      sectionHeading: sec.heading,
      url: cleaned.url,
      date: cleaned.date,
      content,
      length: content.length,
    };
  });
}
