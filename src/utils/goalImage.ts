import { GOAL_IMAGES, type GoalTheme } from '../types';

const CACHE_KEY = 'gharkhata_goal_images_v1';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const ALLOWED_IMAGE_HOSTS = new Set([
  'thumb.wikimedia.org',
  'upload.wikimedia.org',
]);

const FILLER_WORDS = new Set([
  'trip',
  'tour',
  'vacation',
  'holiday',
  'holidays',
  'family',
  'fund',
  'saving',
  'savings',
  'goal',
  'goals',
  'plan',
  'planning',
  'new',
  'buy',
  'buying',
  'purchase',
  'my',
  'our',
  'for',
  'to',
  'the',
  'in',
  'at',
  'on',
  'of',
  'and',
  'with',
  'visit',
  'journey',
  'travel',
  'budget',
  'reserve',
  'deposit',
  'downpayment',
  'down',
  'payment',
  'next',
  'year',
  'month',
  'dream',
  'honeymoon',
  'darshan',
  'yatra',
  'getaway',
  'weekend',
]);

// Curated mapping from popular goal / location keywords to crisp Wikipedia landmark/subject titles
const KEYWORD_TO_TOPIC: Array<[RegExp, string]> = [
  [/\btaj\s*mahal\b|\bagra\b/i, 'Taj Mahal'],
  [/\bgoa\b/i, 'Goa'],
  [/\bmanali\b/i, 'Manali, Himachal Pradesh'],
  [/\bshimla\b/i, 'Shimla'],
  [/\bkashmir\b|\bsrinagar\b|\bdal\s*lake\b/i, 'Dal Lake'],
  [/\bladakh\b|\bleh\b|\bpangong\b/i, 'Pangong Tso'],
  [/\bkerala\b|\balleppey\b|\balappuzha\b/i, 'Kerala backwaters'],
  [/\bmunnar\b/i, 'Munnar'],
  [/\bjaipur\b|\bhawa\s*mahal\b/i, 'Hawa Mahal'],
  [/\budaipur\b/i, 'Lake Pichola'],
  [/\bjodhpur\b/i, 'Mehrangarh'],
  [/\bjaisalmer\b/i, 'Jaisalmer Fort'],
  [/\bvaranasi\b|\bkashi\b|\bbanaras\b/i, 'Varanasi'],
  [/\brishikesh\b/i, 'Rishikesh'],
  [/\bharidwar\b/i, 'Haridwar'],
  [/\btirupati\b|\btirumala\b|\bbalaji\b/i, 'Tirumala'],
  [/\bshirdi\b/i, 'Shirdi'],
  [/\bvaishno\s*devi\b/i, 'Vaishno Devi'],
  [/\bkedarnath\b/i, 'Kedarnath Temple'],
  [/\bbadrinath\b/i, 'Badrinath Temple'],
  [/\booty\b/i, 'Ooty'],
  [/\bkodaikanal\b/i, 'Kodaikanal'],
  [/\bcoorg\b|\bkodagu\b/i, 'Kodagu district'],
  [/\bdarjeeling\b/i, 'Darjeeling'],
  [/\bgangtok\b|\bsikkim\b/i, 'Gangtok'],
  [/\bmeghalaya\b|\bshillong\b|\bcherrapunji\b/i, 'Meghalaya'],
  [/\bandaman\b|\bhavelock\b/i, 'Andaman and Nicobar Islands'],
  [/\bnainital\b/i, 'Nainital'],
  [/\bmussoorie\b/i, 'Mussoorie'],
  [/\blonavala\b/i, 'Lonavala'],
  [/\bmahabaleshwar\b/i, 'Mahabaleshwar'],
  [/\bmumbai\b/i, 'Gateway of India'],
  [/\bdelhi\b/i, 'India Gate'],
  [/\bbengaluru\b|\bbangalore\b/i, 'Bengaluru'],
  [/\bkolkata\b/i, 'Victoria Memorial, Kolkata'],
  [/\bhyderabad\b/i, 'Charminar'],
  [/\bchennai\b/i, 'Chennai'],
  [/\bdubai\b|\bburj\s*khalifa\b/i, 'Burj Khalifa'],
  [/\babu\s*dhabi\b/i, 'Abu Dhabi'],
  [/\bbali\b/i, 'Bali'],
  [/\bmaldives\b/i, 'Maldives'],
  [/\bsingapore\b/i, 'Marina Bay Sands'],
  [/\bthailand\b|\bbangkok\b/i, 'Bangkok'],
  [/\bphuket\b/i, 'Phuket province'],
  [/\bvietnam\b/i, 'Hạ Long Bay'],
  [/\bmalaysia\b|\bkuala\s*lumpur\b/i, 'Petronas Towers'],
  [/\bsri\s*lanka\b/i, 'Sigiriya'],
  [/\bnepal\b|\bkathmandu\b/i, 'Kathmandu'],
  [/\bbhutan\b/i, 'Paro Taktsang'],
  [/\bparis\b|\bfrance\b|\beiffel\b/i, 'Eiffel Tower'],
  [/\blondon\b|\buk\b|\bengland\b/i, 'London'],
  [/\bswitzerland\b|\bswiss\b/i, 'Matterhorn'],
  [/\brome\b|\bitaly\b/i, 'Colosseum'],
  [/\bvenice\b/i, 'Venice'],
  [/\bsantorini\b|\bgreece\b/i, 'Santorini'],
  [/\beurope\b/i, 'Eiffel Tower'],
  [/\btokyo\b|\bjapan\b/i, 'Tokyo'],
  [/\bnew\s*york\b|\bnyc\b/i, 'New York City'],
  [/\bcanada\b|\btoronto\b/i, 'Toronto'],
  [/\baustralia\b|\bsydney\b/i, 'Sydney Opera House'],
  [/\broyal\s*enfield\b/i, 'Royal Enfield Classic'],
  [/\bactiva\b/i, 'Honda Activa'],
  [/\biphone\b/i, 'IPhone'],
  [/\bmacbook\b/i, 'MacBook'],
  [/\blaptop\b/i, 'Laptop'],
  [/\b(?:tv|television)\b/i, 'Smart TV'],
  [/\b(?:wedding|marriage|shaadi)\b/i, 'Hindu wedding'],
  [/\b(?:gold|jewellery|jewelry|necklace|ring)\b/i, 'Gold'],
  [/\b(?:scooter|scooty)\b/i, 'Motor scooter'],
  [/\b(?:bike|motorcycle)\b/i, 'Motorcycle'],
  [/\b(?:car|suv|sedan)\b/i, 'Car'],
];

