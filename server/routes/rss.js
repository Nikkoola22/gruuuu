import express from 'express';

const router = express.Router();

// Données de secours en cas d'erreur de serveur externe RSS
const FALLBACK_FP_ARTICLES = [
  {
    title: "Ressources & Management Territorial : Dossiers et fiches pratiques",
    link: "https://www.lettreducadre.fr/ressources/",
    pubDate: new Date().toISOString(),
    category: "Ressources RH",
    description: "Accédez à tous les dossiers, guides statutaires et ressources documentaires de La Lettre du Cadre Territorial.",
    imageUrl: "https://www.lettreducadre.fr/mediatheque/0/2/6/000032620_210x140_c.jpeg",
    timestamp: Date.now()
  },
  {
    title: "Rémunération : la FPT au bout du rouleau",
    link: "https://www.lettreducadre.fr/article/remuneration-la-fpt-au-bout-du-rouleau.55529",
    pubDate: new Date().toISOString(),
    category: "Salaire & Primes",
    description: "Analyse sur les grilles indiciaires, le pouvoir d'achat et les tensions indemnitaires dans la territoriale.",
    imageUrl: "https://www.lettreducadre.fr/mediatheque/0/2/6/000032620_210x140_c.jpeg",
    timestamp: Date.now() - 3600000
  },
  {
    title: "Comment accompagner un agent bipolaire au sein de son équipe ?",
    link: "https://www.lettreducadre.fr/article/comment-accompagner-un-agent-bipolaire-au-sein-de-son-equipe.55515",
    pubDate: new Date().toISOString(),
    category: "Santé au travail",
    description: "Conseils et repères managériaux pour les encadrants territoriaux face aux troubles psychiques.",
    imageUrl: "https://www.lettreducadre.fr/mediatheque/7/9/5/000032597_210x140_c.jpeg",
    timestamp: Date.now() - 7200000
  },
  {
    title: "Charge de travail des cadres : retour d'expérience et leviers d'action",
    link: "https://www.lettreducadre.fr/article/comment-rennes-a-planche-sur-la-charge-de-travail-de-ses-cadres-et-mis-au-jour-leurs-irritants-du-quotidien.55073",
    pubDate: new Date().toISOString(),
    category: "Management",
    description: "Comment une collectivité a planché sur la charge de travail de ses cadres et les irritants du quotidien.",
    imageUrl: "https://www.lettreducadre.fr/mediatheque/7/3/0/000032037_210x140_c.jpeg",
    timestamp: Date.now() - 10800000
  },
  {
    title: "AMF - Gestion des carrières et rémunérations territoriales",
    link: "https://www.amf.asso.fr",
    pubDate: new Date().toISOString(),
    category: "AMF",
    description: "Dernières actualités sur le statut des agents territoriaux.",
    imageUrl: "https://www.amf.asso.fr/upload/rubriques/36012.jpg",
    timestamp: Date.now() - 14400000
  }
];

const FALLBACK_INTERCO_ARTICLES = [];
const FALLBACK_RSS_ARTICLES = [];

