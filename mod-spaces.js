// Группы и каналы: роли и права, опросы/викторины, комментарии, отложенные публикации, медленный режим, антиспам, приглашения, статистика
const crypto = require('crypto');
module.exports = async ctx => {
const { app, db, G, A, R, I, auth, upload, io, pub, getUser, parse, blocked } = ctx;
await db.exec(`
CREATE TABLE IF NOT EXISTS sp(id BIGSERIAL PRIMARY KEY,kind TEXT,name TEXT,about TEXT DEFAULT '',username TEXT,is_public INT DEFAULT 0,owner_id BIGINT,avatar TEXT,invite TEXT UNIQUE,created BIGINT,
 slow INT DEFAULT 0,only_admins INT DEFAULT 0,history_visible INT DEFAULT 1,antispam INT DEFAULT 1,discussion_id BIGINT,comments_on INT DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sp_username ON sp(lower(username));
CREATE TABLE IF NOT EXISTS sp_mem(space_id BIGINT,user_id BIGINT,role TEXT DEFAULT 'member',perms TEXT DEFAULT '{}',can_send INT DEFAULT 1,banned INT DEFAULT 0,joined BIGINT,last_read BIGINT DEFAULT 0,PRIMARY KEY(space_id,user_id));
CREATE INDEX IF NOT EXISTS ix_mem_u ON sp_mem(user_id);
CREATE TABLE IF NOT EXISTS sp_post(id BIGSERIAL PRIMARY KEY,space_id BIGINT,user_id BIGINT,parent BIGINT,reply_to BIGINT,type TEXT DEFAULT 'text',text TEXT DEFAULT '',file TEXT,fname TEXT,fwd TEXT,
 edited INT DEFAULT 0,pinned INT DEFAULT 0,ts BIGINT,publish_at BIGINT DEFAULT 0,announced INT DEFAULT 1);
CREATE INDEX IF NOT EXISTS ix_post_sp ON sp_post(space_id,id);
CREATE TABLE IF NOT EXISTS sp_poll(post_id BIGINT PRIMARY KEY,q TEXT,opts TEXT,quiz INT,correct INT,multi INT,anon INT,expl TEXT,closed INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS sp_vote(post_id BIGINT,user_id BIGINT,opt INT,PRIMARY KEY(post_id,user_id,opt));
CREATE TABLE IF NOT EXISTS sp_react(post_id BIGINT,user_id BIGINT,emoji TEXT,PRIMARY KEY(post_id,user_id));
CREATE TABLE IF NOT EXISTS sp_view(post_id BIGINT,user_id BIGINT,PRIMARY KEY(post_id,user_id));`);
const TYPES = ['text', 'photo', 'video', 'file', 'voice', 'circle', 'sticker', 'gif', 'poll'];
const PERMS = ['post', 'edit', 'delete', 'ban', 'invite', 'pin', 'admins'];
const mem = (sid, uid) => G('SELECT * FROM sp_mem WHERE space_id=? AND user_id=? AND banned=0', sid, uid);
const can = (m, perm) => !!m && (m.role === 'owner' || (m.role === 'admin' && !!parse(m.perms)[perm]));
const isAdm = m => !!m && (m.role === 'owner' || m.role === 'admin');
const cnt = async sid => (await G('SELECT COUNT(*) n FROM sp_mem WHERE space_id=? AND banned=0', sid)).n;
const rnd = () => crypto.randomBytes(9).toString('base64url');
const prem = async id => { const p = await G('SELECT active FROM premium WHERE user_id=?', id); return !!(p && p.active); };
const spInfo = async (s, me) => { const m = await mem(s.id, me); return { id: s.id, key: 's:' + s.id, kind: s.kind, name: s.name, about: s.about, username: s.username, is_public: !!s.is_public, avatar: s.avatar, members: await cnt(s.id), owner_id: s.owner_id,
  slow: s.slow, only_admins: !!s.only_admins, history_visible: !!s.history_visible, antispam: !!s.antispam, discussion_id: s.discussion_id, comments_on: !!s.comments_on,
  role: m ? m.role : null, perms: m ? parse(m.perms) : {}, can_send: m ? !!m.can_send : false, invite: can(m, 'invite') ? s.invite : undefined, paid: ctx.chanPrice ? await ctx.chanPrice(s.id) : null }; };
ctx.spaceInfo = spInfo; ctx.spMember = mem; ctx.spCan = can;
ctx.canPostStoryAs = async (uid, type, id) => { const s = await G('SELECT * FROM sp WHERE id=?', id), m = s && await mem(id, uid); return !!(s && s.kind === type && can(m, 'post') && await cnt(id) >= ctx.config.storyMinMembers); };
const room = (sid, ev, d) => io.to('s' + sid).emit(ev, d);
ctx.onSocket(async s => (await A('SELECT space_id FROM sp_mem WHERE user_id=? AND banned=0', s.user.id)).forEach(r => s.join('s' + r.space_id)));
const joinRoom = (sid, uid) => io.in('u' + uid).socketsJoin('s' + sid), leaveRoom = (sid, uid) => io.in('u' + uid).socketsLeave('s' + sid);

const postView = async (p, me, sp) => { const u = await G('SELECT * FROM users WHERE id=?', p.user_id), pl = p.type === 'poll' ? await pollView(p.id, me) : null;
  const rp = p.reply_to && await G('SELECT id,user_id,type,text FROM sp_post WHERE id=?', p.reply_to);
  return { id: p.id, space: p.space_id, user: await pub(u, me), type: p.type, text: p.text, file: p.file, fname: p.fname, fwd: p.fwd, reply_to: p.reply_to, reply: rp ? { id: rp.id, type: rp.type, text: String(rp.text).slice(0, 80), user: await getUser(rp.user_id, me) } : null,
    edited: !!p.edited, pinned: !!p.pinned, ts: p.ts, publish_at: p.publish_at || 0, mine: p.user_id === me, poll: pl,
    reactions: await A('SELECT emoji,COUNT(*) n,MAX((user_id=?)::int) me FROM sp_react WHERE post_id=? GROUP BY emoji', me, p.id),
    views: sp && sp.kind === 'channel' ? (await G('SELECT COUNT(*) n FROM sp_view WHERE post_id=?', p.id)).n : undefined,
    comments: sp && sp.kind === 'channel' ? (await G('SELECT COUNT(*) n FROM sp_post WHERE parent=?', p.id)).n : undefined }; };
const postViews = (rows, me, sp) => ctx.pmap(rows, p => postView(p, me, sp));
async function pollView(pid, me) { const q = await G('SELECT * FROM sp_poll WHERE post_id=?', pid); if (!q) return null; const opts = parse(q.opts, []), mine = (await A('SELECT opt FROM sp_vote WHERE post_id=? AND user_id=?', pid, me)).map(r => r.opt);
  const counts = await ctx.pmap(opts, async (_, i) => (await G('SELECT COUNT(*) n FROM sp_vote WHERE post_id=? AND opt=?', pid, i)).n), voters = (await G('SELECT COUNT(DISTINCT user_id) n FROM sp_vote WHERE post_id=?', pid)).n, show = mine.length || q.closed;
  return { q: q.q, opts, quiz: !!q.quiz, multi: !!q.multi, anon: !!q.anon, closed: !!q.closed, counts: show ? counts : null, voters, mine, correct: q.quiz && show ? q.correct : null, expl: q.quiz && show ? q.expl : null }; }

// ---- создание / информация ----
app.post('/api/sp', auth, async (req, res) => { const b = req.body || {}, me = req.user.id, kind = b.kind === 'channel' ? 'channel' : 'group', name = String(b.name || '').trim().slice(0, 64);
  if (!name) return res.status(400).json({ error: 'Укажите название' }); let un = null;
  if (b.is_public) { un = String(b.username || '').toLowerCase().replace(/^@/, ''); if (!/^[a-z0-9_]{4,32}$/.test(un)) return res.status(400).json({ error: 'Ссылка: 4–32 символа a-z, 0-9, _' });
    if (await G('SELECT 1 x FROM sp WHERE lower(username)=?', un) || await G('SELECT 1 x FROM users WHERE lower(username)=?', un)) return res.status(409).json({ error: 'Эта ссылка занята' }); }
  let id; try { id = await db.tx(async () => { const id = await I('INSERT INTO sp(kind,name,about,username,is_public,owner_id,invite,created) VALUES(?,?,?,?,?,?,?,?)', kind, name, String(b.about || '').slice(0, 255), un, un ? 1 : 0, me, rnd(), Date.now());
    await R('INSERT INTO sp_mem VALUES(?,?,?,?,1,0,?,0)', id, me, 'owner', '{}', Date.now());
    for (const u of (Array.isArray(b.members) ? b.members : []).slice(0, 200)) { const uid = +u; if (!Number.isSafeInteger(uid) || uid === me) continue;
      if (await G('SELECT 1 x FROM users WHERE id=? AND is_bot=0', uid) && !await blocked(me, uid)) await R('INSERT INTO sp_mem VALUES(?,?,?,?,1,0,?,0) ON CONFLICT DO NOTHING', id, uid, 'member', '{}', Date.now()); }
    return id; }); }
  catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'Эта ссылка занята' }); throw e; }   // гонка: два запроса с одной ссылкой
  joinRoom(id, me); for (const r of await A('SELECT user_id FROM sp_mem WHERE space_id=?', id)) { joinRoom(id, r.user_id); ctx.emitUser(r.user_id, 'chats:changed', {}); } res.json(await spInfo(await G('SELECT * FROM sp WHERE id=?', id), me)); });
