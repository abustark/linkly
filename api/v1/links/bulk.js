const connectToDatabase = require('../../_utils/database');
const Url = require('../../_models/Url');
const { checkRateLimit } = require('../../_utils/rateLimit');
const { authenticateApiKey, hasScope } = require('../../_utils/apiKeys');
const {
    safeHost,
    buildShortUrl,
    parseDestination,
    validateAlias,
    resolveExpiry,
    normalizeTags,
    validateNote,
    generateUniqueShortCode,
    dailyLinkQuota
} = require('../../_utils/linkUtils');
const { extractIdempotencyKey, readIdempotency, saveIdempotency } = require('../../_utils/idempotency');

const API_RATE_LIMIT = 60;
const API_RATE_WINDOW_MS = 60000;
const MAX_BATCH = 25;

function sendError(res, status, code, message) {
    return res.status(status).json({ error: { code, message } });
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
        res.setHeader('Allow', ['POST', 'OPTIONS']);
        return res.status(204).end();
    }
    if (req.method !== 'POST') {
        res.setHeader('Allow', ['POST', 'OPTIONS']);
        return sendError(res, 405, 'method_not_allowed', 'Use POST on this endpoint.');
    }

    try {
        await connectToDatabase();
    } catch (error) {
        return sendError(res, 503, 'database_unavailable', 'The service is temporarily unavailable.');
    }

    const key = await authenticateApiKey(req);
    if (!key) {
        return sendError(res, 401, 'invalid_api_key', 'Provide a valid API key.');
    }
    if (!hasScope(key, 'links:write')) {
        return sendError(res, 403, 'insufficient_scope', 'This API key is missing the "links:write" scope.');
    }

    const rate = await checkRateLimit(String(key._id), 'api-bulk', {
        max: API_RATE_LIMIT,
        windowMs: API_RATE_WINDOW_MS
    });
    if (rate.limited) {
        res.setHeader('Retry-After', String(rate.retryAfterSec || 60));
        return sendError(res, 429, 'rate_limited', 'Too many bulk requests. Slow down and retry.');
    }

    const idempotencyKey = extractIdempotencyKey(req);
    if (idempotencyKey) {
        const cached = await readIdempotency(key.userId, `bulk:${idempotencyKey}`);
        if (cached) {
            res.setHeader('X-Idempotent-Replay', 'true');
            return res.status(cached.statusCode).json(cached.responseBody);
        }
    }

    const items = req.body && Array.isArray(req.body.links) ? req.body.links : null;
    if (!items || !items.length) {
        return sendError(res, 400, 'invalid_body', 'Provide a non-empty "links" array.');
    }
    if (items.length > MAX_BATCH) {
        return sendError(res, 400, 'batch_too_large', `At most ${MAX_BATCH} links can be created per batch.`);
    }

    const created = [];
    const errors = [];
    const host = safeHost(req);

    for (let i = 0; i < items.length; i += 1) {
        const item = items[i] || {};
        const dest = parseDestination(item.url || item.originalUrl, { selfHost: host });
        if (dest.error) {
            errors.push({ index: i, code: 'invalid_url', message: dest.error });
            continue;
        }
        const alias = validateAlias(item.alias || item.customAlias);
        if (alias.error) {
            errors.push({ index: i, code: 'invalid_alias', message: alias.error });
            continue;
        }
        const expiry = resolveExpiry(item.expiresIn);
        if (expiry.error) {
            errors.push({ index: i, code: 'invalid_expiry', message: expiry.error });
            continue;
        }
        const tags = normalizeTags(item.tags);
        const note = validateNote(item.note);
        if (note.error) {
            errors.push({ index: i, code: 'invalid_note', message: note.error });
            continue;
        }

        const quota = await checkRateLimit(key.userId, 'shorten-daily', {
            max: dailyLinkQuota(),
            windowMs: 86400000
        });
        if (quota.limited) {
            errors.push({ index: i, code: 'quota_exceeded', message: 'Daily link limit reached.' });
            continue;
        }

        try {
            let shortCode = alias.alias;
            if (shortCode) {
                const exists = await Url.findOne({ shortCode });
                if (exists) {
                    errors.push({ index: i, code: 'alias_taken', message: 'This alias is already in use.' });
                    continue;
                }
            } else {
                shortCode = await generateUniqueShortCode(Url);
            }
            const doc = await Url.create({
                originalUrl: dest.url,
                shortCode,
                userId: key.userId,
                workspaceId: key.workspaceId || null,
                expiresAt: expiry.expiresAt,
                tags: tags.tags,
                note: note.note
            });
            created.push({
                index: i,
                shortCode: doc.shortCode,
                shortUrl: buildShortUrl(req, doc.shortCode, doc.customDomain),
                originalUrl: doc.originalUrl,
                expiresAt: doc.expiresAt || null
            });
        } catch (err) {
            errors.push({
                index: i,
                code: err && err.code === 11000 ? 'alias_taken' : 'internal_error',
                message: err && err.code === 11000 ? 'Alias already in use.' : 'Could not create link.'
            });
        }
    }

    const payload = { data: { created, errors, createdCount: created.length, errorCount: errors.length } };
    if (idempotencyKey) {
        await saveIdempotency(key.userId, `bulk:${idempotencyKey}`, 207, payload);
    }
    return res.status(created.length && !errors.length ? 201 : 207).json(payload);
};
