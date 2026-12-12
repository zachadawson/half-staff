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

export interface StateOption {
  code: string;
  name: string;
  group: 'state' | 'territory';
}

export const US_STATES: StateOption[] = [
  { code: 'AL', name: 'Alabama', group: 'state' },
  { code: 'AK', name: 'Alaska', group: 'state' },
  { code: 'AZ', name: 'Arizona', group: 'state' },
  { code: 'AR', name: 'Arkansas', group: 'state' },
  { code: 'CA', name: 'California', group: 'state' },
  { code: 'CO', name: 'Colorado', group: 'state' },
  { code: 'CT', name: 'Connecticut', group: 'state' },
  { code: 'DE', name: 'Delaware', group: 'state' },
  { code: 'FL', name: 'Florida', group: 'state' },
  { code: 'GA', name: 'Georgia', group: 'state' },
  { code: 'HI', name: 'Hawaii', group: 'state' },
  { code: 'ID', name: 'Idaho', group: 'state' },
  { code: 'IL', name: 'Illinois', group: 'state' },
  { code: 'IN', name: 'Indiana', group: 'state' },
  { code: 'IA', name: 'Iowa', group: 'state' },
  { code: 'KS', name: 'Kansas', group: 'state' },
  { code: 'KY', name: 'Kentucky', group: 'state' },
  { code: 'LA', name: 'Louisiana', group: 'state' },
  { code: 'ME', name: 'Maine', group: 'state' },
  { code: 'MD', name: 'Maryland', group: 'state' },
  { code: 'MA', name: 'Massachusetts', group: 'state' },
  { code: 'MI', name: 'Michigan', group: 'state' },
  { code: 'MN', name: 'Minnesota', group: 'state' },
  { code: 'MS', name: 'Mississippi', group: 'state' },
  { code: 'MO', name: 'Missouri', group: 'state' },
  { code: 'MT', name: 'Montana', group: 'state' },
  { code: 'NE', name: 'Nebraska', group: 'state' },
  { code: 'NV', name: 'Nevada', group: 'state' },
  { code: 'NH', name: 'New Hampshire', group: 'state' },
  { code: 'NJ', name: 'New Jersey', group: 'state' },
  { code: 'NM', name: 'New Mexico', group: 'state' },
  { code: 'NY', name: 'New York', group: 'state' },
  { code: 'NC', name: 'North Carolina', group: 'state' },
  { code: 'ND', name: 'North Dakota', group: 'state' },
  { code: 'OH', name: 'Ohio', group: 'state' },
  { code: 'OK', name: 'Oklahoma', group: 'state' },
  { code: 'OR', name: 'Oregon', group: 'state' },
  { code: 'PA', name: 'Pennsylvania', group: 'state' },
  { code: 'RI', name: 'Rhode Island', group: 'state' },
  { code: 'SC', name: 'South Carolina', group: 'state' },
  { code: 'SD', name: 'South Dakota', group: 'state' },
  { code: 'TN', name: 'Tennessee', group: 'state' },
  { code: 'TX', name: 'Texas', group: 'state' },
  { code: 'UT', name: 'Utah', group: 'state' },
  { code: 'VT', name: 'Vermont', group: 'state' },
  { code: 'VA', name: 'Virginia', group: 'state' },
  { code: 'WA', name: 'Washington', group: 'state' },
  { code: 'WV', name: 'West Virginia', group: 'state' },
  { code: 'WI', name: 'Wisconsin', group: 'state' },
  { code: 'WY', name: 'Wyoming', group: 'state' },
  { code: 'DC', name: 'District of Columbia', group: 'territory' },
  { code: 'PR', name: 'Puerto Rico', group: 'territory' },
  { code: 'GU', name: 'Guam', group: 'territory' },
  { code: 'VI', name: 'U.S. Virgin Islands', group: 'territory' },
  { code: 'AS', name: 'American Samoa', group: 'territory' },
  { code: 'MP', name: 'Northern Mariana Islands', group: 'territory' },
];

export const US_STATES_ONLY = US_STATES.filter((s) => s.group === 'state');
export const US_TERRITORIES_AND_DC = US_STATES.filter((s) => s.group === 'territory');

export const VALID_STATE_CODES = new Set(US_STATES.map((s) => s.code));
export const US_TERRITORY_COUNTRY_CODES = new Set(['PR', 'GU', 'VI', 'AS', 'MP']);

export const STATE_OFFICIAL_LINKS: Record<string, { label: string; url: string }> = {
  MN: {
    label: 'MN Governor Flag Status',
    url: 'https://mn.gov/governor/newsroom/flag-status/',
  },
  WI: {
    label: 'WI DMA Flag Orders',
    url: 'https://dma.wi.gov/flag-lowering-orders/',
  },
  MD: {
    label: 'MD Secretary of State Flag Status',
    url: 'https://sos.maryland.gov/Pages/Services/Flag-Status.aspx',
  },
  IA: {
    label: 'IA Governor Newsroom',
    url: 'https://governor.iowa.gov/newsroom',
  },
};

/**
 * Returns the user's local calendar date in YYYY-MM-DD format so evening hours
 * in U.S. timezones do not prematurely roll over to tomorrow's UTC date.
 */