app.get('/api/sp/by-name/:u', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE lower(username)=lower(?)', req.params.u); s ? res.json(await spInfo(s, req.user.id)) : res.status(404).json({ error: 'Не найдено' }); });
app.get('/api/sp/:id', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id); if (!s) return res.status(404).json({ error: 'Не найдено' });
  if (!s.is_public && !await mem(s.id, req.user.id)) return res.status(403).json({ error: 'Нет доступа' }); res.json(await spInfo(s, req.user.id)); });
app.patch('/api/sp/:id', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id), m = s && await mem(s.id, req.user.id), b = req.body || {}; if (!s || !isAdm(m)) return res.status(403).json({ error: 'Нет прав' });
  if (b.name !== undefined) await R('UPDATE sp SET name=? WHERE id=?', String(b.name).trim().slice(0, 64) || s.name, s.id);
  if (b.about !== undefined) await R('UPDATE sp SET about=? WHERE id=?', String(b.about).slice(0, 255), s.id);
  if (b.username !== undefined || b.is_public !== undefined) { if (m.role !== 'owner') return res.status(403).json({ error: 'Только владелец' });
    const pubv = b.is_public === undefined ? s.is_public : +!!b.is_public; let un = pubv ? String(b.username === undefined ? s.username || '' : b.username).toLowerCase().replace(/^@/, '') : null;
    if (pubv) { if (!/^[a-z0-9_]{4,32}$/.test(un)) return res.status(400).json({ error: 'Ссылка: 4–32 символа a-z, 0-9, _' }); const t = await G('SELECT id FROM sp WHERE lower(username)=?', un);
      if ((t && t.id !== s.id) || await G('SELECT 1 x FROM users WHERE lower(username)=?', un)) return res.status(409).json({ error: 'Эта ссылка занята' }); }
    try { await R('UPDATE sp SET username=?,is_public=? WHERE id=?', un, pubv, s.id); } catch (e) { if (e.code === '23505') return res.status(409).json({ error: 'Эта ссылка занята' }); throw e; } }
  if (b.slow !== undefined) await R('UPDATE sp SET slow=? WHERE id=?', Math.max(0, Math.min(3600, +b.slow || 0)), s.id);
  for (const k of ['only_admins', 'history_visible', 'antispam', 'comments_on']) if (b[k] !== undefined) await R(`UPDATE sp SET ${k}=? WHERE id=?`, +!!b[k], s.id);
  if (b.discussion_id !== undefined && s.kind === 'channel') { const g = b.discussion_id && await G("SELECT * FROM sp WHERE id=? AND kind='group'", b.discussion_id);
    if (b.discussion_id && !(g && await mem(g.id, req.user.id) && m.role === 'owner')) return res.status(400).json({ error: 'Нужна ваша группа' }); await R('UPDATE sp SET discussion_id=? WHERE id=?', g ? g.id : null, s.id); }
  room(s.id, 'sp:changed', { id: s.id }); res.json(await spInfo(await G('SELECT * FROM sp WHERE id=?', s.id), req.user.id)); });
