import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildNoticeIcs,
  formatDateRange,
  formatRelativeTime,
  getGoogleCalendarUrl,
  isNoticeActiveOnDate,
  toSafeHttpUrl,
  type NormalizedNotice,
} from '../src/types.ts';

function makeNotice(overrides: Partial<NormalizedNotice> = {}): NormalizedNotice {
  return {
    id: 'notice-123',
    title: 'Honoring Public Servants',
    summary: 'Flags flown at half-staff.',
    fullText: 'Full proclamation text.',
    dateStart: '2026-05-01',
    dateEnd: '2026-05-03',
    isOngoing: false,
    scope: 'federal',
    stateCode: null,
    stateName: null,
    sourceUrl: 'https://www.whitehouse.gov/proclamation',
    sourceLabel: 'White House Proclamation',
    secondaryUrl: null,
    secondaryLabel: null,
    ...overrides,
  };
}

describe('toSafeHttpUrl', () => {
  it('allows http: and https: and strips credentials', () => {
    assert.equal(toSafeHttpUrl('https://mn.gov/governor/'), 'https://mn.gov/governor/');
    assert.equal(toSafeHttpUrl('http://user:pass@example.gov/order'), 'http://example.gov/order');
  });

  it('rejects javascript:, data:, and invalid URLs with fallback', () => {
    assert.equal(toSafeHttpUrl('javascript:alert(1)'), 'https://halfstaff.org/');
    assert.equal(toSafeHttpUrl('data:text/plain,hi'), 'https://halfstaff.org/');
    assert.equal(toSafeHttpUrl('not a valid url', 'https://fallback.example/'), 'https://fallback.example/');
    assert.equal(toSafeHttpUrl(null, 'https://fallback.example/'), 'https://fallback.example/');
  });
});

describe('isNoticeActiveOnDate', () => {
  it('uses inclusive range when dateEnd is provided', () => {
    const notice = makeNotice({ dateStart: '2026-05-01', dateEnd: '2026-05-03' });
    assert.equal(isNoticeActiveOnDate(notice, '2026-04-30'), false);
    assert.equal(isNoticeActiveOnDate(notice, '2026-05-01'), true);
    assert.equal(isNoticeActiveOnDate(notice, '2026-05-02'), true);
    assert.equal(isNoticeActiveOnDate(notice, '2026-05-03'), true);
    assert.equal(isNoticeActiveOnDate(notice, '2026-05-04'), false);
  });

  it('uses 30-day window (days 0..30 inclusive) when dateEnd is null', () => {
    const ongoing = makeNotice({ dateStart: '2026-05-01', dateEnd: null, isOngoing: true });
    assert.equal(isNoticeActiveOnDate(ongoing, '2026-04-30'), false); // day -1
    assert.equal(isNoticeActiveOnDate(ongoing, '2026-05-01'), true);  // day 0
    assert.equal(isNoticeActiveOnDate(ongoing, '2026-05-31'), true);  // day 30
    assert.equal(isNoticeActiveOnDate(ongoing, '2026-06-01'), false); // day 31
  });

  it('returns false for empty or invalid dates', () => {
    assert.equal(isNoticeActiveOnDate(makeNotice({ dateStart: '' }), '2026-05-01'), false);
    assert.equal(isNoticeActiveOnDate(makeNotice({ dateStart: 'bad-date', dateEnd: null }), '2026-05-01'), false);
    assert.equal(isNoticeActiveOnDate(makeNotice({ dateEnd: null }), 'not-a-date'), false);
  });
});

describe('formatDateRange', () => {
  it('formats single-day, same-year multi-day, cross-year, and ongoing ranges', () => {
    assert.equal(formatDateRange('2026-05-01', '2026-05-01', false), 'May 1, 2026');
    assert.equal(formatDateRange('2026-05-01', '2026-05-03', false), 'May 1 – May 3, 2026');
    assert.equal(formatDateRange('2025-12-30', '2026-01-02', false), 'Dec 30, 2025 – Jan 2, 2026');
    assert.equal(formatDateRange('2026-05-01', null, true), 'May 1, 2026 – Ongoing');
    assert.equal(formatDateRange('2026-05-01', null, false), 'May 1, 2026 – Ongoing');
    assert.equal(formatDateRange('2026-05-01', '2026-05-10', true), 'May 1 – Ongoing');
  });

  it('returns empty string for malformed start dates and never "Invalid Date"', () => {
    assert.equal(formatDateRange('', null, false), '');
    assert.equal(formatDateRange('undetermined', null, false), '');
    assert.equal(formatDateRange('2026-99-99', '2026-05-02', false), '');
    assert.equal(formatDateRange('2026-05-01', 'bad-end', false), 'May 1, 2026 – Ongoing');
  });
});

