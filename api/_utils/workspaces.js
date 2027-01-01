const mongoose = require('mongoose');
const Workspace = require('../_models/Workspace');

async function getWorkspaceMembership(userId, workspaceId) {
    if (!workspaceId || mongoose.connection.readyState !== 1) return null;
    try {
        const ws = await Workspace.findById(workspaceId).lean();
        if (!ws) return null;
        if (ws.ownerId === userId) return { workspace: ws, role: 'owner' };
        const member = (ws.members || []).find((m) => m.userId === userId);
        if (!member) return null;
        return { workspace: ws, role: member.role || 'viewer' };
    } catch (error) {
        return null;
    }
}

function canPerform(role, action) {
    if (role === 'owner') return true;
    if (role === 'editor') {
        return action === 'read' || action === 'stats' || action === 'create' || action === 'edit';
    }
    if (role === 'viewer') {
        return action === 'read' || action === 'stats';
    }
    return false;
}

async function canAccessLink(userId, link, action) {
    if (!link) return false;
    if (link.workspaceId) {
        const membership = await getWorkspaceMembership(userId, link.workspaceId);
        return !!(membership && canPerform(membership.role, action));
    }
    return link.userId === userId;
}

module.exports = {
    getWorkspaceMembership,
    canPerform,
    canAccessLink
};
