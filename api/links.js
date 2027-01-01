const connectToDatabase = require('./_utils/database');
const Url = require('./_models/Url');
const Click = require('./_models/Click');
const admin = require('./_utils/firebase');
const { trafficBreakdown, buildDailySeries } = require('./_utils/analytics');
const { getDailyQuotaUsage } = require('./_utils/rateLimit');
const {
    buildShortUrl,
    parseDestination,
    resolveExpiry,
    dailyLinkQuota
} = require('./_utils/linkUtils');

const CSV_MAX_ROWS = 10000;

// CSV cell with RFC 4180 quoting plus a formula-injection guard (a leading
// =, +, -, @, tab or CR can execute in spreadsheet apps).
function csvCell(value) {
    let s = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    if (/["\r\n,]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
    return s;
}

async function verify(req, res) {
    const { authorization } = req.headers || {};
    if (!authorization || !authorization.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Unauthorized: Missing or invalid token.' });
        return null;
    }
    try {
        return await admin.auth().verifyIdToken(authorization.split('Bearer ')[1]);
    } catch (error) {
        res.status(401).json({ error: 'Unauthorized: Invalid or expired token.' });
        return null;
    }
}

module.exports = async (req, res) => {
    if (req.method === 'GET') {
        try {
            const decodedToken = await verify(req, res);
            if (!decodedToken) return;

            await connectToDatabase();

            // Single-link analytics: ownership checked before querying Click.
            const statsFlag = String(req.query.stats || '').toLowerCase();
            if ((statsFlag === '1' || statsFlag === 'true') && req.query.shortCode) {
                const shortCode = String(req.query.shortCode).trim();
                const link = await Url.findOne({ shortCode });
                if (!link) {
                    return res.status(404).json({ error: 'Short URL not found' });
                }
                if (link.userId !== decodedToken.uid) {
                    return res.status(403).json({ error: 'You do not have permission to view this link.' });
                }
                const traffic = await trafficBreakdown({ userId: decodedToken.uid, shortCode: link.shortCode });
                return res.status(200).json({
                    link: {
                        shortCode: link.shortCode,
                        shortUrl: buildShortUrl(req, link.shortCode),
                        originalUrl: link.originalUrl,
                        clickCount: link.clickCount || 0,
                        createdAt: link.createdAt,
                        expiresAt: link.expiresAt || null,
                        disabled: !!link.disabled,
                        disabledBy: link.disabledBy || null
                    },
                    clicksByDay: buildDailySeries(link.clicksByDay),
                    traffic
                });
            }

            const page = Math.max(1, parseInt(req.query.page, 10) || 1);
            const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 25));
            const skip = (page - 1) * pageSize;

            const query = { userId: decodedToken.uid };

            if (req.query.range === '7d') {
                query.createdAt = { $gte: new Date(Date.now() - 7 * 86400000) };
            } else if (req.query.range === '30d') {
                query.createdAt = { $gte: new Date(Date.now() - 30 * 86400000) };
            }

            const search = (req.query.q || '').trim().toLowerCase();
            if (search) {
                // Escape regex metacharacters so the term is matched literally.
                const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                query.$or = [
                    { originalUrl: { $regex: safeSearch, $options: 'i' } },
                    { shortCode: { $regex: safeSearch, $options: 'i' } }
                ];
            }

            // CSV export: every row the current filters match (capped), no pagination.
            if (String(req.query.format || '').toLowerCase() === 'csv') {
                const rows = await Url.find(query)
                    .sort({ createdAt: -1 })
                    .skip(0)
                    .limit(CSV_MAX_ROWS);
                const lines = ['shortCode,shortUrl,originalUrl,clickCount,createdAt,expiresAt'];
                rows.forEach((row) => {
                    lines.push([
                        row.shortCode,
                        buildShortUrl(req, row.shortCode),
                        row.originalUrl,
                        row.clickCount || 0,
                        new Date(row.createdAt).toISOString(),
                        row.expiresAt ? new Date(row.expiresAt).toISOString() : ''
                    ].map(csvCell).join(','));
                });
                res.status(200);
                res.setHeader('Content-Type', 'text/csv; charset=utf-8');
                res.setHeader('Content-Disposition', `attachment; filename="linkly-links-${new Date().toISOString().slice(0, 10)}.csv"`);
                return res.end(lines.join('\r\n'));
            }

            const total = await Url.countDocuments(query);
            const userLinks = await Url.find(query)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(pageSize);

            // Account totals + a 30-day daily-click time series in one round trip.
            const cutoffDay = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
            const [aggregate] = await Url.aggregate([
                { $match: { userId: decodedToken.uid } },
                {
                    $facet: {
                        totals: [
                            { $group: { _id: null, totalLinks: { $sum: 1 }, totalClicks: { $sum: '$clickCount' }, topClicks: { $max: '$clickCount' } } }
                        ],
                        series: [
                            { $project: { days: { $objectToArray: { $ifNull: ['$clicksByDay', {}] } } } },
                            { $unwind: '$days' },
                            { $match: { 'days.k': { $gte: cutoffDay } } },
                            { $group: { _id: '$days.k', dayClicks: { $sum: '$days.v' } } },
                            { $sort: { _id: 1 } }
                        ]
                    }
                }
            ]);

            const totals = (aggregate && aggregate.totals && aggregate.totals[0]) || {};
            const byDay = new Map(((aggregate && aggregate.series) || []).map((s) => [s._id, s.dayClicks]));
            const clicksByDay = buildDailySeries(byDay);
            const traffic = await trafficBreakdown({ userId: decodedToken.uid });
            const quota = await getDailyQuotaUsage(decodedToken.uid, dailyLinkQuota());

            res.status(200).json({
                links: userLinks,
                page,
                pageSize,
                total,
                totalPages: Math.max(1, Math.ceil(total / pageSize)),
                accountTotalLinks: totals.totalLinks !== undefined ? totals.totalLinks : total,
                accountTotalClicks: totals.totalClicks || 0,
                accountTopClicks: totals.topClicks || 0,
                clicksByDay,
                traffic,
                quota
            });

        } catch (error) {
            console.error('Get links error:', error);
            res.status(500).json({ error: 'An error occurred while fetching your links.' });
        }
    } else if (req.method === 'PATCH') {
        try {
            const decodedToken = await verify(req, res);
            if (!decodedToken) return;

            const { shortCode } = req.query;
            if (!shortCode) {
                return res.status(400).json({ error: 'shortCode is required' });
            }

            const body = req.body || {};
            const hasUrl = Object.prototype.hasOwnProperty.call(body, 'originalUrl');
            const hasExpiry = Object.prototype.hasOwnProperty.call(body, 'expiresIn');
            const hasDisabled = Object.prototype.hasOwnProperty.call(body, 'disabled');

            if (!hasUrl && !hasExpiry && !hasDisabled) {
                return res.status(400).json({ error: 'originalUrl is required' });
            }

            const setFields = {};
            const unsetFields = {};
            const responseBody = { success: true };

            if (hasUrl) {
                const destination = parseDestination(body.originalUrl);
                if (destination.error) {
                    return res.status(400).json({ error: destination.error });
                }
                setFields.originalUrl = destination.url;
                responseBody.originalUrl = destination.url;
            }

            if (hasExpiry) {
                const rawExpiry = body.expiresIn;
                if (rawExpiry === null || rawExpiry === '' || rawExpiry === 'never') {
                    setFields.expiresAt = null;
                    responseBody.expiresAt = null;
                } else {
                    const expiry = resolveExpiry(rawExpiry);
                    if (expiry.error) {
                        return res.status(400).json({ error: expiry.error });
                    }
                    setFields.expiresAt = expiry.expiresAt;
                    responseBody.expiresAt = expiry.expiresAt;
                }
            }

            if (hasDisabled) {
                if (typeof body.disabled !== 'boolean') {
                    return res.status(400).json({ error: 'disabled must be a boolean.' });
                }
                setFields.disabled = body.disabled;
                if (body.disabled) {
                    setFields.disabledAt = new Date();
                    setFields.disabledBy = 'owner';
                } else {
                    unsetFields.disabledAt = 1;
                    unsetFields.disabledBy = 1;
                }
                responseBody.disabled = body.disabled;
            }

            await connectToDatabase();

            const url = await Url.findOne({ shortCode });
            if (!url) {
                return res.status(404).json({ error: 'Short URL not found' });
            }

            if (url.userId !== decodedToken.uid) {
                return res.status(403).json({ error: 'You do not have permission to edit this link.' });
            }

            // Owners can pause and resume their own links, but cannot override
            // a link taken down by moderation.
            if (hasDisabled && body.disabled === false && url.disabled && url.disabledBy && url.disabledBy !== 'owner') {
                return res.status(403).json({ error: 'This link was disabled by moderation and cannot be re-enabled.' });
            }

            const update = {};
            if (Object.keys(setFields).length) update.$set = setFields;
            if (Object.keys(unsetFields).length) update.$unset = unsetFields;

            await Url.updateOne({ _id: url._id }, update);

            responseBody.shortCode = url.shortCode;
            if (hasDisabled && body.disabled) responseBody.disabledBy = 'owner';
            res.status(200).json(responseBody);
        } catch (error) {
            console.error('Update link error:', error);
            res.status(500).json({ error: 'An error occurred while updating the link.' });
        }
    } else if (req.method === 'DELETE') {
        try {
            const decodedToken = await verify(req, res);
            if (!decodedToken) return;

            const { shortCode } = req.query;
            if (!shortCode) {
                return res.status(400).json({ error: 'shortCode is required' });
            }

            await connectToDatabase();

            const url = await Url.findOne({ shortCode: shortCode });
            if (!url) {
                return res.status(404).json({ error: 'Short URL not found' });
            }

            if (url.userId !== decodedToken.uid) {
                return res.status(403).json({ error: 'You do not have permission to delete this link.' });
            }

            await Url.deleteOne({ _id: url._id });
            try {
                await Click.deleteMany({ shortCode: url.shortCode });
            } catch (clickError) {
                console.error('Click cleanup error:', clickError);
            }

            res.status(200).json({ success: true, shortCode: url.shortCode });
        } catch (error) {
            console.error('Delete link error:', error);
            res.status(500).json({ error: 'An error occurred while deleting the link.' });
        }
    } else {
        res.setHeader('Allow', ['GET', 'PATCH', 'DELETE']);
        res.status(405).json({ error: 'Method Not Allowed' });
    }
};
