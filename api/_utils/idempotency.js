const mongoose = require('mongoose');
const IdempotencyKey = require('../_models/IdempotencyKey');

const TTL_MS = 24 * 60 * 60 * 1000;

function extractIdempotencyKey(req) {
    const raw = req && req.headers && req.headers['idempotency-key'];
    const key = String(raw || '').trim();
    if (!key || key.length > 128) return '';
    return key;
}

async function readIdempotency(userId, rawKey) {
    if (!rawKey || mongoose.connection.readyState !== 1) return null;
    try {
        const scopedKey = `${userId}:${rawKey}`;
        const doc = await IdempotencyKey.findOne({ key: scopedKey }).lean();
        if (!doc) return null;
        return { statusCode: doc.statusCode, responseBody: doc.responseBody };
    } catch (error) {
        return null;
    }
}

async function saveIdempotency(userId, rawKey, statusCode, responseBody) {
    if (!rawKey || mongoose.connection.readyState !== 1) return;
    try {
        const scopedKey = `${userId}:${rawKey}`;
        await IdempotencyKey.findOneAndUpdate(
            { key: scopedKey },
            {
                $setOnInsert: {
                    key: scopedKey,
                    userId,
                    statusCode,
                    responseBody,
                    expiresAt: new Date(Date.now() + TTL_MS)
                }
            },
            { upsert: true }
        );
    } catch (error) {
        // Never fail the request over idempotency persistence errors.
    }
}

module.exports = {
    extractIdempotencyKey,
    readIdempotency,
    saveIdempotency
};
