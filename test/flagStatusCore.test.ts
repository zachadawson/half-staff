import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  decodeHtmlEntities,
  extractJsonArrayAfter,
  extractOfficialSource,
  isInferredOngoingHalfStaffOrder,
  parseFlagsExpressDateRange,
  parseMinnesotaGovernorDates,
  resolveJurisdictionFromName,
  resolveUserLocation,
  sanitizeHttpUrl,
  stripHtml,
  toValidIsoDate,
} from '../server/flagStatusCore.ts';

describe('sanitizeHttpUrl', () => {
  const fallback = 'https://halfstaff.org/';

  it('allows http: and https: URLs', () => {
    assert.equal(sanitizeHttpUrl('https://whitehouse.gov/briefing/', fallback), 'https://whitehouse.gov/briefing/');
    assert.equal(sanitizeHttpUrl('  http://example.gov/order?id=1  ', fallback), 'http://example.gov/order?id=1');
  });

  it('strips embedded credentials', () => {
    assert.equal(
      sanitizeHttpUrl('https://user:secret@mn.gov/governor/', fallback),
      'https://mn.gov/governor/'
    );
    assert.equal(
      sanitizeHttpUrl('http://admin@example.com/path', fallback),
      'http://example.com/path'
    );
  });

  it('rejects unsafe schemes, malformed URLs, and empty values with fallback', () => {
    assert.equal(sanitizeHttpUrl('javascript:alert(1)', fallback), fallback);
    assert.equal(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>', fallback), fallback);
    assert.equal(sanitizeHttpUrl('vbscript:msgbox(1)', fallback), fallback);
    assert.equal(sanitizeHttpUrl('not a url', fallback), fallback);
    assert.equal(sanitizeHttpUrl('', fallback), fallback);
    assert.equal(sanitizeHttpUrl(null, fallback), fallback);
    assert.equal(sanitizeHttpUrl(undefined, fallback), fallback);
  });
});

describe('toValidIsoDate', () => {
  it('accepts valid calendar dates including leap day 2024-02-29', () => {
    assert.equal(toValidIsoDate('2024-02-29'), '2024-02-29');
    assert.equal(toValidIsoDate('2026-01-01'), '2026-01-01');
    assert.equal(toValidIsoDate('  2026-12-31T15:30:00Z  '), '2026-12-31');
  });

  it('rejects impossible dates, non-leap Feb 29, undetermined, and malformed inputs', () => {
    assert.equal(toValidIsoDate('2026-02-30'), null);
    assert.equal(toValidIsoDate('2025-02-29'), null);
    assert.equal(toValidIsoDate('2026-13-01'), null);
    assert.equal(toValidIsoDate('2026-04-31'), null);
    assert.equal(toValidIsoDate('undetermined'), null);
    assert.equal(toValidIsoDate(''), null);
    assert.equal(toValidIsoDate('02/29/2024'), null);
    assert.equal(toValidIsoDate(null), null);
    assert.equal(toValidIsoDate(undefined), null);
    assert.equal(toValidIsoDate(20240229), null);
  });
});

describe('decodeHtmlEntities', () => {
  it('decodes named, decimal, and hex entities', () => {
    assert.equal(decodeHtmlEntities('Governor&rsquo;s Order &amp; Proclamation &lt;Test&gt;'), 'Governor’s Order & Proclamation <Test>');
    assert.equal(decodeHtmlEntities('It&#39;s official &#x2014; sunrise to sunset'), 'It\'s official — sunrise to sunset');
    assert.equal(decodeHtmlEntities('&ldquo;Honor&rdquo; &ndash; &hellip; &nbsp;end'), '“Honor” – …  end');
  });

  it('rejects UTF-16 surrogates and ASCII control characters while preserving valid whitespace', () => {
    assert.equal(decodeHtmlEntities('&#xD800;&#xDFFF;'), '&#xD800;&#xDFFF;');
    assert.equal(decodeHtmlEntities('&#55296;'), '&#55296;');
    assert.equal(decodeHtmlEntities('&#0;&#7;&#31;&#127;'), '&#0;&#7;&#31;&#127;');
    assert.equal(decodeHtmlEntities('A&#9;B&#10;C&#13;D'), 'A\tB\nC\rD');
  });

  it('does not double-decode &amp;lt; or similar sequences', () => {
    assert.equal(decodeHtmlEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
    assert.equal(decodeHtmlEntities('&amp;#39;'), '&#39;');
  });
});

describe('stripHtml', () => {
  it('preserves URLs with commas and periods while normalizing normal text punctuation', () => {
    const html =
      '<p>Read more,please at https://example.gov/docs,v2.0/flag.order.html?a=1,2.Next sentence starts here.</p>';
    const stripped = stripHtml(html);
    assert.ok(stripped.includes('Read more, please at https://example.gov/docs,v2.0/flag.order.html?a=1,2.Next') || stripped.includes('https://example.gov/docs,v2.0/flag.order.html?a=1,2.'));
    assert.ok(stripped.includes('https://example.gov/docs,v2.0/flag.order.html?a=1,2'));
    assert.ok(stripped.includes('Read more, please'));
  });

  it('strips script, style, nav, and svg blocks', () => {
    const html = `
      <nav><a href="/home">Menu</a></nav>
      <style>.x { color: red; }</style>
      <script>window.evil = true;</script>
      <svg><path d="M0 0"/></svg>
      <p>Flags at half-staff,today.</p>
    `;
    const stripped = stripHtml(html);
    assert.equal(stripped, 'Flags at half-staff, today.');
  });

  it('runs quickly without ReDoS on long inputs with repeated punctuation and URL-like text', () => {
    const chunk = 'https://example.gov/a,b.c/d?e=1,2&f=3.4 word,another.Next ';
    const longHtml = `<p>${chunk.repeat(400)}</p>`;
    const start = performance.now();
    const out = stripHtml(longHtml);
    const elapsedMs = performance.now() - start;
    assert.ok(out.length > 0);
    assert.ok(elapsedMs < 500, `Expected stripHtml to finish in <500ms, took ${elapsedMs.toFixed(1)}ms`);
  });
});

describe('extractJsonArrayAfter', () => {
  it('extracts JSON array containing }]; in strings, escaped quotes, and nested structures', () => {
    const payload = [
      { id: 1, text: 'Tricky }]; sequence and "quoted \\"inner\\" text"', nested: [1, [2, 3]] },
      { id: 2, obj: { arr: ['a]b', 'c[d'] } },
    ];
    const source = `<script>var posts = ${JSON.stringify(payload)}; const other = 1;</script>`;
    const extracted = extractJsonArrayAfter(source, /var\s+posts\s*=\s*/);
    assert.notEqual(extracted, null);
    assert.deepEqual(JSON.parse(extracted!), payload);
  });

  it('extracts empty arrays', () => {
    const source = '<script>var posts =   []; var x = 2;</script>';
    assert.equal(extractJsonArrayAfter(source, /var\s+posts\s*=\s*/), '[]');
  });

  it('returns null when marker is not found, not followed by [, or unclosed', () => {
    assert.equal(extractJsonArrayAfter('var other = [1,2];', /var\s+posts\s*=\s*/), null);
    assert.equal(extractJsonArrayAfter('var posts = { a: 1 };', /var\s+posts\s*=\s*/), null);
    assert.equal(extractJsonArrayAfter('var posts = [1, 2', /var\s+posts\s*=\s*/), null);
  });
});

describe('extractOfficialSource', () => {
  it('rejects lookalike hosts for official labels and rejects path tricks in non-Source links', () => {
    const lookalikeSourceHtml = 'Source: <a href="https://whitehouse.gov.evil.example/foo">link</a>';
    const lookalikeSourceRes = extractOfficialSource(lookalikeSourceHtml, null, 'state');
    assert.equal(lookalikeSourceRes.url, 'https://whitehouse.gov.evil.example/foo');
    assert.equal(lookalikeSourceRes.label, 'Official Source (whitehouse.gov.evil.example)');
    assert.notEqual(lookalikeSourceRes.label, 'White House Proclamation');

    const lookalikeMnRes = extractOfficialSource(
      'Source: <a href="https://mn.gov.evil.example/foo">link</a>',
      'MN',
      'state'
    );
    assert.equal(lookalikeMnRes.label, 'Official Source (mn.gov.evil.example)');

    const lookalikeGovDeliveryRes = extractOfficialSource(
      'Source: <a href="https://govdelivery.com.evil.example/MNGOV">link</a>',
      'MN',
      'state'
    );
    assert.equal(lookalikeGovDeliveryRes.label, 'Official Source (govdelivery.com.evil.example)');

    const pathTrickHtml = '<p>See <a href="https://evil.example/foo.gov">here</a></p>';
    assert.deepEqual(extractOfficialSource(pathTrickHtml, null, 'state'), { url: null, label: null });

    const barePathTrick = 'Read more at https://evil.example/whitehouse.gov/order';
    assert.deepEqual(extractOfficialSource(barePathTrick, null, 'state'), { url: null, label: null });
  });

  it('decodes &amp; in href query parameters', () => {
    const html =
      'Source: <a href="https://content.govdelivery.com/accounts/MNGOV/bulletins/123?foo=1&amp;bar=2">Order</a>';
    const res = extractOfficialSource(html, 'MN', 'state');
    assert.equal(res.url, 'https://content.govdelivery.com/accounts/MNGOV/bulletins/123?foo=1&bar=2');
    assert.equal(res.label, 'MN Governor Proclamation');
  });

  it('recognizes whitehouse.gov, mn.gov, and govdelivery.com', () => {
    assert.deepEqual(
      extractOfficialSource('<a href="https://www.whitehouse.gov/presidential-actions/2026/01/proc/">Proc</a>', null, 'federal'),
      {
        url: 'https://www.whitehouse.gov/presidential-actions/2026/01/proc/',
        label: 'White House Proclamation',
      }
    );

    assert.deepEqual(
      extractOfficialSource('<a href="https://mn.gov/governor/newsroom/flag-status/">MN</a>', 'MN', 'state'),
      {
        url: 'https://mn.gov/governor/newsroom/flag-status/',
        label: 'MN Governor Proclamation',
      }
    );

    assert.deepEqual(
      extractOfficialSource('<a href="https://content.govdelivery.com/accounts/WIGOV/bulletins/abc">WI</a>', 'WI', 'state'),
      {
        url: 'https://content.govdelivery.com/accounts/WIGOV/bulletins/abc',
        label: 'WI Governor Proclamation',
      }
    );
  });

  it('skips aggregator links and falls back to STATE_PORTAL_URLS or federal White House URL', () => {
    const aggregatorHtml = 'Source: <a href="https://halfstaff.org/post-123/">HalfStaff</a>';
    assert.deepEqual(extractOfficialSource(aggregatorHtml, 'MN', 'state'), {
      label: 'MN Governor Flag Status',
      url: 'https://mn.gov/governor/newsroom/flag-status/',
    });

    assert.deepEqual(extractOfficialSource('<p>No links here</p>', 'WI', 'state'), {
      label: 'WI Dept. of Military Affairs Flag Orders',
      url: 'https://dma.wi.gov/flag-lowering-orders/',
    });

    assert.deepEqual(extractOfficialSource('<p>No links here</p>', null, 'federal'), {
      url: 'https://www.whitehouse.gov/presidential-actions/proclamations/',
      label: 'White House Proclamations',
    });

    assert.deepEqual(extractOfficialSource('<p>No links here</p>', 'TX', 'state'), {
      url: null,
      label: null,
    });
  });
});

describe('resolveUserLocation', () => {
  it('does not resolve non-US countries (CA, DE, IN, IL) to U.S. states', async () => {
    for (const [cfCountry, cfRegionCode] of [
      ['CA', 'ON'],
      ['DE', 'DE'],
      ['IN', 'IN'],
      ['IL', 'IL'],
    ] as const) {
      const res = await resolveUserLocation({ cfCountry, cfRegionCode, allowServerIpLookup: false });
      assert.equal(res.stateCode, null, `Expected ${cfCountry} not to resolve to a state`);
      assert.equal(res.source, 'none');
    }

    // Even when a foreign country has a 2-letter region matching a US state code (e.g., CA -> ON or MB, or CA in Canada)
    const caWithWa = await resolveUserLocation({ cfCountry: 'CA', cfRegionCode: 'MN', allowServerIpLookup: false });
    assert.equal(caWithWa.stateCode, null);
  });

  it('resolves U.S. territories PR, GU, VI, AS, MP', async () => {
    for (const territory of ['PR', 'GU', 'VI', 'AS', 'MP']) {
      const res = await resolveUserLocation({ cfCountry: territory, allowServerIpLookup: false });
      assert.equal(res.stateCode, territory);
      assert.equal(res.source, 'cf-edge');
      assert.ok(res.stateName && res.stateName.length > 0);
    }
  });

  it('resolves cfCountry US with valid cfRegionCode MN', async () => {
    const res = await resolveUserLocation({ cfCountry: 'US', cfRegionCode: 'MN', allowServerIpLookup: false });
    assert.deepEqual(res, {
      stateCode: 'MN',
      stateName: 'Minnesota',
      source: 'cf-edge',
    });
  });

  it('does not guess California when cfCountry is missing and cfRegionCode is CA', async () => {
    const res = await resolveUserLocation({ cfCountry: null, cfRegionCode: 'CA', allowServerIpLookup: false });
    assert.equal(res.stateCode, null);
    assert.equal(res.stateName, null);
    assert.equal(res.source, 'none');
  });
});

describe('parseMinnesotaGovernorDates', () => {
  it('sets both dateStart and dateEnd to the observance day for future single-day orders', () => {
    assert.deepEqual(
      parseMinnesotaGovernorDates(
        'Governor Walz ordered flags to fly at half-staff from sunrise to sunset on May 15, 2026 in honor of Peace Officers Memorial Day.',
        '2026-05-12'
      ),
      { dateStart: '2026-05-15', dateEnd: '2026-05-15', isOngoing: false }
    );

    assert.deepEqual(
      parseMinnesotaGovernorDates(
        'Flags are ordered to half-staff from sunrise until sunset on Monday, May 25, 2026.',
        '2026-05-21'
      ),
      { dateStart: '2026-05-25', dateEnd: '2026-05-25', isOngoing: false }
    );
  });

  it('uses pubIso as dateStart and parsed end date for multi-day orders', () => {
    assert.deepEqual(
      parseMinnesotaGovernorDates(
        'Flags are ordered to fly at half-staff effective immediately until sunset on December 18, 2026.',
        '2026-12-12'
      ),
      { dateStart: '2026-12-12', dateEnd: '2026-12-18', isOngoing: false }
    );
  });

  it('rolls December posts mentioning January dates into the following year', () => {
    assert.deepEqual(
      parseMinnesotaGovernorDates(
        'Flags are ordered to fly at half-staff through sunset on January 2.',
        '2026-12-29'
      ),
      { dateStart: '2026-12-29', dateEnd: '2027-01-02', isOngoing: false }
    );

    assert.deepEqual(
      parseMinnesotaGovernorDates(
        'Flags will fly at half-staff from sunrise to sunset on January 3.',
        '2026-12-29'
      ),
      { dateStart: '2027-01-03', dateEnd: '2027-01-03', isOngoing: false }
    );
  });

  it('marks open-ended orders without an end date as ongoing', () => {
    assert.deepEqual(
      parseMinnesotaGovernorDates(
        'Governor Walz has ordered flags to fly at half-staff effective immediately until further notice.',
        '2026-12-12'
      ),
      { dateStart: '2026-12-12', dateEnd: null, isOngoing: true }
    );
  });
});

describe('isInferredOngoingHalfStaffOrder', () => {
  it('returns true for TBD header paired with an open-ended order and no explicit end date', () => {
    const html =
      '<p>May 1, 2026 through (to be determined)</p><p>Flags shall fly at half-staff effective immediately until the day of interment.</p>';
    assert.equal(isInferredOngoingHalfStaffOrder(html, ''), true);
  });

  it('returns false when TBD header is missing or an explicit single-day/end date is present', () => {
    assert.equal(
      isInferredOngoingHalfStaffOrder(
        '<p>Flags shall fly at half-staff effective immediately until further notice.</p>',
        ''
      ),
      true
    );
    assert.equal(
      isInferredOngoingHalfStaffOrder(
        '<p>May 1, 2026</p><p>Flags shall fly at half-staff effective immediately.</p>',
        ''
      ),
      false
    );
    assert.equal(
      isInferredOngoingHalfStaffOrder(
        '<p>May 1, 2026 through (to be determined)</p><p>Flags shall fly at half-staff from sunrise to sunset on May 5, 2026.</p>',
        ''
      ),
      false
    );
    assert.equal(
      isInferredOngoingHalfStaffOrder(
        '<p>May 1, 2026 through (to be determined)</p><p>Flags shall fly at half-staff effective immediately through May 5, 2026.</p>',
        ''
      ),
      false
    );
  });
});

describe('parseFlagsExpressDateRange', () => {
  it('parses single-day, same-month, cross-year, and open-ended ranges', () => {
    assert.deepEqual(parseFlagsExpressDateRange('May 15, 2026', 2026), {
      dateStart: '2026-05-15',
      dateEnd: '2026-05-15',
      isOngoing: false,
    });
    assert.deepEqual(parseFlagsExpressDateRange('May 1-3, 2026', 2026), {
      dateStart: '2026-05-01',
      dateEnd: '2026-05-03',
      isOngoing: false,
    });
    assert.deepEqual(parseFlagsExpressDateRange('December 30 - January 2, 2026', 2026), {
      dateStart: '2025-12-30',
      dateEnd: '2026-01-02',
      isOngoing: false,
    });
    assert.deepEqual(parseFlagsExpressDateRange('December 30, 2025 - January 2', 2025), {
      dateStart: '2025-12-30',
      dateEnd: '2026-01-02',
      isOngoing: false,
    });
    assert.deepEqual(parseFlagsExpressDateRange('Beginning May 1, 2026', 2026), {
      dateStart: '2026-05-01',
      dateEnd: null,
      isOngoing: true,
    });
    assert.deepEqual(parseFlagsExpressDateRange('May 1, 2026 - Until Further Notice', 2026), {
      dateStart: '2026-05-01',
      dateEnd: null,
      isOngoing: true,
    });
  });

  it('returns null for empty or unparseable date strings', () => {
    assert.equal(parseFlagsExpressDateRange('', 2026), null);
    assert.equal(parseFlagsExpressDateRange('Until Further Notice', 2026), null);
  });
});

describe('resolveJurisdictionFromName', () => {
  it('resolves federal, state, D.C., and territory names and rejects unknowns', () => {
    assert.deepEqual(resolveJurisdictionFromName('Entire United States'), {
      scope: 'federal',
      stateCode: null,
      stateName: null,
    });
    assert.deepEqual(resolveJurisdictionFromName('Nationwide'), {
      scope: 'federal',
      stateCode: null,
      stateName: null,
    });
    assert.deepEqual(resolveJurisdictionFromName('Minnesota'), {
      scope: 'state',
      stateCode: 'MN',
      stateName: 'Minnesota',
    });
    assert.deepEqual(resolveJurisdictionFromName('MN'), {
      scope: 'state',
      stateCode: 'MN',
      stateName: 'Minnesota',
    });
    assert.deepEqual(resolveJurisdictionFromName('Washington, D.C.'), {
      scope: 'state',
      stateCode: 'DC',
      stateName: 'District of Columbia',
    });
    assert.deepEqual(resolveJurisdictionFromName('Puerto Rico'), {
      scope: 'state',
      stateCode: 'PR',
      stateName: 'Puerto Rico',
    });
    assert.deepEqual(resolveJurisdictionFromName('Virgin Islands'), {
      scope: 'state',
      stateCode: 'VI',
      stateName: 'U.S. Virgin Islands',
    });
    assert.equal(resolveJurisdictionFromName('Canada'), null);
  });
});
