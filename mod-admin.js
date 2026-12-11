// Панель администратора: статистика, пользователи (бан/права/Premium/Stars/2FA), группы и каналы, жалобы, промокоды, рассылка
module.exports = async ctx => {
const { app, G, A, R, auth, adminOnly, pub, getUser } = ctx, ad = [auth, adminOnly];
const n = async (t, w = '1=1') => (await G(`SELECT COUNT(*) n FROM ${t} WHERE ${w}`)).n, day = 864e5;
app.get('/api/admin/stats', ...ad, async (req, res) => { const t = Date.now();
  const [users, bots, bu, new_24h, banned, messages, posts, groups, channels, stories_active, premium, stars, infinite, reports_open] = await Promise.all([n('users', 'is_bot=0'), n('users', 'is_bot=1'), A('SELECT id FROM users WHERE is_bot=0'), n('users', `is_bot=0 AND created>${t - day}`), n('users', 'banned=1'),
    n('messages'), n('sp_post'), n('sp', "kind='group'"), n('sp', "kind='channel'"), n('stories', `expires>${t}`), n('premium', 'active=1'), G('SELECT COALESCE(SUM(balance),0) s FROM wallet'), n('wallet', 'infinite=1'), n('reports', 'resolved=0')]);
  res.json({ users, bots, online: bu.filter(u => ctx.isOnline(u.id)).length, new_24h, banned, messages, posts, groups, channels, stories_active, premium, stars_total: stars.s,
    infinite, reports_open, uploads_mb: Math.round(require('fs').readdirSync(ctx.UPLOADS).reduce((s, f) => { try { return s + require('fs').statSync(require('path').join(ctx.UPLOADS, f)).size; } catch { return s; } }, 0) / 1048576) }); });
app.get('/api/admin/users', ...ad, async (req, res) => { const q = '%' + String(req.query.q || '').replace(/[%_\\]/g, '\\$&') + '%', page = Math.max(0, +req.query.page || 0);
  res.json(await ctx.pmap(await A(`SELECT * FROM users WHERE (username ILIKE ? ESCAPE '\\' OR name ILIKE ? ESCAPE '\\') ORDER BY id DESC LIMIT 30 OFFSET ?`, q, q, page * 30), async u => ({ ...await pub(u, u.id), id: u.id, banned: !!u.banned, ban_reason: u.ban_reason, is_admin: !!u.is_admin, totp_on: !!u.totp_on, created: u.created, last_seen: u.last_seen, online: ctx.isOnline(u.id),
    stars: (await G('SELECT balance,infinite FROM wallet WHERE user_id=?', u.id) || { balance: 0, infinite: 0 }), messages: (await G('SELECT COUNT(*) n FROM messages WHERE from_id=?', u.id)).n }))); });
app.post('/api/admin/users/:id', ...ad, async (req, res) => { const id = +req.params.id, u = await G('SELECT * FROM users WHERE id=?', id), b = req.body || {}; if (!u) return res.sendStatus(404);
  if (id === req.user.id && (b.ban || b.delete || b.is_admin === false)) return res.status(400).json({ error: 'Нельзя применить к себе' });
  if ('ban' in b) { await R('UPDATE users SET banned=?,ban_reason=?,tv=tv+1 WHERE id=?', +!!b.ban, b.ban ? String(b.reason || '').slice(0, 200) : null, id); b.ban && ctx.disconnectUser(id); }
  if ('is_admin' in b) await R('UPDATE users SET is_admin=? WHERE id=?', +!!b.is_admin, id);
  if (b.premium === true) await ctx.grantPremium(id, 'admin'); if (b.premium === false) await R('UPDATE premium SET active=0 WHERE user_id=?', id);
  if (b.stars) await ctx.stars.add(id, Math.max(-1e6, Math.min(1e6, Math.trunc(+b.stars))), 'Админ: корректировка');
  if ('infinite' in b) await R('INSERT INTO wallet(user_id,infinite) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET infinite=excluded.infinite', id, +!!b.infinite);
  if (b.reset_2fa) await R("UPDATE users SET totp_on=0,totp_secret=NULL,backup_codes='[]' WHERE id=?", id);
  if (b.delete) { for (const s of await A('SELECT id FROM sp WHERE owner_id=?', id)) await ctx.deleteSpace(s.id); await R('DELETE FROM users WHERE id=?', id); ctx.disconnectUser(id); }
  res.json({ ok: 1 }); });
app.get('/api/admin/spaces', ...ad, async (req, res) => res.json(await ctx.pmap(await A('SELECT * FROM sp ORDER BY id DESC LIMIT 100'), async s => ({ ...await ctx.spaceInfo(s, 0), owner: await getUser(s.owner_id) }))));
app.delete('/api/admin/spaces/:id', ...ad, async (req, res) => { await ctx.deleteSpace(+req.params.id); res.json({ ok: 1 }); });
app.get('/api/admin/reports', ...ad, async (req, res) => res.json(await ctx.pmap(await A('SELECT * FROM reports ORDER BY resolved,id DESC LIMIT 100'), async r => ({ ...r, user: await getUser(r.user_id) }))));
app.post('/api/admin/reports/:id', ...ad, async (req, res) => { await R('UPDATE reports SET resolved=1 WHERE id=?', req.params.id); res.json({ ok: 1 }); });
app.get('/api/admin/promos', ...ad, async (req, res) => res.json(await A('SELECT * FROM promos ORDER BY code')));
app.post('/api/admin/promos', ...ad, async (req, res) => { const b = req.body || {}, c = String(b.code || '').trim().toLowerCase(); if (!/^[a-z0-9_-]{3,32}$/.test(c)) return res.status(400).json({ error: 'Код: 3–32 символа a-z, 0-9, _ -' });
  await R('INSERT INTO promos(code,stars,infinite,premium,max_uses,active) VALUES(?,?,?,?,?,1) ON CONFLICT(code) DO UPDATE SET stars=excluded.stars,infinite=excluded.infinite,premium=excluded.premium,max_uses=excluded.max_uses,active=excluded.active',
    c, Math.max(0, +b.stars || 0), +!!b.infinite, +!!b.premium, Math.max(0, +b.max_uses || 0)); res.json({ ok: 1 }); });
app.post('/api/admin/promos/:code/toggle', ...ad, async (req, res) => { await R('UPDATE promos SET active=1-active WHERE code=?', req.params.code); res.json({ ok: 1 }); });
app.delete('/api/admin/promos/:code', ...ad, async (req, res) => { await R('DELETE FROM promos WHERE code=?', req.params.code); res.json({ ok: 1 }); });
app.post('/api/admin/broadcast', ...ad, async (req, res) => { const t = String(req.body.text || '').trim().slice(0, 2000); if (!t) return res.sendStatus(400);
  const ids = (await A('SELECT id FROM users WHERE is_bot=0 AND banned=0')).map(u => u.id); for (const u of ids) await ctx.sendMessage(ctx.sysId, u, '📢 ' + t); res.json({ sent: ids.length }); });
};
