export interface RawHalfStaffPost {
  id: number;
  title: string;
  content: string;
  permalink: string;
  date_start: string;
  date_end: string;
  type: 'Federal' | 'Local' | string;
  state: string;
  thumbnail: string;
  excerpt: string;
}

export interface NormalizedNotice {
  id: string;
  title: string;
  summary: string;
  fullText: string;
  dateStart: string;
  dateEnd: string | null;
  isOngoing: boolean;
  scope: 'federal' | 'state';
  stateCode: string | null;
  stateName: string | null;
  sourceUrl: string;
  sourceLabel: string;
  secondaryUrl: string | null;
  secondaryLabel: string | null;
  thumbnail?: string;
}

export interface FlagStatusPayload {
  fetchedAt: string;
  referenceDate: string;
  latestDatasetDate: string;
  sources: {
    name: string;
    url: string;
    status: 'ok' | 'degraded';
    note?: string;
  }[];
  notices: NormalizedNotice[];
}

export const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
  AS: 'American Samoa',
  GU: 'Guam',
  MP: 'Northern Mariana Islands',
  PR: 'Puerto Rico',
  VI: 'U.S. Virgin Islands',
};

const STATE_PORTAL_URLS: Record<string, { label: string; url: string }> = {
  MN: {
    label: 'MN Governor Flag Status',
    url: 'https://mn.gov/governor/newsroom/flag-status/',
  },
  WI: {
    label: 'WI Dept. of Military Affairs Flag Orders',
    url: 'https://dma.wi.gov/flag-lowering-orders/',
  },
  MD: {
    label: 'MD Secretary of State Flag Status',
    url: 'https://sos.maryland.gov/Pages/Services/Flag-Status.aspx',
  },
  IA: {
    label: 'IA Governor Newsroom & Flag Orders',
    url: 'https://governor.iowa.gov/newsroom',
  },
};

const MAX_RESPONSE_BYTES = 2_500_000; // 2.5 MB limit to prevent memory exhaustion
const MAX_FETCH_REDIRECTS = 3;

function isPrivateIpv4Tuple(a: number, b: number, c: number, d: number): boolean {
  if (a < 0 || a > 255 || b < 0 || b > 255 || c < 0 || c > 255 || d < 0 || d > 255) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

/**
 * Rejects localhost, private/link-local/loopback IP literals, and internal hostnames
 * to provide SSRF defense-in-depth for outbound fetches and redirects.
 */
function isPrivateOrLocalHost(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    return isPrivateIpv4Tuple(
      Number(ipv4Match[1]),
      Number(ipv4Match[2]),
      Number(ipv4Match[3]),
      Number(ipv4Match[4])
    );
  }

  if (host.includes(':')) {
    const v6 = host.split('%')[0];
    if (v6 === '::1' || v6 === '::' || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(v6)) {
      return true;
    }
    if (/^fe[89ab][0-9a-f]:/i.test(v6) || /^f[cd][0-9a-f]{2}:/i.test(v6)) {
      return true;
    }
    const v4MappedDotted = v6.match(/^::ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (v4MappedDotted) {
      return isPrivateIpv4Tuple(
        Number(v4MappedDotted[1]),
        Number(v4MappedDotted[2]),
        Number(v4MappedDotted[3]),
        Number(v4MappedDotted[4])
      );
    }
    const v4MappedHex = v6.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (v4MappedHex) {
      const hi = Number.parseInt(v4MappedHex[1], 16);
      const lo = Number.parseInt(v4MappedHex[2], 16);
      return isPrivateIpv4Tuple((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff);
    }
  }

  return false;
}

function assertSafeHttpsUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error(`Disallowed URL protocol: ${parsed.protocol}`);
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error(`Disallowed private or local host: ${parsed.hostname}`);
  }
  return parsed;
}

/**
 * Validates and normalizes external URLs, strictly allowing only http: and https: schemes
 * and stripping any embedded credentials.
 */
export function sanitizeHttpUrl(
  rawUrl: string | null | undefined,
  fallback: string
): string {
  if (!rawUrl || typeof rawUrl !== 'string') return fallback;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return fallback;
  }
}

/**
 * Safe upstream HTTP text fetcher with strict HTTPS-only SSRF protection,
 * manual redirect validation, timeout, and byte-length cap.
 */
async function safeFetchText(
  url: string,
  options: { timeoutMs?: number; accept?: string; maxBytes?: number } = {}
): Promise<{ ok: boolean; status: number; text: string }> {
  const { timeoutMs = 4500, accept = 'text/html,application/xhtml+xml', maxBytes = MAX_RESPONSE_BYTES } =
    options;

  let currentUrl = assertSafeHttpsUrl(url).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_FETCH_REDIRECTS; hop++) {
      res = await fetch(currentUrl, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; HalfStaffApp/1.0)',
          Accept: accept,
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!location || hop >= MAX_FETCH_REDIRECTS) {
          return { ok: false, status: res.status, text: '' };
        }
        currentUrl = assertSafeHttpsUrl(new URL(location, currentUrl).toString()).toString();
        continue;
      }

      break;
    }

    if (!res) {
      return { ok: false, status: 0, text: '' };
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, text: '' };
    }

    const contentLength = Number.parseInt(res.headers.get('content-length') || '0', 10);
    if (contentLength > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error('Upstream response exceeded size limit');
    }

    if (!res.body) {
      const text = await res.text();
      if (new TextEncoder().encode(text).byteLength > maxBytes) {
        throw new Error('Upstream response exceeded size limit');
      }
      return { ok: true, status: res.status, text };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let totalBytes = 0;
    let text = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error('Upstream response exceeded size limit');
        }
        text += decoder.decode(value, { stream: true });
      }
    }
    text += decoder.decode();

    return { ok: true, status: res.status, text };
  } finally {
    clearTimeout(timer);
  }
}

function isValidHtmlCodePoint(code: number): boolean {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return false;
  if (code >= 0xd800 && code <= 0xdfff) return false;
  if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
    return false;
  }
  return true;
}

