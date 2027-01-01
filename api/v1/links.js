const connectToDatabase = require('../_utils/database');
const Url = require('../_models/Url');
const { checkRateLimit } = require('../_utils/rateLimit');
const { authenticateApiKey, hasScope } = require('../_utils/apiKeys');
const {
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
} = require('../_utils/linkUtils');
const { hashPassword } = require('../_utils/passwords');
const { validateRoutingRules, validateVariants } = require('../_utils/routing');
const { extractIdempotencyKey, readIdempotency, saveIdempotency } = require('../_utils/idempotency');
const { emitWebhookEvent } = require('../_utils/webhooks');

const API_RATE_LIMIT = 120;
const API_RATE_WINDOW_MS = 60000;

function sendError(res, status, code, message) {
    return res.status(status).json({ error: { code, message } });
}

function setRateHeaders(res, rate) {
    if (rate.limit !== undefined) res.setHeader('X-RateLimit-Limit', String(rate.limit));
    if (rate.remaining !== undefined) res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
    if (rate.resetAt !== undefined) res.setHeader('X-RateLimit-Reset', String(rate.resetAt));
}

function publicLink(req, link) {
    return {
        shortCode: link.shortCode,
        shortUrl: buildShortUrl(req, link.shortCode, link.customDomain),
        originalUrl: link.originalUrl,
        clickCount: link.clickCount || 0,
        createdAt: link.createdAt,
        expiresAt: link.expiresAt || null,
        startsAt: link.startsAt || null,
        maxClicks: link.maxClicks || null,
        disabled: !!link.disabled,
        pinned: !!link.pinned,
        tags: Array.isArray(link.tags) ? link.tags : [],
        note: link.note || '',
        forwardUtm: !!link.forwardUtm,
        hasPassword: !!link.passwordHash,
        routingRules: Array.isArray(link.routingRules) ? link.routingRules : [],
        variants: Array.isArray(link.variants) ? link.variants.map((v) => ({
            label: v.label || '',
            url: v.url,
            weight: v.weight,
            clicks: v.clicks || 0
        })) : [],
        ogTitle: link.ogTitle || '',
        ogDescription: link.ogDescription || '',
        ogImage: link.ogImage || ''
    };
}

async function authenticate(req, res, requiredScope) {
    const key = await authenticateApiKey(req);
    if (!key) {
        sendError(res, 401, 'invalid_api_key', 'Provide a valid API key using "Authorization: Bearer lk_live_..." or "X-API-Key".');
        return null;
    }
    if (requiredScope && !hasScope(key, requiredScope)) {
        sendError(res, 403, 'insufficient_scope', `This API key is missing the "${requiredScope}" scope.`);
        return null;
    }
    const rate = await checkRateLimit(String(key._id), 'api', {
        max: API_RATE_LIMIT,
        windowMs: API_RATE_WINDOW_MS
    });
    setRateHeaders(res, rate);
    if (rate.limited) {
        res.setHeader('Retry-After', String(rate.retryAfterSec || 60));
        sendError(res, 429, 'rate_limited', 'Too many requests for this API key. Slow down and retry.');
        return null;
    }
    return key;
}

