// Единый список чатов (ЛС + группы + каналы), папки, архив, закрепы, «без звука», настройки оформления
module.exports = async ctx => {
const { app, db, G, A, R, I, auth, getUser, parse } = ctx;
await db.exec(`CREATE TABLE IF NOT EXISTS chat_meta(user_id BIGINT,chat_key TEXT,archived INT DEFAULT 0,pinned INT DEFAULT 0,pin_at BIGINT,folder_id BIGINT,muted INT DEFAULT 0,PRIMARY KEY(user_id,chat_key));
CREATE TABLE IF NOT EXISTS folders(id BIGSERIAL PRIMARY KEY,user_id BIGINT,name TEXT,emoji TEXT);
CREATE TABLE IF NOT EXISTS prefs(user_id BIGINT PRIMARY KEY,json TEXT);`);
const premSet = async id => { const p = await G('SELECT active,settings FROM premium WHERE user_id=?', id); return p && p.active ? parse(p.settings) : {}; };
const lim = async u => (await premSet(u)).pin_limit_20 !== false && await ctx.premiumActive(u) ? 20 : 5;
app.get('/api/chats', auth, async (req, res) => { const me = req.user.id; await ctx.markDelivered(me);
  const meta = new Map((await A('SELECT * FROM chat_meta WHERE user_id=?', me)).map(r => [r.chat_key, r])), ps = await premSet(me);
  const dms = await A(`SELECT peer,MAX(id) last_id,SUM(unread) unread FROM (SELECT CASE WHEN from_id=@me THEN to_id ELSE from_id END peer,id,(to_id=@me AND from_id!=@me AND read_at=0)::int unread FROM messages WHERE (from_id=@me AND hide_from=0) OR (to_id=@me AND hide_to=0)) t GROUP BY peer`, { me });
  if (!dms.some(d => d.peer === me)) dms.push({ peer: me, last_id: 0, unread: 0 });
  const dmItems = await ctx.pmap(dms, async d => { const u = await getUser(d.peer, me); if (!u || ((await G('SELECT banned FROM users WHERE id=?', d.peer)) || {}).banned) return null;
    const m = d.last_id && await G('SELECT * FROM messages WHERE id=?', d.last_id), key = 'u:' + d.peer, mt = meta.get(key) || {};
    let archived = !!mt.archived; if (!meta.has(key) && ps.auto_archive && d.peer !== me && !u.is_bot && !await G('SELECT 1 x FROM messages WHERE from_id=? AND to_id=?', me, d.peer)) archived = true;
    return { key, kind: 'dm', id: d.peer, title: d.peer === me ? 'Избранное' : [u.name, u.surname].filter(Boolean).join(' ') || u.username, self: d.peer === me, user: u, avatar: u.avatar, unread: d.peer === me ? 0 : d.unread || 0,
      last: m ? { text: m.text, type: m.type, ts: m.ts, mine: m.from_id === me, status: m.read_at ? 'read' : m.delivered_at ? 'delivered' : 'sent' } : null, ts: m ? m.ts : 0, pinned: !!mt.pinned, pin_at: mt.pin_at || 0, archived, muted: !!mt.muted, folder_id: mt.folder_id || null }; });
  const spItems = await ctx.pmap(await A('SELECT space_id FROM sp_mem WHERE user_id=? AND banned=0', me), async r => { const s = await G('SELECT * FROM sp WHERE id=?', r.space_id); if (!s) return null; const key = 's:' + s.id, mt = meta.get(key) || {}, l = await ctx.spaceLast(s.id, me);
    return { key, kind: s.kind, id: s.id, title: s.name, avatar: s.avatar, username: s.username, members: (await G('SELECT COUNT(*) n FROM sp_mem WHERE space_id=? AND banned=0', s.id)).n, unread: await ctx.spaceUnread(s.id, me), last: l, ts: l ? l.ts : s.created, pinned: !!mt.pinned, pin_at: mt.pin_at || 0, archived: !!mt.archived, muted: !!mt.muted, folder_id: mt.folder_id || null }; });
  const out = [...dmItems, ...spItems].filter(Boolean);
  out.sort((a, b) => (b.pinned - a.pinned) || (b.pin_at - a.pin_at) || b.ts - a.ts); res.json({ chats: out, folders: await A('SELECT id,name,emoji FROM folders WHERE user_id=?', me), pin_limit: await lim(me) }); });
app.post('/api/org/chat', auth, async (req, res) => { const u = req.user.id, b = req.body || {}, k = String(b.chat_key || '').slice(0, 40); if (!/^[us]:\d+$/.test(k)) return res.sendStatus(400);
  const c = await G('SELECT * FROM chat_meta WHERE user_id=? AND chat_key=?', u, k) || { archived: 0, pinned: 0, folder_id: null, muted: 0, pin_at: 0 };
  const L = await lim(u);
  if (b.pinned && !c.pinned && (await G('SELECT COUNT(*) n FROM chat_meta WHERE user_id=? AND pinned=1', u)).n >= L) return res.status(400).json({ error: 'Лимит закреплённых чатов: ' + L + (L === 5 ? ' (в Premium — 20)' : '') });
  if (b.folder_id && !await G('SELECT 1 x FROM folders WHERE id=? AND user_id=?', b.folder_id, u)) return res.sendStatus(400);
  const n = { archived: 'archived' in b ? +!!b.archived : c.archived, pinned: 'pinned' in b ? +!!b.pinned : c.pinned, muted: 'muted' in b ? +!!b.muted : c.muted, folder_id: 'folder_id' in b ? b.folder_id || null : c.folder_id };
  await R('INSERT INTO chat_meta VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,chat_key) DO UPDATE SET archived=excluded.archived,pinned=excluded.pinned,pin_at=excluded.pin_at,folder_id=excluded.folder_id,muted=excluded.muted', u, k, n.archived, n.pinned, n.pinned ? (c.pinned ? c.pin_at : Date.now()) : 0, n.folder_id, n.muted); res.json(n); });
app.post('/api/org/folders', auth, async (req, res) => { const n = String(req.body.name || '').trim().slice(0, 24); if (!n) return res.sendStatus(400); if ((await G('SELECT COUNT(*) n FROM folders WHERE user_id=?', req.user.id)).n >= 20) return res.status(400).json({ error: 'Максимум 20 папок' });
  res.json({ id: await I('INSERT INTO folders(user_id,name,emoji) VALUES(?,?,?)', req.user.id, n, [...String(req.body.emoji || '📁')].slice(0, 2).join('') || '📁') }); });
app.patch('/api/org/folders/:id', auth, async (req, res) => { await R('UPDATE folders SET name=COALESCE(?,name),emoji=COALESCE(?,emoji) WHERE id=? AND user_id=?', req.body.name ? String(req.body.name).slice(0, 24) : null, req.body.emoji ? [...String(req.body.emoji)].slice(0, 2).join('') : null, req.params.id, req.user.id); res.json({ ok: 1 }); });
app.delete('/api/org/folders/:id', auth, async (req, res) => { await R('UPDATE chat_meta SET folder_id=NULL WHERE user_id=? AND folder_id=?', req.user.id, req.params.id); await R('DELETE FROM folders WHERE id=? AND user_id=?', req.params.id, req.user.id); res.json({ ok: 1 }); });
app.get('/api/prefs', auth, async (req, res) => res.json(parse(((await G('SELECT json j FROM prefs WHERE user_id=?', req.user.id)) || {}).j)));
app.post('/api/prefs', auth, async (req, res) => { const b = req.body || {}, p = { theme: ['auto', 'light', 'dark', 'amoled'].includes(b.theme) ? b.theme : 'auto', accent: /^#[0-9a-f]{6}$/i.test(b.accent) ? b.accent : '#2a8cff', font: Math.min(22, Math.max(13, +b.font || 16)), radius: Math.min(24, Math.max(0, Number.isFinite(+b.radius) && b.radius !== '' && b.radius != null ? +b.radius : 14)),
  chat_bg: /^(#[0-9a-f]{6}|linear-gradient\([#0-9a-z, ()%.]+\))$/i.test(b.chat_bg || '') ? b.chat_bg : '' };
  await R('INSERT INTO prefs VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET json=excluded.json', req.user.id, JSON.stringify(p)); res.json(p); });
};
