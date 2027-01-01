const crypto = require('crypto');
const connectToDatabase = require('../_utils/database');
const Workspace = require('../_models/Workspace');
const Url = require('../_models/Url');
const admin = require('../_utils/firebase');

const MAX_WORKSPACES = 10;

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

function publicWorkspace(ws, currentUid) {
    const isOwner = ws.ownerId === currentUid;
    const member = (ws.members || []).find((m) => m.userId === currentUid);
    return {
        id: String(ws._id),
        name: ws.name,
        role: isOwner ? 'owner' : ((member && member.role) || 'viewer'),
        memberCount: (ws.members || []).length,
        members: isOwner ? (ws.members || []) : [],
        inviteToken: isOwner ? (ws.inviteToken || null) : null,
        inviteRole: ws.inviteRole || 'viewer',
        createdAt: ws.createdAt
    };
}

module.exports = async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');

    const decoded = await verify(req, res);
    if (!decoded) return;

    try {
        await connectToDatabase();

        if (req.method === 'GET') {
            const list = await Workspace.find({
                $or: [{ ownerId: decoded.uid }, { 'members.userId': decoded.uid }]
            }).sort({ createdAt: -1 }).limit(MAX_WORKSPACES * 2).lean();
            return res.status(200).json({ workspaces: list.map((w) => publicWorkspace(w, decoded.uid)) });
        }

        if (req.method === 'POST') {
            const body = req.body || {};

            // Join workspace by invite token.
            if (body.action === 'join' && body.inviteToken) {
                const token = String(body.inviteToken).trim();
                const ws = await Workspace.findOne({ inviteToken: token });
                if (!ws) return res.status(404).json({ error: 'Invalid or expired invite token.' });
                const already = ws.ownerId === decoded.uid || (ws.members || []).some((m) => m.userId === decoded.uid);
                if (!already) {
                    ws.members.push({
                        userId: decoded.uid,
                        email: decoded.email || '',
                        role: ws.inviteRole === 'editor' ? 'editor' : 'viewer',
                        joinedAt: new Date()
                    });
                    await ws.save();
                }
                return res.status(200).json({ workspace: publicWorkspace(ws, decoded.uid) });
            }

            // Rotate/generate invite token (owner only).
            if (body.action === 'invite' && body.id) {
                const ws = await Workspace.findOne({ _id: String(body.id), ownerId: decoded.uid });
                if (!ws) return res.status(404).json({ error: 'Workspace not found.' });
                ws.inviteRole = body.inviteRole === 'editor' ? 'editor' : 'viewer';
                ws.inviteToken = `ws_${crypto.randomBytes(12).toString('base64url')}`;
                await ws.save();
                return res.status(200).json({ workspace: publicWorkspace(ws, decoded.uid) });
            }

            // Create a new workspace.
            const ownedCount = await Workspace.countDocuments({ ownerId: decoded.uid });
            if (ownedCount >= MAX_WORKSPACES) {
                return res.status(409).json({ error: `You can own at most ${MAX_WORKSPACES} workspaces.` });
            }
            const name = String(body.name || '').trim().slice(0, 60);
            if (!name) return res.status(400).json({ error: 'Workspace name is required.' });

            const ws = await Workspace.create({
                name,
                ownerId: decoded.uid,
                members: [{ userId: decoded.uid, email: decoded.email || '', role: 'owner', joinedAt: new Date() }],
                inviteToken: `ws_${crypto.randomBytes(12).toString('base64url')}`,
                inviteRole: 'viewer'
            });
            return res.status(201).json({ workspace: publicWorkspace(ws, decoded.uid) });
        }

        if (req.method === 'PATCH') {
            const id = String((req.query && req.query.id) || (req.body && req.body.id) || '').trim();
            const memberUid = String((req.body && req.body.memberUid) || '').trim();
            const role = req.body && req.body.role;
            if (!id || !memberUid) return res.status(400).json({ error: 'id and memberUid are required.' });
            if (!['editor', 'viewer'].includes(role)) return res.status(400).json({ error: 'role must be editor or viewer.' });
            const ws = await Workspace.findOne({ _id: id, ownerId: decoded.uid });
            if (!ws) return res.status(404).json({ error: 'Workspace not found.' });
            const member = (ws.members || []).find((m) => m.userId === memberUid && m.role !== 'owner');
            if (!member) return res.status(404).json({ error: 'Member not found.' });
            member.role = role;
            await ws.save();
            return res.status(200).json({ workspace: publicWorkspace(ws, decoded.uid) });
        }

        if (req.method === 'DELETE') {
            const id = String((req.query && req.query.id) || '').trim();
            const memberUid = String((req.query && req.query.memberUid) || '').trim();
            if (!id) return res.status(400).json({ error: 'id is required.' });

            if (memberUid) {
                const ws = await Workspace.findOne({ _id: id, ownerId: decoded.uid });
                if (!ws) return res.status(404).json({ error: 'Workspace not found.' });
                if (memberUid === ws.ownerId) return res.status(400).json({ error: 'Cannot remove workspace owner.' });
                ws.members = (ws.members || []).filter((m) => m.userId !== memberUid);
                await ws.save();
                return res.status(200).json({ workspace: publicWorkspace(ws, decoded.uid) });
            }

            const removed = await Workspace.findOneAndDelete({ _id: id, ownerId: decoded.uid });
            if (!removed) return res.status(404).json({ error: 'Workspace not found.' });
            await Url.updateMany({ workspaceId: id }, { $set: { workspaceId: null } });
            return res.status(200).json({ success: true });
        }

        res.setHeader('Allow', ['GET', 'POST', 'PATCH', 'DELETE']);
        return res.status(405).json({ error: 'Method Not Allowed' });
    } catch (error) {
        console.error('Workspaces error:', error);
        return res.status(500).json({ error: 'Workspace operation failed.' });
    }
};
