const crypto = require('crypto');
const dns = require('dns').promises;
const connectToDatabase = require('../_utils/database');
const Domain = require('../_models/Domain');
const Url = require('../_models/Url');
const admin = require('../_utils/firebase');

const HOSTNAME_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MAX_DOMAINS = 5;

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

function publicDomain(doc) {
    return {
        id: String(doc._id),
        hostname: doc.hostname,
        verified: !!doc.verified,
        verifiedAt: doc.verifiedAt || null,
        txtHost: `_linkly-verify.${doc.hostname}`,
        txtValue: doc.verificationToken,
        createdAt: doc.createdAt
    };
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    const decoded = await verify(req, res);
    if (!decoded) return;

    try {
        await connectToDatabase();

        if (req.method === 'GET') {
            const docs = await Domain.find({ userId: decoded.uid }).sort({ createdAt: -1 }).limit(MAX_DOMAINS);
            return res.status(200).json({ domains: docs.map(publicDomain) });
        }

        if (req.method === 'POST') {
            const body = req.body || {};

            // Verify DNS TXT record for ownership.
            if (body.action === 'verify' && body.id) {
                const doc = await Domain.findOne({ _id: String(body.id), userId: decoded.uid });
                if (!doc) return res.status(404).json({ error: 'Domain not found.' });
                let found = false;
                try {
                    const records = await dns.resolveTxt(`_linkly-verify.${doc.hostname}`);
                    const flat = records.map((parts) => parts.join(''));
                    found = flat.some((val) => val.trim() === doc.verificationToken);
                } catch (dnsError) {
                    found = false;
                }
                if (!found) {
                    return res.status(400).json({
                        error: `TXT record not found yet. Add _linkly-verify.${doc.hostname} = ${doc.verificationToken} and retry.`
                    });
                }
                doc.verified = true;
                doc.verifiedAt = new Date();
                await doc.save();
                return res.status(200).json({ verified: true, domain: publicDomain(doc) });
            }

            const count = await Domain.countDocuments({ userId: decoded.uid });
            if (count >= MAX_DOMAINS) {
                return res.status(409).json({ error: `You can add at most ${MAX_DOMAINS} custom domains.` });
            }
            const hostname = String(body.hostname || '')
                .trim()
                .toLowerCase()
                .replace(/^https?:\/\//, '')
                .replace(/\/.*$/, '');
            if (!HOSTNAME_PATTERN.test(hostname)) {
                return res.status(400).json({ error: 'Enter a valid domain name (e.g. go.example.com).' });
            }
            if (hostname.endsWith('vercel.app') && hostname.includes('linkly-link')) {
                return res.status(400).json({ error: 'That domain is already used by Linkly.' });
            }

            const verificationToken = `linkly-verify=${crypto.randomBytes(16).toString('hex')}`;
            const doc = await Domain.create({
                userId: decoded.uid,
                hostname,
                verificationToken,
                verified: false
            });
            return res.status(201).json({ domain: publicDomain(doc) });
        }

        if (req.method === 'DELETE') {
            const id = String((req.query && req.query.id) || '').trim();
            if (!id) return res.status(400).json({ error: 'id is required.' });
            const removed = await Domain.findOneAndDelete({ _id: id, userId: decoded.uid });
            if (!removed) return res.status(404).json({ error: 'Domain not found.' });
            await Url.updateMany({ userId: decoded.uid, customDomain: removed.hostname }, { $set: { customDomain: null } });
            return res.status(200).json({ success: true });
        }

        res.setHeader('Allow', ['GET', 'POST', 'DELETE']);
        return res.status(405).json({ error: 'Method Not Allowed' });
    } catch (error) {
        if (error && error.code === 11000) {
            return res.status(409).json({ error: 'That domain is already registered.' });
        }
        console.error('Domains error:', error);
        return res.status(500).json({ error: 'Custom domain operation failed.' });
    }
};