const LOCAL_THEME_PATTERNS: Array<[RegExp, GoalTheme]> = [
  [/\b(?:emergency|rainy\s*day|buffer|safety\s*net|medical|hospital|health\s*fund)\b/i, 'emergency'],
  [/\b(?:diwali|holi|festiv|navratri|durga\s*puja|eid|christmas|pongal|onam)\b/i, 'festival'],
  [/\b(?:education|college|university|school|tuition|fees|degree|mba|study)\b/i, 'education'],
  [/\b(?:home\s*interior|renovation|furniture|kitchen|house\s*deposit|flat\s*deposit|home\s*loan|new\s*home|new\s*house)\b/i, 'home'],
];

export interface GoalImageQueryResult {
  query: string | null;
  useLocalTheme?: GoalTheme;
}

export function extractGoalImageQuery(goalName: string): GoalImageQueryResult {
  const cleaned = (goalName || '').trim();
  if (!cleaned) return { query: null };

  // Check curated landmarks / destinations / products FIRST so e.g. "Goa Family Trip" -> "Goa"
  for (const [pattern, topic] of KEYWORD_TO_TOPIC) {
    if (pattern.test(cleaned)) {
      return { query: topic };
    }
  }

  // Check abstract/local-theme goals so they immediately show our warm editorial local photography
  for (const [pattern, localTheme] of LOCAL_THEME_PATTERNS) {
    if (pattern.test(cleaned)) {
      return { query: null, useLocalTheme: localTheme };
    }
  }

  // General fallback: strip filler words and 4-digit years to extract the location or object name
  const tokens = cleaned
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^\d{4}$/.test(t) && !FILLER_WORDS.has(t.toLowerCase()));

  if (tokens.length === 0) return { query: null };
  return { query: tokens.slice(0, 3).join(' ') };
}

