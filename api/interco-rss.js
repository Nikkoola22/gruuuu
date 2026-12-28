import { handleCors } from './_security.js';

// Cache mémoire avec politique stale-if-error pour le flux CFDT Interco
let cache = {
  data: null,
  timestamp: 0,
  ttl: 10 * 60 * 1000 // 10 minutes
};

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const RSS_URLS = [
  'https://interco.cfdt.fr/feed/',
  'https://interco.cfdt.fr/actualites/feed/'
];
const WP_API_URL = 'https://interco.cfdt.fr/wp-json/wp/v2/posts?per_page=10&_embed';
const GNEWS_RSS_URL = 'https://news.google.com/rss/search?q=site:interco.cfdt.fr&hl=fr&gl=FR&ceid=FR:fr';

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

function inferCategoryFromTitle(title) {
  const t = String(title || '').toLowerCase();
  if (t.includes('pjj') || t.includes('justice') || t.includes('greffier') || t.includes('judiciaire') || t.includes('psychologue') || t.includes('cours d’appel') || t.includes("cours d'appel")) {
    return 'Justice & PJJ';
  }
  if (t.includes('police') || t.includes('intérieur') || t.includes('interieur') || t.includes('préfecture') || t.includes('prefecture') || t.includes('gendarme')) {
    return "Ministère de l'Intérieur";
  }
  if (t.includes('csa') || t.includes('cap ') || t.includes('cap\u00a0') || t.includes('comité social') || t.includes('commission consultative') || t.includes('ccp')) {
    return 'Dialogue social & CSA';
  }
  if (t.includes('épargne') || t.includes('epargne') || t.includes('temps') || t.includes('service public') || t.includes('grève') || t.includes('greve') || t.includes('mobilisation') || t.includes('salaire') || t.includes('retraite')) {
    return 'Fonction publique';
  }
  return 'Actu CFDT Interco';
}

