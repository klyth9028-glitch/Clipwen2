// Регистрация, вход, 2FA, профиль (имя/фамилия/юзернейм/аватарки), приватность, блокировки, жалобы
const bcrypt = require('bcryptjs'), crypto = require('crypto'), jwt = require('jsonwebtoken'), QR = require('qrcode'), totp = require('./totp');
module.exports = async ctx => {
const { app, db, G, A, R, I, auth, upload, pub, getUser, sign, SECRET, parse } = ctx;
const RESERVED = new Set(['admin', 'administrator', 'support', 'clipwen', 'root', 'system', 'api', 'null', 'undefined', 'help', 'moderator', 'telegram']);
const okUser = (u, isBot) => /^[a-z0-9_]{3,32}$/.test(u) && !RESERVED.has(u) && (isBot ? u.endsWith('bot') : !u.endsWith('bot'));
ctx.okUsername = okUser;
const own = async id => { const u = await G('SELECT * FROM users WHERE id=?', id); return { ...await pub(u, id), priv: { last_seen: 'all', avatar: 'all', calls: 'all', msg: 'all', ...parse(u.priv) }, totp_on: !!u.totp_on, can_admin: !!u.is_admin }; };
ctx.ownProfile = own;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const login_ok = async u => ({ token: sign(u), user: await own(u.id) });

// предложить свободный юзернейм
const suggest = async base => { base = String(base || 'user').toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'user'; if (base.length < 3) base += 'user';
  for (let i = 0; i < 50; i++) { const c = (i ? base + Math.floor(Math.random() * 9999) : base).replace(/bot$/, 'bo'); if (okUser(c) && !await G('SELECT 1 x FROM users WHERE lower(username)=?', c)) return c; } return 'user' + Date.now().toString(36); };
app.get('/api/username/check', async (req, res) => { const u = String(req.query.u || '').toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9_]{3,32}$/.test(u)) return res.json({ ok: false, reason: 'Допустимо: a-z, 0-9, _ (3–32 символа)' });
  if (!okUser(u)) return res.json({ ok: false, reason: 'Этот юзернейм недоступен' });
  const t = await G('SELECT id FROM users WHERE lower(username)=?', u); res.json({ ok: !t || +t.id === +req.query.me, reason: t ? 'Юзернейм уже занят' : '', suggestion: t ? await suggest(u) : null }); });
app.get('/api/username/suggest', async (req, res) => res.json({ username: await suggest(req.query.base) }));