app.post('/api/sp/:id/avatar', auth, upload.single('file'), async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id); if (!s || !isAdm(await mem(s.id, req.user.id)) || !req.file) return res.sendStatus(403);
  await R('UPDATE sp SET avatar=? WHERE id=?', '/uploads/' + req.file.filename, s.id); room(s.id, 'sp:changed', { id: s.id }); res.json(await spInfo(await G('SELECT * FROM sp WHERE id=?', s.id), req.user.id)); });
app.delete('/api/sp/:id', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id); if (!s || s.owner_id !== req.user.id) return res.status(403).json({ error: 'Только владелец' }); await ctx.deleteSpace(s.id); res.json({ ok: 1 }); });
ctx.deleteSpace = async sid => { const ids = (await A('SELECT user_id FROM sp_mem WHERE space_id=?', sid)).map(r => r.user_id);
  await db.tx(async () => { for (const t of ['sp_poll', 'sp_vote', 'sp_react', 'sp_view']) await R(`DELETE FROM ${t} WHERE post_id IN (SELECT id FROM sp_post WHERE space_id=?)`, sid);
    await R('DELETE FROM sp_post WHERE space_id=?', sid); await R('DELETE FROM sp_mem WHERE space_id=?', sid); await R('UPDATE sp SET discussion_id=NULL WHERE discussion_id=?', sid); await R('DELETE FROM sp WHERE id=?', sid); });
  ids.forEach(u => { leaveRoom(sid, u); ctx.emitUser(u, 'chats:changed', {}); }); };

