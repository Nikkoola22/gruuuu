import { handleCors } from './_security.js';

// Cache mémoire avec politique stale-if-error pour le flux CFDT Fonctions publiques (UFFA)
let cache = {
  data: null,
  timestamp: 0,
  ttl: 10 * 60 * 1000 // 10 minutes
};

const UFFA_BASE = 'https://uffa.cfdt.fr';
const UFFA_PRESS_URL = `${UFFA_BASE}/sinformer/salle-de-presse`;
const UFFA_SITEMAP_URL = `${UFFA_BASE}/sitemap-post.xml`;
const GNEWS_UFFA_URL = 'https://news.google.com/rss/search?q=site:uffa.cfdt.fr&hl=fr&gl=FR&ceid=FR:fr';
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeBasicEntities(str) {
  return String(str || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/gi, ' ')
    .replace(/&rsquo;/gi, '’')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&rdquo;/gi, '”')
    .replace(/&ldquo;/gi, '“')
    .replace(/&laquo;/gi, '«')
    .replace(/&raquo;/gi, '»')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHtml(html) {
  return decodeBasicEntities(String(html || '').replace(/<[^>]*>/g, ' '));
}

function toAbsoluteUrl(url) {
  if (!url) return null;
  const trimmed = String(url).trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${UFFA_BASE}${trimmed}`;
  return `${UFFA_BASE}/${trimmed}`;
}

function inferCategoryFromTitle(title) {
  const t = String(title || '').toLowerCase();
  if (t.includes('élection') || t.includes('election') || t.includes('vote') || t.includes('scrutin') || t.includes('élue') || t.includes('elue')) {
    return 'Élections FP';
  }
  if (t.includes('salaire') || t.includes('inflation') || t.includes('rémunération') || t.includes('remuneration') || t.includes('pouvoir d’achat') || t.includes("pouvoir d'achat")) {
    return "Salaires & Pouvoir d'achat";
  }
  if (t.includes('égalité') || t.includes('egalite') || t.includes('femmes-hommes')) {
    return 'Égalité pro';
  }
  if (t.includes('absence') || t.includes('congé') || t.includes('conge') || t.includes('grossesse') || t.includes('maladie') || t.includes('retraite') || t.includes('télétravail') || t.includes('teletravail')) {
    return 'Droits & Absences';
  }
  if (t.includes('santé') || t.includes('sante') || t.includes('prévoyance') || t.includes('prevoyance') || t.includes('psc') || t.includes('handicap')) {
    return 'Santé & Prévoyance';
  }
  if (t.includes('service public') || t.includes('services publics') || t.includes('mobilisation') || t.includes('conférence de presse') || t.includes('conference de presse')) {
    return 'Services publics';
  }
  return 'Salle de presse CFDT';
}

function parseSitemapDates(xml) {
  const map = new Map();
  if (!xml) return map;
  const re = /<url>\s*<loc>([^<]+)<\/loc>(?:[\s\S]*?<lastmod>([^<]+)<\/lastmod>)?[\s\S]*?<\/url>/gi;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const loc = m[1].trim().replace(/\/+$/, '');
    const lastmod = (m[2] || '').trim();
    if (loc.includes('/salle-de-presse/') && /^\d{4}-\d{2}-\d{2}/.test(lastmod)) {
      map.set(loc, lastmod.slice(0, 10));
    }
  }
  return map;
}

async function fetchUffaSalleDePresse() {
  try {
    const [pageRes, sitemapRes] = await Promise.allSettled([
      globalThis.fetch(UFFA_PRESS_URL, {
        signal: AbortSignal.timeout(5000),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8'
        }
      }),
      globalThis.fetch(UFFA_SITEMAP_URL, {
        signal: AbortSignal.timeout(4000),
        headers: { 'User-Agent': USER_AGENT }
      })
    ]);

    if (pageRes.status !== 'fulfilled' || !pageRes.value.ok) return null;
    const html = await pageRes.value.text();
    let dateByUrl = new Map();
    if (sitemapRes.status === 'fulfilled' && sitemapRes.value.ok) {
      dateByUrl = parseSitemapDates(await sitemapRes.value.text());
    }

    const blocks = html.match(/<article[\s\S]*?<\/article>/gi) || [];
    const seen = new Set();
    const articles = [];

    for (const blk of blocks) {
      const titleMatch = blk.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
      const linkMatch = blk.match(/<a[^>]+href=["']([^"']+)["']/i);
      const imgMatch = blk.match(/<img[^>]+src=["']([^"']+)["']/i);

      const title = titleMatch ? stripHtml(titleMatch[1]) : '';
      if (!title) continue;

      const link = toAbsoluteUrl(linkMatch ? linkMatch[1] : '') || UFFA_PRESS_URL;
      const normLink = link.replace(/\/+$/, '');
      if (seen.has(normLink)) continue;
      seen.add(normLink);

      const imageUrl = imgMatch ? toAbsoluteUrl(imgMatch[1]) : null;
      let pubDate = '';
      const smDate = dateByUrl.get(normLink);
      if (smDate) {
        pubDate = `${smDate}T12:00:00.000Z`;
      } else if (imageUrl && !imageUrl.includes('baa60045-c492-4856-80fb-f89bc1fbe6d1')) {
        const dm = imageUrl.match(/\/media-library\/(\d{4})\/(\d{2})\/(\d{2})\//);
        if (dm) pubDate = `${dm[1]}-${dm[2]}-${dm[3]}T12:00:00.000Z`;
      }

      articles.push({
        title,
        link,
        pubDate,
        category: inferCategoryFromTitle(title),
        description: 'Communiqué de presse CFDT Fonctions publiques (UFFA) — Salle de presse.',
        imageUrl
      });
    }

    const limited = articles.slice(0, 12);
    return limited.length > 0 ? { items: limited, source: 'uffa-salle-de-presse' } : null;
  } catch {
    return null;
  }
}

async function fetchUffaGoogleNews() {
  try {
    const response = await globalThis.fetch(GNEWS_UFFA_URL, {
      signal: AbortSignal.timeout(5000),
      headers: { 'User-Agent': USER_AGENT }
    });
    if (!response.ok) return null;

    const xmlText = await response.text();
    const xml2js = await import('xml2js');
    const parser = new xml2js.default.Parser();
    const jsonData = await parser.parseStringPromise(xmlText);
    const rawItems = jsonData.rss?.channel?.[0]?.item || [];

    const seen = new Set();
    const articles = [];
    for (const item of rawItems) {
      const rawTitle = decodeBasicEntities(item.title?.[0] || '');
      const title = rawTitle.replace(/\s*[-–—]\s*CFDT$/i, '').trim();
      const key = title.toLowerCase().replace(/[^a-z0-9àâäéèêëîïôöùûüç]+/g, ' ').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);

      articles.push({
        title,
        link: item.link?.[0] || UFFA_PRESS_URL,
        pubDate: item.pubDate?.[0] || '',
        category: inferCategoryFromTitle(title),
        description: 'Actualité officielle CFDT Fonctions publiques (UFFA).',
        imageUrl: null
      });
    }

    const sorted = articles
      .sort((a, b) => (new Date(b.pubDate).getTime() || 0) - (new Date(a.pubDate).getTime() || 0))
      .slice(0, 10);

    return sorted.length > 0 ? { items: sorted, source: 'google-news-uffa' } : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  if (!handleCors(req, res, ['GET', 'OPTIONS'])) {
    return;
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const now = Date.now();
    if (cache.data && (now - cache.timestamp < cache.ttl)) {
      return res.status(200).json({ items: cache.data, cached: true });
    }

    const result = (await fetchUffaSalleDePresse()) || (await fetchUffaGoogleNews());

    if (result && result.items.length > 0) {
      cache = { data: result.items, timestamp: now, ttl: cache.ttl };
      console.log(`✅ ${result.items.length} communiqués CFDT UFFA récupérés (source: ${result.source})`);
      return res.status(200).json({ items: result.items, source: result.source });
    }

    if (cache.data && cache.data.length > 0) {
      console.warn('⚠️ Sources UFFA indisponibles — utilisation du cache périmé');
      return res.status(200).json({ items: cache.data, stale: true });
    }

    return res.status(200).json({ items: [], error: 'Sources CFDT UFFA temporairement indisponibles' });
  } catch (error) {
    console.error('💥 Erreur UFFA RSS:', error);
    if (cache.data && cache.data.length > 0) {
      return res.status(200).json({ items: cache.data, stale: true });
    }
    return res.status(200).json({ items: [], error: 'Erreur récupération Salle de presse CFDT UFFA', details: error.message });
  }
}
