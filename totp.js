// TOTP (RFC 6238) без внешних библиотек — совместим с Google Authenticator / Authy / 2FAS
const crypto = require('crypto');
const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc = buf => { let bits = '', out = ''; for (const b of buf) bits += b.toString(2).padStart(8, '0');
  for (let i = 0; i < bits.length; i += 5) out += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out; };
const b32dec = s => { let bits = ''; for (const c of s.replace(/=+$/, '').toUpperCase()) { const i = A.indexOf(c); if (i < 0) continue; bits += i.toString(2).padStart(5, '0'); }
  const out = []; for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out); };
const code = (secret, t = Date.now(), step = 30) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(t / 1000 / step)));
  const h = crypto.createHmac('sha1', b32dec(secret)).update(c).digest(), o = h[19] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0'); };
module.exports = {
  secret: () => b32enc(crypto.randomBytes(20)),
  verify: (secret, token) => { token = String(token || '').replace(/\s/g, ''); if (!/^\d{6}$/.test(token)) return false;
    for (const d of [-1, 0, 1]) if (code(secret, Date.now() + d * 30000) === token) return true; return false; },
  uri: (secret, user) => `otpauth://totp/Clipwen:${encodeURIComponent(user)}?secret=${secret}&issuer=Clipwen`,
  code
};
