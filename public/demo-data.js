// Sample workspace used by /dashboard.html?demo=1. Nothing here touches the
// database: the dashboard renders it entirely in the browser and disables
// every write action, so reviewers can explore the product without signing in.

const NOW = Date.now();
const DAY = 86400000;

function daysAgo(days) {
    return new Date(NOW - days * DAY).toISOString();
}

function dayKey(daysAgoCount) {
    return new Date(NOW - daysAgoCount * DAY).toISOString().slice(0, 10);
}

const SERIES = [
    96, 112, 105, 128, 141, 120, 98,
    150, 168, 155, 172, 190, 176, 149,
    205, 221, 198, 234, 256, 240, 212,
    268, 291, 275, 310, 334, 318, 289,
    352, 376
];

const clicksByDay = SERIES.map((c, index) => ({
    d: dayKey(29 - index),
    c
}));

const links = [
    { shortCode: 'launch', originalUrl: 'https://acme.studio/launch/analytics-suite', createdAt: daysAgo(12), clickCount: 2482, pinned: true, tags: ['launch', 'product'], note: 'Main Q4 launch link', variants: [{ label: 'Variant A', url: 'https://acme.studio/launch/analytics-suite', weight: 50, clicks: 1298 }, { label: 'Variant B', url: 'https://acme.studio/launch/v2-hero', weight: 50, clicks: 1184 }] },
    { shortCode: 'docs-v2', originalUrl: 'https://docs.acme.studio/v2/getting-started', createdAt: daysAgo(18), clickCount: 1764, pinned: true, tags: ['docs'], note: 'Developer onboarding' },
    { shortCode: 'q4-report', originalUrl: 'https://acme.studio/reports/q4-growth', createdAt: daysAgo(6), clickCount: 1231, tags: ['report'], hasPassword: true },
    { shortCode: 'webinar', originalUrl: 'https://acme.studio/events/scaling-links', createdAt: daysAgo(3), clickCount: 912, expiresAt: new Date(NOW + 6 * DAY).toISOString(), maxClicks: 1500, tags: ['event'] },
    { shortCode: 'newsletter', originalUrl: 'https://acme.studio/newsletter/october', createdAt: daysAgo(9), clickCount: 789, tags: ['email', 'newsletter'], forwardUtm: true },
    { shortCode: 'case-study', originalUrl: 'https://acme.studio/customers/northwind', createdAt: daysAgo(24), clickCount: 576, tags: ['marketing'] },
    { shortCode: 'beta-invite', originalUrl: 'https://app.acme.studio/signup?plan=beta', createdAt: daysAgo(2), clickCount: 488, expiresAt: new Date(NOW - 1 * DAY).toISOString(), tags: ['beta'] },
    { shortCode: 'portfolio', originalUrl: 'https://abufolio.vercel.app', createdAt: daysAgo(40), clickCount: 354, tags: ['personal'] },
    { shortCode: 'pricing', originalUrl: 'https://acme.studio/pricing', createdAt: daysAgo(14), clickCount: 343, tags: ['sales'] },
    { shortCode: 'careers', originalUrl: 'https://acme.studio/careers', createdAt: daysAgo(27), clickCount: 196, tags: ['hiring'] },
    { shortCode: 'status', originalUrl: 'https://status.acme.studio', createdAt: daysAgo(31), clickCount: 161, disabled: true, disabledBy: 'owner', tags: ['ops'] },
    { shortCode: 'api-docs', originalUrl: 'https://docs.acme.studio/api', createdAt: daysAgo(5), clickCount: 147, tags: ['docs', 'api'] }
];

