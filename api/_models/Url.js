const mongoose = require('mongoose');

const routingRuleSchema = new mongoose.Schema({
    type: {
        type: String,
        enum: ['device', 'os', 'country'],
        required: true
    },
    match: {
        type: String,
        required: true,
        trim: true
    },
    url: {
        type: String,
        required: true,
        trim: true
    }
}, { _id: false });

const variantSchema = new mongoose.Schema({
    label: {
        type: String,
        default: '',
        trim: true,
        maxlength: 40
    },
    url: {
        type: String,
        required: true,
        trim: true
    },
    weight: {
        type: Number,
        default: 50,
        min: 1,
        max: 100
    },
    clicks: {
        type: Number,
        default: 0
    }
}, { _id: false });

const urlSchema = new mongoose.Schema({
    originalUrl: {
        type: String,
        required: true,
        trim: true
    },
    userId: {
        type: String,
        required: false
    },
    workspaceId: {
        type: String,
        default: null
    },
    shortCode: {
        type: String,
        required: true,
        unique: true,
        trim: true
    },
    customDomain: {
        type: String,
        default: null,
        trim: true,
        lowercase: true
    },
    createdAt: {
        type: Date,
        default: Date.now
    },
    clickCount: {
        type: Number,
        default: 0
    },
    pinned: {
        type: Boolean,
        default: false
    },
    tags: {
        type: [String],
        default: []
    },
    note: {
        type: String,
        default: '',
        trim: true,
        maxlength: 280
    },
    forwardUtm: {
        type: Boolean,
        default: false
    },
    // Scheduled activation; null/absent means immediately active.
    startsAt: {
        type: Date,
        default: null
    },
    // Optional expiry; null/absent means the link never expires.
    expiresAt: {
        type: Date,
        default: null
    },
    // Optional click limit; null/absent means unlimited clicks.
    maxClicks: {
        type: Number,
        default: null,
        min: 1
    },
    // scrypt salt:hash for optional password-protected links.
    passwordHash: {
        type: String,
        default: null
    },
    // Optional device/OS/country smart routing rules (first match wins).
    routingRules: {
        type: [routingRuleSchema],
        default: []
    },
    // Optional weighted A/B destination variants.
    variants: {
        type: [variantSchema],
        default: []
    },
    // Optional custom Open Graph / Twitter card metadata served to link preview bots.
    ogTitle: {
        type: String,
        default: '',
        trim: true,
        maxlength: 120
    },
    ogDescription: {
        type: String,
        default: '',
        trim: true,
        maxlength: 240
    },
    ogImage: {
        type: String,
        default: '',
        trim: true,
        maxlength: 500
    },
    // Per-day click buckets (UTC day keys, e.g. "2026-09-23") for the time-series chart.
    clicksByDay: {
        type: mongoose.Schema.Types.Mixed,
        required: false
    },
    // Set by moderators or link owner; disabled links return 410 and stop counting clicks.
    disabled: {
        type: Boolean,
        default: false
    },
    disabledAt: {
        type: Date,
        default: null
    },
    disabledBy: {
        type: String,
        default: null
    }
});

urlSchema.index({ userId: 1, pinned: -1, createdAt: -1 });
urlSchema.index({ workspaceId: 1, pinned: -1, createdAt: -1 });
urlSchema.index({ userId: 1, tags: 1 });
urlSchema.index({ expiresAt: 1 });
urlSchema.index({ customDomain: 1, shortCode: 1 });

module.exports = mongoose.model('Url', urlSchema);
