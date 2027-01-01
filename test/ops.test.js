const test = require('node:test');
const assert = require('node:assert');

function stub(modulePath, exports) {
    const resolved = require.resolve(modulePath);
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
}

stub('../api/_utils/database', async () => ({}));
stub('../api/_utils/firebase', {
    auth: () => ({
        verifyIdToken: async () => ({ uid: 'u1', auth_time: Math.floor(Date.now() / 1000) }),
        deleteUser: async () => {}
    })
});

let deletedModels = [];
function makeModel(name, extra = {}) {
    function M() {}
    M.deleteMany = async () => { deletedModels.push(name); return { deletedCount: 1 }; };
    M.updateMany = async () => ({ modifiedCount: 0 });
    M.find = () => ({
        select: () => ({
            lean: async () => [],
            limit: () => ({ lean: async () => [] })
        }),
        sort: () => ({ limit: async () => [] })
    });
    return Object.assign(M, extra);
}

const mockUrl = makeModel('Url', {
    findOne: async () => null,
    updateOne: async () => ({ modifiedCount: 1 }),
    deleteOne: async () => ({ deletedCount: 1 }),
    bulkWrite: async (ops) => { deletedModels.push(`bulk:${ops.length}`); }
});
stub('../api/_models/Url', mockUrl);
stub('../api/_models/Click', makeModel('Click', { create: async () => ({}) }));
stub('../api/_models/ApiKey', makeModel('ApiKey', {
    findOne: async () => ({ _id: 'k1', userId: 'u1', scopes: ['links:read'], revokedAt: null }),
    updateOne: async () => ({ modifiedCount: 1 }),
    countDocuments: async () => 0
}));
stub('../api/_models/Profile', makeModel('Profile'));
stub('../api/_models/Webhook', makeModel('Webhook'));
stub('../api/_models/Domain', makeModel('Domain'));
stub('../api/_models/Workspace', makeModel('Workspace'));

const account = require('../api/account');
const cleanup = require('../api/cleanup');
const redirect = require('../api/redirect');
const v1Links = require('../api/v1/links');

function makeRes() {
    const res = { statusCode: null, body: null, headers: {} };
    res.setHeader = (k, v) => { res.headers[k] = v; };
    res.status = (code) => ({
        json: (payload) => { res.statusCode = code; res.body = payload; },
        end: () => { res.statusCode = code; }
    });
    res.send = (payload) => { res.body = payload; };
    res.redirect = (code, target) => { res.statusCode = code; res.body = target; };
    return res;
}

test('DELETE /api/account cleans up ApiKey, Click, Url, Profile, Webhook, Domain, Workspace', async () => {
    deletedModels = [];
    const res = makeRes();
    await account({ method: 'DELETE', headers: { authorization: 'Bearer tok' } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.success, true);
    assert.ok(deletedModels.includes('ApiKey'));
    assert.ok(deletedModels.includes('Click'));
    assert.ok(deletedModels.includes('Url'));
    assert.ok(deletedModels.includes('Profile'));
    assert.ok(deletedModels.includes('Webhook'));
    assert.ok(deletedModels.includes('Domain'));
    assert.ok(deletedModels.includes('Workspace'));
});

test('POST /api/v1/links enforces API key scope', async () => {
    const res = makeRes();
    await v1Links({
        method: 'POST',
        headers: { authorization: 'Bearer lk_live_readonly' },
        body: { url: 'https://example.com' }
    }, res);
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body.error.code, 'insufficient_scope');
});

test('GET /api/cleanup prunes clicksByDay keys older than 90 days', async () => {
    process.env.CRON_SECRET = 'cron-secret';
    deletedModels = [];
    mockUrl.find = (q) => ({
        select: () => ({
            limit: () => ({
                lean: async () => (q && q.clicksByDay
                    ? [{ _id: 'd1', clicksByDay: { '2020-01-01': 3, '2027-01-01': 2 } }]
                    : [])
            })
        })
    });
    const res = makeRes();
    await cleanup({ method: 'GET', headers: { authorization: 'Bearer cron-secret' } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.prunedDayKeys, 1);
    assert.ok(deletedModels.includes('bulk:1'));
});

test('redirect handles preview mode, maxClicks 410, startsAt 425, and custom OG cards for bots', async () => {
    // Preview mode does not count clicks.
    mockUrl.findOne = async () => ({
        _id: 'p1', shortCode: 'prev', originalUrl: 'https://example.com', clickCount: 5, userId: 'u1'
    });
    let res = makeRes();
    await redirect({ method: 'GET', query: { shortCode: 'prev+' }, headers: { accept: 'application/json' } }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.body.originalUrl, 'https://example.com');

    // maxClicks limit reached returns 410.
    mockUrl.findOne = async () => ({
        _id: 'm1', shortCode: 'cap', originalUrl: 'https://example.com', clickCount: 10, maxClicks: 10, userId: 'u1'
    });
    res = makeRes();
    await redirect({ method: 'GET', query: { shortCode: 'cap' }, headers: { accept: 'application/json' } }, res);
    assert.strictEqual(res.statusCode, 410);

    // startsAt in future returns 425.
    mockUrl.findOne = async () => ({
        _id: 's1', shortCode: 'soon', originalUrl: 'https://example.com', clickCount: 0,
        startsAt: new Date(Date.now() + 3600000), userId: 'u1'
    });
    res = makeRes();
    await redirect({ method: 'GET', query: { shortCode: 'soon' }, headers: { accept: 'application/json' } }, res);
    assert.strictEqual(res.statusCode, 425);

    // Social bot receives custom OG card HTML instead of 302.
    mockUrl.findOne = async () => ({
        _id: 'o1', shortCode: 'oglink', originalUrl: 'https://example.com', clickCount: 0,
        ogTitle: 'Custom Launch Title', ogDescription: 'Custom summary', userId: 'u1'
    });
    res = makeRes();
    await redirect({
        method: 'GET',
        query: { shortCode: 'oglink' },
        headers: { 'user-agent': 'Twitterbot/1.0' }
    }, res);
    assert.strictEqual(res.statusCode, 200);
    assert.ok(String(res.body).includes('Custom Launch Title'));
    assert.ok(String(res.body).includes('og:title'));
});
