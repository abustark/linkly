const { generateShortCode, MAX_CODE_LENGTH } = require('./generateCode');

const MAX_GENERATION_ATTEMPTS = 8;

const ALIAS_PATTERN = /^[a-zA-Z0-9_-]{3,12}$/;

// Route names and static entrypoints intercepted before /:shortCode.
const RESERVED_ALIASES = new Set([
    'api', 'demo', 'docs', 'dashboard', 'privacy', 'terms',
    'robots', 'sitemap', 'favicon', 'manifest', 'icons', 'vendor',
    'health', 'admin', 'cleanup', 'shorten', 'links', 'keys',
    'account', 'redirect', '404', 'index', 'login', 'logout',
    'signin', 'signup', 'static', 'assets', 'preview', 'bio',
    'webhooks', 'domains', 'workspaces'
]);

// Optional lifetime for a short link. Empty/absent means "never expires".
const EXPIRY_MS = {
    '1d': 86400000,
    '7d': 7 * 86400000,
    '30d': 30 * 86400000
};

// Only trust the Host header when it matches an allowlist (set via
// ALLOWED_HOSTS=host1,host2). Empty list keeps the previous behavior.
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);

function safeHost(req) {
    const requestHost = ((req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').toLowerCase();
    if (ALLOWED_HOSTS.length && requestHost && !ALLOWED_HOSTS.includes(requestHost)) {
        return ALLOWED_HOSTS[0];
    }
    return requestHost;
}

function buildShortUrl(req, shortCode, customDomain) {
    if (customDomain) {
        return `https://${String(customDomain).toLowerCase()}/${shortCode}`;
    }
    const protocol = (req && req.headers && req.headers['x-forwarded-proto']) || 'http';
    const host = safeHost(req);
    return `${protocol}://${host}/${shortCode}`;
}

function parseDestination(value, options = {}) {
    if (!value || typeof value !== 'string') {
        return { error: 'originalUrl is required' };
    }
    const trimmed = value.trim();
    let parsed;
    try {
        parsed = new URL(trimmed);
    } catch (error) {
        return { error: 'Invalid URL format' };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { error: 'Only http and https URLs are allowed.' };
    }
    // Prevent redirect loops by blocking shortening this instance's own short links.
    const selfHosts = new Set();
    if (options.selfHost) {
        selfHosts.add(String(options.selfHost).toLowerCase().split(':')[0]);
    }
    if (Array.isArray(options.customDomains)) {
        options.customDomains.forEach((d) => {
            if (d) selfHosts.add(String(d).toLowerCase().split(':')[0]);
        });
    }
    if (options.selfHost && selfHosts.has(parsed.hostname.toLowerCase()) && /^\/[a-zA-Z0-9_-]{3,12}\/?$/.test(parsed.pathname)) {
        return { error: 'Cannot shorten a Linkly short URL (redirect loop).' };
    }
    return { url: trimmed };
}

function validateAlias(value) {
    const alias = String(value || '').trim();
    if (!alias) return { alias: null };
    if (!ALIAS_PATTERN.test(alias)) {
        return { error: 'Custom alias must be 3-12 characters using letters, numbers, hyphens, or underscores.' };
    }
    if (RESERVED_ALIASES.has(alias.toLowerCase())) {
        return { error: 'This alias is reserved. Please choose another.' };
    }
    return { alias };
}

function resolveExpiry(expiresIn) {
    if (!expiresIn) return { expiresAt: null };
    if (!Object.prototype.hasOwnProperty.call(EXPIRY_MS, expiresIn)) {
        return { error: 'expiresIn must be one of: 1d, 7d, 30d.' };
    }
    return { expiresAt: new Date(Date.now() + EXPIRY_MS[expiresIn]) };
}

function parseStartsAt(value) {
    if (value === null || value === '' || value === undefined) return { startsAt: null };
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return { error: 'startsAt must be a valid ISO date string.' };
    }
    return { startsAt: date };
}

function validateMaxClicks(value) {
    if (value === null || value === '' || value === undefined) return { maxClicks: null };
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000000) {
        return { error: 'maxClicks must be a whole number between 1 and 10000000.' };
    }
    return { maxClicks: parsed };
}

function normalizeTags(value) {
    if (value === null || value === undefined || value === '') return { tags: [] };
    const rawList = Array.isArray(value)
        ? value
        : String(value).split(',');
    const seen = new Set();
    const tags = [];
    for (const item of rawList) {
        const cleaned = String(item || '')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '')
            .slice(0, 24);
        if (cleaned && !seen.has(cleaned)) {
            seen.add(cleaned);
            tags.push(cleaned);
            if (tags.length >= 10) break;
        }
    }
    return { tags };
}

function validateNote(value) {
    if (value === null || value === undefined) return { note: '' };
    if (typeof value !== 'string') return { error: 'note must be a string.' };
    const trimmed = value.trim();
    if (trimmed.length > 280) {
        return { error: 'note must be 280 characters or fewer.' };
    }
    return { note: trimmed };
}

function validateOgFields({ ogTitle, ogDescription, ogImage }) {
    const out = {};
    if (ogTitle !== undefined) {
        const t = String(ogTitle || '').trim();
        if (t.length > 120) return { error: 'ogTitle must be 120 characters or fewer.' };
        out.ogTitle = t;
    }
    if (ogDescription !== undefined) {
        const d = String(ogDescription || '').trim();
        if (d.length > 240) return { error: 'ogDescription must be 240 characters or fewer.' };
        out.ogDescription = d;
    }
    if (ogImage !== undefined) {
        const img = String(ogImage || '').trim();
        if (img) {
            const parsed = parseDestination(img);
            if (parsed.error) return { error: 'ogImage must be a valid http(s) URL.' };
            if (parsed.url.length > 500) return { error: 'ogImage URL is too long.' };
            out.ogImage = parsed.url;
        } else {
            out.ogImage = '';
        }
    }
    return out;
}

function resolveSort(sortParam) {
    switch (String(sortParam || '').toLowerCase()) {
        case 'oldest':
            return { pinned: -1, createdAt: 1 };
        case 'clicks_desc':
        case 'clicks':
            return { pinned: -1, clickCount: -1, createdAt: -1 };
        case 'clicks_asc':
            return { pinned: -1, clickCount: 1, createdAt: -1 };
        case 'expiring':
            return { pinned: -1, expiresAt: 1, createdAt: -1 };
        case 'newest':
        default:
            return { pinned: -1, createdAt: -1 };
    }
}

async function generateUniqueShortCode(Url) {
    for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt += 1) {
        const candidate = generateShortCode();
        const existing = await Url.findOne({ shortCode: candidate });
        if (!existing) return candidate;
        const suffix = (Math.floor(Math.random() * 90) + 10);
        const retry = `${candidate}${suffix}`;
        if (retry.length <= MAX_CODE_LENGTH) {
            const retryExisting = await Url.findOne({ shortCode: retry });
            if (!retryExisting) return retry;
        }
    }
    throw new Error('Could not generate a unique short code. Please try again.');
}

function dailyLinkQuota() {
    const parsed = parseInt(process.env.DAILY_LINK_QUOTA, 10);
    return Number.isFinite(parsed) ? parsed : 50;
}

module.exports = {
    ALIAS_PATTERN,
    RESERVED_ALIASES,
    EXPIRY_MS,
    safeHost,
    buildShortUrl,
    parseDestination,
    validateAlias,
    resolveExpiry,
    parseStartsAt,
    validateMaxClicks,
    normalizeTags,
    validateNote,
    validateOgFields,
    resolveSort,
    generateUniqueShortCode,
    dailyLinkQuota
};