// ---- участники и приглашения ----
const addMember = async (sid, uid) => { await R('INSERT INTO sp_mem VALUES(?,?,?,?,1,0,?,0) ON CONFLICT DO NOTHING', sid, uid, 'member', '{}', Date.now()); joinRoom(sid, uid); ctx.emitUser(uid, 'chats:changed', {}); room(sid, 'sp:changed', { id: sid }); };
app.post('/api/sp/:id/join', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id); if (!s) return res.status(404).json({}); const ex = await G('SELECT * FROM sp_mem WHERE space_id=? AND user_id=?', s.id, req.user.id);
  if (ex && ex.banned) return res.status(403).json({ error: 'Вы заблокированы в этом чате' }); if (!s.is_public && !ex && req.body.code !== s.invite) return res.status(403).json({ error: 'Нужна пригласительная ссылка' });
  await addMember(s.id, req.user.id); res.json(await spInfo(s, req.user.id)); });
app.post('/api/sp/join-invite', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE invite=?', String(req.body.code || '')); if (!s) return res.status(404).json({ error: 'Ссылка недействительна' });
  const ex = await G('SELECT banned FROM sp_mem WHERE space_id=? AND user_id=?', s.id, req.user.id); if (ex && ex.banned) return res.status(403).json({ error: 'Вы заблокированы в этом чате' }); await addMember(s.id, req.user.id); res.json(await spInfo(s, req.user.id)); });
app.post('/api/sp/:id/invite/reset', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id); if (!s || !can(await mem(s.id, req.user.id), 'invite')) return res.sendStatus(403); const c = rnd(); await R('UPDATE sp SET invite=? WHERE id=?', c, s.id); res.json({ invite: c }); });
app.post('/api/sp/:id/leave', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id), m = s && await mem(s.id, req.user.id); if (!m) return res.sendStatus(404);
  if (m.role === 'owner') { const n = await G("SELECT user_id FROM sp_mem WHERE space_id=? AND user_id!=? AND banned=0 ORDER BY (role='admin') DESC,joined LIMIT 1", s.id, m.user_id);
    if (!n) { await ctx.deleteSpace(s.id); return res.json({ ok: 1 }); } await R("UPDATE sp_mem SET role='owner' WHERE space_id=? AND user_id=?", s.id, n.user_id); await R('UPDATE sp SET owner_id=? WHERE id=?', n.user_id, s.id); }
  await R('DELETE FROM sp_mem WHERE space_id=? AND user_id=?', s.id, m.user_id); leaveRoom(s.id, m.user_id); ctx.emitUser(m.user_id, 'chats:changed', {}); room(s.id, 'sp:changed', { id: s.id }); res.json({ ok: 1 }); });
app.get('/api/sp/:id/members', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id), m = s && await mem(s.id, req.user.id); if (!m) return res.sendStatus(403);
  if (s.kind === 'channel' && !isAdm(m)) return res.json({ count: await cnt(s.id), members: await ctx.pmap(await A("SELECT user_id FROM sp_mem WHERE space_id=? AND role!='member'", s.id), async r => ({ user: await getUser(r.user_id, req.user.id), role: 'admin' })) });
  const q = '%' + String(req.query.q || '').replace(/[%_\\]/g, '\\$&') + '%';
  res.json({ count: await cnt(s.id), members: await ctx.pmap(await A(`SELECT m.* FROM sp_mem m JOIN users u ON u.id=m.user_id WHERE m.space_id=? AND (u.username ILIKE ? ESCAPE '\\' OR u.name ILIKE ? ESCAPE '\\') ORDER BY (m.role='owner') DESC,(m.role='admin') DESC,m.joined LIMIT 200`, s.id, q, q),
    async r => ({ user: await getUser(r.user_id, req.user.id), role: r.banned ? 'banned' : r.role, perms: parse(r.perms), can_send: !!r.can_send })) }); });
app.post('/api/sp/:id/members', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id); if (!s || !can(await mem(s.id, req.user.id), 'invite')) return res.status(403).json({ error: 'Нет прав приглашать' });
  const u = await G('SELECT id FROM users WHERE id=? AND is_bot=0 AND banned=0', req.body.user_id); if (!u) return res.status(404).json({ error: 'Пользователь не найден' }); if (await blocked(req.user.id, u.id)) return res.status(403).json({ error: 'Невозможно добавить' });
  const ex = await G('SELECT banned FROM sp_mem WHERE space_id=? AND user_id=?', s.id, u.id); if (ex && ex.banned) return res.status(403).json({ error: 'Пользователь заблокирован в чате' }); await addMember(s.id, u.id); res.json({ ok: 1 }); });
