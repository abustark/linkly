require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const app = express();
app.disable('x-powered-by');
const PORT = process.env.PORT || 5000;

const SECURITY_HEADERS = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://www.gstatic.com https://accounts.google.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; frame-src https://accounts.google.com; connect-src 'self' https://accounts.google.com https://www.googleapis.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://*.googleapis.com; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'self'"
};

// Browser calls are same-origin, so CORS is only needed for local tooling.
// Localhost is always allowed; add prod via CORS_ORIGIN=https://a,https://b.
const CORS_ORIGINS = (process.env.CORS_ORIGIN || 'https://linkly-link.vercel.app')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

app.use(cors({
    origin: [/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, ...CORS_ORIGINS]
}));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use((req, res, next) => {
    res.set(SECURITY_HEADERS);
    next();
});
// Legacy /m/* URLs from the old split mobile site → merged responsive pages.
app.use('/m', (req, res) => {
    const target = req.originalUrl.replace(/^\/m(?=\/|$)/, '') || '/';
    res.redirect(301, target);
});

app.use(express.static(path.join(__dirname, 'public')));

const shortenRoute = require('./api/shorten');
const linksRoute = require('./api/links');
const redirectRoute = require('./api/redirect');
const healthRoute = require('./api/health');
const accountRoute = require('./api/account');
const adminRoute = require('./api/admin');
const cleanupRoute = require('./api/cleanup');
const keysRoute = require('./api/keys');
const profileRoute = require('./api/_handlers/profile');
const webhooksRoute = require('./api/_handlers/webhooks');
const domainsRoute = require('./api/_handlers/domains');
const workspacesRoute = require('./api/_handlers/workspaces');
const v1LinksRoute = require('./api/v1/links');
const v1LinksBulkRoute = require('./api/_handlers/v1-bulk');
const v1LinkRoute = require('./api/v1/links/[code]');
const v1LinkStatsRoute = require('./api/v1/links/[code]/stats');

app.all('/api/health', (req, res) => healthRoute(req, res));
app.post('/api/shorten', (req, res) => shortenRoute(req, res));
app.get('/api/shorten', (req, res) => shortenRoute(req, res));
app.get('/api/links', (req, res) => linksRoute(req, res));
app.post('/api/links', (req, res) => linksRoute(req, res));
app.patch('/api/links', (req, res) => linksRoute(req, res));
app.delete('/api/links', (req, res) => linksRoute(req, res));
app.all('/api/account', (req, res) => accountRoute(req, res));
app.all('/api/admin', (req, res) => adminRoute(req, res));
app.all('/api/cleanup', (req, res) => cleanupRoute(req, res));
app.all('/api/keys', (req, res) => keysRoute(req, res));
app.all('/api/profile', (req, res) => profileRoute(req, res));
app.all('/api/webhooks', (req, res) => webhooksRoute(req, res));
app.all('/api/domains', (req, res) => domainsRoute(req, res));
app.all('/api/workspaces', (req, res) => workspacesRoute(req, res));
app.all('/api/v1/links/bulk', (req, res) => v1LinksBulkRoute(req, res));
app.all('/api/v1/links', (req, res) => v1LinksRoute(req, res));
app.all('/api/v1/links/:code/stats', (req, res) => v1LinkStatsRoute(req, res));
app.all('/api/v1/links/:code', (req, res) => v1LinkRoute(req, res));
app.get('/demo', (req, res) => res.redirect(302, '/dashboard.html?demo=1'));
app.get('/docs', (req, res) => res.redirect(302, '/api.html'));
app.get('/u/:handle', (req, res) => res.sendFile(path.join(__dirname, 'public', 'bio.html')));
app.get('/preview/:code', (req, res) => {
    req.query.shortCode = req.params.code;
    req.query.preview = '1';
    redirectRoute(req, res);
});
app.all('/:shortCode', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.includes('.')) return next();
    if (req.method !== 'GET' && req.method !== 'POST') return next();
    req.query.shortCode = req.params.shortCode;
    redirectRoute(req, res);
});

// Unknown API routes → JSON; every other miss → branded 404 page.
app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Not found' });
});
app.use((req, res) => {
    res.status(404).sendFile(path.join(__dirname, 'public', '404.html'));
});

app.listen(PORT, () => {
    console.log(`Linkly server running on http://localhost:${PORT}`);
});