describe('formatRelativeTime', () => {
  const baseMs = Date.parse('2026-05-10T12:00:00Z');

  it('formats seconds, minutes, hours, and >= 24h dates', () => {
    assert.equal(formatRelativeTime('2026-05-10T11:59:30Z', baseMs), 'Updated just now');
    assert.equal(formatRelativeTime('2026-05-10T11:55:00Z', baseMs), 'Updated 5m ago');
    assert.equal(formatRelativeTime('2026-05-10T09:00:00Z', baseMs), 'Updated 3h ago');

    const older = formatRelativeTime('2026-05-08T10:15:00Z', baseMs);
    assert.ok(older.startsWith('Updated '));
    // Must include month and day, not time-only
    assert.match(older, /[A-Z][a-z]{2}\s+\d{1,2}/);
    assert.match(older, /\d{1,2}:\d{2}/);
  });

  it('returns empty string for null, undefined, or invalid timestamps', () => {
    assert.equal(formatRelativeTime(null, baseMs), '');
    assert.equal(formatRelativeTime(undefined, baseMs), '');
    assert.equal(formatRelativeTime('not-a-timestamp', baseMs), '');
  });
});

describe('getGoogleCalendarUrl', () => {
  it('sets exclusive end date (+1 day) and safe source URL', () => {
    const urlStr = getGoogleCalendarUrl(
      makeNotice({
        dateStart: '2026-05-01',
        dateEnd: '2026-05-03',
        sourceUrl: 'https://mn.gov/governor/flag/',
      })
    );
    const parsed = new URL(urlStr);
    assert.equal(parsed.origin + parsed.pathname, 'https://calendar.google.com/calendar/render');
    assert.equal(parsed.searchParams.get('dates'), '20260501/20260504');
    assert.ok(parsed.searchParams.get('details')?.includes('https://mn.gov/governor/flag/'));
  });

  it('handles missing/malformed dates without throwing and strips unsafe source URLs', () => {
    const urlStr = getGoogleCalendarUrl(
      makeNotice({
        dateStart: 'bad-date',
        dateEnd: null,
        sourceUrl: 'javascript:alert(1)',
        scope: 'state',
        stateCode: 'MN',
        stateName: 'Minnesota',
      })
    );
    const parsed = new URL(urlStr);
    const dates = parsed.searchParams.get('dates') ?? '';
    assert.match(dates, /^\d{8}\/\d{8}$/);
    assert.ok(!parsed.searchParams.get('details')?.includes('javascript:'));
    assert.ok(parsed.searchParams.get('details')?.includes('https://halfstaff.org/'));
    assert.equal(parsed.searchParams.get('location'), 'Minnesota');
    assert.ok(parsed.searchParams.get('text')?.startsWith('Minnesota Flag Half-Staff: '));
  });
});

describe('buildNoticeIcs', () => {
  const encoder = new TextEncoder();

  it('uses CRLF line endings, trailing CRLF, and 75-octet folding including multi-byte UTF-8', () => {
    const notice = makeNotice({
      title: `Long title with em-dashes — and emojis 🇺🇸 — ${'A'.repeat(120)}`,
      summary: `Summary with multi-byte — characters — ${'B'.repeat(140)}`,
    });
    const ics = buildNoticeIcs(notice);

    assert.ok(ics.endsWith('\r\n'));
    // Every LF must be preceded by CR
    assert.equal(ics.replace(/\r\n/g, '').includes('\n'), false);
    assert.equal(ics.replace(/\r\n/g, '').includes('\r'), false);

    const lines = ics.slice(0, -2).split('\r\n');
    for (const line of lines) {
      const octets = encoder.encode(line).length;
      assert.ok(octets <= 75, `Line exceeded 75 octets (${octets}): ${line}`);
    }

    // Unfolding should reconstruct valid UTF-8 without broken surrogate pairs
    const unfolded = ics.replace(/\r\n /g, '');
    assert.ok(unfolded.includes('—'));
    assert.ok(unfolded.includes('🇺🇸'));
  });

  it('escapes backslashes, semicolons, commas, newlines, and strips ASCII control chars', () => {
    const notice = makeNotice({
      title: 'A\\B;C,D\x00\x07\x1F\x7F',
      summary: 'Line1\nLine2\r\nLine3; with, \\slash',
    });
    const unfolded = buildNoticeIcs(notice).replace(/\r\n /g, '');
    assert.ok(unfolded.includes('SUMMARY:U.S. Flag Half-Staff: A\\\\B\\;C\\,D\r\n'));
    assert.ok(
      unfolded.includes('DESCRIPTION:Line1\\nLine2\\nLine3\\; with\\, \\\\slash\\n\\nOfficial Source:')
    );
  });

  it('uses fallback UID:notice@halfstaff.local when id sanitizes to empty', () => {
    const ics = buildNoticeIcs(makeNotice({ id: '!!!@@@###' }));
    assert.ok(ics.includes('UID:notice@halfstaff.local\r\n'));
  });

  it('uses stateName or stateCode prefix for state notices', () => {
    const withName = buildNoticeIcs(
      makeNotice({ scope: 'state', stateCode: 'MN', stateName: 'Minnesota' })
    );
    assert.ok(withName.replace(/\r\n /g, '').includes('SUMMARY:Minnesota Flag Half-Staff: '));

    const withCodeOnly = buildNoticeIcs(
      makeNotice({ scope: 'state', stateCode: 'WI', stateName: null })
    );
    assert.ok(withCodeOnly.replace(/\r\n /g, '').includes('SUMMARY:WI Flag Half-Staff: '));
  });
});