export function getLocalDateIso(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Formats a fetchedAt timestamp into a compact human-readable freshness string.
 */
export function formatRelativeTime(isoTimestamp: string | null | undefined, nowMs = Date.now()): string {
  if (!isoTimestamp) return '';
  const ts = new Date(isoTimestamp).getTime();
  if (isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Updated just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Updated ${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `Updated ${diffHr}h ago`;
  return `Updated ${new Date(ts).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })}`;
}

/**
 * Ensures any external URL rendered into an href or calendar file uses http: or https:.
 */
export function toSafeHttpUrl(
  rawUrl: string | null | undefined,
  fallback = 'https://halfstaff.org/'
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

export function isNoticeActiveOnDate(notice: NormalizedNotice, targetDateIso: string): boolean {
  if (!notice.dateStart) return false;
  if (notice.dateEnd) {
    return targetDateIso >= notice.dateStart && targetDateIso <= notice.dateEnd;
  }
  const target = new Date(targetDateIso + 'T00:00:00Z');
  const start = new Date(notice.dateStart + 'T00:00:00Z');
  if (isNaN(target.getTime()) || isNaN(start.getTime())) return false;
  const diffDays = (target.getTime() - start.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays >= 0 && diffDays <= 30;
}

function parseValidDateIso(dateIso: string | null | undefined): Date | null {
  if (!dateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null;
  const d = new Date(dateIso + 'T12:00:00');
  return isNaN(d.getTime()) ? null : d;
}

export function formatDateRange(dateStart: string, dateEnd: string | null, isOngoing: boolean): string {
  const start = parseValidDateIso(dateStart);
  if (!start) return '';

  const end = parseValidDateIso(dateEnd);
  const validDateEnd = end ? dateEnd : null;

  const startFmt = start.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: !validDateEnd || dateStart.slice(0, 4) !== validDateEnd.slice(0, 4) ? 'numeric' : undefined,
  });

  if (isOngoing || !end || !validDateEnd) {
    return `${startFmt} – Ongoing`;
  }

  if (dateStart === validDateEnd) {
    return start.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  const endFmt = end.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return `${startFmt} – ${endFmt}`;
}

/**
 * Computes compact all-day start/end (exclusive) dates for calendar exports.
 * Never throws on malformed upstream dates (an invalid Date would otherwise make
 * `toISOString()` throw a RangeError during render).
 */
function getCalendarDateRange(notice: NormalizedNotice): { start: string; end: string } {
  const parse = (iso: string | null | undefined): Date | null => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const d = new Date(iso + 'T12:00:00Z');
    return isNaN(d.getTime()) ? null : d;
  };
  const startDate = parse(notice.dateStart) || new Date();
  const endDate = parse(notice.dateEnd) || new Date(startDate.getTime());
  if (endDate < startDate) endDate.setTime(startDate.getTime());
  // For all-day events, the end date is exclusive (day after dateEnd)
  endDate.setUTCDate(endDate.getUTCDate() + 1);
  const compact = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
  return { start: compact(startDate), end: compact(endDate) };
}

export function getGoogleCalendarUrl(notice: NormalizedNotice): string {
  const { start: startClean, end: endClean } = getCalendarDateRange(notice);

  const scopePrefix =
    notice.scope === 'federal'
      ? 'U.S. Flag Half-Staff'
      : `${notice.stateName || notice.stateCode || 'State'} Flag Half-Staff`;

  const safeSourceUrl = toSafeHttpUrl(notice.sourceUrl);
  const title = `${scopePrefix}: ${notice.title}`;
  const details = `${notice.summary}\n\nOfficial Source: ${safeSourceUrl}`;
  const location = notice.scope === 'federal' ? 'United States' : notice.stateName || notice.stateCode || '';

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${startClean}/${endClean}`,
    details,
    location,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

const textEncoder = new TextEncoder();

/**
 * Folds an iCalendar content line to 75 octets per RFC 5545 §3.1.
 */
function foldIcsLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const ch of line) {
    const chBytes = textEncoder.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74; // continuation lines start with a space
    if (currentBytes + chBytes > limit) {
      parts.push(current);
      current = '';
      currentBytes = 0;
    }
    current += ch;
    currentBytes += chBytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

export function buildNoticeIcs(notice: NormalizedNotice): string {
  const { start: startClean, end: endClean } = getCalendarDateRange(notice);

  const escapeIcs = (str: string) =>
    str
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n|\r/g, '\\n');

  const safeUid = notice.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'notice';
  const safeSourceUrl = toSafeHttpUrl(notice.sourceUrl).replace(/[\r\n]/g, '');
  const scopePrefix =
    notice.scope === 'federal'
      ? 'U.S. Flag Half-Staff'
      : `${notice.stateName || notice.stateCode || 'State'} Flag Half-Staff`;
  const summary = escapeIcs(`${scopePrefix}: ${notice.title}`);
  const description = escapeIcs(`${notice.summary}\n\nOfficial Source: ${safeSourceUrl}`);

  const icsLines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HalfStaffApp//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${safeUid}@halfstaff.local`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`,
    `DTSTART;VALUE=DATE:${startClean}`,
    `DTEND;VALUE=DATE:${endClean}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `URL:${safeSourceUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .map(foldIcsLine)
    .join('\r\n');

  return icsLines + '\r\n';
}

export function downloadNoticeIcs(notice: NormalizedNotice): void {
  const icsContent = buildNoticeIcs(notice);
  const safeDateSlug = notice.dateStart.replace(/[^0-9-]/g, '').slice(0, 10) || 'event';
  const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `half-staff-${safeDateSlug}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoking synchronously or too quickly can cancel the download in Safari/Firefox
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