// роль/права/ограничения/бан/исключение
app.post('/api/sp/:id/members/:uid', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id), me = s && await mem(s.id, req.user.id), t = s && await G('SELECT * FROM sp_mem WHERE space_id=? AND user_id=?', s.id, +req.params.uid), b = req.body || {};
  if (!s || !t) return res.sendStatus(404); if (t.role === 'owner' || t.user_id === req.user.id) return res.status(400).json({ error: 'Нельзя' });
  if ('role' in b || 'perms' in b) { if (!can(me, 'admins')) return res.status(403).json({ error: 'Нет прав назначать админов' }); const perms = {}; PERMS.forEach(k => { if (b.perms && b.perms[k] && (me.role === 'owner' || parse(me.perms)[k])) perms[k] = true; });
    await R('UPDATE sp_mem SET role=?,perms=? WHERE space_id=? AND user_id=?', b.role === 'admin' ? 'admin' : 'member', b.role === 'admin' ? JSON.stringify(perms) : '{}', s.id, t.user_id); }
  if ('can_send' in b || b.ban || b.kick) { if (!can(me, 'ban') || (t.role === 'admin' && me.role !== 'owner')) return res.status(403).json({ error: 'Нет прав' });
    if ('can_send' in b) await R('UPDATE sp_mem SET can_send=? WHERE space_id=? AND user_id=?', +!!b.can_send, s.id, t.user_id);
    if (b.ban || b.kick) { if (b.ban) await R("UPDATE sp_mem SET banned=1,role='member' WHERE space_id=? AND user_id=?", s.id, t.user_id); else await R('DELETE FROM sp_mem WHERE space_id=? AND user_id=?', s.id, t.user_id); leaveRoom(s.id, t.user_id); ctx.emitUser(t.user_id, 'chats:changed', {}); } }
  if (b.unban) { if (!can(me, 'ban')) return res.sendStatus(403); await R('DELETE FROM sp_mem WHERE space_id=? AND user_id=? AND banned=1', s.id, t.user_id); }
  room(s.id, 'sp:changed', { id: s.id }); res.json({ ok: 1 }); });

// ---- сообщения / посты ----
const visible = (m, s) => { const now = Date.now(); return m && isAdm(m) ? '1=1' : `(publish_at=0 OR publish_at<=${now})`; };
app.get('/api/sp/:id/posts', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id), me = req.user.id, m = s && await mem(s.id, me); if (!s) return res.sendStatus(404);
  if (!m && !s.is_public) return res.status(403).json({ error: 'Нет доступа' });
  if (s.kind === 'channel' && ctx.hasChannelAccess && !await ctx.hasChannelAccess(s.id, me) && !isAdm(m)) return res.status(402).json({ error: 'Платный канал', paywall: await ctx.chanPrice(s.id) });
  const before = +req.query.before || 9e15, lim = Math.min(100, +req.query.limit || 50), minTs = m && !s.history_visible && !isAdm(m) ? m.joined : 0;
  const rows = (await A(`SELECT * FROM sp_post WHERE space_id=? AND parent IS NULL AND id<? AND ts>=? AND ${visible(m, s)} ORDER BY id DESC LIMIT ?`, s.id, before, minTs, lim)).reverse();
  if (m && s.kind === 'channel' && rows.length) await R('INSERT INTO sp_view(post_id,user_id) SELECT id,?::bigint FROM sp_post WHERE id=ANY(?::bigint[]) ON CONFLICT DO NOTHING', me, rows.map(p => p.id));
  const pin = (await A(`SELECT * FROM sp_post WHERE space_id=? AND pinned=1 AND parent IS NULL AND ${visible(m, s)} ORDER BY id DESC LIMIT 1`, s.id))[0];
  res.json({ space: await spInfo(s, me), posts: await postViews(rows, me, s), more: rows.length === lim, pinned: pin ? await postView(pin, me, s) : null }); });
app.get('/api/sp/post/:pid/comments', auth, async (req, res) => { const p = await G('SELECT * FROM sp_post WHERE id=?', req.params.pid), s = p && await G('SELECT * FROM sp WHERE id=?', p.space_id); if (!p || !(await mem(s.id, req.user.id) || s.is_public)) return res.sendStatus(403);
  res.json(await postViews(await A('SELECT * FROM sp_post WHERE parent=? ORDER BY id LIMIT 300', p.id), req.user.id, s)); });

