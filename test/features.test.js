const test = require('node:test');
const assert = require('node:assert');

const {
    validateAlias,
    parseDestination,
    normalizeTags,
    validateMaxClicks,
    parseStartsAt,
    validateNote,
    validateOgFields,
    resolveSort
} = require('../api/_utils/linkUtils');
const { hashPassword, verifyPassword } = require('../api/_utils/passwords');
const { validateRoutingRules, validateVariants, selectDestination } = require('../api/_utils/routing');
const { normalizeScopes, hasScope } = require('../api/_utils/apiKeys');
const { canPerform } = require('../api/_utils/workspaces');
const { signPayload } = require('../api/_utils/webhooks');

test('validateAlias blocks reserved route names case-insensitively', () => {
    for (const reserved of ['api', 'DEMO', 'docs', 'dashboard', 'privacy', 'terms', 'robots']) {
        const res = validateAlias(reserved);
        assert.ok(res.error, `expected "${reserved}" to be rejected`);
    }
    assert.strictEqual(validateAlias('my-launch').alias, 'my-launch');
});

test('parseDestination rejects self-shortening redirect loops', () => {
    const res = parseDestination('https://linkly-link.vercel.app/abc123', { selfHost: 'linkly-link.vercel.app' });
    assert.ok(res.error, 'expected self-shortening URL to be blocked');
    const ok = parseDestination('https://example.com/long/path', { selfHost: 'linkly-link.vercel.app' });
    assert.strictEqual(ok.url, 'https://example.com/long/path');
});

test('normalizeTags cleans, deduplicates, lowercases, and caps at 10', () => {
    const { tags } = normalizeTags('Launch, Twitter!, launch, a, b, c, d, e, f, g, h, i, j');
    assert.strictEqual(tags[0], 'launch');
    assert.strictEqual(tags[1], 'twitter');
    assert.strictEqual(tags.length, 10);
});

test('validateMaxClicks, parseStartsAt, validateNote, validateOgFields', () => {
    assert.strictEqual(validateMaxClicks(500).maxClicks, 500);
    assert.ok(validateMaxClicks(0).error);
    assert.ok(validateMaxClicks('abc').error);
    assert.ok(parseStartsAt('2027-02-01T00:00:00.000Z').startsAt instanceof Date);
    assert.ok(parseStartsAt('not-a-date').error);
    assert.ok(validateNote('x'.repeat(281)).error);
    assert.strictEqual(validateOgFields({ ogImage: 'https://example.com/a.png' }).ogImage, 'https://example.com/a.png');
    assert.ok(validateOgFields({ ogImage: 'javascript:alert(1)' }).error);
});

test('resolveSort pins links first and maps sort modes', () => {
    assert.deepStrictEqual(resolveSort('clicks_desc'), { pinned: -1, clickCount: -1, createdAt: -1 });
    assert.deepStrictEqual(resolveSort('oldest'), { pinned: -1, createdAt: 1 });
    assert.deepStrictEqual(resolveSort('expiring'), { pinned: -1, expiresAt: 1, createdAt: -1 });
    assert.deepStrictEqual(resolveSort('unknown'), { pinned: -1, createdAt: -1 });
});

test('scrypt password hashing and timing-safe verification', () => {
    assert.ok(hashPassword('12').error);
    const { hash } = hashPassword('secret123');
    assert.ok(hash && hash.includes(':'));
    assert.strictEqual(verifyPassword('secret123', hash), true);
    assert.strictEqual(verifyPassword('wrongpass', hash), false);
    assert.strictEqual(verifyPassword('secret123', 'malformed'), false);
});

test('smart routing rules and weighted A/B variants', () => {
    const rules = validateRoutingRules([
        { type: 'os', match: 'iOS', url: 'https://apps.apple.com/app' },
        { type: 'country', match: 'in', url: 'https://example.in' }
    ]);
    assert.ok(!rules.error);
    assert.strictEqual(rules.rules[1].match, 'IN');

    const variants = validateVariants([
        { label: 'A', url: 'https://a.example.com', weight: 100 }
    ]);
    assert.ok(!variants.error);

    const link = {
        originalUrl: 'https://default.example.com',
        routingRules: rules.rules,
        variants: variants.variants
    };
    assert.strictEqual(selectDestination(link, { os: 'iOS', country: 'US' }).url, 'https://apps.apple.com/app');
    assert.strictEqual(selectDestination(link, { os: 'Windows', country: 'IN' }).url, 'https://example.in');
    const picked = selectDestination(link, { os: 'Linux', country: 'US' });
    assert.strictEqual(picked.url, 'https://a.example.com');
    assert.strictEqual(picked.variantIndex, 0);
});

test('API key scopes, workspace roles, and HMAC webhook signatures', () => {
    assert.deepStrictEqual(normalizeScopes(['links:read', 'bogus']), ['links:read']);
    assert.strictEqual(hasScope({ scopes: ['links:read'] }, 'links:read'), true);
    assert.strictEqual(hasScope({ scopes: ['links:read'] }, 'links:write'), false);
    assert.strictEqual(hasScope({ scopes: [] }, 'links:write'), true);

    assert.strictEqual(canPerform('owner', 'delete'), true);
    assert.strictEqual(canPerform('editor', 'edit'), true);
    assert.strictEqual(canPerform('editor', 'delete'), false);
    assert.strictEqual(canPerform('viewer', 'read'), true);
    assert.strictEqual(canPerform('viewer', 'create'), false);

    const sig = signPayload('whsec_test', '{"hello":"world"}');
    assert.match(sig, /^sha256=[0-9a-f]{64}$/);
});