// Route pour récupérer les flux RSS de la Fonction Publique (Lettre du Cadre & AMF)
router.get('/fp-rss', async (req, res) => {
  try {
    const fetch = (await import('node-fetch')).default;
    const articles = [];

    // 1. Fetch Lettre du Cadre (Ressources & Actualités)
    try {
      const xml2js = await import('xml2js');
      const parser = new xml2js.default.Parser();
      const ldcFeeds = [
        "https://www.lettreducadre.fr/ressources/rss",
        "https://www.lettreducadre.fr/rss/"
      ];
      const seenLinks = new Set();

      for (const feedUrl of ldcFeeds) {
        try {
          const ldcRes = await fetch(feedUrl, {
            signal: AbortSignal.timeout(5000),
            headers: {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
            }
          });
          if (ldcRes.ok) {
            const ldcXml = await ldcRes.text();
            const ldcData = await parser.parseStringPromise(ldcXml);
            const ldcItems = ldcData.rss?.channel?.[0]?.item || [];
            
            ldcItems.forEach(it => {
              const link = (it.link?.[0] || '').trim();
              if (!link || seenLinks.has(link)) return;
              seenLinks.add(link);

              const title = (it.title?.[0] || 'Sans titre').trim();
              const pubDate = it.pubDate?.[0] || new Date().toISOString();
              const imageUrl = it.enclosure?.[0]?.['$']?.url || null;
              let category = 'Ressources RH';
              if (Array.isArray(it.category) && it.category.length > 0) {
                const catItem = it.category[0];
                const catStr = typeof catItem === 'string' ? catItem : (catItem._ || '');
                category = catStr.trim() || 'Ressources RH';
              }
              const description = (it.description?.[0] || '').replace(/<[^>]*>/g, '').trim();
              const timestamp = new Date(pubDate).getTime() || Date.now();

              articles.push({
                title,
                link,
                pubDate,
                category,
                description,
                imageUrl,
                timestamp,
                source: 'Lettre du Cadre'
              });
            });
          }
        } catch (feedErr) {
          console.warn(`⚠️ Erreur fetch ${feedUrl}:`, feedErr.message);
        }
      }
      console.log(`✅ Articles Lettre du Cadre scrapés : ${articles.length}`);
    } catch (ldcErr) {
      console.warn("⚠️ Erreur globale Lettre du Cadre RSS:", ldcErr.message);
    }

    // 2. Fetch AMF news
    try {
      const amfUrl = "https://www.amf.asso.fr/page-toute-actualite/36012";
      const amfRes = await fetch(amfUrl, {
        signal: AbortSignal.timeout(5000),
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7'
        }
      });

      if (amfRes.ok) {
        const html = await amfRes.text();
        const decodeHtmlEntities = (str) => {
          if (!str) return '';
          return str
            .replace(/&eacute;/g, 'é')
            .replace(/&egrave;/g, 'è')
            .replace(/&agrave;/g, 'à')
            .replace(/&ugrave;/g, 'ù')
            .replace(/&acir;/g, 'ê')
            .replace(/&acirc;/g, 'â')
            .replace(/&ecirc;/g, 'ê')
            .replace(/&icirc;/g, 'î')
            .replace(/&ocirc;/g, 'ô')
            .replace(/&ucirc;/g, 'û')
            .replace(/&ccedil;/g, 'ç')
            .replace(/&Eacute;/g, 'É')
            .replace(/&rsquo;/g, "'")
            .replace(/&nbsp;/g, ' ')
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"');
        };

        const parseFrenchDate = (dateText) => {
          let pubDate = new Date().toISOString();
          let timestamp = Date.now();
          if (!dateText) return { pubDate, timestamp };

          const dateStrMatch = dateText.split('-')[0].trim();
          const dateParts = dateStrMatch.split(/\s+/);
          if (dateParts.length >= 3) {
            const day = parseInt(dateParts[0], 10);
            const monthName = dateParts[1].toLowerCase().replace(/\./g, '');
            const year = parseInt(dateParts[2], 10);
            const months = {
              'janvier': 0, 'janv': 0, 'février': 1, 'févr': 1, 'fevrier': 1,
              'mars': 2, 'avril': 3, 'avr': 3, 'mai': 4, 'juin': 5,
              'juillet': 6, 'juil': 6, 'août': 7, 'aout': 7, 'septembre': 8,
              'octobre': 9, 'oct': 9, 'novembre': 10, 'nov': 10, 'décembre': 11
            };
            const month = months[monthName];
            if (month !== undefined && !isNaN(day) && !isNaN(year)) {
              const parsedDate = new Date(year, month, day, 12, 0, 0);
              timestamp = parsedDate.getTime();
              pubDate = parsedDate.toISOString();
            }
          }
          return { pubDate, timestamp };
        };

        const parts = html.split(/class\s*=\s*["'][^"']*liste_actu2[^"']*["']/);
        for (let i = 1; i < parts.length; i++) {
          const part = parts[i];
          const linkMatch = part.match(/href=["']([^"']+)["']/);
          let link = linkMatch ? linkMatch[1] : '#';
          if (link.startsWith('/')) {
            link = 'https://www.amf.asso.fr' + link;
          }

          const imgMatch = part.match(/<img[^>]+(?:src|data-src|data-lazy-src|data-original)=["']([^"']+)["']/i);
          let imageUrl = imgMatch ? imgMatch[1].trim() : null;
          if (!imageUrl) {
            const bgMatch = part.match(/background(?:-image)?:\s*url\(['"]?([^'"\)\s]+)['"]?\)/i);
            if (bgMatch) imageUrl = bgMatch[1].trim();
          }

          if (imageUrl) {
            if (imageUrl.startsWith('//')) {
              imageUrl = 'https:' + imageUrl;
            } else if (imageUrl.startsWith('thumbmails/')) {
              imageUrl = 'https://medias.amf.asso.fr/' + imageUrl;
            } else if (imageUrl.startsWith('A201800_')) {
              imageUrl = 'https://medias.amf.asso.fr/thumbmails/' + imageUrl;
            } else if (imageUrl.startsWith('/')) {
              imageUrl = 'https://www.amf.asso.fr' + imageUrl;
            } else if (!imageUrl.startsWith('http://') && !imageUrl.startsWith('https://')) {
              imageUrl = 'https://medias.amf.asso.fr/thumbmails/' + imageUrl;
            }
          }
          if (!imageUrl || imageUrl.includes('632d07975d58b7f5e93d98577155bfa6')) {
            imageUrl = 'https://medias.amf.asso.fr/thumbmails/A201800_a9cf9553a2c7b7854febe18c29f31cac.jpg';
          }

          const titleMatch = part.match(/<h3><a[^>]*>([\s\S]*?)<\/a><\/h3>/i);
          let title = titleMatch ? titleMatch[1] : 'Sans titre';
          title = decodeHtmlEntities(title.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim());

          const descMatch = part.match(/<div class="panel"[^>]*>([\s\S]*?)<\/div>/i);
          let description = descMatch ? descMatch[1] : '';
          description = decodeHtmlEntities(description.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim());

          const dateMatch = part.match(/<div style="font-size:\s*12px;[^>]*>([\s\S]*?)<\/div>/i);
          let dateText = dateMatch ? dateMatch[1] : '';
          dateText = decodeHtmlEntities(dateText.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim());

          const { pubDate, timestamp } = parseFrenchDate(dateText);
          const category = 'AMF';

          articles.push({
            title,
            link,
            pubDate,
            category,
            description,
            imageUrl,
            timestamp,
            source: 'AMF'
          });
        }
      }
    } catch (amfErr) {
      console.warn("⚠️ Erreur fetch AMF:", amfErr.message);
    }

    // Prioritize Lettre du Cadre articles first, then AMF
    const ldcArticles = articles.filter(a => a.source === 'Lettre du Cadre');
    const amfArticles = articles.filter(a => a.source === 'AMF');
    const resultArticles = [...ldcArticles, ...amfArticles].slice(0, 30);

    if (resultArticles.length === 0) {
      return res.status(200).json({ items: FALLBACK_FP_ARTICLES });
    }

    console.log(`✅ Actualités Fonction Publique : ${resultArticles.length} articles récupérés (${ldcArticles.length} Lettre du Cadre, ${amfArticles.length} AMF)`);
    res.json({ items: resultArticles });

  } catch (error) {
    console.warn("⚠️ Erreur FP Route (fallback activé):", error.message);
    res.status(200).json({ items: FALLBACK_FP_ARTICLES });
  }
});

// Cache mémoire stale-if-error pour la Salle de presse CFDT Fonctions publiques (UFFA)
let intercoCache = {
  data: null,
  timestamp: 0,
  ttl: 10 * 60 * 1000
};

const UFFA_BASE = 'https://uffa.cfdt.fr';
const UFFA_PRESS_URL = `${UFFA_BASE}/sinformer/salle-de-presse`;
const UFFA_SITEMAP_URL = `${UFFA_BASE}/sitemap-post.xml`;
const UFFA_GNEWS_URL = 'https://news.google.com/rss/search?q=site:uffa.cfdt.fr&hl=fr&gl=FR&ceid=FR:fr';
const UFFA_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function decodeUffaEntities(str) {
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

function stripUffaHtml(html) {
  return decodeUffaEntities(String(html || '').replace(/<[^>]*>/g, ' '));
}

function toUffaAbsoluteUrl(url) {
  if (!url) return null;
  const trimmed = String(url).trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${UFFA_BASE}${trimmed}`;
  return `${UFFA_BASE}/${trimmed}`;
}

function inferUffaCategory(title) {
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

function parseUffaSitemapDates(xml) {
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

// Route pour récupérer les communiqués CFDT Fonctions publiques (Salle de presse UFFA)
router.get('/interco-rss', async (req, res) => {
  try {
    const now = Date.now();
    if (intercoCache.data && (now - intercoCache.timestamp < intercoCache.ttl)) {
      return res.status(200).json({ items: intercoCache.data, cached: true });
    }

    let result = null;

    // 1. Source primaire : https://uffa.cfdt.fr/sinformer/salle-de-presse + sitemap-post.xml
    try {
      const [pageRes, sitemapRes] = await Promise.allSettled([
        globalThis.fetch(UFFA_PRESS_URL, {
          signal: AbortSignal.timeout(5000),
          headers: {
            'User-Agent': UFFA_UA,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8'
          }
        }),
        globalThis.fetch(UFFA_SITEMAP_URL, {
          signal: AbortSignal.timeout(4000),
          headers: { 'User-Agent': UFFA_UA }
        })
      ]);

      if (pageRes.status === 'fulfilled' && pageRes.value.ok) {
        const html = await pageRes.value.text();
        let dateByUrl = new Map();
        if (sitemapRes.status === 'fulfilled' && sitemapRes.value.ok) {
          dateByUrl = parseUffaSitemapDates(await sitemapRes.value.text());
        }

        const blocks = html.match(/<article[\s\S]*?<\/article>/gi) || [];
        const seen = new Set();
        const articles = [];

        for (const blk of blocks) {
          const titleMatch = blk.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
          const linkMatch = blk.match(/<a[^>]+href=["']([^"']+)["']/i);
          const imgMatch = blk.match(/<img[^>]+src=["']([^"']+)["']/i);

          const title = titleMatch ? stripUffaHtml(titleMatch[1]) : '';
          if (!title) continue;

          const link = toUffaAbsoluteUrl(linkMatch ? linkMatch[1] : '') || UFFA_PRESS_URL;
          const normLink = link.replace(/\/+$/, '');
          if (seen.has(normLink)) continue;
          seen.add(normLink);

          const imageUrl = imgMatch ? toUffaAbsoluteUrl(imgMatch[1]) : null;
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
            category: inferUffaCategory(title),
            description: 'Communiqué de presse CFDT Fonctions publiques (UFFA) — Salle de presse.',
            imageUrl
          });
        }

        const limited = articles.slice(0, 12);
        if (limited.length > 0) {
          result = { items: limited, source: 'uffa-salle-de-presse' };
        }
      }
    } catch {
      // Passer au secours Google News
    }

    // 2. Secours temps réel Google News (site:uffa.cfdt.fr)
    if (!result) {
      try {
        const response = await globalThis.fetch(UFFA_GNEWS_URL, {
          signal: AbortSignal.timeout(5000),
          headers: { 'User-Agent': UFFA_UA }
        });
        if (response.ok) {
          const xmlText = await response.text();
          const xml2js = await import('xml2js');
          const parser = new xml2js.default.Parser();
          const jsonData = await parser.parseStringPromise(xmlText);
          const rawItems = jsonData.rss?.channel?.[0]?.item || [];
          const seen = new Set();
          const articles = [];
          for (const item of rawItems) {
            const rawTitle = decodeUffaEntities(item.title?.[0] || '');
            const title = rawTitle.replace(/\s*[-–—]\s*CFDT$/i, '').trim();
            const key = title.toLowerCase().replace(/[^a-z0-9àâäéèêëîïôöùûüç]+/g, ' ').trim();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            articles.push({
              title,
              link: item.link?.[0] || UFFA_PRESS_URL,
              pubDate: item.pubDate?.[0] || '',
              category: inferUffaCategory(title),
              description: 'Actualité officielle CFDT Fonctions publiques (UFFA).',
              imageUrl: null
            });
          }
          const sorted = articles
            .sort((a, b) => (new Date(b.pubDate).getTime() || 0) - (new Date(a.pubDate).getTime() || 0))
            .slice(0, 10);
          if (sorted.length > 0) result = { items: sorted, source: 'google-news-uffa' };
        }
      } catch {
        // Fallback cache ci-dessous
      }
    }

    if (result && result.items.length > 0) {
      intercoCache = { data: result.items, timestamp: now, ttl: intercoCache.ttl };
      console.log(`✅ ${result.items.length} communiqués CFDT UFFA trouvés (source: ${result.source})`);
      return res.status(200).json({ items: result.items, source: result.source });
    }

    if (intercoCache.data && intercoCache.data.length > 0) {
      return res.status(200).json({ items: intercoCache.data, stale: true });
    }

    console.warn('⚠️ Sources UFFA indisponibles — utilisation des données de secours');
    return res.status(200).json({ items: FALLBACK_INTERCO_ARTICLES });
  } catch (error) {
    console.warn('⚠️ Erreur UFFA RSS (fallback activé):', error.message);
    if (intercoCache.data && intercoCache.data.length > 0) {
      return res.status(200).json({ items: intercoCache.data, stale: true });
    }
    return res.status(200).json({ items: FALLBACK_INTERCO_ARTICLES });
  }
});

// Route pour récupérer les flux RSS (évite les problèmes CORS)
router.get('/rss', async (req, res) => {
  try {
    const fetch = (await import('node-fetch')).default;
    const xml2js = await import('xml2js');
    const parser = new xml2js.default.Parser();
    
    const rssUrl = "https://www.franceinfo.fr/politique.rss";
    console.log(`📡 Récupération du flux RSS: ${rssUrl}`);
    
    const response = await fetch(rssUrl, {
      signal: AbortSignal.timeout(5000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    });
    
    if (!response.ok) {
      console.warn(`⚠️ Erreur fetch RSS (${response.status}) - Utilisation des données de secours`);
      return res.status(200).json({ items: FALLBACK_RSS_ARTICLES });
    }
    
    const xmlText = await response.text();
    const jsonData = await parser.parseStringPromise(xmlText);
    
    const articles = (jsonData.rss?.channel?.[0]?.item || []).slice(0, 10).map((item) => ({
      title: item.title?.[0] || 'Sans titre',
      link: item.link?.[0] || '#',
      pubDate: item.pubDate?.[0] || new Date().toISOString()
    }));
    
    if (articles.length === 0) {
      return res.status(200).json({ items: FALLBACK_RSS_ARTICLES });
    }

    console.log(`✅ ${articles.length} articles RSS trouvés`);
    res.status(200).json({ items: articles });
    
  } catch (error) {
    console.warn("⚠️ Erreur RSS (fallback activé):", error.message);
    res.status(200).json({ items: FALLBACK_RSS_ARTICLES });
  }
});

export default router;
