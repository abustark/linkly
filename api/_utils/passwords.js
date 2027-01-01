const crypto = require('crypto');

const KEY_LEN = 32;

function hashPassword(password) {
    const value = String(password || '');
    if (value.length < 4 || value.length > 128) {
        return { error: 'Password must be between 4 and 128 characters.' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(value, salt, KEY_LEN).toString('hex');
    return { hash: `${salt}:${derived}` };
}

function verifyPassword(password, storedHash) {
    if (!storedHash || typeof storedHash !== 'string') return false;
    const parts = storedHash.split(':');
    if (parts.length !== 2) return false;
    const [salt, hexHash] = parts;
    if (!salt || !hexHash) return false;
    try {
        const expected = Buffer.from(hexHash, 'hex');
        const actual = crypto.scryptSync(String(password || ''), salt, expected.length);
        if (expected.length !== actual.length) return false;
        return crypto.timingSafeEqual(expected, actual);
    } catch (error) {
        return false;
    }
}

module.exports = { hashPassword, verifyPassword };
