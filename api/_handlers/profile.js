const connectToDatabase = require('../_utils/database');
const Profile = require('../_models/Profile');
const Url = require('../_models/Url');
const admin = require('../_utils/firebase');
const { buildShortUrl, parseDestination } = require('../_utils/linkUtils');

const HANDLE_PATTERN = /^[a-z0-9_-]{3,24}$/;
const RESERVED_HANDLES = new Set(['admin', 'api', 'dashboard', 'demo', 'docs', 'privacy', 'terms', 'linkly']);

async function verify(req, res) {
    const { authorization } = req.headers || {};
    if (!authorization || !authorization.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Sign in required.' });
        return null;
    }
    try {
        return await admin.auth().verifyIdToken(authorization.split('Bearer ')[1]);
    } catch (error) {
        res.status(401).json({ error: 'Invalid or expired session.' });
        return null;
    }
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'GET') {
        try {
            await connectToDatabase();
            const handle = String((req.query && req.query.handle) || '').trim().toLowerCase();

            // Public profile lookup by handle for /u/:handle.
            if (handle) {
                if (!HANDLE_PATTERN.test(handle)) {
                    return res.status(400).json({ error: 'Invalid handle.' });
                }
                const profile = await Profile.findOne({ handle, published: true }).lean();
                if (!profile) {
                    return res.status(404).json({ error: 'Profile not found.' });
                }
                let linkQuery;
                if (Array.isArray(profile.links) && profile.links.length) {
                    linkQuery = { userId: profile.userId, shortCode: { $in: profile.links }, disabled: { $ne: true } };
                } else if (profile.showPinnedOnly) {
                    linkQuery = { userId: profile.userId, pinned: true, disabled: { $ne: true } };
                } else {
                    linkQuery = { userId: profile.userId, disabled: { $ne: true } };
                }
                const docs = await Url.find(linkQuery).sort({ pinned: -1, createdAt: -1 }).limit(30).lean();
                const now = Date.now();
                const ordered = profile.links && profile.links.length
                    ? profile.links.map((c) => docs.find((d) => d.shortCode === c)).filter(Boolean)
                    : docs;
                const activeLinks = ordered
                    .filter((d) => !d.expiresAt || new Date(d.expiresAt).getTime() > now)
                    .map((d) => ({
                        shortCode: d.shortCode,
                        shortUrl: buildShortUrl(req, d.shortCode, d.customDomain),
                        label: d.note || d.ogTitle || d.shortCode,
                        originalUrl: d.originalUrl,
                        pinned: !!d.pinned
                    }));
                return res.status(200).json({
                    profile: {
                        handle: profile.handle,
                        displayName: profile.displayName || profile.handle,
                        bio: profile.bio || '',
                        avatarUrl: profile.avatarUrl || '',
                        theme: profile.theme || 'auto',
                        links: activeLinks
                    }
                });
            }

            // Authenticated owner profile fetch.
            const decoded = await verify(req, res);
            if (!decoded) return;
            const profile = await Profile.findOne({ userId: decoded.uid }).lean();
            return res.status(200).json({ profile: profile || null });
        } catch (error) {
            console.error('Profile GET error:', error);
            return res.status(500).json({ error: 'Could not load profile.' });
        }
    }

    if (req.method === 'PUT' || req.method === 'POST') {
        try {
            const decoded = await verify(req, res);
            if (!decoded) return;
            await connectToDatabase();

            const body = req.body || {};
            const handle = String(body.handle || '').trim().toLowerCase();
            if (!HANDLE_PATTERN.test(handle)) {
                return res.status(400).json({ error: 'Handle must be 3-24 characters using lowercase letters, numbers, hyphens, or underscores.' });
            }
            if (RESERVED_HANDLES.has(handle)) {
                return res.status(400).json({ error: 'This handle is reserved.' });
            }

            const existingHandle = await Profile.findOne({ handle }).lean();
            if (existingHandle && existingHandle.userId !== decoded.uid) {
                return res.status(409).json({ error: 'That handle is already taken.' });
            }

            const displayName = String(body.displayName || '').trim().slice(0, 60);
            const bio = String(body.bio || '').trim().slice(0, 240);
            let avatarUrl = String(body.avatarUrl || '').trim().slice(0, 500);
            if (avatarUrl) {
                const parsed = parseDestination(avatarUrl);
                if (parsed.error) return res.status(400).json({ error: 'Avatar URL must be a valid http(s) URL.' });
                avatarUrl = parsed.url;
            }
            const theme = ['auto', 'light', 'dark'].includes(body.theme) ? body.theme : 'auto';
            const links = Array.isArray(body.links)
                ? [...new Set(body.links.map((c) => String(c || '').trim()).filter(Boolean))].slice(0, 30)
                : [];
            const showPinnedOnly = !!body.showPinnedOnly;
            const published = body.published !== false;

            const updated = await Profile.findOneAndUpdate(
                { userId: decoded.uid },
                {
                    $set: {
                        handle,
                        displayName,
                        bio,
                        avatarUrl,
                        theme,
                        links,
                        showPinnedOnly,
                        published,
                        updatedAt: new Date()
                    }
                },
                { upsert: true, new: true }
            ).lean();

            return res.status(200).json({ profile: updated });
        } catch (error) {
            if (error && error.code === 11000) {
                return res.status(409).json({ error: 'That handle is already taken.' });
            }
            console.error('Profile save error:', error);
            return res.status(500).json({ error: 'Could not save profile.' });
        }
    }

    if (req.method === 'DELETE') {
        try {
            const decoded = await verify(req, res);
            if (!decoded) return;
            await connectToDatabase();
            await Profile.deleteOne({ userId: decoded.uid });
            return res.status(200).json({ success: true });
        } catch (error) {
            console.error('Profile delete error:', error);
            return res.status(500).json({ error: 'Could not delete profile.' });
        }
    }

    res.setHeader('Allow', ['GET', 'PUT', 'POST', 'DELETE']);
    return res.status(405).json({ error: 'Method Not Allowed' });
};
