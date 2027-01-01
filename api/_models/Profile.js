const mongoose = require('mongoose');

const profileSchema = new mongoose.Schema({
    userId: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    handle: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        lowercase: true,
        minlength: 3,
        maxlength: 24
    },
    displayName: {
        type: String,
        default: '',
        trim: true,
        maxlength: 60
    },
    bio: {
        type: String,
        default: '',
        trim: true,
        maxlength: 240
    },
    avatarUrl: {
        type: String,
        default: '',
        trim: true,
        maxlength: 500
    },
    theme: {
        type: String,
        enum: ['auto', 'light', 'dark'],
        default: 'auto'
    },
    showPinnedOnly: {
        type: Boolean,
        default: false
    },
    links: {
        type: [String],
        default: []
    },
    published: {
        type: Boolean,
        default: true
    },
    updatedAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model('Profile', profileSchema);
