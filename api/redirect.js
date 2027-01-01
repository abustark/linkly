const connectToDatabase = require('./_utils/database');
const Url = require('./_models/Url');
const Click = require('./_models/Click');
const crypto = require('crypto');
const { verifyPassword } = require('./_utils/passwords');
const { selectDestination } = require('./_utils/routing');
const { MILESTONES, emitWebhookEvent } = require('./_utils/webhooks');

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
}

// Self-contained branded status page for browsers hitting a dead/gated short link.
// No scripts and no external assets, so it works under the strict CSP.
function statusPage({ title, heading, message, shortCode, extraHtml = '' }) {
    const code = escapeHtml(shortCode || '');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#f4f7fb">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    text-align: center; padding: 24px;
    font-family: "Inter", system-ui, -apple-system, sans-serif;
    background: radial-gradient(900px 480px at 50% -12%, #eaf2fb, transparent 70%), #f4f7fb;
    color: #0f172a;
  }
  .card {
    background: #fff; border: 1px solid #e2e8f0; border-radius: 18px;
    padding: 40px 32px; max-width: 460px; width: 100%;
    box-shadow: 0 10px 30px -12px rgba(15, 23, 42, 0.18);
  }
  .logo {
    width: 44px; height: 44px; margin: 0 auto 18px; border-radius: 10px;
    background: #2563eb;
    display: grid; place-items: center; color: #fff; font-weight: 800; font-size: 20px;
  }
  h1 { margin: 0 0 8px; font-family: "Sora", system-ui, sans-serif; font-size: 1.55rem; letter-spacing: -0.02em; }
  p { margin: 0 0 6px; color: #64748b; line-height: 1.6; }
  code { background: #eff4ff; color: #2563eb; padding: 2px 8px; border-radius: 999px; font-size: 0.9em; word-break: break-all; }
  .dest {
    margin: 16px 0; padding: 12px 14px; border-radius: 12px; border: 1px solid #e2e8f0;
    background: #f8fafc; text-align: left; font-size: 0.875rem; word-break: break-all; color: #0f172a;
  }
  .meta { font-size: 0.82rem; color: #64748b; margin: 8px 0 0; }
  .err { color: #dc2626; font-size: 0.875rem; margin-top: 10px; font-weight: 600; }
  form { margin-top: 18px; display: grid; gap: 10px; text-align: left; }
  input[type="password"] {
    width: 100%; padding: 12px 14px; border-radius: 10px; border: 1.5px solid #cbd5e1;
    font: inherit; font-size: 1rem; color: #0f172a; background: #f8fafc;
  }
  .btn {
    display: inline-block; margin-top: 18px; padding: 12px 22px; border-radius: 10px; border: 0;
    background: #2563eb; color: #fff; font-weight: 700; text-decoration: none; cursor: pointer; font: inherit;
  }
  .btn-alt { background: transparent; color: #2563eb; border: 1px solid #cbd5e1; margin-left: 8px; }
  .btn:hover { filter: brightness(1.06); }
  footer { margin-top: 26px; font-size: 0.8rem; color: #94a3b8; }
  footer a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  footer a:hover { color: #2563eb; }
  @media (prefers-color-scheme: dark) {
    :root { color-scheme: dark; }
    body { background: #0a0f1c; color: #e8edf6; }
    .card { background: #131a2b; border-color: #243049; box-shadow: none; }
    p, .meta { color: #93a1bd; }
    .dest, input[type="password"] { background: #0c1322; border-color: #243049; color: #e8edf6; }
    code { background: #16223c; color: #60a5fa; }
    .btn-alt { color: #60a5fa; border-color: #243049; }
    footer { color: #64748b; }
  }
</style>
</head>
<body>
  <main class="card">
    <div class="logo" aria-hidden="true">L</div>
    <h1>${heading}</h1>
    <p>${message.replace('{code}', `<code>/${code}</code>`)}</p>
    ${extraHtml}
    <footer>Linkly — short, clean links. &middot; <a href="/privacy.html">Privacy</a> &middot; <a href="/terms.html">Terms</a></footer>
  </main>
</body>
</html>`;
}

function notFoundPage(shortCode) {
    return statusPage({
        title: 'Link not found — Linkly',
        heading: 'Link not found',
        message: "The short link {code} doesn't exist or has been removed.",
        shortCode,
        extraHtml: '<a class="btn" href="/">Create a new link &rarr;</a>'
    });
}

function expiredPage(shortCode) {
    return statusPage({
        title: 'Link expired — Linkly',
        heading: 'This link has expired',
        message: 'The short link {code} has reached its expiration date.',
        shortCode,
        extraHtml: '<a class="btn" href="/">Create a new link &rarr;</a>'
    });
}

function disabledPage(shortCode) {
    return statusPage({
        title: 'Link unavailable — Linkly',
        heading: 'This link is unavailable',
        message: 'The short link {code} has been disabled.',
        shortCode,
        extraHtml: '<a class="btn" href="/">Create a new link &rarr;</a>'
    });
}

function limitReachedPage(shortCode) {
    return statusPage({
        title: 'Click limit reached — Linkly',
        heading: 'Click limit reached',
        message: 'The short link {code} has reached its maximum number of clicks.',
        shortCode,
        extraHtml: '<a class="btn" href="/">Create a new link &rarr;</a>'
    });
}

function notActiveYetPage(shortCode, startsAt) {
    const when = escapeHtml(new Date(startsAt).toUTCString());
    return statusPage({
        title: 'Link not active yet — Linkly',
        heading: 'Not active yet',
        message: 'The short link {code} is scheduled to go live soon.',
        shortCode,
        extraHtml: `<p class="meta">Activates at ${when}</p><a class="btn" href="/">Back to Linkly</a>`
    });
}

function passwordPage(shortCode, errorMsg = '') {
    const code = escapeHtml(shortCode || '');
    const errHtml = errorMsg ? `<div class="err" role="alert">${escapeHtml(errorMsg)}</div>` : '';
    return statusPage({
        title: 'Protected link — Linkly',
        heading: 'Password required',
        message: 'Enter the password to continue through {code}.',
        shortCode,
        extraHtml: `<form method="POST" action="/${code}">
            <input type="password" name="password" placeholder="Enter password" autocomplete="current-password" required autofocus>
            <button class="btn" type="submit" style="margin-top:4px;">Unlock link &rarr;</button>
            ${errHtml}
        </form>`
    });
}

function previewPage(url) {
    const safeDest = escapeHtml(url.originalUrl);
    const code = escapeHtml(url.shortCode);
    const state = url.disabled ? 'Disabled'
        : (url.startsAt && new Date(url.startsAt).getTime() > Date.now()) ? 'Scheduled'
        : (url.expiresAt && new Date(url.expiresAt).getTime() <= Date.now()) ? 'Expired'
        : (url.maxClicks && (url.clickCount || 0) >= url.maxClicks) ? 'Limit reached'
        : 'Active';
    const noteHtml = url.note ? `<p class="meta">${escapeHtml(url.note)}</p>` : '';
    const extraHtml = `<div class="dest"><strong>Destination:</strong><br>${safeDest}</div>
        <p class="meta">Status: <strong>${state}</strong> &middot; Clicks: <strong>${Number(url.clickCount || 0).toLocaleString()}</strong>${url.passwordHash ? ' &middot; Password protected' : ''}</p>
        ${noteHtml}
        <div>
            ${state === 'Active' ? `<a class="btn" href="/${code}">Continue &rarr;</a>` : ''}
            <a class="btn btn-alt" href="/">Home</a>
        </div>`;
    return statusPage({
        title: `Preview /${url.shortCode} — Linkly`,
        heading: 'Link preview',
        message: 'Details for short link {code} before you visit it.',
        shortCode: url.shortCode,
        extraHtml
    });
}

function ogPreviewPage(url, destinationUrl) {
    const title = escapeHtml(url.ogTitle || `Linkly — /${url.shortCode}`);
    const desc = escapeHtml(url.ogDescription || `Redirects to ${destinationUrl}`);
    const img = url.ogImage ? `<meta property="og:image" content="${escapeHtml(url.ogImage)}"><meta name="twitter:image" content="${escapeHtml(url.ogImage)}">` : '';
    const dest = escapeHtml(destinationUrl);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
${img}
<meta name="twitter:card" content="${url.ogImage ? 'summary_large_image' : 'summary'}">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${desc}">
<meta http-equiv="refresh" content="0;url=${dest}">
</head>
<body>
<p>Redirecting to <a href="${dest}">${dest}</a>…</p>
</body>
</html>`;
}

function wantsHtml(req) {
    return String((req.headers && req.headers.accept) || '').includes('text/html');
}

function referrerOf(req) {
    const raw = req.headers && (req.headers.referer || req.headers.referrer);
    if (!raw) return 'Direct';
    try {
        const host = new URL(String(raw)).hostname.replace(/^www\./i, '');
        return (host || 'Direct').slice(0, 80);
    } catch (e) {
        return 'Direct';
    }
}

function deviceOf(req) {
    const ua = String((req.headers && req.headers['user-agent']) || '');
    if (/iPad|Tablet/i.test(ua)) return 'Tablet';
    if (/Mobi|Android|iPhone|iPod/i.test(ua)) return 'Mobile';
    return 'Desktop';
}

function countryOf(req) {
    const headers = req.headers || {};
    const raw = String(headers['x-vercel-ip-country'] || headers['cf-ipcountry'] || '').trim().toUpperCase();
    return /^[A-Z]{2}$/.test(raw) ? raw : 'Unknown';
}

// Coarse browser/OS buckets parsed from the UA on the server. The full
// user-agent string is intentionally never stored.
function browserOf(req) {
    const ua = String((req.headers && req.headers['user-agent']) || '');
    if (/Edg\//i.test(ua)) return 'Edge';
    if (/OPR\/|Opera/i.test(ua)) return 'Opera';
    if (/SamsungBrowser/i.test(ua)) return 'Samsung Internet';
    if (/Chrome\/|CriOS/i.test(ua)) return 'Chrome';
    if (/Firefox\/|FxiOS/i.test(ua)) return 'Firefox';
    if (/Safari\//i.test(ua)) return 'Safari';
    return 'Other';
}

function osOf(req) {
    const ua = String((req.headers && req.headers['user-agent']) || '');
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
    if (/Android/i.test(ua)) return 'Android';
    if (/Windows/i.test(ua)) return 'Windows';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS';
    if (/Linux/i.test(ua)) return 'Linux';
    return 'Other';
}

function clientIp(req) {
    const headers = req.headers || {};
    const realIp = headers['x-real-ip'];
    if (realIp) return String(realIp).trim();
    const forwarded = headers['x-forwarded-for'];
    if (forwarded) return String(forwarded).split(',')[0].trim();
    return (req.socket && req.socket.remoteAddress) || 'unknown';
}

// Daily-rotating HMAC: the stored value cannot be reversed to an IP or device
// and changes every UTC day, so it only supports coarse unique-visitor counts.
function visitorHashOf(req) {
    const secret = process.env.VISITOR_HASH_SECRET;
    if (!secret) return null;
    const ua = String((req.headers && req.headers['user-agent']) || '');
    const day = new Date().toISOString().slice(0, 10);
    return crypto
        .createHmac('sha256', secret)
        .update(`${clientIp(req)}|${ua}|${day}`)
        .digest('hex')
        .slice(0, 32);
}

function utmOf(req, key) {
    const raw = req.query && req.query[key];
    const value = String(Array.isArray(raw) ? raw[0] : (raw || ''))
        .replace(/[\u0000-\u001f]/g, '')
        .trim()
        .slice(0, 80);
    return value || 'None';
}

function appendUtmParams(destinationUrl, req) {
    const query = req.query || {};
    const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
    let parsed;
    try {
        parsed = new URL(destinationUrl);
    } catch (e) {
        return destinationUrl;
    }
    let changed = false;
    keys.forEach((key) => {
        const raw = query[key];
        const value = String(Array.isArray(raw) ? raw[0] : (raw || '')).trim().slice(0, 120);
        if (value && !parsed.searchParams.has(key)) {
            parsed.searchParams.set(key, value);
            changed = true;
        }
    });
    return changed ? parsed.toString() : destinationUrl;
}

function readPasswordFromReq(req) {
    if (!req.body) return '';
    if (typeof req.body === 'object') return String(req.body.password || '');
    if (typeof req.body === 'string') {
        try {
            const parsed = JSON.parse(req.body);
            return String((parsed && parsed.password) || '');
        } catch (e) {
            return String(new URLSearchParams(req.body).get('password') || '');
        }
    }
    return '';
}

// Crawlers, social previews and uptime checkers should follow the redirect
// but must not pollute the owner's click analytics.
const BOT_UA = /(?:bot\/|bot;|\bbot\b|bot$|crawler|spider|slurp|facebookexternalhit|embedly|quora link preview|pinterest|vkshare|w3c_validator|whatsapp|telegrambot|discordbot|linkedinbot|twitterbot|slackbot|skypeuripreview|google-inspectiontool|bingpreview|headlesschrome|lighthouse|pagespeed|pingdom|uptime|curl\/|wget\/|python-requests|go-http-client|axios\/)/i;

function isBot(req) {
    const ua = String((req.headers && req.headers['user-agent']) || '');
    return BOT_UA.test(ua);
}

module.exports = async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    try {
        await connectToDatabase();

        const rawCode = String((req.query && req.query.shortCode) || '').trim();
        const isPreview = String((req.query && req.query.preview) || '') === '1' || rawCode.endsWith('+');
        const shortCode = rawCode.endsWith('+') ? rawCode.slice(0, -1) : rawCode;

        const url = await Url.findOne({ shortCode });

        if (!url) {
            if (wantsHtml(req)) {
                res.statusCode = 404;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                return res.send(notFoundPage(shortCode));
            }
            return res.status(404).json({ error: 'Short URL not found' });
        }

        // Safe link preview mode (/{code}+ or ?preview=1): never counts a click.
        if (req.method === 'GET' && isPreview) {
            if (wantsHtml(req)) {
                res.statusCode = 200;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                return res.send(previewPage(url));
            }
            return res.status(200).json({
                shortCode: url.shortCode,
                originalUrl: url.originalUrl,
                clickCount: url.clickCount || 0,
                disabled: !!url.disabled,
                expiresAt: url.expiresAt || null,
                startsAt: url.startsAt || null,
                passwordProtected: !!url.passwordHash,
                note: url.note || ''
            });
        }

        if (url.disabled) {
            if (wantsHtml(req)) {
                res.statusCode = 410;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                return res.send(disabledPage(shortCode));
            }
            return res.status(410).json({ error: 'Short URL has been disabled' });
        }

        if (url.startsAt && new Date(url.startsAt).getTime() > Date.now()) {
            if (wantsHtml(req)) {
                res.statusCode = 425;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                return res.send(notActiveYetPage(shortCode, url.startsAt));
            }
            return res.status(425).json({ error: 'Short URL is not active yet', startsAt: url.startsAt });
        }

        if (url.expiresAt && new Date(url.expiresAt).getTime() <= Date.now()) {
            emitWebhookEvent(url.userId, 'link.expired', {
                shortCode: url.shortCode,
                originalUrl: url.originalUrl,
                clickCount: url.clickCount || 0
            }).catch(() => {});
            if (wantsHtml(req)) {
                res.statusCode = 410;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                return res.send(expiredPage(shortCode));
            }
            return res.status(410).json({ error: 'Short URL has expired' });
        }

        if (url.maxClicks && (url.clickCount || 0) >= url.maxClicks) {
            if (wantsHtml(req)) {
                res.statusCode = 410;
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                return res.send(limitReachedPage(shortCode));
            }
            return res.status(410).json({ error: 'Short URL has reached its click limit' });
        }

        // Password-protected link gate.
        if (url.passwordHash) {
            if (req.method === 'GET') {
                if (wantsHtml(req)) {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'text/html; charset=utf-8');
                    return res.send(passwordPage(shortCode));
                }
                return res.status(401).json({ error: 'Password required', code: 'password_required' });
            }
            const supplied = readPasswordFromReq(req);
            if (!verifyPassword(supplied, url.passwordHash)) {
                if (wantsHtml(req)) {
                    res.statusCode = 401;
                    res.setHeader('Content-Type', 'text/html; charset=utf-8');
                    return res.send(passwordPage(shortCode, 'Incorrect password. Please try again.'));
                }
                return res.status(401).json({ error: 'Incorrect password', code: 'invalid_password' });
            }
        } else if (req.method === 'POST') {
            return res.status(405).json({ error: 'Method Not Allowed' });
        }

        const device = deviceOf(req);
        const country = countryOf(req);
        const browser = browserOf(req);
        const os = osOf(req);

        const selected = selectDestination(url, { device, os, country });
        const destinationUrl = url.forwardUtm ? appendUtmParams(selected.url, req) : selected.url;

        // Social/link-preview bots get custom Open Graph cards when configured.
        const bot = isBot(req);
        if (bot && (url.ogTitle || url.ogDescription || url.ogImage)) {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.send(ogPreviewPage(url, destinationUrl));
        }

        // Bots still follow the link, but only humans contribute analytics.
        if (!bot) {
            const clickDay = new Date().toISOString().slice(0, 10);
            const inc = { clickCount: 1, [`clicksByDay.${clickDay}`]: 1 };
            if (selected.variantIndex >= 0) {
                inc[`variants.${selected.variantIndex}.clicks`] = 1;
            }
            // Run counter bump and click event write in parallel; tracking failures must never break redirects.
            await Promise.all([
                Url.updateOne({ _id: url._id }, { $inc: inc }),
                Promise.resolve()
                    .then(() => Click.create({
                        shortCode: url.shortCode,
                        userId: url.userId || null,
                        referrer: referrerOf(req),
                        device,
                        country,
                        browser,
                        os,
                        visitorHash: visitorHashOf(req),
                        utmSource: utmOf(req, 'utm_source'),
                        utmMedium: utmOf(req, 'utm_medium'),
                        utmCampaign: utmOf(req, 'utm_campaign')
                    }))
                    .catch((clickError) => {
                        console.error('Click tracking error:', clickError);
                    })
            ]);

            const nextCount = (url.clickCount || 0) + 1;
            if (MILESTONES.has(nextCount) && url.userId) {
                emitWebhookEvent(url.userId, 'link.milestone', {
                    shortCode: url.shortCode,
                    originalUrl: url.originalUrl,
                    clickCount: nextCount
                }).catch(() => {});
            }
        }

        // 302 (not 301) so browsers don't cache the redirect and click counts stay accurate.
        res.redirect(302, destinationUrl);

    } catch (error) {
        console.error('Redirect error:', error);
        res.status(500).json({ error: 'Error redirecting URL' });
    }
};
