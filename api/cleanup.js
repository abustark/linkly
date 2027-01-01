const connectToDatabase = require('./_utils/database');
const Url = require('./_models/Url');
const Click = require('./_models/Click');

const BATCH_SIZE = 500;
const MAX_BATCHES = 10;
const BUCKET_RETENTION_DAYS = 90;

function authorized(req) {
    const secret = process.env.CRON_SECRET;
    if (!secret) return false;
    return String((req.headers && req.headers.authorization) || '') === `Bearer ${secret}`;
}

async function pruneOldDayBuckets(cutoffDay) {
    let prunedKeys = 0;
    try {
        const docs = await Url.find({ clicksByDay: { $exists: true, $ne: null } })
            .select('clicksByDay')
            .limit(BATCH_SIZE)
            .lean();

        const ops = [];
        for (const doc of docs) {
            const map = doc.clicksByDay;
            if (!map || typeof map !== 'object') continue;
            const unset = {};
            for (const dayKey of Object.keys(map)) {
                if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey) && dayKey < cutoffDay) {
                    unset[`clicksByDay.${dayKey}`] = '';
                    prunedKeys += 1;
                }
            }
            if (Object.keys(unset).length) {
                ops.push({ updateOne: { filter: { _id: doc._id }, update: { $unset: unset } } });
            }
        }
        if (ops.length && typeof Url.bulkWrite === 'function') {
            await Url.bulkWrite(ops);
        }
    } catch (error) {
        console.error('Day-bucket prune error:', error);
    }
    return prunedKeys;
}

module.exports = async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
        res.setHeader('Allow', ['GET', 'POST']);
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    if (!process.env.CRON_SECRET) {
        return res.status(503).json({ error: 'CRON_SECRET is not configured.' });
    }
    if (!authorized(req)) {
        return res.status(401).json({ error: 'Unauthorized.' });
    }

    try {
        await connectToDatabase();

        let deletedLinks = 0;
        let deletedClicks = 0;

        for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
            const expired = await Url.find({ expiresAt: { $ne: null, $lte: new Date() } })
                .select('shortCode')
                .limit(BATCH_SIZE)
                .lean();

            if (!expired.length) break;

            const ids = expired.map((row) => row._id);
            const codes = expired.map((row) => row.shortCode).filter(Boolean);
            const [linkResult, clickResult] = await Promise.all([
                Url.deleteMany({ _id: { $in: ids } }),
                codes.length ? Click.deleteMany({ shortCode: { $in: codes } }) : Promise.resolve({ deletedCount: 0 })
            ]);

            deletedLinks += (linkResult && linkResult.deletedCount) || 0;
            deletedClicks += (clickResult && clickResult.deletedCount) || 0;

            if (expired.length < BATCH_SIZE) break;
        }

        const cutoffDay = new Date(Date.now() - BUCKET_RETENTION_DAYS * 86400000).toISOString().slice(0, 10);
        const prunedDayKeys = await pruneOldDayBuckets(cutoffDay);

        return res.status(200).json({ success: true, deletedLinks, deletedClicks, prunedDayKeys });
    } catch (error) {
        console.error('Cleanup error:', error);
        return res.status(500).json({ error: 'Cleanup failed.' });
    }
};
