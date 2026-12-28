/**
 * Nettoyage côté client des fiches BIP Markdown chargées depuis /bip/output/.
 * Supprime les titres de fiches voisines, fils d'Ariane ("Accueil Fiches ..."),
 * menus parasites, sommaires dupliqués et pieds de page vides ("Fiches/Textes en référence")
 * afin de fournir un contexte juridique propre au chatbot et à la recherche.
 */

const NAV_NOISE_RE = /^(Recherche par mots-clés|Accès par thèmes|Glossaire|Afficher en liste|Modèles d'actes)$/i;
const ROMAN_HEADING_RE = /^([IVX]{1,5})\.\s+(.+)$/;
const FOOTER_RE = /\n?(?:Fiches en référence|Textes en référence)[\s\S]*$/i;

function normCmp(str: string): string {
  return (str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function cleanBipMarkdownForSearch(rawMarkdown: string, codeHint = ''): string {
  if (!rawMarkdown) return '';

  const headLines = rawMarkdown.split(/\r?\n/).slice(0, 15);
  const titleLine = headLines.find((l) => l.startsWith('# ')) || '';
  const title = titleLine.replace(/^#+\s+/, '').trim();
  if (/^oops!\s+an\s+error\s+occurred$/i.test(title)) {
    return '';
  }

  const contentMatch = rawMarkdown.match(/##\s+Contenu\s*\r?\n([\s\S]*)$/i);
  let body = contentMatch ? contentMatch[1] : rawMarkdown;

  if (!contentMatch) {
    body = body
      .replace(/^---[\s\S]*?---\s*/m, '')
      .replace(/^#\s+.*$/m, '')
      .replace(/^\*\*(?:URL|Section|Date):\*\*.*$/gim, '');
  }

  body = body
    .replace(FOOTER_RE, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
    .replace(/^\s*---\s*$/gm, '');

  let lines = body
    .split(/\r?\n/)
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  const accueilIdx = lines.slice(0, 12).findIndex((line) => /^Accueil\s+Fiches\b/i.test(line));
  if (accueilIdx >= 0) {
    lines = lines.slice(accueilIdx + 1);
  }

  while (lines.length > 0 && NAV_NOISE_RE.test(lines[0])) {
    lines.shift();
  }

  const code = codeHint.trim().toUpperCase();
  const normTitle = normCmp(title);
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
        lines = lines.slice(tocEnd);
      }
    }
  }

  return lines.join('\n').trim();
}
