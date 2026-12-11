// Боты и API для разработчиков. Создание бота — в приложении (Меню → Боты). HTTP API: /api/bot/<TOKEN>/<метод> (см. docs/API.md)
const crypto = require('crypto'), bcrypt = require('bcryptjs'), dns = require('dns').promises, net = require('net');
module.exports = async ctx => {
const { app, db, G, A, R, I, auth, getUser, parse, blocked } = ctx;
await db.exec(`CREATE TABLE IF NOT EXISTS bot_updates(id BIGSERIAL PRIMARY KEY,bot_id BIGINT,json TEXT,ts BIGINT);`);
const priv = ip => { if (net.isIPv6(ip)) return /^(::1|fc|fd|fe80)/i.test(ip) || ip === '::'; const [a, b] = ip.split('.').map(Number); return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a >= 224; };
const safeUrl = async u => { let x; try { x = new URL(u); } catch { return false; } if (!/^https?:$/.test(x.protocol) || /^localhost$/i.test(x.hostname)) return false;
  try { const ips = net.isIP(x.hostname) ? [{ address: x.hostname }] : await dns.lookup(x.hostname, { all: true }); return ips.length > 0 && !ips.some(i => priv(i.address)); } catch { return false; } };
const mk = async (name, username, owner) => { const id = await I("INSERT INTO users(username,name,pass,created,is_bot,bot_owner) VALUES(?,?,?,?,1,?)", username, name, bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 4), Date.now(), owner);
  const tok = id + ':' + crypto.randomBytes(24).toString('base64url'); await R('UPDATE users SET bot_token=? WHERE id=?', tok, id); return id; };
const botView = b => ({ id: b.id, username: b.username, name: b.name, about: b.bot_about, token: b.bot_token, webhook: b.bot_hook || null });
// ---- управление ботами из приложения ----
app.get('/api/bots', auth, async (req, res) => res.json((await A('SELECT * FROM users WHERE is_bot=1 AND bot_owner=?', req.user.id)).map(botView)));
app.post('/api/bots', auth, async (req, res) => { const un = String(req.body.username || '').toLowerCase().replace(/^@/, ''), name = String(req.body.name || '').trim().slice(0, 64);
  if (!name || !ctx.okUsername(un, true)) return res.status(400).json({ error: 'Юзернейм бота должен заканчиваться на «bot» (a-z, 0-9, _; 3–32 символа)' });
  if (await G('SELECT 1 x FROM users WHERE lower(username)=?', un)) return res.status(409).json({ error: 'Этот юзернейм занят' }); if ((await G('SELECT COUNT(*) n FROM users WHERE bot_owner=?', req.user.id)).n >= 20) return res.status(400).json({ error: 'Максимум 20 ботов' });
  res.json(botView(await G('SELECT * FROM users WHERE id=?', await mk(name, un, req.user.id)))); });
const mine = async (req, res) => { const b = await G('SELECT * FROM users WHERE id=? AND is_bot=1 AND bot_owner=?', req.params.id, req.user.id); if (!b) res.sendStatus(404); return b; };
app.patch('/api/bots/:id', auth, async (req, res) => { const b = await mine(req, res); if (!b) return; if (req.body.name) await R('UPDATE users SET name=? WHERE id=?', String(req.body.name).slice(0, 64), b.id); if (req.body.about !== undefined) await R('UPDATE users SET bot_about=?,bio=? WHERE id=?', String(req.body.about).slice(0, 300), String(req.body.about).slice(0, 300), b.id);
  if (req.body.webhook !== undefined) { const u = String(req.body.webhook || ''); if (u && !(await safeUrl(u))) return res.status(400).json({ error: 'Недопустимый URL вебхука (нужен публичный http/https адрес)' }); await R('UPDATE users SET bot_hook=? WHERE id=?', u || null, b.id); }
  res.json(botView(await G('SELECT * FROM users WHERE id=?', b.id))); });
app.post('/api/bots/:id/token', auth, async (req, res) => { const b = await mine(req, res); if (!b) return; await R('UPDATE users SET bot_token=? WHERE id=?', b.id + ':' + crypto.randomBytes(24).toString('base64url'), b.id); res.json(botView(await G('SELECT * FROM users WHERE id=?', b.id))); });
app.delete('/api/bots/:id', auth, async (req, res) => { const b = await mine(req, res); if (!b) return; await R('DELETE FROM bot_updates WHERE bot_id=?', b.id); await R('DELETE FROM users WHERE id=?', b.id); res.json({ ok: 1 }); });

// ---- доставка обновлений боту ----
const tgUser = u => ({ id: u.id, is_bot: !!u.is_bot, first_name: u.name, last_name: u.surname || undefined, username: u.username });
// запись обновления в БД ждём, доставку на вебхук — нет (до 8 с): она идёт в фоне
const deliver = async (bot, id, upd) => { try { if (await safeUrl(bot.bot_hook)) { const r = await fetch(bot.bot_hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(upd), signal: AbortSignal.timeout(8000), redirect: 'manual' }); if (r.ok) await R('DELETE FROM bot_updates WHERE id=?', id); } } catch {} };
const push = async (bot, upd) => { const id = await I('INSERT INTO bot_updates(bot_id,json,ts) VALUES(?,?,?)', bot.id, '{}', Date.now()); upd.update_id = id; await R('UPDATE bot_updates SET json=? WHERE id=?', JSON.stringify(upd), id);
  if (bot.bot_hook) deliver(bot, id, upd); };
