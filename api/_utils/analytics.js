const Click = require('../_models/Click');

const DAYS_IN_SERIES = 30;

function trafficFacet(field) {
    return [
        { $group: { _id: field, c: { $sum: 1 } } },
        { $sort: { c: -1 } },
        { $limit: 6 },
        { $project: { _id: 0, k: { $ifNull: ['$_id', 'Unknown'] }, c: 1 } }
    ];
}

function emptyTraffic() {
    return {
        referrers: [],
        devices: [],
        countries: [],
        browsers: [],
        oses: [],
        utmSources: [],
        utmCampaigns: [],
        uniqueVisitors: 0
    };
}

async function trafficBreakdown(filter) {
    const match = typeof filter === 'string' ? { userId: filter } : { ...filter };
    try {
        const [result] = await Click.aggregate([
            { $match: match },
            {
                $facet: {
                    referrers: trafficFacet('$referrer'),
                    devices: trafficFacet('$device'),
                    countries: trafficFacet('$country'),
                    browsers: trafficFacet('$browser'),
                    oses: trafficFacet('$os'),
                    utmSources: trafficFacet('$utmSource'),
                    utmCampaigns: trafficFacet('$utmCampaign'),
                    uniqueVisitors: [
                        { $match: { visitorHash: { $ne: null } } },
                        { $group: { _id: '$visitorHash' } },
                        { $count: 'c' }
                    ]
                }
            }
        ]);
        return {
            referrers: (result && result.referrers) || [],
            devices: (result && result.devices) || [],
            countries: (result && result.countries) || [],
            browsers: (result && result.browsers) || [],
            oses: (result && result.oses) || [],
            utmSources: (result && result.utmSources) || [],
            utmCampaigns: (result && result.utmCampaigns) || [],
            uniqueVisitors: (result && result.uniqueVisitors && result.uniqueVisitors[0] && result.uniqueVisitors[0].c) || 0
        };
    } catch (error) {
        console.error('Traffic breakdown error:', error);
        return emptyTraffic();
    }
}

function buildDailySeries(rawMap, days = DAYS_IN_SERIES) {
    const source = rawMap instanceof Map
        ? rawMap
        : new Map(Object.entries(rawMap && typeof rawMap === 'object' ? rawMap : {}));
    const series = [];
    const now = Date.now();
    for (let i = days - 1; i >= 0; i -= 1) {
        const day = new Date(now - i * 86400000).toISOString().slice(0, 10);
        series.push({ d: day, c: Number(source.get(day)) || 0 });
    }
    return series;
}

module.exports = {
    DAYS_IN_SERIES,
    trafficBreakdown,
    buildDailySeries,
    emptyTraffic
};