app.post('/api/register', async (req, res) => {
  if (ctx.limit('reg' + req.ip, 10, 3600e3)) return res.status(429).json({ error: 'Слишком много регистраций, попробуйте позже' });
  let { username, name, surname, password } = req.body || {}; username = String(username || '').toLowerCase().replace(/^@/, '').trim();
  if (!okUser(username)) return res.status(400).json({ error: 'Юзернейм: 3–32 символа a-z, 0-9, _ (не «…bot», не зарезервирован)' });
  if (String(password || '').length < 6) return res.status(400).json({ error: 'Пароль — минимум 6 символов' });
  if (await G('SELECT 1 x FROM users WHERE lower(username)=?', username)) return res.status(409).json({ error: 'Этот юзернейм уже занят', suggestion: await suggest(username) });
  const first = !await G('SELECT 1 x FROM users WHERE is_bot=0 LIMIT 1'), adm = first || (process.env.ADMIN_USERNAME || '').toLowerCase() === username;
  let id; try { id = await I('INSERT INTO users(username,name,surname,pass,created,is_admin) VALUES(?,?,?,?,?,?)', username, String(name || username).slice(0, 64), String(surname || '').slice(0, 64), bcrypt.hashSync(password, 10), Date.now(), adm ? 1 : 0); }
  catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'Этот юзернейм уже занят', suggestion: await suggest(username) }); throw e; }   // гонка: два запроса с одним именем
  ctx.welcome && await ctx.welcome(id); res.json(await login_ok(await G('SELECT * FROM users WHERE id=?', id)));
});
app.post('/api/login', async (req, res) => {
  const b = req.body || {}, un = String(b.username || '').toLowerCase().replace(/^@/, '');
  if (ctx.limit('login' + req.ip + un, 8, 600e3)) return res.status(429).json({ error: 'Слишком много попыток. Подождите 10 минут' });
  const u = await G('SELECT * FROM users WHERE lower(username)=? AND is_bot=0', un);
  if (!u || !bcrypt.compareSync(String(b.password || ''), u.pass)) return res.status(401).json({ error: 'Неверный логин или пароль' });
  if (u.banned) return res.status(403).json({ error: 'Аккаунт заблокирован' + (u.ban_reason ? ': ' + u.ban_reason : '') });
  if (u.totp_on) return res.json({ need_2fa: true, tmp: jwt.sign({ id: u.id, p: '2fa' }, SECRET, { expiresIn: '5m' }) });
  res.json(await login_ok(u));
});
app.post('/api/login/2fa', async (req, res) => {
  let p; try { p = jwt.verify(req.body.tmp, SECRET); if (p.p !== '2fa') throw 0; } catch { return res.status(401).json({ error: 'Сессия входа истекла' }); }
  if (ctx.limit('2fa' + p.id, 8, 600e3)) return res.status(429).json({ error: 'Слишком много попыток' });
  const u = await G('SELECT * FROM users WHERE id=?', p.id), code = String(req.body.code || '').trim();
  let ok = totp.verify(u.totp_secret, code);
  if (!ok) { const codes = parse(u.backup_codes, []), h = sha(code.toLowerCase()); if (codes.includes(h)) { ok = true; await R('UPDATE users SET backup_codes=? WHERE id=?', JSON.stringify(codes.filter(x => x !== h)), u.id); } }
  if (!ok) return res.status(401).json({ error: 'Неверный код' }); res.json(await login_ok(u));
});
app.get('/api/me', auth, async (req, res) => res.json(await own(req.user.id)));

// ---- Профиль: имя, фамилия, юзернейм (меняются без ограничений), био, приватность ----
app.patch('/api/me', auth, async (req, res) => { const b = req.body || {}, id = req.user.id, u = await G('SELECT * FROM users WHERE id=?', id);
  if (b.username !== undefined) { const n = String(b.username).toLowerCase().replace(/^@/, '');
    if (!okUser(n) || u.is_bot) return res.status(400).json({ error: 'Недопустимый юзернейм' });
    const t = await G('SELECT id FROM users WHERE lower(username)=?', n); if (t && t.id !== id) return res.status(409).json({ error: 'Юзернейм уже занят', suggestion: await suggest(n) }); await R('UPDATE users SET username=? WHERE id=?', n, id); }
  if (b.name !== undefined) { if (!String(b.name).trim() && !String(b.surname ?? u.surname).trim()) return res.status(400).json({ error: 'Укажите имя' }); await R('UPDATE users SET name=? WHERE id=?', String(b.name).trim().slice(0, 64), id); }
  if (b.surname !== undefined) await R('UPDATE users SET surname=? WHERE id=?', String(b.surname).trim().slice(0, 64), id);
  if (b.bio !== undefined) await R('UPDATE users SET bio=? WHERE id=?', String(b.bio).slice(0, 300), id);
  if (b.priv) { const o = { ...parse(u.priv) }, P = { last_seen: ['all', 'contacts', 'nobody'], avatar: ['all', 'contacts', 'nobody'], calls: ['all', 'contacts', 'nobody'], msg: ['all', 'contacts'] };
    for (const k in P) if (P[k].includes(b.priv[k])) o[k] = b.priv[k]; await R('UPDATE users SET priv=? WHERE id=?', JSON.stringify(o), id); }
  res.json(await own(id)); });
