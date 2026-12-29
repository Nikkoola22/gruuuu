import type { IntercoNewsItem } from '../hooks/useNewsFeeds.ts';
import { getFallbackIntercoImage } from '../hooks/useNewsFeeds.ts';

const CACHE_KEY = 'cfdt_uffa_salle_presse_v3';
const CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes de cache
const DEFAULT_UFFA_URL = 'https://uffa.cfdt.fr/sinformer/salle-de-presse';

interface CacheData {
  timestamp: number;
  items: IntercoNewsItem[];
}

/**
 * Récupère les derniers communiqués de presse depuis https://uffa.cfdt.fr/sinformer/salle-de-presse
 * via la route backend same-origin (/api/interco-rss), conforme à la politique CSP.
 */
export async function scrapeInterco9Cards(baseUrl = ''): Promise<IntercoNewsItem[]> {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) {
      const parsed: CacheData = JSON.parse(cached);
      if (Date.now() - parsed.timestamp < CACHE_TTL_MS && Array.isArray(parsed.items) && parsed.items.length > 0) {
        return parsed.items.slice(0, 10);
      }
    }
  } catch {
    // Continuer vers la récupération live
  }

  try {
    const res = await fetch('/api/interco-rss', { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.items) && data.items.length > 0) {
        const fromApi: IntercoNewsItem[] = data.items
          .map((it: {
            title?: string;
            link?: string;
            pubDate?: string;
            category?: string;
            categories?: string[];
            description?: string;
            imageUrl?: string;
            thumbnail?: string;
            enclosure?: { link?: string };
          }) => {
            const title = (it.title || '').replace(/^•\s*/, '').trim();
            const category = it.category || (it.categories && it.categories[0]) || 'Salle de presse CFDT';
            const rawImg = it.imageUrl || it.thumbnail || it.enclosure?.link;
            const img = rawImg && !rawImg.includes('logo-cfdt')
              ? rawImg
              : getFallbackIntercoImage(title, category, baseUrl);
            return {
              title,
              link: it.link || DEFAULT_UFFA_URL,
              pubDate: it.pubDate || '',
              category,
              description: (it.description || '').replace(/<[^>]*>/g, '').trim().substring(0, 180),
              imageUrl: img
            };
          })
          .filter((item: IntercoNewsItem) => item.title.length > 0)
          .slice(0, 10);

        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ timestamp: Date.now(), items: fromApi }));
        } catch {
          // Ignorer si localStorage plein
        }
        return fromApi;
      }
    }
  } catch {
    // Retourner [] pour laisser useNewsFeeds utiliser le fallback hors-ligne
  }

  return [];
}