app.post('/api/sp/:id/post', auth, upload.single('file'), async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id), me = req.user.id, m = s && await mem(s.id, me), b = req.body || {}; if (!s) return res.sendStatus(404);
  const parent = +b.parent || null; let allowed = false;
  if (parent) { const pp = await G('SELECT * FROM sp_post WHERE id=? AND space_id=?', parent, s.id); const dg = s.discussion_id && await mem(s.discussion_id, me);
    allowed = !!pp && s.kind === 'channel' && s.comments_on && (!!m || !!dg) && !(m && !m.can_send); if (!allowed) return res.status(403).json({ error: 'Комментарии недоступны' }); }
  else if (s.kind === 'channel') allowed = can(m, 'post'); else allowed = !!m && !!m.can_send && (!s.only_admins || isAdm(m));
  if (!allowed) return res.status(403).json({ error: s.kind === 'channel' ? 'Публиковать могут только администраторы' : 'Вам запрещено писать в этот чат' });
  const type = TYPES.includes(b.type) ? b.type : 'text', file = req.file ? '/uploads/' + req.file.filename : ctx.safeFile(b.file); let poll = null;
  if (type === 'poll') { poll = parse(b.poll, null); if (!poll || !String(poll.q || '').trim() || !Array.isArray(poll.opts) || poll.opts.filter(x => String(x).trim()).length < 2) return res.status(400).json({ error: 'Нужен вопрос и минимум 2 варианта' }); poll.opts = poll.opts.map(x => String(x).trim().slice(0, 100)).filter(Boolean).slice(0, 10); }
  else if (!String(b.text || '').trim() && !file) return res.status(400).json({ error: 'Пустое сообщение' });
  const text = String(b.text || '').slice(0, 4096), now = Date.now();
  if (type === 'sticker' && ctx.PERKS && ctx.PERKS.stickers.includes(text.trim()) && !await prem(me)) return res.status(402).json({ error: 'Этот стикер — для Premium (бесплатно)' });
  if (!isAdm(m) && !parent) { // защита от спама и медленный режим
    if (s.slow) { const last = await G('SELECT ts FROM sp_post WHERE space_id=? AND user_id=? ORDER BY id DESC LIMIT 1', s.id, me); if (last && now - last.ts < s.slow * 1000) return res.status(429).json({ error: `Медленный режим: ждите ${Math.ceil((s.slow * 1000 - (now - last.ts)) / 1000)} с` }); }
    if (s.antispam) { if (ctx.limit('sp' + s.id + ':' + me, 8, 10000)) return res.status(429).json({ error: 'Не так быстро — сработала защита от спама' });
      if ((text.match(/https?:\/\//g) || []).length > 2 || (m && now - m.joined < 600e3 && /https?:\/\//.test(text))) return res.status(400).json({ error: 'Ссылки от новых участников ограничены антиспамом' });
      if (text && await G('SELECT 1 x FROM sp_post WHERE space_id=? AND user_id=? AND text=? AND ts>?', s.id, me, text, now - 30000)) return res.status(429).json({ error: 'Повтор сообщения отклонён антиспамом' }); } }
  const at = isAdm(m) && +b.publish_at > now + 5000 ? +b.publish_at : 0;
  if (b.reply_to && !await G('SELECT 1 x FROM sp_post WHERE id=? AND space_id=?', b.reply_to, s.id)) return res.status(400).json({ error: 'Сообщение для ответа не найдено' });
  const id = await db.tx(async () => { const pid = await I('INSERT INTO sp_post(space_id,user_id,parent,reply_to,type,text,file,fname,fwd,ts,publish_at,announced) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', s.id, me, parent, +b.reply_to || null, type, text, file,
      req.file ? req.file.originalname.slice(0, 120) : b.fname || null, String(b.fwd || '').slice(0, 80) || null, now, at, at ? 0 : 1);
    if (poll) await R('INSERT INTO sp_poll VALUES(?,?,?,?,?,?,?,?,0)', pid, String(poll.q).slice(0, 255), JSON.stringify(poll.opts), +!!poll.quiz, Math.max(0, +poll.correct || 0), +(!!poll.multi && !poll.quiz), +!!poll.anon, String(poll.expl || '').slice(0, 200)); return pid; });
  const p = await G('SELECT * FROM sp_post WHERE id=?', id); if (!at) await announce(p, s); res.json(await postView(p, me, s)); });
async function announce(p, s) { if (p.parent) return room(s.id, 'sp:new', { space: s.id, id: p.id, parent: p.parent });
  room(s.id, 'sp:new', { space: s.id, id: p.id, from: p.user_id });
  const u = await getUser(p.user_id), body = { photo: '🖼 Фото', video: '🎬 Видео', file: '📎 Файл', voice: '🎤 Голосовое', circle: '⭕ Видеосообщение', sticker: 'Стикер', gif: 'GIF', poll: '📊 ' + (p.text || 'Опрос') }[p.type] || p.text.slice(0, 120);
  // рассылка уведомлений идёт в фоне — ответ автору не ждёт до 500 получателей
  A('SELECT user_id FROM sp_mem WHERE space_id=? AND banned=0 AND user_id!=? LIMIT 500', s.id, p.user_id).then(rs => ctx.pmap(rs, r => ctx.notify && ctx.notify(r.user_id, { title: s.name, body: (s.kind === 'group' && u ? u.name + ': ' : '') + body, tag: 's' + s.id, url: '#s:' + s.id, chat: 's:' + s.id }, { chatKey: 's:' + s.id }))).catch(e => console.error('announce:', e.message));
  if (s.kind === 'channel' && s.discussion_id) { await R("INSERT INTO sp_post(space_id,user_id,type,text,file,fwd,ts) VALUES(?,?,?,?,?,?,?)", s.discussion_id, p.user_id, p.type === 'poll' ? 'text' : p.type, p.text, p.file, s.name, Date.now()); room(s.discussion_id, 'sp:new', { space: s.discussion_id }); } }
setInterval(async () => { try { for (const p of await A('SELECT * FROM sp_post WHERE announced=0 AND publish_at>0 AND publish_at<=?', Date.now())) {
  if (!(await R('UPDATE sp_post SET announced=1,ts=? WHERE id=? AND announced=0', p.publish_at, p.id)).changes) continue;   // уже опубликован другим тиком/процессом
  const s = await G('SELECT * FROM sp WHERE id=?', p.space_id); s && await announce(p, s); } } catch (e) { console.error('scheduled posts:', e.message); } }, 10000).unref();

const postOf = async (id, me) => { const p = await G('SELECT * FROM sp_post WHERE id=?', id), s = p && await G('SELECT * FROM sp WHERE id=?', p.space_id); return p ? { p, s, m: await mem(s.id, me) } : null; };
app.patch('/api/sp/post/:id', auth, async (req, res) => { const x = await postOf(req.params.id, req.user.id); if (!x) return res.sendStatus(404);
  if (!(x.p.user_id === req.user.id || can(x.m, 'edit')) || x.p.type === 'poll') return res.status(403).json({ error: 'Нельзя редактировать' }); await R('UPDATE sp_post SET text=?,edited=1 WHERE id=?', String(req.body.text || '').slice(0, 4096), x.p.id);
  if (+req.body.publish_at > Date.now() && !x.p.announced) await R('UPDATE sp_post SET publish_at=? WHERE id=?', +req.body.publish_at, x.p.id); room(x.s.id, 'sp:changed', { id: x.s.id, post: x.p.id }); res.json({ ok: 1 }); });
app.delete('/api/sp/post/:id', auth, async (req, res) => { const x = await postOf(req.params.id, req.user.id); if (!x) return res.sendStatus(404);
  if (!(x.p.user_id === req.user.id || can(x.m, 'delete'))) return res.status(403).json({ error: 'Нет прав' });
  for (const id of [x.p.id, ...(await A('SELECT id FROM sp_post WHERE parent=?', x.p.id)).map(r => r.id)]) { for (const t of ['sp_poll', 'sp_vote', 'sp_react', 'sp_view']) await R(`DELETE FROM ${t} WHERE post_id=?`, id); await R('DELETE FROM sp_post WHERE id=?', id); }
  room(x.s.id, 'sp:changed', { id: x.s.id, deleted: x.p.id }); res.json({ ok: 1 }); });
app.post('/api/sp/post/:id/pin', auth, async (req, res) => { const x = await postOf(req.params.id, req.user.id); if (!x || !(can(x.m, 'pin') || (x.s.kind === 'group' && isAdm(x.m)))) return res.status(403).json({ error: 'Нет прав' });
  await R('UPDATE sp_post SET pinned=? WHERE id=?', x.p.pinned ? 0 : 1, x.p.id); room(x.s.id, 'sp:changed', { id: x.s.id }); res.json({ pinned: !x.p.pinned }); });
app.post('/api/sp/post/:id/react', auth, async (req, res) => { const x = await postOf(req.params.id, req.user.id); if (!x || !(x.m || x.s.is_public)) return res.sendStatus(403); const e = String(req.body.emoji || '').slice(0, 8);
  if (ctx.PERKS && ctx.PERKS.reactions.includes(e) && !await prem(req.user.id)) return res.status(402).json({ error: 'Эта реакция — для Premium (он бесплатный)' });
  const ex = await G('SELECT emoji FROM sp_react WHERE post_id=? AND user_id=?', x.p.id, req.user.id); if (ex && ex.emoji === e) await R('DELETE FROM sp_react WHERE post_id=? AND user_id=?', x.p.id, req.user.id); else await R('INSERT INTO sp_react VALUES(?,?,?) ON CONFLICT(post_id,user_id) DO UPDATE SET emoji=excluded.emoji', x.p.id, req.user.id, e);
  room(x.s.id, 'sp:changed', { id: x.s.id, post: x.p.id }); res.json({ ok: 1 }); });
app.post('/api/sp/post/:id/vote', auth, async (req, res) => { const x = await postOf(req.params.id, req.user.id), q = x && await G('SELECT * FROM sp_poll WHERE post_id=?', req.params.id); if (!x || !q || !(x.m || x.s.is_public)) return res.sendStatus(404);
  if (q.closed) return res.status(400).json({ error: 'Опрос закрыт' }); if (await G('SELECT 1 x FROM sp_vote WHERE post_id=? AND user_id=?', q.post_id, req.user.id)) return res.status(400).json({ error: 'Вы уже голосовали' });
  const n = parse(q.opts, []).length, ch = [...new Set((Array.isArray(req.body.opts) ? req.body.opts : [req.body.opt]).map(Number))].filter(i => Number.isInteger(i) && i >= 0 && i < n);
  if (!ch.length || (!q.multi && ch.length > 1)) return res.status(400).json({ error: 'Выберите вариант' }); for (const i of ch) await R('INSERT INTO sp_vote VALUES(?,?,?) ON CONFLICT DO NOTHING', q.post_id, req.user.id, i); room(x.s.id, 'sp:changed', { id: x.s.id, post: x.p.id }); res.json(await pollView(q.post_id, req.user.id)); });
app.post('/api/sp/post/:id/close', auth, async (req, res) => { const x = await postOf(req.params.id, req.user.id); if (!x || !(x.p.user_id === req.user.id || isAdm(x.m))) return res.sendStatus(403); await R('UPDATE sp_poll SET closed=1 WHERE post_id=?', x.p.id); room(x.s.id, 'sp:changed', { id: x.s.id, post: x.p.id }); res.json({ ok: 1 }); });
app.post('/api/sp/:id/read', auth, async (req, res) => { const last = (await G('SELECT MAX(id) i FROM sp_post WHERE space_id=?', req.params.id)).i || 0; await R('UPDATE sp_mem SET last_read=? WHERE space_id=? AND user_id=?', last, req.params.id, req.user.id); res.json({ ok: 1 }); });
// статистика канала
app.get('/api/sp/:id/stats', auth, async (req, res) => { const s = await G('SELECT * FROM sp WHERE id=?', req.params.id); if (!s || !isAdm(await mem(s.id, req.user.id))) return res.sendStatus(403); const day = 864e5, now = Date.now(), n = async (q, ...a) => (await G(q, ...a)).n;
  const posts = await ctx.pmap(await A('SELECT * FROM sp_post WHERE space_id=? AND parent IS NULL AND announced=1 ORDER BY id DESC LIMIT 10', s.id), async p => ({ id: p.id, text: (p.text || p.type).slice(0, 50), ts: p.ts, views: await n('SELECT COUNT(*) n FROM sp_view WHERE post_id=?', p.id),
    reactions: await n('SELECT COUNT(*) n FROM sp_react WHERE post_id=?', p.id), comments: await n('SELECT COUNT(*) n FROM sp_post WHERE parent=?', p.id) }));
  res.json({ members: await cnt(s.id), new_7d: await n('SELECT COUNT(*) n FROM sp_mem WHERE space_id=? AND joined>?', s.id, now - 7 * day), posts_total: await n('SELECT COUNT(*) n FROM sp_post WHERE space_id=? AND parent IS NULL', s.id), scheduled: await n('SELECT COUNT(*) n FROM sp_post WHERE space_id=? AND announced=0', s.id),
    views_total: await n('SELECT COUNT(*) n FROM sp_view v JOIN sp_post p ON p.id=v.post_id WHERE p.space_id=?', s.id), avg_views: posts.length ? Math.round(posts.reduce((a, p) => a + p.views, 0) / posts.length) : 0, top: posts.slice().sort((a, b) => b.views - a.views).slice(0, 5), recent: posts }); });
ctx.spaceUnread = async (sid, uid) => { const m = await G('SELECT last_read FROM sp_mem WHERE space_id=? AND user_id=?', sid, uid); return (await G(`SELECT COUNT(*) n FROM sp_post WHERE space_id=? AND id>? AND user_id!=? AND parent IS NULL AND (publish_at=0 OR publish_at<=?)`, sid, m ? m.last_read : 0, uid, Date.now())).n; };
ctx.spaceLast = async (sid, uid) => { const p = await G(`SELECT * FROM sp_post WHERE space_id=? AND parent IS NULL AND (publish_at=0 OR publish_at<=?) ORDER BY id DESC LIMIT 1`, sid, Date.now()); return p ? { text: p.type === 'poll' ? '📊 Опрос' : p.text, type: p.type, ts: p.ts, mine: p.user_id === uid, user: await getUser(p.user_id, uid) } : null; };
};