export function decodeHtmlEntities(input: string): string {
  const namedEntities: Record<string, string> = {
    '&rsquo;': '’',
    '&lsquo;': '‘',
    '&ldquo;': '“',
    '&rdquo;': '”',
    '&ndash;': '–',
    '&mdash;': '—',
    '&bull;': '•',
    '&hellip;': '…',
    '&apos;': "'",
    '&quot;': '"',
    '&amp;': '&',
    '&nbsp;': ' ',
    '&sect;': '§',
    '&copy;': '©',
    '&reg;': '®',
    '&trade;': '™',
    '&deg;': '°',
    '&lt;': '<',
    '&gt;': '>',
  };

  return input
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return isValidHtmlCodePoint(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return isValidHtmlCodePoint(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&[a-zA-Z]+;/g, (entity) => namedEntities[entity.toLowerCase()] ?? entity)
    .replace(/[\u00A0\u202F]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '');
}

export function stripHtml(html: string): string {
  const withoutChrome = html
    .replace(/<div[^>]*wp-block-whitehouse-topper[\s\S]*?<\/nav>\s*<\/div>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<form[\s\S]*?<\/form>/gi, '')
    .replace(/<select[\s\S]*?<\/select>/gi, '')
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<p>\s*The post\s+[\s\S]*?appeared first on[\s\S]*?<\/p>/gi, '');

  const decoded = decodeHtmlEntities(withoutChrome);

  const withoutTags = decoded
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|h[1-6]|li|tr|section|article|blockquote|layout)>/gi, '\n\n')
    .replace(/<\/?(?:a|strong|b|em|i|span|u|small|sup|sub)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ');

  const urls: string[] = [];
  const withPlaceholders = withoutTags
    .replace(/\*/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    // Protect URLs with linear-time placeholders before punctuation spacing passes
    .replace(/https?:\/\/\S+/gi, (url) => {
      const idx = urls.length;
      urls.push(url);
      return `\uE000URL${idx}\uE001`;
    });

  return withPlaceholders
    // Remove space before punctuation
    .replace(/\s+([,.;:!?])/g, '$1')
    // Add missing space after commas outside URLs
    .replace(/,([A-Za-z])/g, ', $1')
    // Add missing space after closing quote when followed immediately by a word or opening quote
    .replace(/([.!?]["”’'])([A-Za-z"“‘])/g, '$1 $2')
    // Add missing space after sentence punctuation before opening quote
    .replace(/([a-z0-9][.!?])(["“‘][A-Z])/g, '$1 $2')
    // Add missing space after period/exclamation/question mark before a capitalized word (outside URLs/initials)
    .replace(/(?<!\b[A-Z])([.!?])([A-Z][a-z])/g, '$1 $2')
    // Restore protected URLs
    .replace(/\uE000URL(\d+)\uE001/g, (_, idx) => urls[Number(idx)] ?? '')
    // Add missing space before parenthetical years/ranges like Mondale(1977-1981)
    .replace(/([a-z]{2,})\((\d)/g, '$1 ($2)')
    // Add missing space after closing parenthesis before a letter
    .replace(/\)([A-Za-z])/g, ') $1')
    // Normalize cramped time strings like 6:00pm -> 6:00 p.m.
    .replace(/\b(\d{1,2}:\d{2})\s*pm\b/gi, '$1 p.m.')
    .replace(/\b(\d{1,2}:\d{2})\s*am\b/gi, '$1 a.m.')
    // Fix known upstream typos / merged words
    .replace(/\bourNation\b/g, 'our Nation')
    .replace(/\boflife\b/g, 'of life')
    .replace(/\bPlaceat\b/g, 'Place at')
    // Separate concatenated press release headers and datelines
    .replace(/(OFFICE OF THE GOVERNOR)([A-Z])/g, '$1\n$2')
    .replace(/([^\n])(FOR IMMEDIATE RELEASE:?)/gi, '$1\n$2')
    .replace(/(For Immediate Release)([A-Z])/g, '$1\n$2')
    .replace(
      /([a-z0-9.!?])\s*([A-Z]{3,}(?:[\s,]+(?:[A-Z.]+|Wyo\.|Ky\.|S\.D\.|N\.D\.|Pa\.|Va\.|Mass\.|Conn\.|Fla\.|Ill\.|Ind\.|Minn\.|Miss\.|Mo\.|Mont\.|Neb\.|Nev\.|Okla\.|Ore\.|Tenn\.|Tex\.|Vt\.|Wash\.|Wis\.))*\s*(?:\([^)]+\)\s*)?[—–-])/g,
      '$1\n\n$2'
    )
    .replace(/(\([A-Z][A-Za-z\s,.]+\))\s*[—–-]\s*([A-Z])/g, '$1 — $2')
    .replace(/\b([A-Z]{2,}(?:\s+[A-Z]{2,})*)—\s*/g, '$1 — ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripDatelinePrefix(text: string): string {
  return text
    .replace(/^20\d{2}-\d{2}-\d{2}\s+/, '')
    .replace(/^[([][A-Z][A-Za-z\s.,]+[)\]]\s*[—–-]+\s*/, '')
    .replace(
      /^(?:[A-Z]{3,}(?:\s+[A-Z]{2,})*(?:,\s*(?:[A-Z.]+|Wyo\.|Ky\.|S\.D\.|N\.D\.|Pa\.|Va\.|Mass\.|Conn\.|Fla\.|Ill\.|Ind\.|Minn\.|Miss\.|Mo\.|Mont\.|Neb\.|Nev\.|Okla\.|Ore\.|Tenn\.|Tex\.|Vt\.|Wash\.|Wis\.|Ohio|Iowa|Idaho|Maine|Utah|Texas|Alaska|Hawaii))?|Madison|Frankfort|Indianapolis|Topeka|Cheyenne|Pierre|Santa Fe|Richmond|Des Moines|Columbus|Hartford|Boston|Austin|Lansing|Raleigh|Nashville|Atlanta|Tallahassee|Harrisburg|Sacramento|Olympia|Salem|Juneau|Honolulu|Boise|Helena|Bismarck|Lincoln|Oklahoma City|Baton Rouge|Jackson|Montgomery|Little Rock|Jefferson City|Charleston|Annapolis|Dover|Trenton|Albany|Montpelier|Concord|Augusta|Providence|Carson City|Phoenix|Salt Lake City|Denver|Springfield)(?:\s*\([^)]+\))?\s*(?:[—–]+|\s-\s*(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z.]*\s+\d{1,2},?\s+\d{4}\s*[—–-]+\s*)?)\s*/,
      ''
    )
    .trim();
}

function cleanProclamationFullText(rawHtmlOrText: string): string {
  let cleaned = stripHtml(rawHtmlOrText);

  // If the text contains the official presidential header preceded by White House RSS navigation chrome, strip the chrome
  const presHeaderIdx = cleaned.indexOf('BY THE PRESIDENT OF THE UNITED STATES OF AMERICA');
  if (presHeaderIdx > 0) {
    const prefix = cleaned.slice(0, presHeaderIdx);
    if (/Presidential Actions|Select Category|Nominations & Appointments/i.test(prefix)) {
      cleaned = cleaned.slice(presHeaderIdx);
    }
  }

  cleaned = cleaned
    // Strip bracketed or parenthesized raw URLs
    .replace(/\[\s*https?:\/\/[^\s\]]+\s*\]/gi, '')
    .replace(/\(\s*https?:\/\/[^\s)]+\s*\)/gi, '')
    // Strip press release end markers and everything following them
    .replace(/\n*(?:#\s*#\s*#|###)[\s\S]*$/i, '')
    .replace(/\n*Stay (?:Updated|Connected) with the Office of (?:the )?Governor[\s\S]*$/i, '')
    .replace(/\n*SUBSCRIBER SERVICES[\s\S]*$/i, '')
    .replace(/\n*Manage Subscriptions[\s\S]*$/i, '')
    .replace(/\n*This email was sent to[\s\S]*$/i, '')
    .replace(/\n*The post\s+[\s\S]*?appeared first on\s+The White House[\s\S]*$/i, '')
    // Strip Massachusetts / Governor office administrative email sign-off blocks
    .replace(/\n*Thank you,\s*\n+Alex Powell[\s\S]*$/i, '')
    // Strip trailing Connecticut State Capitol mailing address block
    .replace(/\n*State Capitol\s*\n+210 Capitol Avenue\s*\n+Hartford,\s*CT\s*06106[\s\S]*$/i, '')
    // Strip dead anchor-text sentences left behind when HTML links are stripped
    .replace(
      /(?:A copy of the |The )?Governor['’]s proclamation can be found here\s*\./gi,
      ''
    )
    .replace(/An online version of this release is available here\s*\./gi, '')
    .replace(
      /When posted the Presidential Proclamation can be found here,?\s*(?:see the Governor['’]s Status of the Flag here\.?)?/gi,
      ''
    )
    .replace(/Flag status information is available at\s+[^\n]+/gi, '')
    .replace(
      /To receive email alerts anytime the governor orders flags to half[-‑]staff,?\s*visit\s+[^\n]+/gi,
      ''
    )
    .replace(/\n*Read on CT\.gov[^\n]*/gi, '')
    // Strip bare inline URLs and trailing Source references embedded inside paragraphs
    .replace(/\bhttps?:\/\/\S+/gi, '')
    .replace(/\s*(?:See\s+source\s+for\s+full\s+text\.?\s*)?\bSource:\s*[^\n]*/gi, '')
    .replace(/\bSee\s+source\s+for\s+full\s+text\.?/gi, '')
    // Strip leading ISO date on SC notices
    .replace(/^20\d{2}-\d{2}-\d{2}\s+/gm, '')
    // Fix punctuation spacing left after stripping bracketed URLs
    .replace(/\s+([,.;:!?])/g, '$1')
    // Join lines broken immediately after a colon (e.g. Illinois notices "in honor of:\n\nGovernor...")
    .replace(/:\n+(?=[A-Z])/g, ': ')
    // Add clean paragraph breaks before formal proclamation clauses when run together
    .replace(/;\s*(?:and\s+)?(?=WHEREAS\b)/g, ';\n\n')
    .replace(/[.;]\s*(?=NOW,\s*THEREFORE\b)/g, '.\n\n');

  // Filter out line-level press-release metadata, newsletter headers, and Source lines
  const lines = cleaned
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => {
      if (!line) return false;
      if (/Unsubscribe\s*\|\s*Constant Contact Data Notice/i.test(line)) return false;
      if (/^OFFICE OF THE GOVERNOR/i.test(line)) return false;
      if (/★/.test(line) && /Governor/i.test(line)) return false;
      if (/^FOR IMMEDIATE RELEASE:?$/i.test(line)) return false;
      if (/^FOR IMMEDIATE RELEASE:/i.test(line) && line.length < 80) return false;
      if (/^(?:MEDIA )?CONTACT:/i.test(line)) return false;
      if (/^Source:\s*/i.test(line)) return false;
      if (/^Official Document:\s*/i.test(line)) return false;
      if (/^https?:\/\/\S+$/i.test(line)) return false;
      if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(line)) return false;
      if (/^\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}$/.test(line)) return false;
      if (
        /^Proclamations\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2},\s+\d{4}$/i.test(
          line
        )
      ) {
        return false;
      }
      if (
        /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z.]*\s+\d{1,2}(?:st|nd|rd|th)?,?(?:\s+\d{4})?\s+through\s+(?:\(to be determined\)|sunset[^\n]*)\.?$/i.test(
          line
        )
      ) {
        return false;
      }
      return true;
    });

  // Drop leading standalone date, contact name, or redundant press-release headline lines
  while (lines.length > 1) {
    const first = lines[0];
    const isStandaloneDate =
      /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z.]*\s+\d{1,2},?\s+\d{4}$/i.test(
        first
      );
    const isContactLine = /^Contact\b/i.test(first) && first.length < 60;
    const isRedundantHeadline =
      first.length < 130 &&
      !/[.!?”"']$/.test(first) &&
      !/^BY THE PRESIDENT/i.test(first) &&
      !/^A PROCLAMATION/i.test(first) &&
      !/^WHEREAS/i.test(first) &&
      /orders?\s+flags|flags\s+(?:at|to|lowered|flown|fly)|flag\s+lowering|flag\s+order|in\s+honor\s+of|to\s+mourn|directs\s+flags|fallen\s+governor/i.test(
        first
      );

    if (isStandaloneDate || isContactLine || isRedundantHeadline) {
      lines.shift();
    } else {
      break;
    }
  }

  if (lines.length > 0) {
    lines[0] = stripDatelinePrefix(lines[0]);
  }

  return lines.join('\n\n').trim();
}

export function cleanNoticeTitle(rawTitle: string): string {
  let title = decodeHtmlEntities(rawTitle || 'Half-Staff Notice')
    .replace(/\s+/g, ' ')
    .replace(/\s*[—–-]\s*See Source for Full Text$/i, '')
    .trim();

  title = title
    .replace(
      /^Presidential Order\s*[–—-]\s*Flags to Half[- ]Staff\s*(?:as a mark of respect for the memory of\s*|Honoring the Memory of\s*)?/i,
      'Honoring '
    )
    .replace(
      /^Executive Order #\d+\s*[–—-]\s*Flags to Half[- ]Staff\s*(?:in Honor of\s*)?/i,
      'Honoring '
    )
    .replace(
      /^(?:Fly the\s+)?(?:US|U\.S\.|United States)\s+Flags?\s+(?:Flown\s+|Fly\s+)?(?:to|at)\s+Half[- ]Staff(?:\s+for\s+Thirty\s+Days)?(?:\s+on\s+[A-Za-z]+,\s+[A-Za-z]+\s+\d{1,2},\s+\d{4})?\s*(?:[–—-]\s*)?/i,
      ''
    )
    .replace(
      /^Flags?\s+(?:Flown\s+|Fly\s+|Lowered\s+)?(?:to|at)\s+Half[- ]Staff(?:\s+at\s+State\s+Capitol)?(?:\s+on\s+[A-Za-z]+\s+\d{1,2},\s+\d{4},?)?\s*(?:[–—-]\s*)?/i,
      ''
    )
    .replace(/^Half[- ]Staff\s*(?:[–—-]\s*)?/i, '')
    .replace(/:\s*Flags?\s+(?:Lowered\s+to\s+|at\s+)?Half[- ]Staff.*$/i, '')
    .replace(/^Honoring\s+in\s+Honor\s+of\s+/i, 'Honoring ')
    .replace(/^Honoring\s+of\s+/i, 'Honoring ')
    .replace(/^(?:in\s+Honor\s+of|for)\s+/i, 'Honoring ')
    .replace(/^from\s+Until\s+Noon/i, 'Sunrise Until Noon')
    .replace(/^from\s+Sunrise\s+Until\s+Noon/i, 'Sunrise Until Noon')
    .trim();

  if (title) {
    title = title.charAt(0).toUpperCase() + title.slice(1);
  }

  return title || 'Half-Staff Notice';
}

/**
 * Web-standard deterministic hash (no Node Buffer required)
 */
function hashId(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Exact or subdomain hostname match (prevents look-alike hosts such as
 * `whitehouse.gov.attacker.example` from receiving an official label).
 */
function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns a YYYY-MM-DD string only if it represents a real calendar date.
 */
export function toValidIsoDate(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const candidate = raw.trim().slice(0, 10);
  if (!ISO_DATE_RE.test(candidate)) return null;
  const d = new Date(`${candidate}T00:00:00Z`);
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== candidate) return null;
  return candidate;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_NAME_PATTERN =
  'Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?';

function buildIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const candidate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return toValidIsoDate(candidate);
}

function toChicagoIsoDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function toEasternIsoDate(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function parseHumanDateToIso(raw: string): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  const re = new RegExp(`^(${MONTH_NAME_PATTERN})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})$`, 'i');
  const match = cleaned.match(re);
  if (!match) return null;
  const month = MONTH_MAP[match[1].toLowerCase()];
  const day = Number.parseInt(match[2], 10);
  const year = Number.parseInt(match[3], 10);
  if (!month) return null;
  return buildIsoDate(year, month, day);
}

function parseUsNumericDateToIso(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const month = Number.parseInt(m[1], 10);
  const day = Number.parseInt(m[2], 10);
  const year = Number.parseInt(m[3], 10);
  return buildIsoDate(year, month, day);
}

