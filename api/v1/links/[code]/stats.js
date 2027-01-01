const connectToDatabase = require('../../../_utils/database');
const Url = require('../../../_models/Url');
const { checkRateLimit } = require('../../../_utils/rateLimit');
const { authenticateApiKey, hasScope } = require('../../../_utils/apiKeys');
const { buildShortUrl } = require('../../../_utils/linkUtils');
const { trafficBreakdown, buildDailySeries } = require('../../../_utils/analytics');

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

function csvCell(value) {
    let s = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    if (/["\r\n,]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
    return s;
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
        res.setHeader('Allow', ['GET', 'OPTIONS']);
        return res.status(204).end();
    }

    if (req.method !== 'GET') {
        res.setHeader('Allow', ['GET', 'OPTIONS']);
        return sendError(res, 405, 'method_not_allowed', 'Use GET on this endpoint.');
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
    if (!hasScope(key, 'stats:read')) {
        return sendError(res, 403, 'insufficient_scope', 'This API key is missing the "stats:read" scope.');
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

        const filter = link.workspaceId ? { shortCode: link.shortCode } : { userId: key.userId, shortCode: link.shortCode };
        const traffic = await trafficBreakdown(filter);
        const clicksByDay = buildDailySeries(link.clicksByDay);
        const { uniqueVisitors, ...breakdowns } = traffic;

        if (String(req.query.format || '').toLowerCase() === 'csv') {
            const lines = ['section,label,count'];
            clicksByDay.forEach((pt) => lines.push(['daily_clicks', pt.d, pt.c || 0].map(csvCell).join(',')));
            Object.entries(breakdowns).forEach(([sec, rows]) => {
                (rows || []).forEach((r) => lines.push([sec, r.k, r.c || 0].map(csvCell).join(',')));
            });
            lines.push(['summary', 'unique_visitors_90d', uniqueVisitors || 0].map(csvCell).join(','));
            res.status(200);
            res.setHeader('Content-Type', 'text/csv; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="linkly-stats-${link.shortCode}.csv"`);
            return res.end(lines.join('\r\n'));
        }

        return res.status(200).json({
            data: {
                shortCode: link.shortCode,
                shortUrl: buildShortUrl(req, link.shortCode, link.customDomain),
                originalUrl: link.originalUrl,
                clickCount: link.clickCount || 0,
                uniqueVisitors,
                createdAt: link.createdAt,
                expiresAt: link.expiresAt || null,
                disabled: !!link.disabled,
                variants: Array.isArray(link.variants) ? link.variants : [],
                clicksByDay,
                traffic: breakdowns
            }
        });
    } catch (error) {
        console.error('API link stats error:', error);
        return sendError(res, 500, 'internal_error', 'Could not load link analytics.');
    }
};