ctx.botUpdate = async m => { const bot = await G('SELECT * FROM users WHERE id=? AND is_bot=1 AND bot_token IS NOT NULL AND bot_owner IS NOT NULL', m.to_id); if (!bot) return; const f = await G('SELECT * FROM users WHERE id=?', m.from_id);
  await push(bot, { message: { message_id: m.id, from: tgUser(f), chat: { id: f.id, type: 'private', username: f.username }, date: Math.floor(m.ts / 1000), text: m.text, type: m.type, file: m.file || undefined, reply_to_message_id: m.reply_to || undefined } }); };
ctx.botCallback = async (m, uid, data) => { const bot = await G('SELECT * FROM users WHERE id=? AND is_bot=1 AND bot_owner IS NOT NULL', m.from_id); if (!bot) return; const f = await G('SELECT * FROM users WHERE id=?', uid);
  await push(bot, { callback_query: { id: m.id + ':' + uid + ':' + Date.now(), from: tgUser(f), message: { message_id: m.id, chat: { id: uid, type: 'private' }, text: m.text }, data } }); };

// ---- Bot HTTP API ----
const ok = (res, result) => res.json({ ok: true, result }), fail = (res, code, d) => res.status(code).json({ ok: false, description: d });
app.all('/api/bot/:token/:method', async (req, res) => { const bot = await G('SELECT * FROM users WHERE bot_token=? AND is_bot=1', String(req.params.token)); if (!bot) return fail(res, 401, 'Unauthorized');
  if (ctx.limit('bot' + bot.id, 30, 1000)) return fail(res, 429, 'Too Many Requests'); const b = { ...req.query, ...(req.body || {}) }, m = req.params.method;
  const target = async () => { const t = await G('SELECT * FROM users WHERE id=? AND is_bot=0 AND banned=0', +b.chat_id); if (!t) return null;
    return await G('SELECT 1 x FROM messages WHERE from_id=? AND to_id=?', t.id, bot.id) && !await blocked(bot.id, t.id) ? t : false; };
  try { switch (m) {
    case 'getMe': return ok(res, tgUser(bot));
    case 'getUpdates': { const off = +b.offset || 0; if (off) await R('DELETE FROM bot_updates WHERE bot_id=? AND id<?', bot.id, off); return ok(res, (await A('SELECT json FROM bot_updates WHERE bot_id=? AND id>=? ORDER BY id LIMIT ?', bot.id, off, Math.min(100, +b.limit || 100))).map(r => JSON.parse(r.json))); }
    case 'sendMessage': { const t = await target(); if (t === null) return fail(res, 400, 'chat not found'); if (t === false) return fail(res, 403, 'bot can only write to users who started it');
      if (!String(b.text || '').trim()) return fail(res, 400, 'text is empty'); const mk = b.reply_markup && (typeof b.reply_markup === 'string' ? parse(b.reply_markup, null) : b.reply_markup);
      const kb = mk && Array.isArray(mk.inline_keyboard) ? { inline_keyboard: mk.inline_keyboard.slice(0, 8).map(r => r.slice(0, 6).map(x => ({ text: String(x.text || '').slice(0, 40), callback_data: x.callback_data ? String(x.callback_data).slice(0, 64) : undefined, url: /^https?:\/\//.test(x.url || '') ? x.url : undefined }))) } : null;
      const msg = await ctx.sendMessage(bot.id, t.id, b.text, { reply_to: b.reply_to_message_id, markup: kb }); return ok(res, { message_id: msg.id, date: Math.floor(msg.ts / 1000), chat: { id: t.id } }); }
    case 'editMessageText': { const x = await G('SELECT * FROM messages WHERE id=? AND from_id=?', +b.message_id, bot.id); if (!x) return fail(res, 400, 'message not found'); await R('UPDATE messages SET text=?,edited=1 WHERE id=?', String(b.text || '').slice(0, 4096), x.id);
      if (b.reply_markup !== undefined) { const mk = typeof b.reply_markup === 'string' ? parse(b.reply_markup, null) : b.reply_markup; await R('UPDATE messages SET markup=? WHERE id=?', mk && mk.inline_keyboard ? JSON.stringify(mk) : null, x.id); }
      [x.from_id, x.to_id].forEach(u => ctx.emitUser(u, 'dm:changed', { a: x.from_id, b: x.to_id, id: x.id })); return ok(res, true); }
    case 'deleteMessage': { const x = await G('SELECT * FROM messages WHERE id=? AND from_id=?', +b.message_id, bot.id); if (!x) return fail(res, 400, 'message not found'); await R('DELETE FROM messages WHERE id=?', x.id); [x.from_id, x.to_id].forEach(u => ctx.emitUser(u, 'dm:changed', { a: x.from_id, b: x.to_id, id: x.id })); return ok(res, true); }
    case 'sendChatAction': { const t = await target(); if (t) ctx.emitUser(t.id, 'typing', { from: bot.id, on: true }); return ok(res, true); }
    case 'answerCallbackQuery': return ok(res, true);
    case 'setWebhook': { const u = String(b.url || ''); if (u && !(await safeUrl(u))) return fail(res, 400, 'invalid webhook url (public http/https only)'); await R('UPDATE users SET bot_hook=? WHERE id=?', u || null, bot.id); return ok(res, true); }
    case 'deleteWebhook': await R('UPDATE users SET bot_hook=NULL WHERE id=?', bot.id); return ok(res, true);
    case 'getWebhookInfo': return ok(res, { url: bot.bot_hook || '', pending_update_count: (await G('SELECT COUNT(*) n FROM bot_updates WHERE bot_id=?', bot.id)).n });
    default: return fail(res, 404, 'Unknown method'); } } catch (e) { return fail(res, 500, 'Internal error'); } });
};
