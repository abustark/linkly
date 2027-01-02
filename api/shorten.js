const mongoose = require('mongoose');
const connectToDatabase = require('./_utils/database');
const Url = require('./_models/Url');
const Domain = require('./_models/Domain');
const admin = require('./_utils/firebase');
const { checkRateLimit } = require('./_utils/rateLimit');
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
    generateUniqueShortCode,
    dailyLinkQuota
} = require('./_utils/linkUtils');
const { hashPassword } = require('./_utils/passwords');
const { validateRoutingRules, validateVariants } = require('./_utils/routing');
const { getWorkspaceMembership, canPerform } = require('./_utils/workspaces');
const { emitWebhookEvent } = require('./_utils/webhooks');

function clientIp(req) {
    // x-real-ip is set by the platform (Vercel) and cannot be spoofed by the client.
    const realIp = req.headers['x-real-ip'];
    if (realIp) return String(realIp).trim();
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) return String(forwarded).split(',')[0].trim();
    return (req.socket && req.socket.remoteAddress) || 'unknown';
}

module.exports = async (req, res) => {
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const body = req.body || {};
    const { originalUrl, customAlias, expiresIn } = body;

    const rate = await checkRateLimit(clientIp(req), 'shorten');
    if (rate.limited) {
        if (rate.retryAfterSec && typeof res.setHeader === 'function') {
            res.setHeader('Retry-After', String(rate.retryAfterSec));
        }
        return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }

    try {
        if (!originalUrl) {
            return res.status(400).json({ error: 'originalUrl is required' });
        }

        const { authorization } = req.headers;
        if (!authorization || !authorization.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'Sign in required to shorten URLs.' });
        }

        let userId;
        try {
            const decodedToken = await admin.auth().verifyIdToken(authorization.split('Bearer ')[1]);
            userId = decodedToken.uid;
        } catch (error) {
            return res.status(401).json({ error: 'Your session is invalid or expired. Please sign in again.' });
        }

        await connectToDatabase();

        const destination = parseDestination(originalUrl, { selfHost: safeHost(req) });
        if (destination.error) {
            return res.status(400).json({ error: destination.error });
        }

        const alias = validateAlias(customAlias);
        if (alias.error) {
            return res.status(400).json({ error: alias.error });
        }

        const expiry = resolveExpiry(expiresIn);
        if (expiry.error) {
            return res.status(400).json({ error: expiry.error });
        }

        const starts = parseStartsAt(body.startsAt);
        if (starts.error) {
            return res.status(400).json({ error: starts.error });
        }

        const maxClicks = validateMaxClicks(body.maxClicks);
        if (maxClicks.error) {
            return res.status(400).json({ error: maxClicks.error });
        }

        const tags = normalizeTags(body.tags);
        const note = validateNote(body.note);
        if (note.error) {
            return res.status(400).json({ error: note.error });
        }

        let passwordHash = null;
        if (body.password) {
            const hashed = hashPassword(body.password);
            if (hashed.error) return res.status(400).json({ error: hashed.error });
            passwordHash = hashed.hash;
        }

        const rules = validateRoutingRules(body.routingRules);
        if (rules.error) return res.status(400).json({ error: rules.error });

        const variants = validateVariants(body.variants);
        if (variants.error) return res.status(400).json({ error: variants.error });

        const og = validateOgFields({
            ogTitle: body.ogTitle,
            ogDescription: body.ogDescription,
            ogImage: body.ogImage
        });
        if (og.error) return res.status(400).json({ error: og.error });

        let workspaceId = null;
        if (body.workspaceId) {
            const membership = await getWorkspaceMembership(userId, String(body.workspaceId));
            if (!membership || !canPerform(membership.role, 'create')) {
                return res.status(403).json({ error: 'You do not have permission to create links in this workspace.' });
            }
            workspaceId = String(body.workspaceId);
        }

        let customDomain = null;
        if (body.customDomain && mongoose.connection.readyState === 1) {
            const host = String(body.customDomain).trim().toLowerCase();
            const domainDoc = await Domain.findOne({ hostname: host, userId, verified: true }).lean();
            if (!domainDoc) {
                return res.status(400).json({ error: 'Custom domain is not verified for your account.' });
            }
            customDomain = domainDoc.hostname;
        }

        const isCustomAlias = !!alias.alias;
        let shortCode = alias.alias;
        if (shortCode) {
            const existing = await Url.findOne({ shortCode });
            if (existing) {
                return res.status(409).json({ error: 'This custom alias is already in use.' });
            }
        } else {
            shortCode = await generateUniqueShortCode(Url);
        }

        const quota = await checkRateLimit(userId, 'shorten-daily', {
            max: dailyLinkQuota(),
            windowMs: 86400000
        });
        if (quota.limited) {
            if (quota.retryAfterSec && typeof res.setHeader === 'function') {
                res.setHeader('Retry-After', String(quota.retryAfterSec));
            }
            return res.status(429).json({ error: 'Daily link limit reached. Please try again tomorrow.' });
        }

        const docFields = {
            originalUrl: destination.url,
            userId,
            expiresAt: expiry.expiresAt
        };
        if (workspaceId) docFields.workspaceId = workspaceId;
        if (customDomain) docFields.customDomain = customDomain;
        if (body.pinned) docFields.pinned = true;
        if (tags.tags.length) docFields.tags = tags.tags;
        if (note.note) docFields.note = note.note;
        if (body.forwardUtm) docFields.forwardUtm = true;
        if (starts.startsAt) docFields.startsAt = starts.startsAt;
        if (maxClicks.maxClicks) docFields.maxClicks = maxClicks.maxClicks;
        if (passwordHash) docFields.passwordHash = passwordHash;
        if (rules.rules.length) docFields.routingRules = rules.rules;
        if (variants.variants.length) docFields.variants = variants.variants;
        if (og.ogTitle) docFields.ogTitle = og.ogTitle;
        if (og.ogDescription) docFields.ogDescription = og.ogDescription;
        if (og.ogImage) docFields.ogImage = og.ogImage;

        let newUrl;
        const maxSaveAttempts = isCustomAlias ? 1 : 4;
        for (let attempt = 0; attempt < maxSaveAttempts; attempt += 1) {
            const candidate = attempt === 0 ? shortCode : await generateUniqueShortCode(Url);
            try {
                newUrl = new Url({ ...docFields, shortCode: candidate });
                await newUrl.save();
                break;
            } catch (saveError) {
                if (saveError && saveError.code === 11000) {
                    if (isCustomAlias) {
                        return res.status(409).json({ error: 'This custom alias is already in use.' });
                    }
                    if (attempt === maxSaveAttempts - 1) throw saveError;
                    continue;
                }
                throw saveError;
            }
        }

        const shortUrl = buildShortUrl(req, newUrl.shortCode, newUrl.customDomain);
        emitWebhookEvent(userId, 'link.created', {
            shortCode: newUrl.shortCode,
            shortUrl,
            originalUrl: newUrl.originalUrl,
            expiresAt: newUrl.expiresAt || null
        }).catch(() => {});

        res.status(201).json({
            originalUrl: newUrl.originalUrl,
            shortUrl,
            expiresAt: newUrl.expiresAt,
            ownedByUser: !!newUrl.userId
        });

    } catch (error) {
        if (error && error.message && error.message.includes('Invalid URL')) {
            return res.status(400).json({ error: 'Invalid URL format' });
        }
        if (error && error.message === 'Could not connect to database') {
            console.error('Shorten error:', error);
            return res.status(503).json({ error: 'Database is temporarily unavailable. Please try again shortly.' });
        }
        console.error('Shorten error:', error);
        res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
};