const traffic = {
    referrers: [
        { k: 'Direct', c: 1842 },
        { k: 'google.com', c: 1214 },
        { k: 'linkedin.com', c: 986 },
        { k: 'x.com', c: 742 },
        { k: 'newsletter', c: 611 },
        { k: 'github.com', c: 388 }
    ],
    devices: [
        { k: 'Mobile', c: 3612 },
        { k: 'Desktop', c: 2281 },
        { k: 'Tablet', c: 446 }
    ],
    countries: [
        { k: 'US', c: 2214 },
        { k: 'IN', c: 1106 },
        { k: 'GB', c: 842 },
        { k: 'DE', c: 611 },
        { k: 'CA', c: 498 },
        { k: 'AU', c: 367 }
    ],
    browsers: [
        { k: 'Chrome', c: 3102 },
        { k: 'Safari', c: 1488 },
        { k: 'Edge', c: 742 },
        { k: 'Firefox', c: 611 },
        { k: 'Samsung Internet', c: 396 }
    ],
    oses: [
        { k: 'iOS', c: 2046 },
        { k: 'Android', c: 1702 },
        { k: 'Windows', c: 1284 },
        { k: 'macOS', c: 842 },
        { k: 'Linux', c: 465 }
    ],
    utmSources: [
        { k: 'None', c: 2889 },
        { k: 'newsletter', c: 1204 },
        { k: 'linkedin', c: 986 },
        { k: 'x', c: 742 },
        { k: 'producthunt', c: 518 }
    ],
    utmCampaigns: [
        { k: 'None', c: 2633 },
        { k: 'q4-launch', c: 1842 },
        { k: 'docs-v2', c: 964 },
        { k: 'webinar', c: 512 },
        { k: 'beta', c: 388 }
    ],
    uniqueVisitors: 3218
};

function seedFromCode(code) {
    let h = 2166136261;
    const str = String(code || '');
    for (let i = 0; i < str.length; i += 1) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return Math.abs(h);
}

function scaleRows(rows, ratio, seed) {
    return rows
        .map((r, i) => {
            const jitter = 0.72 + ((seed + i * 37) % 56) / 100;
            return { k: r.k, c: Math.max(1, Math.round(r.c * ratio * jitter)) };
        })
        .sort((a, b) => b.c - a.c);
}

export function getDemoLinkStats(shortCode) {
    const link = links.find((l) => l.shortCode === shortCode);
    if (!link) return null;
    const totalDemoClicks = links.reduce((sum, l) => sum + (l.clickCount || 0), 0) || 1;
    const ratio = (link.clickCount || 0) / totalDemoClicks;
    const seed = seedFromCode(shortCode);
    const series = SERIES.map((c, index) => {
        const wave = 0.65 + ((seed + index * 19) % 70) / 100;
        return { d: dayKey(29 - index), c: Math.max(0, Math.round(c * ratio * wave)) };
    });
    return {
        link: {
            shortCode: link.shortCode,
            shortUrl: `https://linkly.link/${link.shortCode}`,
            originalUrl: link.originalUrl,
            clickCount: link.clickCount || 0,
            createdAt: link.createdAt,
            expiresAt: link.expiresAt || null,
            disabled: !!link.disabled,
            disabledBy: link.disabled ? 'owner' : null,
            variants: Array.isArray(link.variants) ? link.variants : []
        },
        clicksByDay: series,
        traffic: {
            referrers: scaleRows(traffic.referrers, ratio, seed),
            devices: scaleRows(traffic.devices, ratio, seed + 3),
            countries: scaleRows(traffic.countries, ratio, seed + 7),
            browsers: scaleRows(traffic.browsers, ratio, seed + 11),
            oses: scaleRows(traffic.oses, ratio, seed + 17),
            utmSources: scaleRows(traffic.utmSources, ratio, seed + 23),
            utmCampaigns: scaleRows(traffic.utmCampaigns, ratio, seed + 29),
            uniqueVisitors: Math.max(1, Math.round(traffic.uniqueVisitors * ratio * 1.15))
        }
    };
}

export const DEMO = {
    workspace: 'Acme Studio',
    note: 'Sample workspace · read-only',
    links,
    clicksByDay,
    traffic
};