export function isAllowedGoalImageUrl(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  if (url.startsWith('/src/assets/images/') && !url.includes('..')) {
    return true;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isGoodPhotoThumbnail(url: string): boolean {
  if (!isAllowedGoalImageUrl(url)) return false;
  const low = url.toLowerCase();
  if (/\.svg(\?|$)/.test(low)) return false;
  if (/(flag_of_|coat_of_arms|locator|map_of|blank|disambig|logo|icon|symbol|seal_of)/.test(low)) {
    return false;
  }
  return true;
}

interface CacheEntry {
  url: string;
  ts: number;
}

function readCache(): Record<string, CacheEntry> {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CacheEntry>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCacheEntry(key: string, url: string): void {
  try {
    const cache = readCache();
    cache[key] = { url, ts: Date.now() };
    const entries = Object.entries(cache);
    if (entries.length > 80) {
      entries.sort((a, b) => b[1].ts - a[1].ts);
      const trimmed: Record<string, CacheEntry> = {};
      for (const [k, v] of entries.slice(0, 60)) {
        trimmed[k] = v;
      }
      localStorage.setItem(CACHE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

const inFlightRequests = new Map<string, Promise<string>>();

/**
 * Resolves a popular photo matching the savings goal name/location via Wikipedia's
 * CORS-enabled MediaWiki PageImages API (zero API key required), with 7-day localStorage
 * caching and instant fallback to bundled local theme photography.
 */
export async function resolveGoalImage(goalName: string, theme: GoalTheme): Promise<string> {
  const fallback = GOAL_IMAGES[theme] || GOAL_IMAGES.travel;
  const { query, useLocalTheme } = extractGoalImageQuery(goalName);

  if (useLocalTheme) {
    return GOAL_IMAGES[useLocalTheme] || fallback;
  }
  if (!query) {
    return fallback;
  }

  const cacheKey = query.toLowerCase();
  const cache = readCache();
  const hit = cache[cacheKey];
  if (hit && Date.now() - hit.ts < CACHE_TTL_MS && isAllowedGoalImageUrl(hit.url)) {
    return hit.url;
  }

  const pending = inFlightRequests.get(cacheKey);
  if (pending) return pending;

  const promise = (async () => {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6_000);
    try {
      const params = new URLSearchParams({
        action: 'query',
        generator: 'search',
        gsrsearch: query,
        gsrlimit: '4',
        prop: 'pageimages',
        piprop: 'thumbnail',
        pithumbsize: '800',
        format: 'json',
        origin: '*',
      });
      const resp = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
        signal: controller.signal,
      });
      if (!resp.ok) return fallback;

      const data = (await resp.json()) as {
        query?: {
          pages?: Record<string, { index?: number; thumbnail?: { source?: string } }>;
        };
      };
      const pages = Object.values(data.query?.pages || {}).sort(
        (a, b) => (a.index ?? 99) - (b.index ?? 99)
      );
      const match = pages.find((p) => p.thumbnail?.source && isGoodPhotoThumbnail(p.thumbnail.source));
      if (match?.thumbnail?.source) {
        writeCacheEntry(cacheKey, match.thumbnail.source);
        return match.thumbnail.source;
      }
      return fallback;
    } catch {
      return fallback;
    } finally {
      clearTimeout(timeoutId);
      inFlightRequests.delete(cacheKey);
    }
  })();

  inFlightRequests.set(cacheKey, promise);
  return promise;
}
