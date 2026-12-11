// Clipwen Premium (бесплатно): активация в 1 клик, значок, эмодзи-статус, анимированный аватар, эксклюзивные реакции/стикеры, доп. настройки чатов, розыгрыши
module.exports = async ctx => {
const { app, db, G, A, R, I, auth, upload, getUser, parse } = ctx;
await db.exec(`CREATE TABLE IF NOT EXISTS giveaways(id BIGSERIAL PRIMARY KEY,owner_id BIGINT,title TEXT,days INT,winners INT,ends BIGINT,done INT DEFAULT 0,created BIGINT);
CREATE TABLE IF NOT EXISTS giveaway_entries(gid BIGINT,user_id BIGINT,won INT DEFAULT 0,PRIMARY KEY(gid,user_id));`);
ctx.PERKS = { reactions: ['🔥🔥', '💎', '👑', '🦄', '🪐', '⚡'], stickers: ['🦄', '👑', '💎', '🐲', '🪩', '🧿', '🚀', '🌈'] };
ctx.PERKS.reactions = ['💎', '👑', '🦄', '🪐', '⚡', '🐲'];
const row = id => G('SELECT * FROM premium WHERE user_id=?', id);
const DEFAULTS = { auto_archive: false, hide_read_time: false, mute_unknown: false, pin_limit_20: true, no_ads: true };
const info = async id => { const p = await row(id); return { active: !!(p && p.active), status_emoji: p && p.status_emoji || '', anim_avatar: p && p.anim_avatar || null, settings: { ...DEFAULTS, ...parse(p && p.settings) }, since: p && p.since || null, via: p && p.via || null, perks: ctx.PERKS }; };
ctx.premiumActive = async id => { const p = await row(id); return !!(p && p.active); };
ctx.grantPremium = (id, via) => R('INSERT INTO premium(user_id,active,via,since,settings) VALUES(?,1,?,?,?) ON CONFLICT(user_id) DO UPDATE SET active=1,via=COALESCE(premium.via,excluded.via),since=COALESCE(premium.since,excluded.since)', id, via || 'free', Date.now(), JSON.stringify(DEFAULTS));
const need = async (req, res, next) => await ctx.premiumActive(req.user.id) ? next() : res.status(402).json({ error: 'Сначала включите Premium (бесплатно)' });
app.get('/api/premium/me', auth, async (req, res) => res.json(await info(req.user.id)));
app.post('/api/premium/activate', auth, async (req, res) => { await ctx.grantPremium(req.user.id, 'free'); res.json(await info(req.user.id)); });
app.post('/api/premium/deactivate', auth, async (req, res) => { await R('UPDATE premium SET active=0 WHERE user_id=?', req.user.id); res.json(await info(req.user.id)); });
app.post('/api/premium/status', auth, need, async (req, res) => { await R('UPDATE premium SET status_emoji=? WHERE user_id=?', [...String(req.body.emoji || '')].slice(0, 2).join(''), req.user.id); res.json(await info(req.user.id)); });
app.post('/api/premium/settings', auth, need, async (req, res) => { const cur = { ...DEFAULTS, ...parse((await row(req.user.id)).settings) }; for (const k in DEFAULTS) if (k in (req.body || {})) cur[k] = !!req.body[k];
  await R('UPDATE premium SET settings=? WHERE user_id=?', JSON.stringify(cur), req.user.id); res.json(await info(req.user.id)); });
app.post('/api/premium/anim-avatar', auth, need, upload.single('file'), async (req, res) => { if (!req.file || !/^(image\/gif|image\/webp|video\/(mp4|webm))$/.test(req.file.mimetype)) return res.status(400).json({ error: 'Нужен GIF, WebP или короткое видео (mp4/webm)' });
  await R('UPDATE premium SET anim_avatar=? WHERE user_id=?', '/uploads/' + req.file.filename, req.user.id); res.json(await info(req.user.id)); });
app.delete('/api/premium/anim-avatar', auth, async (req, res) => { await R('UPDATE premium SET anim_avatar=NULL WHERE user_id=?', req.user.id); res.json(await info(req.user.id)); });

// Розыгрыши Premium: создавать могут владельцы промокода admin10 (бесконечные Stars) и администраторы
const canGive = async id => { const w = await G('SELECT infinite FROM wallet WHERE user_id=?', id), u = await G('SELECT is_admin FROM users WHERE id=?', id); return !!(u && u.is_admin) || !!(w && w.infinite); };
const gv = async (g, me) => ({ id: g.id, title: g.title, days: g.days, winners: g.winners, ends: g.ends, done: !!g.done, owner: await getUser(g.owner_id, me), entries: (await G('SELECT COUNT(*) n FROM giveaway_entries WHERE gid=?', g.id)).n, joined: !!await G('SELECT 1 x FROM giveaway_entries WHERE gid=? AND user_id=?', g.id, me),
  winners_list: g.done ? await ctx.pmap(await A('SELECT user_id FROM giveaway_entries WHERE gid=? AND won=1', g.id), r => getUser(r.user_id, me)) : [] });
// done=1 ставим первым и условным UPDATE: таймер и ручное завершение не выдадут призы дважды
const finish = async g => { if (!(await R('UPDATE giveaways SET done=1 WHERE id=? AND done=0', g.id)).changes) return;
  const e = (await A('SELECT user_id FROM giveaway_entries WHERE gid=?', g.id)).map(r => r.user_id).sort(() => Math.random() - .5).slice(0, g.winners);
  for (const u of e) { await R('UPDATE giveaway_entries SET won=1 WHERE gid=? AND user_id=?', g.id, u); await ctx.grantPremium(u, 'giveaway'); ctx.sendMessage && await ctx.sendMessage(ctx.sysId, u, '🎉 Вы выиграли в розыгрыше «' + g.title + '» — Premium активирован!'); } };
setInterval(async () => { try { for (const g of await A('SELECT * FROM giveaways WHERE done=0 AND ends<=?', Date.now())) await finish(g); } catch (e) { console.error('giveaways:', e.message); } }, 15000).unref();
app.get('/api/premium/giveaways', auth, async (req, res) => res.json({ can_create: await canGive(req.user.id), list: await ctx.pmap(await A('SELECT * FROM giveaways ORDER BY id DESC LIMIT 30'), g => gv(g, req.user.id)) }));
app.post('/api/premium/giveaways', auth, async (req, res) => { if (!await canGive(req.user.id)) return res.status(403).json({ error: 'Розыгрыши доступны после ввода промокода admin10' });
  const b = req.body || {}, title = String(b.title || '').trim().slice(0, 80); if (!title) return res.status(400).json({ error: 'Укажите название' });
  const mins = Math.max(1, Math.min(60 * 24 * 30, +b.minutes || 60)), id = await I('INSERT INTO giveaways(owner_id,title,days,winners,ends,created) VALUES(?,?,?,?,?,?)', req.user.id, title, Math.ceil(mins / 1440), Math.max(1, Math.min(50, +b.winners || 1)), Date.now() + mins * 60000, Date.now());
  res.json(await gv(await G('SELECT * FROM giveaways WHERE id=?', id), req.user.id)); });
app.post('/api/premium/giveaways/:id/join', auth, async (req, res) => { const g = await G('SELECT * FROM giveaways WHERE id=?', req.params.id); if (!g || g.done) return res.status(400).json({ error: 'Розыгрыш завершён' }); await R('INSERT INTO giveaway_entries(gid,user_id) VALUES(?,?) ON CONFLICT DO NOTHING', g.id, req.user.id); res.json(await gv(g, req.user.id)); });
app.post('/api/premium/giveaways/:id/finish', auth, async (req, res) => { const g = await G('SELECT * FROM giveaways WHERE id=?', req.params.id); if (!g || g.done || (g.owner_id !== req.user.id && !req.user.is_admin)) return res.sendStatus(403); await finish(g); res.json(await gv(await G('SELECT * FROM giveaways WHERE id=?', g.id), req.user.id)); });
};
