const mongoose = require('mongoose');

const domainSchema = new mongoose.Schema({
    userId: {
        type: String,
        required: true,
        index: true
    },
    hostname: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        lowercase: true
    },
    verificationToken: {
        type: String,
        required: true
    },
    verified: {
        type: Boolean,
        default: false
    },
    verifiedAt: {
        type: Date,
        default: null
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model('Domain', domainSchema);
