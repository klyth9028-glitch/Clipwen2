// Личные сообщения: текст/медиа/голосовые/кружки/стикеры/GIF, ответы, пересылка, правка, удаление, реакции, закреп, доставлено/прочитано
module.exports = async ctx => {
const { app, db, G, A, R, I, auth, upload, io, pub, getUser, parse, blocked, isContact } = ctx;
await db.exec(`CREATE TABLE IF NOT EXISTS messages(id BIGSERIAL PRIMARY KEY,from_id BIGINT,to_id BIGINT,type TEXT DEFAULT 'text',text TEXT DEFAULT '',file TEXT,fname TEXT,reply_to BIGINT,fwd TEXT,
 edited INT DEFAULT 0,pinned INT DEFAULT 0,hide_from INT DEFAULT 0,hide_to INT DEFAULT 0,ts BIGINT,delivered_at BIGINT DEFAULT 0,read_at BIGINT DEFAULT 0,markup TEXT,meta TEXT);
CREATE INDEX IF NOT EXISTS ix_msg_to ON messages(to_id,read_at);CREATE INDEX IF NOT EXISTS ix_msg_pair ON messages(from_id,to_id);
CREATE TABLE IF NOT EXISTS reactions(msg BIGINT,user_id BIGINT,emoji TEXT,PRIMARY KEY(msg,user_id));`);
const TYPES = ['text', 'photo', 'video', 'file', 'voice', 'circle', 'sticker', 'gif', 'gift'];
const VIS = '((from_id=@me AND hide_from=0) OR (to_id=@me AND hide_to=0))';   // «@имя» — именованные параметры (см. prep() в server.js)
const view = async (m, me) => ({ ...m, markup: parse(m.markup, null), meta: parse(m.meta, null), mine: m.from_id == me, hide_from: undefined, hide_to: undefined,
  reactions: await A('SELECT emoji,COUNT(*) n,MAX((user_id=?)::int) me FROM reactions WHERE msg=? GROUP BY emoji', me, m.id) });
const views = (rows, me) => ctx.pmap(rows, m => view(m, me));
ctx.viewDM = view;
const own = (id, me) => G('SELECT * FROM messages WHERE id=? AND (from_id=? OR to_id=?)', id, me, me);
const ping = (m, ev = 'dm:changed') => [m.from_id, m.to_id].forEach(u => io.to('u' + u).emit(ev, { a: m.from_id, b: m.to_id, id: m.id }));
const prem = async id => { const p = await G('SELECT active,settings FROM premium WHERE user_id=?', id); return p && p.active ? parse(p.settings) : null; };

// Создание сообщения (общий путь для людей, ботов, подарков и системы)
ctx.sendMessage = async (from, to, text, o = {}) => {
  const type = TYPES.includes(o.type) ? o.type : 'text', now = Date.now(), online = ctx.isOnline(to) || from === to || !!((await G('SELECT is_bot FROM users WHERE id=?', to)) || {}).is_bot;
  const id = await I('INSERT INTO messages(from_id,to_id,type,text,file,fname,reply_to,fwd,ts,delivered_at,read_at,markup,meta) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    from, to, type, String(text || '').slice(0, 4096), o.file || null, o.fname || null, +o.reply_to || null, o.fwd || null, now, online ? now : 0, from === to ? now : 0,
    o.markup ? JSON.stringify(o.markup) : null, o.meta ? JSON.stringify(o.meta) : null);
  const m = await G('SELECT * FROM messages WHERE id=?', id); ping(m, 'dm:new');
  const f = await getUser(from, to); if (from !== to) {
    ctx.notify && await ctx.notify(to, { title: f ? [f.name, f.surname].filter(Boolean).join(' ') : 'Clipwen', body: ({ photo: '🖼 Фото', video: '🎬 Видео', file: '📎 Файл', voice: '🎤 Голосовое', circle: '⭕ Видеосообщение', sticker: 'Стикер', gif: 'GIF', gift: '🎁 Подарок' })[m.type] || String(text).slice(0, 120), tag: 'u' + from, url: '#u:' + from, chat: 'u:' + from }, { chatKey: 'u:' + from, from });
    if (ctx.botUpdate) try { await ctx.botUpdate(m); } catch (e) { console.error('botUpdate:', e.message); } }   // запись обновления ждём, доставка на webhook идёт в фоне
  return m;
};
ctx.markDelivered = async uid => { const rows = await A('SELECT id,from_id FROM messages WHERE to_id=? AND delivered_at=0', uid); if (!rows.length) return;
  await R('UPDATE messages SET delivered_at=? WHERE to_id=? AND delivered_at=0', Date.now(), uid); [...new Set(rows.map(r => r.from_id))].forEach(f => io.to('u' + f).emit('dm:delivered', { by: uid })); };
ctx.onSocket(s => ctx.markDelivered(s.user.id));

app.get('/api/dm/search', auth, async (req, res) => { const me = req.user.id, q = '%' + String(req.query.q || '').replace(/[%_\\]/g, '\\$&') + '%';
  res.json(await views(await A(`SELECT * FROM messages WHERE ${VIS} AND text ILIKE @q ESCAPE '\\' AND (@peer::bigint=0 OR from_id=@peer OR to_id=@peer) ORDER BY id DESC LIMIT 50`, { me, q, peer: +req.query.peer || 0 }), me)); });
app.get('/api/dm/:peer', auth, async (req, res) => { const me = req.user.id, p = +req.params.peer, before = +req.query.before || 9e15, lim = Math.min(100, +req.query.limit || 60);
  const rows = (await A(`SELECT * FROM messages WHERE ${VIS} AND ((from_id=@me AND to_id=@p) OR (from_id=@p AND to_id=@me)) AND id<@before ORDER BY id DESC LIMIT @lim`, { me, p, before, lim })).reverse();
  res.json({ messages: await views(rows, me), peer: await getUser(p, me), more: rows.length === lim }); });
app.get('/api/dm/:peer/media', auth, async (req, res) => { const me = req.user.id, p = +req.params.peer, k = req.query.kind === 'file' ? ['file'] : req.query.kind === 'link' ? null : ['photo', 'video', 'gif'];
  const rows = await A(`SELECT * FROM messages WHERE ${VIS} AND ((from_id=@me AND to_id=@p) OR (from_id=@p AND to_id=@me)) ORDER BY id DESC LIMIT 400`, { me, p });
  res.json(await views(rows.filter(m => k ? k.includes(m.type) : /https?:\/\//.test(m.text)).slice(0, 100), me)); });
app.post('/api/dm/:peer/read', auth, async (req, res) => { const me = req.user.id, p = +req.params.peer, now = Date.now(), pr = await prem(me);
  if (pr && pr.hide_read_time) { await R('UPDATE messages SET delivered_at=CASE WHEN delivered_at=0 THEN ? ELSE delivered_at END WHERE to_id=? AND from_id=? AND read_at=0', now, me, p); return res.json({ ok: 1, hidden: 1 }); }
  const n = (await R('UPDATE messages SET read_at=?,delivered_at=CASE WHEN delivered_at=0 THEN ? ELSE delivered_at END WHERE to_id=? AND from_id=? AND read_at=0', now, now, me, p)).changes;
  if (n) io.to('u' + p).emit('dm:read', { by: me, at: now }); res.json({ ok: 1 }); });

app.post('/api/dm/:peer', auth, upload.single('file'), async (req, res) => { const me = req.user.id, to = +req.params.peer, b = req.body || {};
  const peer = await G('SELECT * FROM users WHERE id=? AND banned=0', to); if (!peer) return res.status(404).json({ error: 'Пользователь не найден' });
  if (me !== to) { if (await blocked(me, to)) return res.status(403).json({ error: 'Отправка невозможна: пользователь заблокирован' });
    const pv = parse(peer.priv); if (pv.msg === 'contacts' && !peer.is_bot && !await G('SELECT 1 x FROM messages WHERE from_id=? AND to_id=?', to, me)) return res.status(403).json({ error: 'Пользователь принимает сообщения только от контактов' });
    if (ctx.limit('dm' + me, 40, 10000)) return res.status(429).json({ error: 'Слишком часто. Подождите немного' }); }
  const type = TYPES.includes(b.type) && b.type !== 'gift' ? b.type : 'text', file = req.file ? '/uploads/' + req.file.filename : ctx.safeFile(b.file);
  if (!String(b.text || '').trim() && !file) return res.status(400).json({ error: 'Пустое сообщение' });
  if (type === 'sticker' && ctx.PERKS && ctx.PERKS.stickers.includes(String(b.text).trim()) && !await ctx.premiumActive(me)) return res.status(402).json({ error: 'Этот стикер — для Premium (бесплатно)' });
  if (b.reply_to && !await own(b.reply_to, me)) return res.status(400).json({ error: 'Сообщение для ответа не найдено' });
  const m = await ctx.sendMessage(me, to, b.text, { type, file, fname: req.file ? req.file.originalname.slice(0, 120) : b.fname, reply_to: b.reply_to, fwd: String(b.fwd || '').slice(0, 80) || null });
  res.json(await view(m, me)); });
app.patch('/api/dm/msg/:id', auth, async (req, res) => { const m = await own(req.params.id, req.user.id); if (!m || m.from_id != req.user.id) return res.status(403).json({ error: 'Нельзя редактировать' });
  if (!String(req.body.text || '').trim() && !m.file) return res.status(400).json({ error: 'Пустой текст' }); await R('UPDATE messages SET text=?,edited=1 WHERE id=?', String(req.body.text).slice(0, 4096), m.id); ping(m); res.json({ ok: 1 }); });
app.delete('/api/dm/msg/:id', auth, async (req, res) => { const me = req.user.id, m = await own(req.params.id, me); if (!m) return res.status(404).json({ error: 'Не найдено' });
  if (req.query.all === '1' && m.from_id == me) { await R('DELETE FROM reactions WHERE msg=?', m.id); await R('DELETE FROM messages WHERE id=?', m.id); }
  else await R(`UPDATE messages SET ${m.from_id == me ? 'hide_from' : 'hide_to'}=1 WHERE id=?`, m.id); ping(m, 'dm:changed'); res.json({ ok: 1 }); });
app.post('/api/dm/msg/:id/react', auth, async (req, res) => { const m = await own(req.params.id, req.user.id); if (!m) return res.status(404).json({});
  const emoji = String(req.body.emoji || '').slice(0, 8); if (ctx.PERKS && ctx.PERKS.reactions.includes(emoji) && !await prem(req.user.id)) return res.status(402).json({ error: 'Эта реакция — для Premium (он бесплатный)' });
  const ex = await G('SELECT emoji FROM reactions WHERE msg=? AND user_id=?', m.id, req.user.id);
  if (ex && ex.emoji === emoji) await R('DELETE FROM reactions WHERE msg=? AND user_id=?', m.id, req.user.id); else await R('INSERT INTO reactions VALUES(?,?,?) ON CONFLICT(msg,user_id) DO UPDATE SET emoji=excluded.emoji', m.id, req.user.id, emoji); ping(m); res.json({ ok: 1 }); });
app.post('/api/dm/msg/:id/pin', auth, async (req, res) => { const m = await own(req.params.id, req.user.id); if (!m) return res.status(404).json({}); await R('UPDATE messages SET pinned=? WHERE id=?', m.pinned ? 0 : 1, m.id); ping(m); res.json({ pinned: !m.pinned }); });
app.post('/api/dm/msg/:id/button', auth, async (req, res) => { const m = await own(req.params.id, req.user.id); if (!m || m.to_id !== req.user.id) return res.sendStatus(404);
  ctx.botCallback && await ctx.botCallback(m, req.user.id, String(req.body.data || '').slice(0, 64)); res.json({ ok: 1 }); });
};