module.exports = async (req, res) => {
    if (req.query && String(req.query.__r || '') === 'bulk') {
        return require('../_handlers/v1-bulk')(req, res);
    }

    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
        res.setHeader('Allow', ['GET', 'POST', 'OPTIONS']);
        return res.status(204).end();
    }

    try {
        await connectToDatabase();
    } catch (error) {
        return sendError(res, 503, 'database_unavailable', 'The service is temporarily unavailable.');
    }

    if (req.method === 'GET') {
        const key = await authenticate(req, res, 'links:read');
        if (!key) return;

        try {
            const page = Math.max(1, parseInt(req.query.page, 10) || 1);
            const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 25));
            const skip = (page - 1) * pageSize;

            const query = key.workspaceId ? { workspaceId: key.workspaceId } : { userId: key.userId };
            if (req.query.range === '7d') {
                query.createdAt = { $gte: new Date(Date.now() - 7 * 86400000) };
            } else if (req.query.range === '30d') {
                query.createdAt = { $gte: new Date(Date.now() - 30 * 86400000) };
            }

            const tagFilter = String(req.query.tag || '').trim().toLowerCase();
            if (tagFilter) query.tags = tagFilter;

            const search = String(req.query.q || '').trim().toLowerCase();
            if (search) {
                const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                query.$or = [
                    { originalUrl: { $regex: safeSearch, $options: 'i' } },
                    { shortCode: { $regex: safeSearch, $options: 'i' } },
                    { note: { $regex: safeSearch, $options: 'i' } }
                ];
            }

            const sortSpec = resolveSort(req.query.sort);
            const [total, links, totals] = await Promise.all([
                Url.countDocuments(query),
                Url.find(query).sort(sortSpec).skip(skip).limit(pageSize),
                Url.aggregate([
                    { $match: key.workspaceId ? { workspaceId: key.workspaceId } : { userId: key.userId } },
                    { $group: { _id: null, totalClicks: { $sum: '$clickCount' } } }
                ])
            ]);

            const totalPages = Math.max(1, Math.ceil(total / pageSize));
            return res.status(200).json({
                data: links.map((link) => publicLink(req, link)),
                meta: {
                    page,
                    pageSize,
                    total,
                    totalPages,
                    hasMore: page < totalPages,
                    totalClicks: (totals[0] && totals[0].totalClicks) || 0
                }
            });
        } catch (error) {
            console.error('API list links error:', error);
            return sendError(res, 500, 'internal_error', 'Could not list links.');
        }
    }

    if (req.method === 'POST') {
        const key = await authenticate(req, res, 'links:write');
        if (!key) return;

        const idempotencyKey = extractIdempotencyKey(req);
        if (idempotencyKey) {
            const cached = await readIdempotency(key.userId, idempotencyKey);
            if (cached) {
                res.setHeader('X-Idempotent-Replay', 'true');
                return res.status(cached.statusCode).json(cached.responseBody);
            }
        }

        try {
            const body = req.body || {};
            const destination = parseDestination(body.url || body.originalUrl, { selfHost: safeHost(req) });
            if (destination.error) {
                return sendError(res, 400, 'invalid_url', destination.error);
            }

            const alias = validateAlias(body.alias || body.customAlias);
            if (alias.error) {
                return sendError(res, 400, 'invalid_alias', alias.error);
            }

            const expiry = resolveExpiry(body.expiresIn);
            if (expiry.error) {
                return sendError(res, 400, 'invalid_expiry', expiry.error);
            }

            const starts = parseStartsAt(body.startsAt);
            if (starts.error) return sendError(res, 400, 'invalid_starts_at', starts.error);

            const maxClicks = validateMaxClicks(body.maxClicks);
            if (maxClicks.error) return sendError(res, 400, 'invalid_max_clicks', maxClicks.error);

            const tags = normalizeTags(body.tags);
            const note = validateNote(body.note);
            if (note.error) return sendError(res, 400, 'invalid_note', note.error);

            let passwordHash = null;
            if (body.password) {
                const hashed = hashPassword(body.password);
                if (hashed.error) return sendError(res, 400, 'invalid_password', hashed.error);
                passwordHash = hashed.hash;
            }

            const rules = validateRoutingRules(body.routingRules);
            if (rules.error) return sendError(res, 400, 'invalid_routing_rules', rules.error);

            const variants = validateVariants(body.variants);
            if (variants.error) return sendError(res, 400, 'invalid_variants', variants.error);

            const og = validateOgFields({
                ogTitle: body.ogTitle,
                ogDescription: body.ogDescription,
                ogImage: body.ogImage
            });
            if (og.error) return sendError(res, 400, 'invalid_og', og.error);

            const isCustomAlias = !!alias.alias;
            let shortCode = alias.alias;
            if (shortCode) {
                const existing = await Url.findOne({ shortCode });
                if (existing) {
                    return sendError(res, 409, 'alias_taken', 'This alias is already in use.');
                }
            } else {
                shortCode = await generateUniqueShortCode(Url);
            }

            const quota = await checkRateLimit(key.userId, 'shorten-daily', {
                max: dailyLinkQuota(),
                windowMs: 86400000
            });
            if (quota.limited) {
                res.setHeader('Retry-After', String(quota.retryAfterSec || 60));
                return sendError(res, 429, 'quota_exceeded', 'Daily link limit reached. Try again tomorrow.');
            }

            const docFields = {
                originalUrl: destination.url,
                userId: key.userId,
                workspaceId: key.workspaceId || null,
                expiresAt: expiry.expiresAt,
                startsAt: starts.startsAt,
                maxClicks: maxClicks.maxClicks,
                tags: tags.tags,
                note: note.note,
                pinned: !!body.pinned,
                forwardUtm: !!body.forwardUtm,
                passwordHash,
                routingRules: rules.rules,
                variants: variants.variants,
                ogTitle: og.ogTitle || '',
                ogDescription: og.ogDescription || '',
                ogImage: og.ogImage || ''
            };

            let link;
            const maxSaveAttempts = isCustomAlias ? 1 : 4;
            for (let attempt = 0; attempt < maxSaveAttempts; attempt += 1) {
                const candidate = attempt === 0 ? shortCode : await generateUniqueShortCode(Url);
                try {
                    link = await Url.create({ ...docFields, shortCode: candidate });
                    break;
                } catch (saveError) {
                    if (saveError && saveError.code === 11000) {
                        if (isCustomAlias) {
                            return sendError(res, 409, 'alias_taken', 'This alias is already in use.');
                        }
                        if (attempt === maxSaveAttempts - 1) throw saveError;
                        continue;
                    }
                    throw saveError;
                }
            }

            const payload = { data: publicLink(req, link) };
            if (idempotencyKey) {
                await saveIdempotency(key.userId, idempotencyKey, 201, payload);
            }
            emitWebhookEvent(key.userId, 'link.created', {
                shortCode: link.shortCode,
                shortUrl: payload.data.shortUrl,
                originalUrl: link.originalUrl,
                expiresAt: link.expiresAt || null
            }).catch(() => {});

            return res.status(201).json(payload);
        } catch (error) {
            console.error('API create link error:', error);
            return sendError(res, 500, 'internal_error', 'Could not create the link.');
        }
    }

    res.setHeader('Allow', ['GET', 'POST', 'OPTIONS']);
    return sendError(res, 405, 'method_not_allowed', 'Use GET or POST on this endpoint.');
};
