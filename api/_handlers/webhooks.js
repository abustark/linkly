const crypto = require('crypto');
const connectToDatabase = require('../_utils/database');
const Webhook = require('../_models/Webhook');
const admin = require('../_utils/firebase');
const { parseDestination } = require('../_utils/linkUtils');
const { VALID_EVENTS, deliverOne } = require('../_utils/webhooks');

const MAX_WEBHOOKS = 10;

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

function publicWebhook(hook) {
    return {
        id: String(hook._id),
        url: hook.url,
        label: hook.label || '',
        events: hook.events || [],
        active: !!hook.active,
        lastDeliveryAt: hook.lastDeliveryAt || null,
        lastStatus: hook.lastStatus || null,
        deliveries: Array.isArray(hook.deliveries) ? hook.deliveries.slice(-10).reverse() : [],
        createdAt: hook.createdAt
    };
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    const decoded = await verify(req, res);
    if (!decoded) return;

    try {
        await connectToDatabase();

        if (req.method === 'GET') {
            const hooks = await Webhook.find({ userId: decoded.uid }).sort({ createdAt: -1 }).limit(MAX_WEBHOOKS);
            return res.status(200).json({ webhooks: hooks.map(publicWebhook) });
        }

        if (req.method === 'POST') {
            const body = req.body || {};

            // Test ping delivery for an existing webhook.
            if (body.action === 'test' && body.id) {
                const hook = await Webhook.findOne({ _id: String(body.id), userId: decoded.uid });
                if (!hook) return res.status(404).json({ error: 'Webhook not found.' });
                const result = await deliverOne(hook, 'link.test', { message: 'Linkly webhook test ping' });
                return res.status(200).json({ success: result.ok, status: result.status, error: result.error || null });
            }

            const count = await Webhook.countDocuments({ userId: decoded.uid });
            if (count >= MAX_WEBHOOKS) {
                return res.status(409).json({ error: `You can have at most ${MAX_WEBHOOKS} webhooks.` });
            }
            const parsed = parseDestination(body.url);
            if (parsed.error) return res.status(400).json({ error: parsed.error });
            const label = String(body.label || '').trim().slice(0, 60);
            const events = Array.isArray(body.events)
                ? [...new Set(body.events.map((e) => String(e || '').trim()).filter((e) => VALID_EVENTS.includes(e)))]
                : [...VALID_EVENTS];
            if (!events.length) {
                return res.status(400).json({ error: 'Select at least one webhook event.' });
            }

            const secret = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
            const created = await Webhook.create({
                userId: decoded.uid,
                url: parsed.url,
                label,
                secret,
                events,
                active: true
            });
            return res.status(201).json({ secret, webhook: publicWebhook(created) });
        }

        if (req.method === 'PATCH') {
            const id = String((req.query && req.query.id) || (req.body && req.body.id) || '').trim();
            if (!id) return res.status(400).json({ error: 'id is required.' });
            const hook = await Webhook.findOne({ _id: id, userId: decoded.uid });
            if (!hook) return res.status(404).json({ error: 'Webhook not found.' });
            if (typeof req.body.active === 'boolean') hook.active = req.body.active;
            if (Array.isArray(req.body.events)) {
                const filtered = req.body.events.filter((e) => VALID_EVENTS.includes(e));
                if (!filtered.length) return res.status(400).json({ error: 'Select at least one event.' });
                hook.events = [...new Set(filtered)];
            }
            await hook.save();
            return res.status(200).json({ webhook: publicWebhook(hook) });
        }

        if (req.method === 'DELETE') {
            const id = String((req.query && req.query.id) || '').trim();
            if (!id) return res.status(400).json({ error: 'id is required.' });
            const removed = await Webhook.findOneAndDelete({ _id: id, userId: decoded.uid });
            if (!removed) return res.status(404).json({ error: 'Webhook not found.' });
            return res.status(200).json({ success: true });
        }

        res.setHeader('Allow', ['GET', 'POST', 'PATCH', 'DELETE']);
        return res.status(405).json({ error: 'Method Not Allowed' });
    } catch (error) {
        console.error('Webhooks error:', error);
        return res.status(500).json({ error: 'Webhook operation failed.' });
    }
};
