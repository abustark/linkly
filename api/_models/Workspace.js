const mongoose = require('mongoose');

const memberSchema = new mongoose.Schema({
    userId: {
        type: String,
        required: true
    },
    email: {
        type: String,
        default: '',
        trim: true,
        lowercase: true
    },
    role: {
        type: String,
        enum: ['owner', 'editor', 'viewer'],
        default: 'viewer'
    },
    joinedAt: {
        type: Date,
        default: Date.now
    }
}, { _id: false });

const workspaceSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true,
        maxlength: 60
    },
    ownerId: {
        type: String,
        required: true,
        index: true
    },
    members: {
        type: [memberSchema],
        default: []
    },
    inviteToken: {
        type: String,
        default: null,
        index: true
    },
    inviteRole: {
        type: String,
        enum: ['editor', 'viewer'],
        default: 'viewer'
    },
    createdAt: {
        type: Date,
        default: Date.now
    }
});

workspaceSchema.index({ 'members.userId': 1 });

module.exports = mongoose.model('Workspace', workspaceSchema);
