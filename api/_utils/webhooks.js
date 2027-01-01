const crypto = require('crypto');
const mongoose = require('mongoose');
const Webhook = require('../_models/Webhook');

const VALID_EVENTS = ['link.created', 'link.milestone', 'link.expired'];
const MILESTONES = new Set([10, 50, 100, 500, 1000, 5000, 10000]);
const MAX_DELIVERY_LOG = 20;

function signPayload(secret, bodyString) {
    return 'sha256=' + crypto.createHmac('sha256', secret).update(bodyString).digest('hex');
}

async function deliverOne(hook, event, payload) {
    const bodyString = JSON.stringify({
        event,
        timestamp: new Date().toISOString(),
        data: payload
    });
    const signature = signPayload(hook.secret, bodyString);
    let status = 0;
    let ok = false;
    let errorMsg = '';

    try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 3000) : null;
        const res = await fetch(hook.url, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Linkly-Event': event,
                'X-Linkly-Signature-256': signature
            },
            body: bodyString,
            signal: controller ? controller.signal : undefined
        });
        if (timer) clearTimeout(timer);
        status = res.status;
        ok = res.ok;
    } catch (error) {
        errorMsg = String((error && error.message) || 'Delivery failed').slice(0, 140);
    }

    try {
        await Webhook.updateOne(
            { _id: hook._id },
            {
                $set: { lastDeliveryAt: new Date(), lastStatus: status },
                $push: {
                    deliveries: {
                        $each: [{ event, status, ok, error: errorMsg, createdAt: new Date() }],
                        $slice: -MAX_DELIVERY_LOG
                    }
                }
            }
        );
    } catch (logError) {
        console.error('Webhook log error:', logError);
    }

    return { ok, status, error: errorMsg };
}

// Fire-and-forget webhook emission; never throws and skips when DB is disconnected.
async function emitWebhookEvent(userId, event, payload) {
    if (!userId || !event) return;
    if (mongoose.connection.readyState !== 1) return;
    try {
        const hooks = await Webhook.find({ userId, active: true, events: event }).limit(10);
        if (!hooks.length) return;
        await Promise.allSettled(hooks.map((hook) => deliverOne(hook, event, payload)));
    } catch (error) {
        console.error('Webhook emit error:', error);
    }
}

module.exports = {
    VALID_EVENTS,
    MILESTONES,
    signPayload,
    deliverOne,
    emitWebhookEvent
};
