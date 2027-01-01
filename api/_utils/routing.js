const { parseDestination } = require('./linkUtils');

const VALID_RULE_TYPES = new Set(['device', 'os', 'country']);

function validateRoutingRules(rawRules) {
    if (rawRules === null || rawRules === undefined || rawRules === '') {
        return { rules: [] };
    }
    if (!Array.isArray(rawRules)) {
        return { error: 'routingRules must be an array.' };
    }
    if (rawRules.length > 10) {
        return { error: 'At most 10 routing rules are allowed per link.' };
    }
    const rules = [];
    for (const rule of rawRules) {
        if (!rule || typeof rule !== 'object') continue;
        const type = String(rule.type || '').trim().toLowerCase();
        if (!VALID_RULE_TYPES.has(type)) {
            return { error: 'Routing rule type must be device, os, or country.' };
        }
        const match = String(rule.match || '').trim();
        if (!match || match.length > 32) {
            return { error: 'Routing rule match value is required.' };
        }
        const dest = parseDestination(rule.url);
        if (dest.error) {
            return { error: `Routing rule URL invalid: ${dest.error}` };
        }
        rules.push({
            type,
            match: type === 'country' ? match.toUpperCase() : match,
            url: dest.url
        });
    }
    return { rules };
}

function validateVariants(rawVariants) {
    if (rawVariants === null || rawVariants === undefined || rawVariants === '') {
        return { variants: [] };
    }
    if (!Array.isArray(rawVariants)) {
        return { error: 'variants must be an array.' };
    }
    if (rawVariants.length > 5) {
        return { error: 'At most 5 A/B variants are allowed per link.' };
    }
    const variants = [];
    for (let i = 0; i < rawVariants.length; i += 1) {
        const item = rawVariants[i];
        if (!item || typeof item !== 'object') continue;
        const dest = parseDestination(item.url);
        if (dest.error) {
            return { error: `Variant URL invalid: ${dest.error}` };
        }
        const weight = item.weight === undefined || item.weight === '' ? 50 : Number(item.weight);
        if (!Number.isFinite(weight) || weight < 1 || weight > 100) {
            return { error: 'Variant weight must be between 1 and 100.' };
        }
        const label = String(item.label || `Variant ${String.fromCharCode(65 + i)}`).trim().slice(0, 40);
        const clicks = Number.isFinite(Number(item.clicks)) && Number(item.clicks) >= 0 ? Math.floor(Number(item.clicks)) : 0;
        variants.push({ label, url: dest.url, weight: Math.round(weight), clicks });
    }
    return { variants };
}

function selectDestination(link, context) {
    // 1. Smart routing rules (device / os / country) take precedence, first match wins.
    const rules = Array.isArray(link.routingRules) ? link.routingRules : [];
    for (const rule of rules) {
        if (!rule || !rule.url) continue;
        const target = String(rule.match || '').toLowerCase();
        if (rule.type === 'device' && String(context.device || '').toLowerCase() === target) {
            return { url: rule.url, variantIndex: -1 };
        }
        if (rule.type === 'os' && String(context.os || '').toLowerCase() === target) {
            return { url: rule.url, variantIndex: -1 };
        }
        if (rule.type === 'country' && String(context.country || '').toUpperCase() === target.toUpperCase()) {
            return { url: rule.url, variantIndex: -1 };
        }
    }

    // 2. Weighted A/B variants if configured.
    const variants = Array.isArray(link.variants) ? link.variants : [];
    if (variants.length > 0) {
        const totalWeight = variants.reduce((sum, v) => sum + (Number(v.weight) || 0), 0);
        if (totalWeight > 0) {
            let pick = Math.random() * totalWeight;
            for (let i = 0; i < variants.length; i += 1) {
                pick -= Number(variants[i].weight) || 0;
                if (pick <= 0 && variants[i].url) {
                    return { url: variants[i].url, variantIndex: i };
                }
            }
            const lastIdx = variants.length - 1;
            if (variants[lastIdx] && variants[lastIdx].url) {
                return { url: variants[lastIdx].url, variantIndex: lastIdx };
            }
        }
    }

    // 3. Default destination.
    return { url: link.originalUrl, variantIndex: -1 };
}

module.exports = {
    validateRoutingRules,
    validateVariants,
    selectDestination
};