function extractExplicitEndDate(text: string): string | null {
  if (!text) return null;
  const weekdayOpt = '(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?';
  const dateCapture = '([A-Za-z.]+\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})';
  const untilMatch = text.match(
    new RegExp(`until\\s+sunset(?:,|\\s+on)?\\s+${weekdayOpt}${dateCapture}`, 'i')
  );
  if (untilMatch && untilMatch[1]) {
    const parsed = parseHumanDateToIso(untilMatch[1]);
    if (parsed) return parsed;
  }
  const throughMatch = text.match(new RegExp(`through\\s+${weekdayOpt}${dateCapture}`, 'i'));
  if (throughMatch && throughMatch[1]) {
    const parsed = parseHumanDateToIso(throughMatch[1]);
    if (parsed) return parsed;
  }
  return null;
}

export function extractOfficialSource(
  content: string,
  stateCode: string | null,
  scope: 'federal' | 'state'
): {
  url: string | null;
  label: string | null;
} {
  const candidates: Array<{ match: RegExpMatchArray | null; isSource: boolean }> = [
    { match: content.match(/Source:\s*<a[^>]+href=["']([^"']+)["']/i), isSource: true },
    {
      match: content.match(
        /href=["'](https?:\/\/[^/"'\s<]+(?:\.gov|govdelivery\.com)(?:[/?#][^"']*)?)["']/i
      ),
      isSource: false,
    },
    {
      match: content.match(
        /(https?:\/\/[^/"'\s<\]]+(?:\.gov|govdelivery\.com)(?:[/?#][^\s<"'\]]*)?)/i
      ),
      isSource: false,
    },
    { match: content.match(/Source:\s*(https?:\/\/[^\s<"'\])]+)/i), isSource: true },
  ];
  const picked = candidates.find((c) => c.match && c.match[1]);

  if (picked && picked.match && picked.match[1]) {
    const rawUrl = decodeHtmlEntities(picked.match[1]).replace(/[.,;\]]+$/, '');
    const safeUrl = sanitizeHttpUrl(rawUrl, '');
    if (safeUrl) {
      try {
        const parsed = new URL(safeUrl);
        const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
        if (hostMatches(host, 'halfstaff.org') || hostMatches(host, 'flagsexpress.com')) {
          // Skip aggregator self-links so we fall back to official state portals / federal links
        } else if (
          !picked.isSource &&
          !host.endsWith('.gov') &&
          !hostMatches(host, 'govdelivery.com')
        ) {
          // Reject non-.gov / non-govdelivery fallback matches
        } else if (hostMatches(host, 'whitehouse.gov')) {
          return { url: safeUrl, label: 'White House Proclamation' };
        } else if (
          hostMatches(host, 'mn.gov') ||
          (hostMatches(host, 'govdelivery.com') && /MNGOV/.test(parsed.pathname + parsed.search))
        ) {
          return { url: safeUrl, label: 'MN Governor Proclamation' };
        } else if (hostMatches(host, 'govdelivery.com')) {
          return { url: safeUrl, label: `${stateCode || 'Official'} Governor Proclamation` };
        } else {
          return { url: safeUrl, label: `Official Source (${host})` };
        }
      } catch {
        // ignore invalid URL
      }
    }
  }

  if (stateCode && STATE_PORTAL_URLS[stateCode]) {
    return STATE_PORTAL_URLS[stateCode];
  }

  if (scope === 'federal') {
    return {
      url: 'https://www.whitehouse.gov/presidential-actions/proclamations/',
      label: 'White House Proclamations',
    };
  }

  return { url: null, label: null };
}

function isMetadataLine(line: string): boolean {
  const t = line.trim();
  if (t.length < 35) return true;
  if (/^https?:\/\/\S+$/i.test(t)) return true;
  if (/^FOR IMMEDIATE RELEASE/i.test(t)) return true;
  if (/^(?:MEDIA )?CONTACT:/i.test(t)) return true;
  if (/^Office of (?:the )?Governor/i.test(t)) return true;
  if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t)) return true;
  if (/^\d{3}[-.]\d{3}[-.]\d{4}$/.test(t)) return true;
  // Filter out headline/header lines that do not end with sentence punctuation
  if (t.length < 140 && !/[.!?”"']$/.test(t)) return true;
  return false;
}

function buildConciseSummary(
  title: string,
  rawContent: string,
  rawExcerpt: string,
  stateCode: string | null,
  scope: 'federal' | 'state'
): string {
  const cleanContent = cleanProclamationFullText(rawContent);

  const paragraphs = cleanContent
    .split(/\n+/)
    .map((p) => stripDatelinePrefix(p))
    .filter((p) => !isMetadataLine(p));

  const candidate = stripDatelinePrefix(
    (
      paragraphs.find((p) => /half[-‑]staff|lowered|honor|proclaim/i.test(p)) ||
      paragraphs[0] ||
      cleanProclamationFullText(rawExcerpt)
    ).trim()
  );

  if (candidate && candidate.length <= 460) {
    return candidate;
  }

  // Protect common titles, initials, and abbreviations before splitting long paragraphs into sentences
  const protectedCandidate = candidate
    .replace(
      /\b(Gov|Rep|Sen|Rev|Dr|Mr|Mrs|Ms|Jr|Sr|St|Ft|Mt|Lt|Gen|Col|Maj|Capt|Sgt|Cpl|Pfc|Spc|Hon|Dept|No|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec|Mon|Tue|Tues|Wed|Thu|Thur|Thurs|Fri|Sat|Sun)\.\s+/gi,
      '$1.__DOT__'
    )
    .replace(/\b([A-Z])\.\s+/g, '$1.__DOT__')
    .replace(/\b(U\.S|a\.m|p\.m)\.\s+/gi, '$1.__DOT__');

  const rawSentences = protectedCandidate.split(/(?<=[.!?])\s+(?=[A-Z"“])/);
  const sentences = rawSentences.map((s) => s.replace(/\.__DOT__/g, '. ').trim()).filter(Boolean);

  const firstOne = sentences[0] || '';
  const firstTwo = sentences.slice(0, 2).join(' ').trim();

  if (firstTwo && firstTwo.length <= 460) {
    return firstTwo;
  }
  if (firstOne) {
    return firstOne;
  }

  const targetName =
    scope === 'federal'
      ? 'nationwide'
      : `in ${(stateCode && STATE_NAMES[stateCode]) || stateCode || 'this state'}`;
  return `Flags are ordered to half-staff ${targetName}: ${title}.`;
}

export function isInferredOngoingHalfStaffOrder(rawContent: string, rawExcerpt: string): boolean {
  const text = stripHtml(rawContent || rawExcerpt || '');
  if (!text) return false;
  const hasTbdHeader = /through\s+\(to be determined\)|\buntil\s+further\s+notice\b/i.test(text);
  const hasOpenEndedOrder =
    /\b(?:effective\s+)?immediately\b|\buntil\s+further\s+notice\b|\bday\s+of\s+(?:(?:his|her|their)\s+)?(?:interment|funeral|burial)\b/i.test(
      text
    );
  const hasExplicitSingleDay =
    /from\s+sunrise\s+to\s+sunset\s+on\b|sunrise\s+until\s+sunset\s+on\b|\bon\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)/i.test(
      text
    );
  const hasExplicitEndDate =
    /(?:through|until)\s+(?:sunset|sunrise)?\s*(?:on\s+)?(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+)?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z.]*\s+\d{1,2}/i.test(
      text
    );
  return hasTbdHeader && hasOpenEndedOrder && !hasExplicitSingleDay && !hasExplicitEndDate;
}

export function normalizeHalfStaffPost(post: RawHalfStaffPost): NormalizedNotice {
  const cleanTitle = cleanNoticeTitle(post.title || 'Half-Staff Notice');
  const stateCode =
    post.state && STATE_NAMES[post.state.toUpperCase()] ? post.state.toUpperCase() : null;
  const scope: 'federal' | 'state' =
    post.type === 'Federal' && !stateCode ? 'federal' : 'state';

  const dateStart = toValidIsoDate(post.date_start) || '';
  const validEnd = toValidIsoDate(post.date_end);
  // HalfStaff.org often writes date_end === date_start even for open-ended orders whose header
  // still reads "(to be determined)" and whose proclamation has no end date.
  const inferredOngoing =
    Boolean(validEnd && validEnd === dateStart) &&
    isInferredOngoingHalfStaffOrder(post.content || '', post.excerpt || '');
  // Treat missing, "undetermined", malformed, inverted, or inferred-ongoing end dates as ongoing
  const dateEnd = !inferredOngoing && validEnd && validEnd >= dateStart ? validEnd : null;
  const isOngoing = dateEnd === null;

  const official = extractOfficialSource(post.content || '', stateCode, scope);
  const halfStaffPermalink = sanitizeHttpUrl(post.permalink, 'https://halfstaff.org/');

  const sourceUrl = sanitizeHttpUrl(official.url, halfStaffPermalink);
  const sourceLabel = official.label || 'HalfStaff.org Notice';
  const rawSecondaryUrl = official.url
    ? halfStaffPermalink
    : (stateCode && STATE_PORTAL_URLS[stateCode]?.url) || null;
  const secondaryUrl = rawSecondaryUrl ? sanitizeHttpUrl(rawSecondaryUrl, '') || null : null;
  const secondaryLabel = official.url
    ? 'HalfStaff.org'
    : (stateCode && STATE_PORTAL_URLS[stateCode]?.label) || null;

  const summary = buildConciseSummary(
    cleanTitle,
    post.content || '',
    post.excerpt || '',
    stateCode,
    scope
  );
  const cleanedFullText = cleanProclamationFullText(post.content || post.excerpt || '');
  const fullText = cleanedFullText || summary;

  return {
    id: `hs-${Number.isFinite(Number(post.id)) ? Number(post.id) : hashId(cleanTitle)}`,
    title: cleanTitle,
    summary,
    fullText,
    dateStart,
    dateEnd,
    isOngoing,
    scope,
    stateCode,
    stateName: stateCode ? STATE_NAMES[stateCode] || stateCode : null,
    sourceUrl,
    sourceLabel,
    secondaryUrl,
    secondaryLabel,
    thumbnail: post.thumbnail ? sanitizeHttpUrl(post.thumbnail, '') || undefined : undefined,
  };
}

/**
 * Extracts a top-level JSON array substring immediately following `markerRegex`
 * in O(N) time while respecting JSON string literals, escapes, and nested brackets.
 */
export function extractJsonArrayAfter(source: string, markerRegex: RegExp): string | null {
  const safeRegex = markerRegex.global
    ? new RegExp(markerRegex.source, markerRegex.flags.replace('g', ''))
    : markerRegex;
  const match = source.match(safeRegex);
  if (!match || match.index === undefined) return null;

  let start = match.index + match[0].length;
  while (start < source.length && /\s/.test(source[start])) {
    start++;
  }
  if (source[start] !== '[') {
    if (match[0].endsWith('[')) {
      start = match.index + match[0].length - 1;
    } else {
      return null;
    }
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      depth--;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }

  return null;
}

function extractXmlTag(xml: string, tag: string): string {
  const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = xml.match(
    new RegExp(`<${escapedTag}(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/${escapedTag}>`, 'i')
  );
  if (!match || !match[1]) return '';
  return match[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
}

async function fetchHalfStaffOrgNotices(): Promise<{
  notices: NormalizedNotice[];
  ok: boolean;
  note?: string;
}> {
  try {
    const res = await safeFetchText('https://halfstaff.org/', {
      timeoutMs: 6500,
      accept: 'text/html,application/xhtml+xml',
    });
    if (!res.ok) {
      return { notices: [], ok: false, note: `HTTP ${res.status}` };
    }
    const jsonArrayText = extractJsonArrayAfter(res.text, /var\s+posts\s*=\s*/);
    if (!jsonArrayText) {
      return { notices: [], ok: false, note: 'Embedded posts payload not found' };
    }
    const rawPosts: RawHalfStaffPost[] = JSON.parse(jsonArrayText);
    if (!Array.isArray(rawPosts)) {
      return { notices: [], ok: false, note: 'Invalid payload format' };
    }
    const notices = rawPosts
      .filter((p) => p && typeof p === 'object' && toValidIsoDate(p.date_start) !== null)
      .map(normalizeHalfStaffPost);
    return { notices, ok: true };
  } catch {
    return {
      notices: [],
      ok: false,
      note: 'Upstream feed unavailable',
    };
  }
}

async function fetchWhiteHouseProclamations(): Promise<{
  notices: NormalizedNotice[];
  ok: boolean;
  note?: string;
}> {
  try {
    const res = await safeFetchText(
      'https://www.whitehouse.gov/presidential-actions/proclamations/feed/',
      {
        timeoutMs: 6500,
        accept: 'application/rss+xml, application/xml, text/xml',
      }
    );
    if (!res.ok) {
      return { notices: [], ok: false, note: `HTTP ${res.status}` };
    }
    const xml = res.text;
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
    const notices: NormalizedNotice[] = [];

    for (const item of items) {
      if (!/half[-‑\s]staff/i.test(item)) continue;
      const title = cleanNoticeTitle(extractXmlTag(item, 'title'));
      const rawLink = decodeHtmlEntities(extractXmlTag(item, 'link'));
      const link = sanitizeHttpUrl(
        rawLink,
        'https://www.whitehouse.gov/presidential-actions/proclamations/'
      );
      const pubDateRaw = extractXmlTag(item, 'pubDate');
      const contentEncoded = extractXmlTag(item, 'content:encoded');
      const description = extractXmlTag(item, 'description');

      const pubDate = pubDateRaw ? new Date(pubDateRaw) : new Date();
      const pubIso = !isNaN(pubDate.getTime())
        ? toEasternIsoDate(pubDate)
        : toEasternIsoDate(new Date());

      let dateStart = pubIso;
      let dateEnd = pubIso;
      const year = Number.parseInt(pubIso.slice(0, 4), 10);
      if (/Patriot Day/i.test(title)) {
        dateStart = `${year}-09-11`;
        dateEnd = `${year}-09-11`;
      } else if (/Pearl Harbor/i.test(title)) {
        dateStart = `${year}-12-07`;
        dateEnd = `${year}-12-07`;
      } else if (/Peace Officers/i.test(title)) {
        dateStart = `${year}-05-15`;
        dateEnd = `${year}-05-15`;
      } else if (/Fallen Firefighters/i.test(title)) {
        // First Sunday in October
        const oct1 = new Date(Date.UTC(year, 9, 1));
        const day = 1 + ((7 - oct1.getUTCDay()) % 7);
        const iso = buildIsoDate(year, 10, day);
        if (iso) {
          dateStart = iso;
          dateEnd = iso;
        }
      } else if (/Memorial Day/i.test(title)) {
        // Last Monday in May
        const may31 = new Date(Date.UTC(year, 4, 31));
        const day = 31 - ((may31.getUTCDay() + 6) % 7);
        const iso = buildIsoDate(year, 5, day);
        if (iso) {
          dateStart = iso;
          dateEnd = iso;
        }
      }

      const rawBody = contentEncoded || description;
      const plainBody = cleanProclamationFullText(rawBody);
      const explicitEnd = extractExplicitEndDate(plainBody);
      if (explicitEnd) {
        dateEnd = explicitEnd;
      } else {
        const periodMatch = plainBody.match(/for\s+a\s+period\s+of\s+(\d+|thirty)\s+days/i);
        if (periodMatch) {
          const days =
            periodMatch[1].toLowerCase() === 'thirty'
              ? 30
              : Number.parseInt(periodMatch[1], 10);
          if (Number.isFinite(days) && days >= 1 && days <= 365) {
            const startMs = new Date(`${dateStart}T00:00:00Z`).getTime();
            if (!isNaN(startMs)) {
              const computedEnd = toValidIsoDate(
                new Date(startMs + (days - 1) * 86400_000).toISOString().slice(0, 10)
              );
              if (computedEnd) dateEnd = computedEnd;
            }
          }
        }
      }
      if (dateEnd < dateStart) {
        dateEnd = dateStart;
      }

      const summary = buildConciseSummary(title, rawBody, description, null, 'federal');

      notices.push({
        id: `wh-${hashId(link || title)}`,
        title,
        summary,
        fullText: plainBody || summary,
        dateStart,
        dateEnd,
        isOngoing: false,
        scope: 'federal',
        stateCode: null,
        stateName: null,
        sourceUrl: link,
        sourceLabel: 'White House Proclamation',
        secondaryUrl: 'https://halfstaff.org/',
        secondaryLabel: 'HalfStaff.org',
      });
    }

    return { notices, ok: true };
  } catch {
    return {
      notices: [],
      ok: false,
      note: 'Upstream feed unavailable',
    };
  }
}

async function fetchWisconsinDirectNotices(): Promise<{
  notices: NormalizedNotice[];
  ok: boolean;
}> {
  try {
    const res = await safeFetchText(
      'https://dma.wi.gov/wp-json/wp/v2/posts?search=half-staff&per_page=10',
      {
        timeoutMs: 4500,
        accept: 'application/json',
      }
    );
    if (!res.ok) return { notices: [], ok: false };
    const posts: Array<{
      id: number;
      date: string;
      link: string;
      title?: { rendered?: string };
      excerpt?: { rendered?: string };
      content?: { rendered?: string };
    }> = JSON.parse(res.text);
    if (!Array.isArray(posts)) return { notices: [], ok: false };

    const notices: NormalizedNotice[] = [];
    for (const p of posts) {
      const rawTitle = decodeHtmlEntities(p.title?.rendered || '').trim();
      if (!/half[-‑\s]staff/i.test(rawTitle)) continue;

      const cleanTitle = cleanNoticeTitle(rawTitle);
      const excerpt = cleanProclamationFullText(p.excerpt?.rendered || '').replace(/\.+$/, '');
      const bodyContent = cleanProclamationFullText(p.content?.rendered || '');
      const summary = excerpt
        ? `${rawTitle.replace(/\.+$/, '')}. ${excerpt}.`
        : `${rawTitle.replace(/\.+$/, '')}.`;
      const fullText = bodyContent ? `${rawTitle}\n\n${bodyContent}` : summary;

      let dateStart = toValidIsoDate(p.date) || '';
      const dateMatch = excerpt.match(
        new RegExp(`\\b(${MONTH_NAME_PATTERN})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`, 'i')
      );
      if (dateMatch) {
        const parsed = parseHumanDateToIso(dateMatch[0]);
        if (parsed) dateStart = parsed;
      }

      if (!dateStart) continue;

      const explicitEnd =
        extractExplicitEndDate(excerpt) || extractExplicitEndDate(bodyContent);
      const dateEnd = explicitEnd && explicitEnd >= dateStart ? explicitEnd : dateStart;

      notices.push({
        id: `wi-${Number.isFinite(Number(p.id)) ? Number(p.id) : hashId(rawTitle)}`,
        title: cleanTitle || rawTitle,
        summary,
        fullText,
        dateStart,
        dateEnd,
        isOngoing: false,
        scope: 'state',
        stateCode: 'WI',
        stateName: 'Wisconsin',
        sourceUrl: sanitizeHttpUrl(p.link, 'https://dma.wi.gov/flag-lowering-orders/'),
        sourceLabel: 'WI Executive Order',
        secondaryUrl: 'https://dma.wi.gov/flag-lowering-orders/',
        secondaryLabel: 'WI DMA Portal',
      });
    }
    return { notices, ok: true };
  } catch {
    return { notices: [], ok: false };
  }
}

async function fetchMarylandDirectNotices(): Promise<{
  notices: NormalizedNotice[];
  ok: boolean;
}> {
  try {
    const res = await safeFetchText('https://sos.maryland.gov/Pages/Services/PastFlagStatus.aspx', {
      timeoutMs: 4500,
    });
    if (!res.ok) return { notices: [], ok: false };
    const html = res.text;
    const rows = [
      ...html.matchAll(
        /<tr[^>]*>\s*<td class="ms-vb2"><nobr>([^<]+)<\/nobr><\/td><td class="ms-vb2">([\s\S]*?)<\/td><\/tr>/gi
      ),
    ].slice(0, 8);

    const notices: NormalizedNotice[] = [];
    for (const r of rows) {
      const rawDate = r[1].trim();
      const bodyText = cleanProclamationFullText(r[2])
        .replace(/^Flag Status Alert:\s*/i, '')
        .replace(
          /^United States Flag and Maryland Flag (?:will be|are) at Half-Staff\s*\n*/i,
          ''
        )
        .replace(/^Maryland Flag (?:will be|is) at Half-Staff\s*\n*/i, '')
        .trim();

      let dateIso = parseHumanDateToIso(rawDate) || parseUsNumericDateToIso(rawDate);
      if (!dateIso) {
        const parsedDate = new Date(`${rawDate} 12:00:00 UTC`);
        if (!isNaN(parsedDate.getTime())) {
          dateIso = toValidIsoDate(parsedDate.toISOString().slice(0, 10));
        }
      }
      if (!dateIso) continue;

      const explicitEnd = extractExplicitEndDate(bodyText);
      const dateEnd = explicitEnd && explicitEnd >= dateIso ? explicitEnd : dateIso;

      const honorMatch = bodyText.match(
        /(?:in\s+honor\s+and\s+remembrance\s+of|in\s+honor\s+of|for)\s+((?:former\s+)?[A-Z][^.,;]+?)(?:,\s+who|\s+who\s+passed|\s+who\s+died|\.\s+This|\.\s+As|\.$)/i
      );
      const title = honorMatch
        ? `Honoring ${honorMatch[1].replace(/^former\s+/i, 'Former ').trim()}`
        : 'Maryland Flag Half-Staff Order';

      const summary = bodyText.replace(/\n+/g, ' ').trim();

      notices.push({
        id: `md-${dateIso}-${hashId(bodyText || title)}`,
        title,
        summary,
        fullText: bodyText || summary,
        dateStart: dateIso,
        dateEnd,
        isOngoing: false,
        scope: 'state',
        stateCode: 'MD',
        stateName: 'Maryland',
        sourceUrl: 'https://sos.maryland.gov/Pages/Services/PastFlagStatus.aspx',
        sourceLabel: 'MD Secretary of State',
        secondaryUrl: 'https://sos.maryland.gov/Pages/Services/Flag-Status.aspx',
        secondaryLabel: 'MD Flag Status',
      });
    }
    return { notices, ok: true };
  } catch {
    return { notices: [], ok: false };
  }
}

async function fetchIowaDirectNotices(): Promise<{
  notices: NormalizedNotice[];
  ok: boolean;
}> {
  try {
    const res = await safeFetchText('https://governor.iowa.gov/newsroom', {
      timeoutMs: 4500,
    });
    if (!res.ok) return { notices: [], ok: false };
    const html = res.text;
    const items = [
      ...html.matchAll(
        /<a href="(\/press-release\/[^"]+)"[^>]*><span[^>]*>([^<]+)<\/span>\s*<\/a>(?:(?!<a\s+href="\/press-release\/|<\/article>)[\s\S])*?<p class="content-teaser-content--body">\s*([\s\S]*?)\s*<\/p>/gi
      ),
    ];

    const notices: NormalizedNotice[] = [];
    for (const item of items) {
      const relUrl = item[1];
      const rawTitle = decodeHtmlEntities(item[2]).trim();
      const rawBody = cleanProclamationFullText(item[3]).trim();
      if (!/half[-‑\s]staff/i.test(rawTitle + ' ' + rawBody)) continue;

      const urlDateMatch = relUrl.match(/\/press-release\/(\d{4}-\d{2}-\d{2})\//);
      let dateStart =
        (urlDateMatch && toValidIsoDate(urlDateMatch[1])) || toChicagoIsoDate(new Date());
      let dateEnd = dateStart;

      const rangeMatch = rawBody.match(
        /from\s+sunrise\s+on\s+(\d{1,2}\/\d{1,2}\/\d{4}),?\s+until\s+sunset\s+on\s+(\d{1,2}\/\d{1,2}\/\d{4})/i
      );
      if (rangeMatch) {
        const d1 = parseUsNumericDateToIso(rangeMatch[1]);
        const d2 = parseUsNumericDateToIso(rangeMatch[2]);
        if (d1) dateStart = d1;
        if (d2) dateEnd = d2;
        if (dateEnd < dateStart) dateEnd = dateStart;
      }

      const honorMatch =
        rawTitle.match(/remembrance of\s+(.+)$/i) || rawTitle.match(/honor of\s+(.+)$/i);
      const cleanTitle = honorMatch ? `Honoring ${honorMatch[1]}` : cleanNoticeTitle(rawTitle);

      let safeSourceUrl = 'https://governor.iowa.gov/newsroom';
      try {
        const resolved = new URL(relUrl, 'https://governor.iowa.gov');
        if (resolved.origin === 'https://governor.iowa.gov') {
          safeSourceUrl = resolved.toString();
        }
      } catch {
        // fallback to newsroom URL
      }

      notices.push({
        id: `ia-${dateStart}-${hashId(relUrl)}`,
        title: cleanTitle,
        summary: rawBody,
        fullText: rawBody || rawTitle,
        dateStart,
        dateEnd,
        isOngoing: false,
        scope: 'state',
        stateCode: 'IA',
        stateName: 'Iowa',
        sourceUrl: safeSourceUrl,
        sourceLabel: 'IA Governor Press Release',
        secondaryUrl: 'https://governor.iowa.gov/newsroom',
        secondaryLabel: 'IA Governor Newsroom',
      });
    }
    return { notices, ok: true };
  } catch {
    return { notices: [], ok: false };
  }
}

export function parseFlagsExpressDateRange(
  datePart: string,
  fallbackYear: number
): { dateStart: string; dateEnd: string | null; isOngoing: boolean } | null {
  const normalized = decodeHtmlEntities(datePart || '')
    .replace(/[–—]/g, '-')
    .replace(/\b(\d{1,2})(?:st|nd|rd|th)\b/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return null;

  const tokenRe = new RegExp(
    `\\b(${MONTH_NAME_PATTERN})\\.?\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?\\b`,
    'gi'
  );
  const tokens: Array<{ month: number; day: number; year?: number }> = [];
  for (const m of normalized.matchAll(tokenRe)) {
    const month = MONTH_MAP[m[1].toLowerCase()];
    const day = Number.parseInt(m[2], 10);
    const year = m[3] ? Number.parseInt(m[3], 10) : undefined;
    if (month && Number.isFinite(day)) {
      tokens.push({ month, day, year });
    }
  }

  const hasOpenEndedPhrase =
    /until\s+further\s+notice|to\s+be\s+determined|ongoing|indefinit|day\s+of\s+(?:interment|funeral|burial)|further\s+order/i.test(
      normalized
    ) ||
    (/^(?:Beginning|Starting|Effective\s+Immediately)\b/i.test(normalized) && tokens.length < 2);

  if (hasOpenEndedPhrase && tokens.length >= 1) {
    const first = tokens[0];
    const dateStart = buildIsoDate(first.year ?? fallbackYear, first.month, first.day);
    if (!dateStart) return null;
    return { dateStart, dateEnd: null, isOngoing: true };
  }

  if (tokens.length >= 2) {
    const tok1 = tokens[0];
    const tok2 = tokens[1];
    const year2 =
      tok2.year ??
      (tok1.year !== undefined
        ? tok2.month < tok1.month
          ? tok1.year + 1
          : tok1.year
        : fallbackYear);
    const year1 = tok1.year ?? (tok1.month > tok2.month ? year2 - 1 : year2);
    const dateStart = buildIsoDate(year1, tok1.month, tok1.day);
    const rawEnd = buildIsoDate(year2, tok2.month, tok2.day);
    if (!dateStart || !rawEnd) return null;
    const dateEnd = rawEnd < dateStart ? dateStart : rawEnd;
    return { dateStart, dateEnd, isOngoing: false };
  }

  const sameMonthRangeRe = new RegExp(
    `\\b(${MONTH_NAME_PATTERN})\\.?\\s+(\\d{1,2})\\s*-\\s*(\\d{1,2})(?:,?\\s+(\\d{4}))?\\b`,
    'i'
  );
  const sameMonthMatch = normalized.match(sameMonthRangeRe);
  if (sameMonthMatch) {
    const month = MONTH_MAP[sameMonthMatch[1].toLowerCase()];
    const day1 = Number.parseInt(sameMonthMatch[2], 10);
    const day2 = Number.parseInt(sameMonthMatch[3], 10);
    const year = sameMonthMatch[4] ? Number.parseInt(sameMonthMatch[4], 10) : fallbackYear;
    if (month) {
      const dateStart = buildIsoDate(year, month, day1);
      const rawEnd = buildIsoDate(year, month, day2);
      if (!dateStart || !rawEnd) return null;
      const dateEnd = rawEnd < dateStart ? dateStart : rawEnd;
      return { dateStart, dateEnd, isOngoing: false };
    }
  }

  if (tokens.length === 1) {
    const only = tokens[0];
    const dateStart = buildIsoDate(only.year ?? fallbackYear, only.month, only.day);
    if (!dateStart) return null;
    return { dateStart, dateEnd: dateStart, isOngoing: false };
  }

  return null;
}

export function resolveJurisdictionFromName(rawLocation: string): {
  scope: 'federal' | 'state';
  stateCode: string | null;
  stateName: string | null;
} | null {
  const normalized = decodeHtmlEntities(rawLocation || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['’`.,]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  if (!normalized) return null;

  if (
    normalized === 'entire united states' ||
    normalized === 'united states' ||
    normalized === 'united states of america' ||
    normalized === 'us' ||
    normalized === 'usa' ||
    normalized === 'national' ||
    normalized === 'nationwide'
  ) {
    return { scope: 'federal', stateCode: null, stateName: null };
  }

  const aliases: Record<string, string> = {
    'washington dc': 'DC',
    'washington d c': 'DC',
    dc: 'DC',
    'district of columbia': 'DC',
    'virgin islands': 'VI',
    'us virgin islands': 'VI',
  };
  if (aliases[normalized]) {
    const code = aliases[normalized];
    return { scope: 'state', stateCode: code, stateName: STATE_NAMES[code] || code };
  }

  for (const [code, name] of Object.entries(STATE_NAMES)) {
    const cleanName = name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/['’`.]/g, '')
      .toLowerCase();
    if (normalized === code.toLowerCase() || normalized === cleanName) {
      return { scope: 'state', stateCode: code, stateName: name };
    }
  }

  return null;
}

function formatSubjectAsTitle(subject: string): string {
  const trimmed = subject.replace(/\s+/g, ' ').replace(/[,:;.\s]+$/, '').trim();
  if (!trimmed) return '';
  if (/^(?:Honoring|Remembering|For)\s+/i.test(trimmed)) {
    return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  }
  if (
    /\b(?:Remembrance\s+Day|Memorial\s+Day|Patriot\s+Day|Veterans\s+Day|Observance|Tragedy|Victims|Anniversary|Parade|Shooting|Attacks?)\b/.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  return `Honoring ${trimmed}`;
}

function extractFlagsExpressTitle(
  articleUrl: string,
  bodyText: string,
  stateName: string | null,
  scope: 'federal' | 'state'
): string {
  const honorRe = new RegExp(
    `\\b(?:in\\s+honor\\s+(?:and\\s+remembrance\\s+)?of|in\\s+memory\\s+of|in\\s+remembrance\\s+of)\\s+((?:(?!\\s+who\\b|,\\s*(?:Governor|Gov\\.)\\b|\\s+on\\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|${MONTH_NAME_PATTERN})\\b|[;\\n…])(?:[^.]|\\.(?=[A-Za-z]\\.?))){4,80}?)(?:,\\s*(?:Governor|Gov\\.|who)\\b|\\s+who\\b|\\s+on\\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|${MONTH_NAME_PATTERN})\\b|\\.(?!S\\.)|[;\\n]|$)`,
    'i'
  );
  const honorMatch = bodyText.match(honorRe);
  if (honorMatch && honorMatch[1]) {
    const matchEnd = (honorMatch.index ?? 0) + honorMatch[0].length;
    const afterMatch = bodyText.slice(matchEnd).trim();
    const isTruncatedAtEllipsis =
      /^(?:…|\.\.\.)/.test(afterMatch) ||
      (afterMatch === '' && /(?:…|\.\.\.)$/.test(bodyText.trim()));
    if (!isTruncatedAtEllipsis) {
      const formatted = formatSubjectAsTitle(honorMatch[1]);
      if (formatted && formatted.length <= 85) return formatted;
    }
  }

  try {
    const parsed = new URL(articleUrl);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const lastSegment = segments[segments.length - 1] || '';
    if (lastSegment && !/half[-]?staff|alert/i.test(lastSegment)) {
      let slugText = decodeURIComponent(lastSegment).replace(/[-_]+/g, ' ').trim();
      if (slugText && slugText === slugText.toLowerCase()) {
        slugText = slugText.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
      }
      const formatted = formatSubjectAsTitle(slugText);
      if (formatted) return formatted;
    }
  } catch {
    // ignore malformed URL
  }

  return scope === 'federal'
    ? 'U.S. Flag Half-Staff Order'
    : `${stateName || 'State'} Flag Half-Staff Order`;
}

async function fetchFlagsExpressNotices(): Promise<{
  notices: NormalizedNotice[];
  ok: boolean;
  note?: string;
  articleUrlsById: Record<string, string>;
}> {
  try {
    const res = await safeFetchText('https://flagsexpress.com/blog/flags-half-staff/', {
      timeoutMs: 5500,
      accept: 'text/html,application/xhtml+xml',
    });
    if (!res.ok) {
      return { notices: [], ok: false, note: `HTTP ${res.status}`, articleUrlsById: {} };
    }

    const articles = [...res.text.matchAll(/<article class="blog">([\s\S]*?)<\/article>/gi)].map(
      (m) => m[1]
    );
    const notices: NormalizedNotice[] = [];
    const articleUrlsById: Record<string, string> = {};
    const currentYear = new Date().getUTCFullYear();

    for (const article of articles) {
      const titleMatch = article.match(
        /<h3 class="blog-title">\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i
      );
      if (!titleMatch) continue;

      const safeArticleUrl = sanitizeHttpUrl(titleMatch[1], '');
      if (!safeArticleUrl) continue;

      const rawTitle = decodeHtmlEntities(titleMatch[2]).replace(/\s+/g, ' ').trim();
      if (/^Full[- ]Staff\b/i.test(rawTitle) || !/\bHalf[- ]Staff\s+Alert\b/i.test(rawTitle)) {
        continue;
      }

      const parts = rawTitle.split(/\s*[–—-]\s*Half[- ]Staff\s+Alert\s*[–—-]\s*/i);
      if (parts.length < 2) continue;
      const datePart = parts[0].trim();
      const locationPart = parts.slice(1).join(' - ').trim();

      const postedText = (article.match(/<p class="blog-date">([\s\S]*?)<\/p>/i) || [])[1] || '';
      const postedYearMatch = postedText.match(/\bon\s+[A-Za-z]+\s+\d{1,2},\s+(\d{4})\b/i);
      const fallbackYear = postedYearMatch ? Number.parseInt(postedYearMatch[1], 10) : currentYear;

      const dateRange = parseFlagsExpressDateRange(datePart, fallbackYear);
      const jurisdiction = resolveJurisdictionFromName(locationPart);
      if (!dateRange || !jurisdiction) continue;

      const bodyHtml = ((article.match(/<div class="blog-post">([\s\S]*?)<\/div>/i) || [])[1] || '')
        .replace(/<p class="read-more">[\s\S]*?<\/p>/gi, '')
        .trim();
      const bodyText = stripHtml(bodyHtml).replace(/\s+…$/, '…').trim();
      const title = extractFlagsExpressTitle(
        safeArticleUrl,
        bodyText,
        jurisdiction.stateName,
        jurisdiction.scope
      );

      const portal =
        jurisdiction.scope === 'federal'
          ? {
              url: 'https://www.whitehouse.gov/presidential-actions/proclamations/',
              label: 'White House Proclamations',
            }
          : jurisdiction.stateCode && STATE_PORTAL_URLS[jurisdiction.stateCode]
            ? STATE_PORTAL_URLS[jurisdiction.stateCode]
            : null;

      const id = `fe-${(jurisdiction.stateCode || 'us').toLowerCase()}-${dateRange.dateStart}-${hashId(safeArticleUrl)}`;
      const fallbackSummary =
        jurisdiction.scope === 'federal'
          ? `Flags are ordered to half-staff nationwide: ${title}.`
          : `Flags are ordered to half-staff in ${jurisdiction.stateName || 'this state'}: ${title}.`;
      const summary = bodyText || fallbackSummary;

      notices.push({
        id,
        title,
        summary,
        fullText: summary,
        dateStart: dateRange.dateStart,
        dateEnd: dateRange.dateEnd,
        isOngoing: dateRange.isOngoing,
        scope: jurisdiction.scope,
        stateCode: jurisdiction.stateCode,
        stateName: jurisdiction.stateName,
        sourceUrl: portal ? portal.url : safeArticleUrl,
        sourceLabel: portal ? portal.label : 'American Flags Express',
        secondaryUrl: portal ? safeArticleUrl : null,
        secondaryLabel: portal ? 'American Flags Express' : null,
      });

      articleUrlsById[id] = safeArticleUrl;
    }

    return { notices, ok: true, articleUrlsById };
  } catch {
    return { notices: [], ok: false, note: 'Upstream feed unavailable', articleUrlsById: {} };
  }
}

async function enrichFlagsExpressDetail(
  notice: NormalizedNotice,
  articleUrl: string
): Promise<void> {
  try {
    const res = await safeFetchText(articleUrl, {
      timeoutMs: 2500,
      accept: 'text/html,application/xhtml+xml',
    });
    if (!res.ok) return;

    const bodyMatch = res.text.match(
      /<div class="blog-post">([\s\S]*?)<\/div>\s*(?:<ul|<div|<footer|<\/div>)/i
    );
    if (!bodyMatch || !bodyMatch[1]) return;

    const cleanedFullText = cleanProclamationFullText(bodyMatch[1]);
    if (!cleanedFullText || cleanedFullText.length <= notice.fullText.length) return;

    notice.fullText = cleanedFullText;
    notice.summary = buildConciseSummary(
      notice.title,
      bodyMatch[1],
      '',
      notice.stateCode,
      notice.scope
    );

    if (/Flag Half-Staff Order$|^Half-Staff Notice$/i.test(notice.title)) {
      notice.title = extractFlagsExpressTitle(
        articleUrl,
        cleanedFullText,
        notice.stateName,
        notice.scope
      );
    }
  } catch {
    // keep listing excerpt silently on timeout/error
  }
}

export function parseMinnesotaGovernorDates(
  text: string,
  pubIso: string
): { dateStart: string; dateEnd: string | null; isOngoing: boolean } {
  const fallbackYear = Number.parseInt(pubIso.slice(0, 4), 10);
  const pubMonth = Number.parseInt(pubIso.slice(5, 7), 10);

  const resolveMentionedDate = (
    monthName: string,
    dayStr: string,
    yearStr?: string
  ): string | null => {
    const month = MONTH_MAP[monthName.toLowerCase()];
    const day = Number.parseInt(dayStr, 10);
    if (!month) return null;
    const year = yearStr
      ? Number.parseInt(yearStr, 10)
      : month < pubMonth && pubMonth - month >= 6
        ? fallbackYear + 1
        : fallbackYear;
    return buildIsoDate(year, month, day);
  };

  const singleDayRe = new RegExp(
    `(?:from\\s+)?sunrise\\s+(?:to|until)\\s+sunset\\s+on\\s+(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?(${MONTH_NAME_PATTERN})\\.?\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?`,
    'i'
  );
  const singleDayMatch = text.match(singleDayRe);
  if (singleDayMatch) {
    const parsedDay = resolveMentionedDate(
      singleDayMatch[1],
      singleDayMatch[2],
      singleDayMatch[3]
    );
    if (parsedDay) {
      return { dateStart: parsedDay, dateEnd: parsedDay, isOngoing: false };
    }
  }

  const endRe = new RegExp(
    `(?:through|until)\\s+(?:sunset|sunrise)?\\s*(?:on\\s+)?(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?(${MONTH_NAME_PATTERN})\\.?\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?`,
    'i'
  );
  const endMatch = text.match(endRe);
  if (endMatch) {
    const parsedEnd = resolveMentionedDate(endMatch[1], endMatch[2], endMatch[3]);
    if (parsedEnd && parsedEnd >= pubIso) {
      return { dateStart: pubIso, dateEnd: parsedEnd, isOngoing: false };
    }
  }

  return { dateStart: pubIso, dateEnd: null, isOngoing: true };
}

async function fetchMinnesotaGovernorUpdates(): Promise<{
  notices: NormalizedNotice[];
  ok: boolean;
  note?: string;
}> {
  try {
    const res = await safeFetchText('https://bsky.app/profile/governorwalz.mn.gov/rss', {
      timeoutMs: 4500,
      accept: 'application/rss+xml, application/xml, text/xml',
    });
    if (!res.ok) {
      return { notices: [], ok: false, note: `HTTP ${res.status}` };
    }

    const items = [...res.text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
    const notices: NormalizedNotice[] = [];

    for (const item of items) {
      const rawDesc = ((item.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '').trim();
      const text = decodeHtmlEntities(rawDesc)
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .replace(/\r\n/g, '\n')
        .trim();
      if (!text) continue;

      const isFlagOrder =
        /(?:ordered|directed|ordering|directing|lowering|lowered)\s+(?:all\s+)?(?:(?:U\.?S\.?|United\s+States)\s+and\s+Minnesota\s+)?flags?\s+(?:to\s+fly\s+|to\s+be\s+flown\s+|to\s+remain\s+)?(?:at|to)\s+half[-‑ ]staff/i.test(
          text
        ) ||
        /flags?\s+(?:are|will\s+be|to\s+fly|to\s+be\s+flown)\s+at\s+half[-‑ ]staff/i.test(text);
      if (!isFlagOrder) continue;

      const pubDateRaw = ((item.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '').trim();
      const pubDate = pubDateRaw ? new Date(pubDateRaw) : null;
      if (!pubDate || isNaN(pubDate.getTime())) continue;

      const pubIso = toChicagoIsoDate(pubDate);
      const { dateStart, dateEnd, isOngoing } = parseMinnesotaGovernorDates(text, pubIso);

      const rawLink = ((item.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '').trim();
      const safePostLink = sanitizeHttpUrl(
        rawLink,
        'https://bsky.app/profile/governorwalz.mn.gov'
      );

      const honorMatch = text.match(
        /(?:in\s+honor\s+(?:and\s+remembrance\s+)?of|in\s+memory\s+of)\s+([^.!?\n;]+)/i
      );
      const title = honorMatch
        ? `Honoring ${honorMatch[1].replace(/\s+/g, ' ').trim()}`
        : 'Minnesota Flag Half-Staff Order';

      const summary = text.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim();

      notices.push({
        id: `mn-gov-${dateStart}-${hashId(safePostLink || summary)}`,
        title,
        summary,
        fullText: text,
        dateStart,
        dateEnd,
        isOngoing,
        scope: 'state',
        stateCode: 'MN',
        stateName: 'Minnesota',
        sourceUrl: 'https://mn.gov/governor/newsroom/flag-status/',
        sourceLabel: 'MN Governor Flag Status',
        secondaryUrl: safePostLink,
        secondaryLabel: 'MN Governor Official Update',
      });
    }

    return { notices, ok: true };
  } catch {
    return { notices: [], ok: false, note: 'Upstream feed unavailable' };
  }
}

export interface LocationResult {
  stateCode: string | null;
  stateName: string | null;
  source: 'coordinates' | 'cf-edge' | 'ip-lookup' | 'none';
}

export const US_TERRITORY_COUNTRY_CODES = new Set(['PR', 'GU', 'VI', 'AS', 'MP']);

export function normalizeTerritoryCountryCode(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return US_TERRITORY_COUNTRY_CODES.has(code) ? code : null;
}

function normalizeStateCodeCandidate(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  const isoMatch = trimmed.match(/^US-([A-Z]{2})$/);
  const candidate = isoMatch ? isoMatch[1] : trimmed;
  if (candidate.length === 2 && STATE_NAMES[candidate]) {
    return candidate;
  }
  return null;
}

function extractBigDataCloudCode(data: {
  principalSubdivisionCode?: unknown;
  countryCode?: unknown;
}): string | null {
  const rawSubdiv =
    typeof data?.principalSubdivisionCode === 'string'
      ? data.principalSubdivisionCode.trim().toUpperCase()
      : '';
  const rawCountry =
    typeof data?.countryCode === 'string' ? data.countryCode.trim().toUpperCase() : '';

  if (/^US-([A-Z]{2})$/.test(rawSubdiv) || rawCountry === 'US') {
    const stateCode = normalizeStateCodeCandidate(rawSubdiv);
    if (stateCode) return stateCode;
  }
  return normalizeTerritoryCountryCode(rawCountry);
}

/**
 * Resolves the user's U.S. state or territory code using:
 * 1. Exact GPS coordinates (if provided via ?lat=...&lon=...)
 * 2. Cloudflare Workers edge geolocation (request.cf.regionCode / country)
 * 3. Server-side IP geolocation fallback (BigDataCloud & ipwho.is)
 */
export async function resolveUserLocation(options: {
  lat?: number | null;
  lon?: number | null;
  cfRegionCode?: string | null;
  cfCountry?: string | null;
  /**
   * Whether to fall back to an IP lookup performed from the server itself. Only
   * meaningful when the server shares the visitor's network (local dev); on an edge
   * runtime it would geolocate the data center instead of the visitor.
   */
  allowServerIpLookup?: boolean;
}): Promise<LocationResult> {
  const { lat, lon, cfRegionCode, cfCountry, allowServerIpLookup = false } = options;

  // 1. Reverse-geocode explicit GPS coordinates if provided
  if (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  ) {
    try {
      // Reduce precision before forwarding to a third party: ~1 km is plenty to resolve a state
      const coarseLat = lat.toFixed(2);
      const coarseLon = lon.toFixed(2);
      const geoUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
        coarseLat
      )}&longitude=${encodeURIComponent(coarseLon)}&localityLanguage=en`;
      const res = await safeFetchText(geoUrl, {
        timeoutMs: 4000,
        accept: 'application/json',
        maxBytes: 100_000,
      });
      if (res.ok) {
        const data = JSON.parse(res.text);
        const code = extractBigDataCloudCode(data);
        if (code) {
          return {
            stateCode: code,
            stateName: STATE_NAMES[code] || code,
            source: 'coordinates',
          };
        }
      }
    } catch {
      // fall through to Cloudflare edge / IP lookup
    }
  }

  // 2. Cloudflare native edge geolocation (0ms, immune to client blockers)
  const edgeTerritoryCode = normalizeTerritoryCountryCode(cfCountry);
  if (edgeTerritoryCode) {
    return {
      stateCode: edgeTerritoryCode,
      stateName: STATE_NAMES[edgeTerritoryCode] || edgeTerritoryCode,
      source: 'cf-edge',
    };
  }

  if (cfCountry?.trim().toUpperCase() === 'US') {
    const edgeRegionCode = normalizeStateCodeCandidate(cfRegionCode);
    if (edgeRegionCode) {
      return {
        stateCode: edgeRegionCode,
        stateName: STATE_NAMES[edgeRegionCode] || edgeRegionCode,
        source: 'cf-edge',
      };
    }
  }

  if (!allowServerIpLookup) {
    return { stateCode: null, stateName: null, source: 'none' };
  }

  // 3. Server-side IP geolocation fallback (local dev only)
  try {
    const res = await safeFetchText(
      'https://api.bigdatacloud.net/data/reverse-geocode-client?localityLanguage=en',
      {
        timeoutMs: 4000,
        accept: 'application/json',
        maxBytes: 100_000,
      }
    );
    if (res.ok) {
      const data = JSON.parse(res.text);
      const code = extractBigDataCloudCode(data);
      if (code) {
        return {
          stateCode: code,
          stateName: STATE_NAMES[code] || code,
          source: 'ip-lookup',
        };
      }
    }
  } catch {
    // try secondary fallback
  }

  try {
    const res = await safeFetchText('https://ipwho.is/', {
      timeoutMs: 4000,
      accept: 'application/json',
      maxBytes: 100_000,
    });
    if (res.ok) {
      const data = JSON.parse(res.text);
      if (data?.success !== false) {
        const countryCode =
          typeof data?.country_code === 'string' ? data.country_code.trim().toUpperCase() : '';
        const code =
          (countryCode === 'US' ? normalizeStateCodeCandidate(data?.region_code) : null) ||
          normalizeTerritoryCountryCode(data?.country_code);
        if (code) {
          return {
            stateCode: code,
            stateName: STATE_NAMES[code] || code,
            source: 'ip-lookup',
          };
        }
      }
    }
  } catch {
    // ignore
  }

  return { stateCode: null, stateName: null, source: 'none' };
}

const CACHE_TTL_MS = 60_000;
const MIN_FORCE_REFRESH_INTERVAL_MS = 10_000;

let cachedPayload: { data: FlagStatusPayload; fetchedAtMs: number; expiresAt: number } | null =
  null;
// Shared in-flight upstream fetch so concurrent requests never fan out into
// duplicate upstream calls (prevents request amplification against sources).
let inFlight: Promise<FlagStatusPayload> | null = null;

type SourceKey = 'hs' | 'fe' | 'wh' | 'mn' | 'wi' | 'md' | 'ia';
type SourceResult = { notices: NormalizedNotice[]; ok: boolean; note?: string };

const GENERIC_SOURCE_URLS = new Set<string>([
  'https://www.whitehouse.gov/presidential-actions/proclamations/',
  'https://halfstaff.org/',
  'https://flagsexpress.com/blog/flags-half-staff/',
  'https://sos.maryland.gov/Pages/Services/PastFlagStatus.aspx',
  ...Object.values(STATE_PORTAL_URLS).map((s) => s.url),
]);

const BOILERPLATE_STOPWORDS = new Set<string>([
  'flag',
  'flags',
  'order',
  'orders',
  'ordered',
  'direct',
  'directed',
  'directs',
  'proclamation',
  'proclamations',
  'executive',
  'governor',
  'honoring',
  'honor',
  'memory',
  'remembrance',
  'united',
  'states',
  'national',
  'state',
  'buildings',
  'grounds',
  'lowered',
  'lower',
  'flown',
  'flying',
  'immediately',
  'today',
  'sunrise',
  'sunset',
  'through',
  'until',
  'further',
  'notice',
  'alert',
  'chief',
  'officer',
  'police',
  'department',
  'firefighter',
  'former',
  'representative',
  'senator',
  'service',
  'sacrifice',
  'fallen',
  'director',
  'emergency',
  'management',
  'city',
  'county',
  'half',
  'staff',
  'remain',
  'respect',
  'mark',
  'official',
  'public',
  'member',
  'members',
  'community',
  'tragic',
  'tragically',
  'killed',
  'passed',
  'away',
  'died',
  'death',
  'individuals',
  'businesses',
  'organizations',
  'encouraged',
  'join',
  'accordance',
  'presidential',
  'president',
  'america',
  'american',
  'americans',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'january',
  'february',
  'march',
  'april',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'sept',
  '2024',
  '2025',
  '2026',
  '2027',
  ...Object.values(STATE_NAMES)
    .flatMap((name) => name.toLowerCase().split(/\s+/))
    .filter((w) => w.length >= 4),
]);

function extractTokensFromText(text: string): Set<string> {
  const tokens = new Set<string>();
  const normalized = decodeHtmlEntities(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  for (const match of normalized.matchAll(/[a-z0-9]{4,}/g)) {
    const word = match[0];
    if (!BOILERPLATE_STOPWORDS.has(word)) {
      tokens.add(word);
    }
  }
  return tokens;
}

function extractSubjectTokens(notice: NormalizedNotice): Set<string> {
  return extractTokensFromText(`${notice.title} ${notice.summary}`);
}

function countIntersection(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const item of a) {
    if (b.has(item)) count++;
  }
  return count;
}

function isGenericNoticeTitle(title: string): boolean {
  return /Flag Half-Staff Order$|^Half-Staff Notice$/i.test(title.trim());
}

function isTruncatedText(text: string): boolean {
  return /(?:…|\.\.\.|\[\u2026\])$/.test((text || '').trim());
}

function isOfficialSourceUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return hostMatches(host, 'gov') || hostMatches(host, 'govdelivery.com');
  } catch {
    return false;
  }
}

function isAggregatorUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return hostMatches(host, 'halfstaff.org') || hostMatches(host, 'flagsexpress.com');
  } catch {
    return false;
  }
}

function isExplicitSingleDayText(text: string): boolean {
  return /from\s+sunrise\s+(?:to|until)\s+sunset\s+on\b|sunrise\s+(?:to|until)\s+sunset\s+on\b/i.test(
    text || ''
  );
}

function isDirectTriStateNotice(notice: NormalizedNotice): boolean {
  return (
    notice.id.startsWith('wi-') ||
    notice.id.startsWith('md-') ||
    notice.id.startsWith('ia-')
  );
}

function areSameProclamation(a: NormalizedNotice, b: NormalizedNotice): boolean {
  if (a.scope !== b.scope || a.stateCode !== b.stateCode) return false;

  if (
    a.sourceUrl &&
    a.sourceUrl === b.sourceUrl &&
    !GENERIC_SOURCE_URLS.has(a.sourceUrl)
  ) {
    return true;
  }

  const startMsA = new Date(`${a.dateStart}T00:00:00Z`).getTime();
  const startMsB = new Date(`${b.dateStart}T00:00:00Z`).getTime();
  if (isNaN(startMsA) || isNaN(startMsB)) return false;

  const titleTokensA = extractTokensFromText(a.title);
  const titleTokensB = extractTokensFromText(b.title);

  // Direct state dedup (WI/MD/IA): restrict to 2 days and URL / generic title / token overlap
  if (isDirectTriStateNotice(a) || isDirectTriStateNotice(b)) {
    if (Math.abs(startMsA - startMsB) > 2 * 86400_000) {
      return false;
    }
    const aGeneric = isGenericNoticeTitle(a.title) || titleTokensA.size === 0;
    const bGeneric = isGenericNoticeTitle(b.title) || titleTokensB.size === 0;
    return aGeneric || bGeneric || countIntersection(titleTokensA, titleTokensB) >= 1;
  }

  const startDiffDays = Math.abs(startMsA - startMsB) / 86400_000;
  const bStartInsideA = Boolean(a.dateEnd && b.dateStart >= a.dateStart && b.dateStart <= a.dateEnd);
  const aStartInsideB = Boolean(b.dateEnd && a.dateStart >= b.dateStart && a.dateStart <= b.dateEnd);
  if (startDiffDays > 3 && !bStartInsideA && !aStartInsideB) {
    return false;
  }

  if (a.scope === 'federal' && b.scope === 'federal') {
    const aLower = a.title.trim().toLowerCase();
    const bLower = b.title.trim().toLowerCase();
    if (aLower && aLower === bLower) {
      return true;
    }
    if (a.dateStart === b.dateStart) {
      const aPrefix = aLower.slice(0, Math.min(15, aLower.length)).trim();
      const bPrefix = bLower.slice(0, Math.min(15, bLower.length)).trim();
      if (aPrefix && bPrefix && (aLower.includes(bPrefix) || bLower.includes(aPrefix))) {
        return true;
      }
    }
  }

  if (countIntersection(titleTokensA, titleTokensB) >= 1) {
    return true;
  }

  if (isGenericNoticeTitle(a.title) || isGenericNoticeTitle(b.title)) {
    const fullOverlap = countIntersection(extractSubjectTokens(a), extractSubjectTokens(b));
    if (fullOverlap >= 2 || a.dateStart === b.dateStart) {
      return true;
    }
  }

  if (
    a.dateStart === b.dateStart &&
    a.dateEnd &&
    a.dateEnd === b.dateEnd &&
    a.dateEnd > a.dateStart
  ) {
    return true;
  }

  return false;
}

function mergeIntoExisting(existing: NormalizedNotice, incoming: NormalizedNotice): void {
  // Pull start date earlier if another source captured the initial day (within 3 days)
  if (incoming.dateStart && existing.dateStart && incoming.dateStart < existing.dateStart) {
    const diffDays =
      (new Date(`${existing.dateStart}T00:00:00Z`).getTime() -
        new Date(`${incoming.dateStart}T00:00:00Z`).getTime()) /
      86400_000;
    if (diffDays <= 3) {
      existing.dateStart = incoming.dateStart;
    }
  }

  // Upgrade end date & ongoing status cleanly
  if (existing.isOngoing && !incoming.isOngoing && incoming.dateEnd && incoming.dateEnd >= existing.dateStart) {
    existing.dateEnd = incoming.dateEnd;
    existing.isOngoing = false;
  } else if (
    !existing.isOngoing &&
    !incoming.isOngoing &&
    existing.dateEnd &&
    incoming.dateEnd &&
    incoming.dateEnd > existing.dateEnd
  ) {
    existing.dateEnd = incoming.dateEnd;
  } else if (
    !existing.isOngoing &&
    existing.dateEnd === existing.dateStart &&
    incoming.isOngoing &&
    !isExplicitSingleDayText(existing.fullText)
  ) {
    existing.dateEnd = null;
    existing.isOngoing = true;
  }

  // Upgrade title if existing is generic or strictly less specific (without replacing concise titles with long clauses)
  if (!isGenericNoticeTitle(incoming.title) && incoming.title.length <= 75) {
    const existingTitleTokens = extractTokensFromText(existing.title);
    const incomingTitleTokens = extractTokensFromText(incoming.title);
    const containsAllExisting =
      existingTitleTokens.size > 0 &&
      [...existingTitleTokens].every((t) => incomingTitleTokens.has(t));
    if (
      isGenericNoticeTitle(existing.title) ||
      (containsAllExisting &&
        incoming.title.length > existing.title.length &&
        incoming.title.length - existing.title.length <= 25)
    ) {
      existing.title = incoming.title;
    }
  }

  // Prefer fuller, non-truncated proclamation text
  if (
    incoming.fullText &&
    !isTruncatedText(incoming.fullText) &&
    (isTruncatedText(existing.fullText) || incoming.fullText.length > existing.fullText.length + 40)
  ) {
    existing.fullText = incoming.fullText;
  }

  if (
    incoming.summary &&
    !isTruncatedText(incoming.summary) &&
    (isTruncatedText(existing.summary) ||
      (existing.summary.length < 80 && incoming.summary.length > existing.summary.length))
  ) {
    existing.summary = incoming.summary;
  }

  // Prefer official .gov / govdelivery.com primary links while preserving secondary links
  if (isOfficialSourceUrl(incoming.sourceUrl)) {
    if (!isOfficialSourceUrl(existing.sourceUrl)) {
      if (!existing.secondaryUrl && isAggregatorUrl(existing.sourceUrl)) {
        existing.secondaryUrl = existing.sourceUrl;
        existing.secondaryLabel = existing.sourceLabel;
      }
      existing.sourceUrl = incoming.sourceUrl;
      existing.sourceLabel = incoming.sourceLabel;
    } else if (
      GENERIC_SOURCE_URLS.has(existing.sourceUrl) &&
      !GENERIC_SOURCE_URLS.has(incoming.sourceUrl)
    ) {
      existing.sourceUrl = incoming.sourceUrl;
      existing.sourceLabel = incoming.sourceLabel;
    }
  }

  if (!existing.secondaryUrl && incoming.secondaryUrl) {
    existing.secondaryUrl = incoming.secondaryUrl;
    existing.secondaryLabel = incoming.secondaryLabel;
  } else if (!existing.secondaryUrl && incoming.sourceUrl !== existing.sourceUrl) {
    existing.secondaryUrl = incoming.sourceUrl;
    existing.secondaryLabel = incoming.sourceLabel;
  }
}

function upsertMergedNotice(
  merged: NormalizedNotice[],
  incoming: NormalizedNotice
): { notice: NormalizedNotice; inserted: boolean } {
  const existing = merged.find((n) => areSameProclamation(n, incoming));
  if (existing) {
    mergeIntoExisting(existing, incoming);
    return { notice: existing, inserted: false };
  }
  const cloned = { ...incoming };
  merged.push(cloned);
  return { notice: cloned, inserted: true };
}

// Last successful notices per upstream source. When a feed temporarily fails we keep
// serving its last known notices (up to 24h) instead of silently dropping them, which
// would otherwise make the app falsely report "full-staff" during an upstream outage.
const MAX_STALE_FALLBACK_MS = 24 * 60 * 60 * 1000;
const lastGoodNotices: Partial<
  Record<SourceKey, { notices: NormalizedNotice[]; fetchedAtMs: number }>
> = {};

function withLastGood(key: SourceKey, result: SourceResult): SourceResult & { stale: boolean } {
  const now = Date.now();
  if (result.ok) {
    lastGoodNotices[key] = { notices: result.notices, fetchedAtMs: now };
    return { ...result, stale: false };
  }
  const fallback = lastGoodNotices[key];
  if (fallback && now - fallback.fetchedAtMs <= MAX_STALE_FALLBACK_MS) {
    return {
      notices: fallback.notices,
      ok: false,
      note: `${result.note || 'Upstream feed unavailable'} — showing last known data`,
      stale: true,
    };
  }
  if (fallback) {
    delete lastGoodNotices[key];
  }
  return { ...result, stale: false };
}

async function fetchAndBuildFlagStatusPayload(): Promise<FlagStatusPayload> {
  const [hsRaw, feRaw, whRaw, mnRaw, wiRaw, mdRaw, iaRaw] = await Promise.all([
    fetchHalfStaffOrgNotices(),
    fetchFlagsExpressNotices(),
    fetchWhiteHouseProclamations(),
    fetchMinnesotaGovernorUpdates(),
    fetchWisconsinDirectNotices(),
    fetchMarylandDirectNotices(),
    fetchIowaDirectNotices(),
  ]);

  const hsResult = withLastGood('hs', hsRaw);
  const feResult = withLastGood('fe', feRaw);
  const whResult = withLastGood('wh', whRaw);
  const mnResult = withLastGood('mn', mnRaw);
  const wiResult = withLastGood('wi', wiRaw);
  const mdResult = withLastGood('md', mdRaw);
  const iaResult = withLastGood('ia', iaRaw);

  // If all primary feeds are down and nothing is known, refuse to claim a status
  // (the client then shows "Unable to verify" instead of a false "full-staff").
  if (
    !hsRaw.ok &&
    !feRaw.ok &&
    !whRaw.ok &&
    !hsResult.stale &&
    !feResult.stale &&
    !whResult.stale
  ) {
    throw new Error('All primary upstream feeds unavailable');
  }

  const merged: NormalizedNotice[] = hsResult.notices.map((n) => ({ ...n }));

  for (const wh of whResult.notices) {
    upsertMergedNotice(merged, wh);
  }

  const feNewNotices: Array<{ notice: NormalizedNotice; articleUrl: string }> = [];
  for (const fe of feResult.notices) {
    const { notice, inserted } = upsertMergedNotice(merged, fe);
    const articleUrl = feRaw.articleUrlsById[fe.id];
    if (inserted && articleUrl) {
      feNewNotices.push({ notice, articleUrl });
    }
  }

  for (const directNotice of [
    ...mnResult.notices,
    ...wiResult.notices,
    ...mdResult.notices,
    ...iaResult.notices,
  ]) {
    upsertMergedNotice(merged, directNotice);
  }

  const todayDate = new Date();
  const todayIso = toChicagoIsoDate(todayDate);
  const tenDaysAgoIso = toChicagoIsoDate(new Date(todayDate.getTime() - 10 * 86400_000));

  const toEnrich = feNewNotices
    .filter(({ notice }) => {
      const endOrStart = notice.dateEnd || notice.dateStart;
      const isRecentOrActive = notice.isOngoing || endOrStart >= tenDaysAgoIso;
      return isRecentOrActive && isTruncatedText(notice.fullText);
    })
    .slice(0, 4);

  if (toEnrich.length > 0) {
    await Promise.all(
      toEnrich.map(({ notice, articleUrl }) => enrichFlagsExpressDetail(notice, articleUrl))
    );
  }

  merged.sort((a, b) => {
    const startCmp = (b.dateStart || '').localeCompare(a.dateStart || '');
    if (startCmp !== 0) return startCmp;
    return (b.dateEnd || '').localeCompare(a.dateEnd || '');
  });

  const latestDatasetDate =
    merged.reduce((max, n) => (n.dateStart > max ? n.dateStart : max), '') || todayIso;

  const degradedDirectPortals: string[] = [];
  if (!wiResult.ok) degradedDirectPortals.push('WI');
  if (!mdResult.ok) degradedDirectPortals.push('MD');
  if (!iaResult.ok) degradedDirectPortals.push('IA');

  const completedAt = Date.now();
  const payload: FlagStatusPayload = {
    fetchedAt: new Date(completedAt).toISOString(),
    referenceDate: todayIso,
    latestDatasetDate,
    sources: [
      {
        name: 'White House Presidential Proclamations',
        url: 'https://www.whitehouse.gov/presidential-actions/proclamations/',
        status: whResult.ok ? 'ok' : 'degraded',
        note: whResult.note,
      },
      {
        name: 'HalfStaff.org (50-State Aggregator)',
        url: 'https://halfstaff.org/',
        status: hsResult.ok ? 'ok' : 'degraded',
        note: hsResult.note,
      },
      {
        name: 'American Flags Express (50-State Alerts)',
        url: 'https://flagsexpress.com/blog/flags-half-staff/',
        status: feResult.ok ? 'ok' : 'degraded',
        note: feResult.note,
      },
      {
        name: 'MN Governor Official Updates',
        url: 'https://mn.gov/governor/newsroom/flag-status/',
        status: mnResult.ok ? 'ok' : 'degraded',
        note: mnResult.note,
      },
      {
        name: 'Direct State Portals (WI, MD, IA)',
        url: 'https://dma.wi.gov/flag-lowering-orders/',
        status: degradedDirectPortals.length === 0 ? 'ok' : 'degraded',
        note:
          degradedDirectPortals.length > 0
            ? `Degraded: ${degradedDirectPortals.join(', ')}`
            : undefined,
      },
    ],
    notices: merged,
  };

  cachedPayload = {
    data: payload,
    fetchedAtMs: completedAt,
    expiresAt: completedAt + CACHE_TTL_MS,
  };

  return payload;
}

export async function getFlagStatusPayload(
  forceRefresh = false,
  options: { allowInFlightSharing?: boolean } = {}
): Promise<FlagStatusPayload> {
  const now = Date.now();

  if (cachedPayload) {
    const ageMs = now - cachedPayload.fetchedAtMs;
    if (!forceRefresh && cachedPayload.expiresAt > now) {
      return cachedPayload.data;
    }
    // Rate-limit rapid forced cache refreshes without falsifying the fetchedAt timestamp
    if (forceRefresh && ageMs < MIN_FORCE_REFRESH_INTERVAL_MS) {
      return cachedPayload.data;
    }
  }

  if (options.allowInFlightSharing === true) {
    if (inFlight) {
      return inFlight;
    }

    inFlight = fetchAndBuildFlagStatusPayload().finally(() => {
      inFlight = null;
    });

    return inFlight;
  }

  return fetchAndBuildFlagStatusPayload();
}
