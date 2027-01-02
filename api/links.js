const mongoose = require('mongoose');
const connectToDatabase = require('./_utils/database');
const Url = require('./_models/Url');
const Click = require('./_models/Click');
const Domain = require('./_models/Domain');
const admin = require('./_utils/firebase');
const { trafficBreakdown, buildDailySeries } = require('./_utils/analytics');
const { getDailyQuotaUsage } = require('./_utils/rateLimit');
const {
    safeHost,
    buildShortUrl,
    parseDestination,
    resolveExpiry,
    parseStartsAt,
    validateMaxClicks,
    normalizeTags,
    validateNote,
    validateOgFields,
    resolveSort,
    dailyLinkQuota
} = require('./_utils/linkUtils');
const { hashPassword } = require('./_utils/passwords');
const { validateRoutingRules, validateVariants } = require('./_utils/routing');
const { getWorkspaceMembership, canPerform, canAccessLink } = require('./_utils/workspaces');

const CSV_MAX_ROWS = 10000;

// CSV cell with RFC 4180 quoting plus a formula-injection guard (a leading
// =, +, -, @, tab or CR can execute in spreadsheet apps).
function csvCell(value) {
    let s = value === null || value === undefined ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    if (/["\r\n,]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
    return s;
}

function statsToCsv(shortCode, clicksByDay, traffic) {
    const lines = ['section,label,count'];
    (clicksByDay || []).forEach((pt) => {
        lines.push(['daily_clicks', pt.d, pt.c || 0].map(csvCell).join(','));
    });
    const sections = ['referrers', 'devices', 'countries', 'browsers', 'oses', 'utmSources', 'utmCampaigns'];
    sections.forEach((sec) => {
        ((traffic && traffic[sec]) || []).forEach((row) => {
            lines.push([sec, row.k, row.c || 0].map(csvCell).join(','));
        });
    });
    lines.push(['summary', 'unique_visitors_90d', (traffic && traffic.uniqueVisitors) || 0].map(csvCell).join(','));
    return lines.join('\r\n');
}

function sanitizeLinkOut(link) {
    const obj = link && typeof link.toObject === 'function' ? link.toObject() : { ...(link || {}) };
    const hasPassword = !!obj.passwordHash;
    delete obj.passwordHash;
    obj.hasPassword = hasPassword;
    return obj;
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
                const allowed = await canAccessLink(decodedToken.uid, link, 'stats');
                if (!allowed) {
                    return res.status(403).json({ error: 'You do not have permission to view this link.' });
                }
                const matchFilter = link.workspaceId
                    ? { shortCode: link.shortCode }
                    : { userId: decodedToken.uid, shortCode: link.shortCode };
                const traffic = await trafficBreakdown(matchFilter);
                const clicksByDay = buildDailySeries(link.clicksByDay);

                if (String(req.query.format || '').toLowerCase() === 'csv') {
                    res.status(200);
                    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
                    res.setHeader('Content-Disposition', `attachment; filename="linkly-stats-${link.shortCode}.csv"`);
                    return res.end(statsToCsv(link.shortCode, clicksByDay, traffic));
                }

                return res.status(200).json({
                    link: {
                        shortCode: link.shortCode,
                        shortUrl: buildShortUrl(req, link.shortCode, link.customDomain),
                        originalUrl: link.originalUrl,
                        clickCount: link.clickCount || 0,
                        createdAt: link.createdAt,
                        expiresAt: link.expiresAt || null,
                        startsAt: link.startsAt || null,
                        maxClicks: link.maxClicks || null,
                        disabled: !!link.disabled,
                        disabledBy: link.disabledBy || null,
                        pinned: !!link.pinned,
                        tags: Array.isArray(link.tags) ? link.tags : [],
                        note: link.note || '',
                        forwardUtm: !!link.forwardUtm,
                        hasPassword: !!link.passwordHash,
                        variants: Array.isArray(link.variants) ? link.variants : []
                    },
                    clicksByDay,
                    traffic
                });
            }

            const page = Math.max(1, parseInt(req.query.page, 10) || 1);
            const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize, 10) || 25));
            const skip = (page - 1) * pageSize;

            let scopeQuery = { userId: decodedToken.uid };
            let activeWorkspaceId = null;
            if (req.query.workspaceId) {
                const membership = await getWorkspaceMembership(decodedToken.uid, String(req.query.workspaceId));
                if (!membership || !canPerform(membership.role, 'read')) {
                    return res.status(403).json({ error: 'You do not have access to this workspace.' });
                }
                activeWorkspaceId = String(req.query.workspaceId);
                scopeQuery = { workspaceId: activeWorkspaceId };
            }

            const query = { ...scopeQuery };

            if (req.query.range === '7d') {
                query.createdAt = { $gte: new Date(Date.now() - 7 * 86400000) };
            } else if (req.query.range === '30d') {
                query.createdAt = { $gte: new Date(Date.now() - 30 * 86400000) };
            }

            const tagFilter = String(req.query.tag || '').trim().toLowerCase();
            if (tagFilter) {
                query.tags = tagFilter;
            }

            const search = (req.query.q || '').trim().toLowerCase();
            if (search) {
                // Escape regex metacharacters so the term is matched literally.
                const safeSearch = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                query.$or = [
                    { originalUrl: { $regex: safeSearch, $options: 'i' } },
                    { shortCode: { $regex: safeSearch, $options: 'i' } },
                    { note: { $regex: safeSearch, $options: 'i' } }
                ];
            }

            const sortSpec = resolveSort(req.query.sort);

            // CSV export: every row the current filters match (capped), optional subset via ?codes=a,b
            if (String(req.query.format || '').toLowerCase() === 'csv') {
                const codesRaw = String(req.query.codes || '').trim();
                if (codesRaw) {
                    const codeList = codesRaw.split(',').map((c) => c.trim()).filter(Boolean).slice(0, 500);
                    if (codeList.length) query.shortCode = { $in: codeList };
                }
                const rows = await Url.find(query)
                    .sort(sortSpec)
                    .skip(0)
                    .limit(CSV_MAX_ROWS);
                const lines = ['shortCode,shortUrl,originalUrl,clickCount,createdAt,expiresAt,tags,note,pinned'];
                rows.forEach((row) => {
                    lines.push([
                        row.shortCode,
                        buildShortUrl(req, row.shortCode, row.customDomain),
                        row.originalUrl,
                        row.clickCount || 0,
                        new Date(row.createdAt).toISOString(),
                        row.expiresAt ? new Date(row.expiresAt).toISOString() : '',
                        Array.isArray(row.tags) ? row.tags.join('|') : '',
                        row.note || '',
                        row.pinned ? 'true' : 'false'
                    ].map(csvCell).join(','));
                });
                res.status(200);
                res.setHeader('Content-Type', 'text/csv; charset=utf-8');
                res.setHeader('Content-Disposition', `attachment; filename="linkly-links-${new Date().toISOString().slice(0, 10)}.csv"`);
                return res.end(lines.join('\r\n'));
            }

            const total = await Url.countDocuments(query);
            const rawLinks = await Url.find(query)
                .sort(sortSpec)
                .skip(skip)
                .limit(pageSize);
            const userLinks = rawLinks.map(sanitizeLinkOut);

            // Account totals + a 30-day daily-click time series in one round trip.
            const cutoffDay = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
            const [aggregate] = await Url.aggregate([
                { $match: scopeQuery },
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
                        ],
                        tags: [
                            { $unwind: { path: '$tags', preserveNullAndEmptyArrays: false } },
                            { $group: { _id: '$tags', c: { $sum: 1 } } },
                            { $sort: { c: -1, _id: 1 } },
                            { $limit: 30 }
                        ]
                    }
                }
            ]);

            const totals = (aggregate && aggregate.totals && aggregate.totals[0]) || {};
            const byDay = new Map(((aggregate && aggregate.series) || []).map((s) => [s._id, s.dayClicks]));
            const clicksByDay = buildDailySeries(byDay);
            const availableTags = ((aggregate && aggregate.tags) || []).map((t) => t._id).filter(Boolean);

            const trafficMatch = activeWorkspaceId
                ? { shortCode: { $in: userLinks.map((l) => l.shortCode) } }
                : { userId: decodedToken.uid };
            const traffic = await trafficBreakdown(trafficMatch);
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
                quota,
                availableTags
            });

        } catch (error) {
            console.error('Get links error:', error);
            if (error && error.message === 'Could not connect to database') {
                return res.status(503).json({ error: 'Database is temporarily unavailable. Please try again shortly.' });
            }
            res.status(500).json({ error: 'An error occurred while fetching your links.' });
        }
    } else if (req.method === 'POST') {
        try {
            const decodedToken = await verify(req, res);
            if (!decodedToken) return;

            const body = req.body || {};
            const action = String(body.action || '').trim();
            const codes = Array.isArray(body.codes)
                ? [...new Set(body.codes.map((c) => String(c || '').trim()).filter(Boolean))].slice(0, 100)
                : [];

            if (!codes.length) {
                return res.status(400).json({ error: 'Select at least one link.' });
            }

            await connectToDatabase();

            const docs = await Url.find({ shortCode: { $in: codes } });
            const allowedDocs = [];
            for (const doc of docs) {
                const needAction = action === 'bulk_delete' ? 'delete' : 'edit';
                if (await canAccessLink(decodedToken.uid, doc, needAction)) {
                    allowedDocs.push(doc);
                }
            }
            if (!allowedDocs.length) {
                return res.status(403).json({ error: 'No matching links you have permission to modify.' });
            }
            const allowedCodes = allowedDocs.map((d) => d.shortCode);
            const allowedIds = allowedDocs.map((d) => d._id);

            if (action === 'bulk_delete') {
                await Url.deleteMany({ _id: { $in: allowedIds } });
                try {
                    await Click.deleteMany({ shortCode: { $in: allowedCodes } });
                } catch (clickError) {
                    console.error('Bulk click cleanup error:', clickError);
                }
                return res.status(200).json({ success: true, affected: allowedIds.length });
            }
            if (action === 'bulk_pause') {
                await Url.updateMany(
                    { _id: { $in: allowedIds } },
                    { $set: { disabled: true, disabledAt: new Date(), disabledBy: 'owner' } }
                );
                return res.status(200).json({ success: true, affected: allowedIds.length });
            }
            if (action === 'bulk_resume') {
                const resumableIds = allowedDocs
                    .filter((d) => !(d.disabled && d.disabledBy && d.disabledBy !== 'owner'))
                    .map((d) => d._id);
                if (!resumableIds.length) {
                    return res.status(403).json({ error: 'Selected links were disabled by moderation.' });
                }
                await Url.updateMany(
                    { _id: { $in: resumableIds } },
                    { $set: { disabled: false }, $unset: { disabledAt: 1, disabledBy: 1 } }
                );
                return res.status(200).json({ success: true, affected: resumableIds.length });
            }
            if (action === 'bulk_tag') {
                const normalized = normalizeTags(body.tags);
                if (!normalized.tags.length) {
                    return res.status(400).json({ error: 'Provide at least one valid tag.' });
                }
                await Url.updateMany(
                    { _id: { $in: allowedIds } },
                    { $addToSet: { tags: { $each: normalized.tags } } }
                );
                return res.status(200).json({ success: true, affected: allowedIds.length, tags: normalized.tags });
            }

            return res.status(400).json({ error: 'Unsupported bulk action.' });
        } catch (error) {
            console.error('Bulk links error:', error);
            res.status(500).json({ error: 'Bulk action failed.' });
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
            const has = (k) => Object.prototype.hasOwnProperty.call(body, k);

            const hasUrl = has('originalUrl');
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
            const hasDomain = has('customDomain');

            if (!hasUrl && !hasExpiry && !hasDisabled && !hasPinned && !hasTags && !hasNote && !hasForwardUtm && !hasStartsAt && !hasMaxClicks && !hasPassword && !hasRules && !hasVariants && !hasOg && !hasDomain) {
                return res.status(400).json({ error: 'originalUrl is required' });
            }

            const setFields = {};
            const unsetFields = {};
            const responseBody = { success: true };

            if (hasUrl) {
                const destination = parseDestination(body.originalUrl, { selfHost: safeHost(req) });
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

            if (hasPinned) {
                setFields.pinned = !!body.pinned;
                responseBody.pinned = !!body.pinned;
            }

            if (hasTags) {
                const tags = normalizeTags(body.tags);
                setFields.tags = tags.tags;
                responseBody.tags = tags.tags;
            }

            if (hasNote) {
                const note = validateNote(body.note);
                if (note.error) return res.status(400).json({ error: note.error });
                setFields.note = note.note;
                responseBody.note = note.note;
            }

            if (hasForwardUtm) {
                setFields.forwardUtm = !!body.forwardUtm;
                responseBody.forwardUtm = !!body.forwardUtm;
            }

            if (hasStartsAt) {
                const starts = parseStartsAt(body.startsAt);
                if (starts.error) return res.status(400).json({ error: starts.error });
                setFields.startsAt = starts.startsAt;
                responseBody.startsAt = starts.startsAt;
            }

            if (hasMaxClicks) {
                const maxClicks = validateMaxClicks(body.maxClicks);
                if (maxClicks.error) return res.status(400).json({ error: maxClicks.error });
                setFields.maxClicks = maxClicks.maxClicks;
                responseBody.maxClicks = maxClicks.maxClicks;
            }

            if (hasPassword) {
                if (body.password === null || body.password === '') {
                    setFields.passwordHash = null;
                    responseBody.hasPassword = false;
                } else {
                    const hashed = hashPassword(body.password);
                    if (hashed.error) return res.status(400).json({ error: hashed.error });
                    setFields.passwordHash = hashed.hash;
                    responseBody.hasPassword = true;
                }
            }

            if (hasRules) {
                const rules = validateRoutingRules(body.routingRules);
                if (rules.error) return res.status(400).json({ error: rules.error });
                setFields.routingRules = rules.rules;
                responseBody.routingRules = rules.rules;
            }

            if (hasVariants) {
                const variants = validateVariants(body.variants);
                if (variants.error) return res.status(400).json({ error: variants.error });
                setFields.variants = variants.variants;
                responseBody.variants = variants.variants;
            }

            if (hasOg) {
                const og = validateOgFields({
                    ogTitle: has('ogTitle') ? body.ogTitle : undefined,
                    ogDescription: has('ogDescription') ? body.ogDescription : undefined,
                    ogImage: has('ogImage') ? body.ogImage : undefined
                });
                if (og.error) return res.status(400).json({ error: og.error });
                Object.assign(setFields, og);
                Object.assign(responseBody, og);
            }

            await connectToDatabase();

            if (hasDomain) {
                if (!body.customDomain) {
                    setFields.customDomain = null;
                    responseBody.customDomain = null;
                } else if (mongoose.connection.readyState === 1) {
                    const host = String(body.customDomain).trim().toLowerCase();
                    const domainDoc = await Domain.findOne({ hostname: host, userId: decodedToken.uid, verified: true }).lean();
                    if (!domainDoc) {
                        return res.status(400).json({ error: 'Custom domain is not verified for your account.' });
                    }
                    setFields.customDomain = domainDoc.hostname;
                    responseBody.customDomain = domainDoc.hostname;
                }
            }

            const url = await Url.findOne({ shortCode });
            if (!url) {
                return res.status(404).json({ error: 'Short URL not found' });
            }

            const allowed = await canAccessLink(decodedToken.uid, url, 'edit');
            if (!allowed) {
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

            const allowed = await canAccessLink(decodedToken.uid, url, 'delete');
            if (!allowed) {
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
        res.setHeader('Allow', ['GET', 'POST', 'PATCH', 'DELETE']);
        res.status(405).json({ error: 'Method Not Allowed' });
    }
};