function sortAndDedupe(items, limit = 10) {
  const seen = new Set();
  const unique = [];
  for (const item of items) {
    if (!item || !item.title) continue;
    const key = item.title.toLowerCase().replace(/[^a-z0-9àâäéèêëîïôöùûüç]+/g, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique
    .sort((a, b) => (new Date(b.pubDate).getTime() || 0) - (new Date(a.pubDate).getTime() || 0))
    .slice(0, limit);
}

async function fetchIntercoDirectRss(parser) {
  for (const rssUrl of RSS_URLS) {
    try {
      const response = await globalThis.fetch(rssUrl, {
        signal: AbortSignal.timeout(4000),
        headers: { 'User-Agent': USER_AGENT }
      });
      if (!response.ok) continue;

      const xmlText = await response.text();
      if (!xmlText.includes('<rss') && !xmlText.includes('<feed')) continue;

      const jsonData = await parser.parseStringPromise(xmlText);
      const articles = (jsonData.rss?.channel?.[0]?.item || []).slice(0, 12).map((item) => {
        const title = decodeBasicEntities(item.title?.[0] || 'Sans titre');
        const link = item.link?.[0] || 'https://interco.cfdt.fr/actualites/';
        const pubDate = item.pubDate?.[0] || new Date().toISOString();
        const category = decodeBasicEntities(
          Array.isArray(item.category) ? item.category[0] : (item.category || '')
        ) || inferCategoryFromTitle(title);

        const descriptionHtml = item.description?.[0] || '';
        const contentEncodedHtml = item['content:encoded']?.[0] || '';
        const combinedHtml = contentEncodedHtml + descriptionHtml;
        const imgMatch = combinedHtml.match(/<img[^>]+src=["']([^"']+)["']/i);
        const imageUrl = imgMatch ? imgMatch[1] : null;
        const description = stripHtml(descriptionHtml).substring(0, 180) || 'Actualité publiée par la fédération CFDT Interco.';

        return { title, link, pubDate, category, description, imageUrl };
      });

      const sorted = sortAndDedupe(articles, 10);
      if (sorted.length > 0) return { items: sorted, source: 'rss' };
    } catch {
      // Passer à la source suivante
    }
  }
  return null;
}

async function fetchIntercoWpApi() {
  try {
    const response = await globalThis.fetch(WP_API_URL, {
      signal: AbortSignal.timeout(4000),
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
    });
    if (!response.ok) return null;

    const posts = await response.json();
    if (!Array.isArray(posts) || posts.length === 0) return null;

    const articles = posts.map((post) => {
      const title = stripHtml(post.title?.rendered || 'Sans titre');
      const link = post.link || 'https://interco.cfdt.fr/actualites/';
      const pubDate = post.date_gmt ? `${post.date_gmt}Z` : (post.date || new Date().toISOString());
      const embeddedTerms = post._embedded?.['wp:term']?.[0];
      const category = decodeBasicEntities(embeddedTerms?.[0]?.name || '') || inferCategoryFromTitle(title);
      const imageUrl = post._embedded?.['wp:featuredmedia']?.[0]?.source_url || null;
      const description = stripHtml(post.excerpt?.rendered || '').substring(0, 180) || 'Actualité publiée par la fédération CFDT Interco.';
      return { title, link, pubDate, category, description, imageUrl };
    });

    const sorted = sortAndDedupe(articles, 10);
    return sorted.length > 0 ? { items: sorted, source: 'wp-api' } : null;
  } catch {
    return null;
  }
}

async function fetchIntercoGoogleNews(parser) {
  try {
    const response = await globalThis.fetch(GNEWS_RSS_URL, {
      signal: AbortSignal.timeout(5000),
      headers: { 'User-Agent': USER_AGENT }
    });
    if (!response.ok) return null;

    const xmlText = await response.text();
    const jsonData = await parser.parseStringPromise(xmlText);
    const rawItems = jsonData.rss?.channel?.[0]?.item || [];

    const articles = rawItems.map((item) => {
      const rawTitle = decodeBasicEntities(item.title?.[0] || '');
      const title = rawTitle.replace(/\s*[-–—]\s*CFDT Interco$/i, '').trim();
      const link = item.link?.[0] || 'https://interco.cfdt.fr/actualites/';
      const pubDate = item.pubDate?.[0] || new Date().toISOString();
      const category = inferCategoryFromTitle(title);
      const cleanDesc = stripHtml(item.description?.[0] || '')
        .replace(/\s*CFDT Interco$/i, '')
        .trim();
      const sameAsTitle =
        !cleanDesc ||
        cleanDesc.length < 25 ||
        cleanDesc.toLowerCase().includes(title.toLowerCase().slice(0, 24));
      const description = sameAsTitle
        ? 'Actualité publiée par la fédération CFDT Interco.'
        : cleanDesc.substring(0, 180);

      return { title, link, pubDate, category, description, imageUrl: null };
    });

    const sorted = sortAndDedupe(articles, 10);
    return sorted.length > 0 ? { items: sorted, source: 'google-news-site' } : null;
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

    const xml2js = await import('xml2js');
    const parser = new xml2js.default.Parser();

    const result =
      (await fetchIntercoDirectRss(parser)) ||
      (await fetchIntercoWpApi()) ||
      (await fetchIntercoGoogleNews(parser));

    if (result && result.items.length > 0) {
      cache = { data: result.items, timestamp: now, ttl: cache.ttl };
      console.log(`✅ ${result.items.length} actualités Interco CFDT récupérées (source: ${result.source})`);
      return res.status(200).json({ items: result.items, source: result.source });
    }

    if (cache.data && cache.data.length > 0) {
      console.warn('⚠️ Sources Interco indisponibles — utilisation du cache périmé');
      return res.status(200).json({ items: cache.data, stale: true });
    }

    return res.status(200).json({ items: [], error: 'Sources CFDT Interco temporairement indisponibles' });
  } catch (error) {
    console.error('💥 Erreur Interco RSS:', error);
    if (cache.data && cache.data.length > 0) {
      return res.status(200).json({ items: cache.data, stale: true });
    }
    return res.status(200).json({ items: [], error: 'Erreur récupération RSS Interco', details: error.message });
  }
}
