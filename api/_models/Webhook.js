const mongoose = require('mongoose');

const deliverySchema = new mongoose.Schema({
    event: { type: String, required: true },
    status: { type: Number, default: 0 },
    ok: { type: Boolean, default: false },
    error: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now }
}, { _id: false });

const webhookSchema = new mongoose.Schema({
    userId: {
        type: String,
        required: true,
        index: true
    },
    url: {
        type: String,
        required: true,
        trim: true
    },
    label: {
        type: String,
        default: '',
        trim: true,
        maxlength: 60
    },
    // HMAC-SHA256 signing secret sent via X-Linkly-Signature-256.
    secret: {
        type: String,
        required: true
    },
    events: {
        type: [String],
        default: ['link.created', 'link.milestone', 'link.expired']
    },
    active: {
        type: Boolean,
        default: true
    },
    lastDeliveryAt: {
        type: Date,
        default: null
    },
    lastStatus: {
        type: Number,
        default: null
    },
    deliveries: {
        type: [deliverySchema],
        default: []
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model('Webhook', webhookSchema);
