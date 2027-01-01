const connectToDatabase = require('../../_utils/database');
const Url = require('../../_models/Url');
const Click = require('../../_models/Click');
const { checkRateLimit } = require('../../_utils/rateLimit');
const { authenticateApiKey, hasScope } = require('../../_utils/apiKeys');
const {
    safeHost,
    buildShortUrl,
    parseDestination,
    resolveExpiry,
    parseStartsAt,
    validateMaxClicks,
    normalizeTags,
    validateNote,
    validateOgFields
} = require('../../_utils/linkUtils');
const { hashPassword } = require('../../_utils/passwords');
const { validateRoutingRules, validateVariants } = require('../../_utils/routing');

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

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
        res.setHeader('Allow', ['GET', 'PATCH', 'DELETE', 'OPTIONS']);
        return res.status(204).end();
    }

    try {
        await connectToDatabase();
    } catch (error) {
        return sendError(res, 503, 'database_unavailable', 'The service is temporarily unavailable.');
    }

    const key = await authenticateApiKey(req);
    if (!key) {
        return sendError(res, 401, 'invalid_api_key', 'Provide a valid API key using "Authorization: Bearer lk_live_..." or "X-API-Key".');
    }

    const requiredScope = req.method === 'GET' ? 'links:read' : 'links:write';
    if (!hasScope(key, requiredScope)) {
        return sendError(res, 403, 'insufficient_scope', `This API key is missing the "${requiredScope}" scope.`);
    }

    const rate = await checkRateLimit(String(key._id), 'api', {
        max: API_RATE_LIMIT,
        windowMs: API_RATE_WINDOW_MS
    });
    setRateHeaders(res, rate);
    if (rate.limited) {
        res.setHeader('Retry-After', String(rate.retryAfterSec || 60));
        return sendError(res, 429, 'rate_limited', 'Too many requests for this API key. Slow down and retry.');
    }

    const shortCode = String((req.query && req.query.code) || (req.params && req.params.code) || '').trim();
    if (!shortCode) {
        return sendError(res, 400, 'missing_code', 'A short code is required in the path.');
    }

    try {
        const link = await Url.findOne({ shortCode });
        if (!link) {
            return sendError(res, 404, 'not_found', 'No link exists with that short code.');
        }
        const owns = key.workspaceId ? link.workspaceId === key.workspaceId : link.userId === key.userId;
        if (!owns) {
            return sendError(res, 403, 'forbidden', 'This API key does not own that link.');
        }

        if (req.method === 'GET') {
            return res.status(200).json({ data: publicLink(req, link) });
        }

        if (req.method === 'PATCH') {
            const body = req.body || {};
            const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
            const hasUrl = has('url') || has('originalUrl');
            const hasExpiry = has('expiresIn');
            const hasDisabled = has('disabled');
            const hasPinned = has('pinned');
            const hasTags = has('tags');
            const hasNote = has('note');
            const hasForwardUtm = has('forwardUtm');
            const hasStartsAt = has('startsAt');
            const hasMaxClicks = has('maxClicks');
            const hasPassword = has('password');
            const hasRules = has('routingRules');
            const hasVariants = has('variants');
            const hasOg = has('ogTitle') || has('ogDescription') || has('ogImage');

            if (!hasUrl && !hasExpiry && !hasDisabled && !hasPinned && !hasTags && !hasNote && !hasForwardUtm && !hasStartsAt && !hasMaxClicks && !hasPassword && !hasRules && !hasVariants && !hasOg) {
                return sendError(res, 400, 'missing_fields', 'Provide at least one updatable field.');
            }

            if (hasUrl) {
                const destination = parseDestination(body.url !== undefined ? body.url : body.originalUrl, { selfHost: safeHost(req) });
                if (destination.error) {
                    return sendError(res, 400, 'invalid_url', destination.error);
                }
                link.originalUrl = destination.url;
            }

            if (hasExpiry) {
                const rawExpiry = body.expiresIn;
                if (rawExpiry === null || rawExpiry === '' || rawExpiry === 'never') {
                    link.expiresAt = null;
                } else {
                    const expiry = resolveExpiry(rawExpiry);
                    if (expiry.error) {
                        return sendError(res, 400, 'invalid_expiry', expiry.error);
                    }
                    link.expiresAt = expiry.expiresAt;
                }
            }

            if (hasDisabled) {
                if (typeof body.disabled !== 'boolean') {
                    return sendError(res, 400, 'invalid_disabled', 'disabled must be a boolean.');
                }
                if (body.disabled === false && link.disabled && link.disabledBy && link.disabledBy !== 'owner') {
                    return sendError(res, 403, 'moderation_locked', 'This link was disabled by moderation and cannot be re-enabled.');
                }
                link.disabled = body.disabled;
                if (body.disabled) {
                    link.disabledAt = new Date();
                    link.disabledBy = 'owner';
                } else {
                    link.disabledAt = null;
                    link.disabledBy = null;
                }
            }

            if (hasPinned) link.pinned = !!body.pinned;
            if (hasTags) link.tags = normalizeTags(body.tags).tags;
            if (hasNote) {
                const note = validateNote(body.note);
                if (note.error) return sendError(res, 400, 'invalid_note', note.error);
                link.note = note.note;
            }
            if (hasForwardUtm) link.forwardUtm = !!body.forwardUtm;
            if (hasStartsAt) {
                const starts = parseStartsAt(body.startsAt);
                if (starts.error) return sendError(res, 400, 'invalid_starts_at', starts.error);
                link.startsAt = starts.startsAt;
            }
            if (hasMaxClicks) {
                const maxClicks = validateMaxClicks(body.maxClicks);
                if (maxClicks.error) return sendError(res, 400, 'invalid_max_clicks', maxClicks.error);
                link.maxClicks = maxClicks.maxClicks;
            }
            if (hasPassword) {
                if (body.password === null || body.password === '') {
                    link.passwordHash = null;
                } else {
                    const hashed = hashPassword(body.password);
                    if (hashed.error) return sendError(res, 400, 'invalid_password', hashed.error);
                    link.passwordHash = hashed.hash;
                }
            }
            if (hasRules) {
                const rules = validateRoutingRules(body.routingRules);
                if (rules.error) return sendError(res, 400, 'invalid_routing_rules', rules.error);
                link.routingRules = rules.rules;
            }
            if (hasVariants) {
                const variants = validateVariants(body.variants);
                if (variants.error) return sendError(res, 400, 'invalid_variants', variants.error);
                link.variants = variants.variants;
            }
            if (hasOg) {
                const og = validateOgFields({
                    ogTitle: has('ogTitle') ? body.ogTitle : undefined,
                    ogDescription: has('ogDescription') ? body.ogDescription : undefined,
                    ogImage: has('ogImage') ? body.ogImage : undefined
                });
                if (og.error) return sendError(res, 400, 'invalid_og', og.error);
                Object.assign(link, og);
            }

            await link.save();
            return res.status(200).json({ data: publicLink(req, link) });
        }

        if (req.method === 'DELETE') {
            await Url.deleteOne({ _id: link._id });
            try {
                await Click.deleteMany({ shortCode: link.shortCode });
            } catch (clickError) {
                console.error('API click cleanup error:', clickError);
            }
            return res.status(200).json({ data: { shortCode: link.shortCode, deleted: true } });
        }

        res.setHeader('Allow', ['GET', 'PATCH', 'DELETE', 'OPTIONS']);
        return sendError(res, 405, 'method_not_allowed', 'Use GET, PATCH or DELETE on this endpoint.');
    } catch (error) {
        console.error('API link error:', error);
        return sendError(res, 500, 'internal_error', 'Could not complete the request.');
    }
};