app.post('/api/me/password', auth, async (req, res) => { const u = await G('SELECT * FROM users WHERE id=?', req.user.id);
  if (!bcrypt.compareSync(String(req.body.old || ''), u.pass)) return res.status(403).json({ error: 'Старый пароль неверный' });
  if (String(req.body.new || '').length < 6) return res.status(400).json({ error: 'Пароль — минимум 6 символов' });
  await R('UPDATE users SET pass=?,tv=tv+1 WHERE id=?', bcrypt.hashSync(req.body.new, 10), u.id); ctx.disconnectUser(u.id); res.json(await login_ok(await G('SELECT * FROM users WHERE id=?', u.id))); });
app.post('/api/me/logout-all', auth, async (req, res) => { await R('UPDATE users SET tv=tv+1 WHERE id=?', req.user.id); ctx.disconnectUser(req.user.id); res.json(await login_ok(await G('SELECT * FROM users WHERE id=?', req.user.id))); });

// ---- Аватарки: установка, замена, удаление, галерея ----
const avs = id => A('SELECT id,url,created FROM avatars WHERE user_id=? ORDER BY id DESC', id);
app.get('/api/me/avatars', auth, async (req, res) => res.json({ main: (await G('SELECT avatar FROM users WHERE id=?', req.user.id)).avatar, list: await avs(req.user.id) }));
app.post('/api/me/avatar', auth, upload.single('file'), async (req, res) => { if (!req.file || !/^image\//.test(req.file.mimetype)) return res.status(400).json({ error: 'Нужна картинка' });
  const url = '/uploads/' + req.file.filename; await R('INSERT INTO avatars(user_id,url,created) VALUES(?,?,?)', req.user.id, url, Date.now()); await R('UPDATE users SET avatar=? WHERE id=?', url, req.user.id); res.json(await own(req.user.id)); });
app.post('/api/me/avatar/:id/main', auth, async (req, res) => { const a = await G('SELECT * FROM avatars WHERE id=? AND user_id=?', req.params.id, req.user.id); if (!a) return res.sendStatus(404);
  await R('UPDATE users SET avatar=? WHERE id=?', a.url, req.user.id); res.json(await own(req.user.id)); });
app.delete('/api/me/avatar/:id', auth, async (req, res) => { const a = await G('SELECT * FROM avatars WHERE id=? AND user_id=?', req.params.id, req.user.id); if (!a) return res.sendStatus(404);
  await R('DELETE FROM avatars WHERE id=?', a.id); const u = await G('SELECT avatar FROM users WHERE id=?', req.user.id);
  if (u.avatar === a.url) { const n = await G('SELECT url FROM avatars WHERE user_id=? ORDER BY id DESC LIMIT 1', req.user.id); await R('UPDATE users SET avatar=? WHERE id=?', n ? n.url : null, req.user.id); } res.json(await own(req.user.id)); });
app.delete('/api/me/avatar', auth, async (req, res) => { await R('UPDATE users SET avatar=NULL WHERE id=?', req.user.id); res.json(await own(req.user.id)); });

// ---- 2FA ----
app.post('/api/2fa/setup', auth, async (req, res) => { const u = await G('SELECT * FROM users WHERE id=?', req.user.id); if (u.totp_on) return res.status(400).json({ error: '2FA уже включена' });
  const s = totp.secret(); await R('UPDATE users SET totp_secret=? WHERE id=?', s, u.id); const uri = totp.uri(s, u.username);
  res.json({ secret: s, uri, qr: await QR.toDataURL(uri, { margin: 1, width: 220 }) }); });
app.post('/api/2fa/enable', auth, async (req, res) => { const u = await G('SELECT * FROM users WHERE id=?', req.user.id);
  if (!u.totp_secret || !totp.verify(u.totp_secret, req.body.code)) return res.status(400).json({ error: 'Неверный код' });
  const codes = Array.from({ length: 8 }, () => crypto.randomBytes(4).toString('hex'));
  await R('UPDATE users SET totp_on=1,backup_codes=? WHERE id=?', JSON.stringify(codes.map(sha)), u.id); res.json({ backup_codes: codes }); });
app.post('/api/2fa/disable', auth, async (req, res) => { const u = await G('SELECT * FROM users WHERE id=?', req.user.id);
  if (!bcrypt.compareSync(String(req.body.password || ''), u.pass)) return res.status(403).json({ error: 'Неверный пароль' });
  if (u.totp_on && !totp.verify(u.totp_secret, req.body.code)) return res.status(400).json({ error: 'Неверный код 2FA' });
  await R('UPDATE users SET totp_on=0,totp_secret=NULL,backup_codes=? WHERE id=?', '[]', u.id); res.json({ ok: 1 }); });

// ---- Профили других, блокировки, жалобы ----
app.get('/api/users/search', auth, async (req, res) => { const q = '%' + String(req.query.q || '').replace(/^@/, '').replace(/[%_\\]/g, '\\$&') + '%';
  res.json(await ctx.pmap(await A("SELECT * FROM users WHERE banned=0 AND is_bot=0 AND (username ILIKE ? ESCAPE '\\' OR name ILIKE ? ESCAPE '\\' OR surname ILIKE ? ESCAPE '\\') LIMIT 20", q, q, q), u => pub(u, req.user.id))); });
app.get('/api/users/:id', auth, async (req, res) => { const u = await G('SELECT * FROM users WHERE id=? AND banned=0', req.params.id); if (!u) return res.status(404).json({ error: 'Не найден' });
  const p = await pub(u, req.user.id); p.blocked = !!await G('SELECT 1 x FROM blocks WHERE user_id=? AND blocked_id=?', req.user.id, u.id); p.blocked_me = !!await G('SELECT 1 x FROM blocks WHERE user_id=? AND blocked_id=?', u.id, req.user.id);
  p.avatars = await ctx.isContact(req.user.id, u.id) || !parse(u.priv).avatar || parse(u.priv).avatar === 'all' ? (await avs(u.id)).slice(0, 10) : []; res.json(p); });
app.get('/api/users/by-name/:n', auth, async (req, res) => { const u = await ctx.getUserByName(req.params.n, req.user.id); u ? res.json(u) : res.status(404).json({ error: 'Не найден' }); });
app.get('/api/blocks', auth, async (req, res) => res.json(await ctx.pmap(await A('SELECT blocked_id id FROM blocks WHERE user_id=?', req.user.id), r => getUser(r.id, req.user.id))));
app.post('/api/blocks/:id', auth, async (req, res) => { const id = +req.params.id; if (id === req.user.id) return res.status(400).json({ error: 'Нельзя заблокировать себя' }); await R('INSERT INTO blocks VALUES(?,?) ON CONFLICT DO NOTHING', req.user.id, id); res.json({ ok: 1 }); });
app.delete('/api/blocks/:id', auth, async (req, res) => { await R('DELETE FROM blocks WHERE user_id=? AND blocked_id=?', req.user.id, req.params.id); res.json({ ok: 1 }); });
app.post('/api/report', auth, async (req, res) => { const b = req.body || {}; if (!['user', 'message', 'space', 'post'].includes(b.kind)) return res.sendStatus(400);
  await R('INSERT INTO reports(user_id,kind,ref,reason,created) VALUES(?,?,?,?,?)', req.user.id, b.kind, String(b.ref || '').slice(0, 60), String(b.reason || '').slice(0, 500), Date.now()); res.json({ ok: 1 }); });

// Системный бот «Clipwen» — приветствие и объявления администратора
await R("INSERT INTO users(username,name,pass,created,is_bot,bot_about) VALUES('clipwenbot','Clipwen',?,?,1,'Официальные уведомления Clipwen') ON CONFLICT DO NOTHING", bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 4), Date.now());
ctx.sysId = (await G("SELECT id FROM users WHERE lower(username)='clipwenbot'")).id;
ctx.welcome = id => ctx.sendMessage && ctx.sendMessage(ctx.sysId, id, 'Добро пожаловать в Clipwen! 👋\nЗдесь есть чаты, группы, каналы, истории, звонки, Stars и Premium. Откройте меню ☰ — всё под рукой.');
};
