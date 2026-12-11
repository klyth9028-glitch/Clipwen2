// Истории: фото/видео/текст, аудитория (все/контакты/близкие/выбранные), скрытие, зрители, реакции, ответы, сохранение, закреп, репост, музыка/текст/стикеры, истории каналов и групп
module.exports = async ctx => {
const { app, db, G, A, R, I, auth, upload, getUser, parse, blocked, isContact } = ctx;
await db.exec(`CREATE TABLE IF NOT EXISTS stories(id BIGSERIAL PRIMARY KEY,owner_id BIGINT,space_id BIGINT,kind TEXT,file TEXT,text TEXT DEFAULT '',bg TEXT,music TEXT,music_title TEXT,stickers TEXT DEFAULT '[]',
 audience TEXT DEFAULT 'all',allow TEXT DEFAULT '[]',created BIGINT,expires BIGINT,pinned INT DEFAULT 0,saved INT DEFAULT 0,repost_of BIGINT);
CREATE INDEX IF NOT EXISTS ix_st_o ON stories(owner_id,expires);
CREATE TABLE IF NOT EXISTS story_views(story_id BIGINT,user_id BIGINT,ts BIGINT,reaction TEXT,PRIMARY KEY(story_id,user_id));
CREATE TABLE IF NOT EXISTS story_hidden(owner_id BIGINT,hidden_id BIGINT,PRIMARY KEY(owner_id,hidden_id));
CREATE TABLE IF NOT EXISTS story_close(owner_id BIGINT,friend_id BIGINT,PRIMARY KEY(owner_id,friend_id));`);
const now = () => Date.now();
const canSee = async (s, v) => { if (s.owner_id === v) return true; if (await blocked(s.owner_id, v) || await G('SELECT 1 x FROM story_hidden WHERE owner_id=? AND hidden_id=?', s.owner_id, v)) return false;
  if (s.space_id) { const sp = await G('SELECT is_public FROM sp WHERE id=?', s.space_id); return !!sp && (!!sp.is_public || !!await ctx.spMember(s.space_id, v)); }
  if (s.audience === 'all') return true; if (s.audience === 'contacts') return isContact(s.owner_id, v);
  if (s.audience === 'close') return !!await G('SELECT 1 x FROM story_close WHERE owner_id=? AND friend_id=?', s.owner_id, v); return parse(s.allow, []).map(Number).includes(v); };
const view = async (s, me) => { const mv = await G('SELECT reaction FROM story_views WHERE story_id=? AND user_id=?', s.id, me), sp = s.space_id && await G('SELECT id,kind,name,avatar FROM sp WHERE id=?', s.space_id);
  return { id: s.id, owner: await getUser(s.owner_id, me), space: sp || null, kind: s.kind, file: s.file, text: s.text, bg: s.bg, music: s.music, music_title: s.music_title, stickers: parse(s.stickers, []), audience: s.audience, created: s.created, expires: s.expires,
    pinned: !!s.pinned, saved: !!s.saved, repost: !!s.repost_of, seen: s.owner_id === me || !!mv, my_reaction: mv && mv.reaction || null, mine: s.owner_id === me, views: s.owner_id === me ? (await G('SELECT COUNT(*) n FROM story_views WHERE story_id=?', s.id)).n : undefined,
    reactions: s.owner_id === me ? (await G("SELECT COUNT(*) n FROM story_views WHERE story_id=? AND reaction IS NOT NULL", s.id)).n : undefined }; };
app.get('/api/stories/feed', auth, async (req, res) => { const me = req.user.id, rows = await ctx.pfilter(await A('SELECT * FROM stories WHERE expires>? ORDER BY id', now()), s => canSee(s, me)), groups = new Map();
  const views = await ctx.pmap(rows, s => view(s, me)); rows.forEach((s, i) => { const k = s.space_id ? 's' + s.space_id : 'u' + s.owner_id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(views[i]); });
  const out = [...groups.values()].map(l => ({ owner: l[0].space ? { id: l[0].space.id, space: true, name: l[0].space.name, avatar: l[0].space.avatar } : l[0].owner, stories: l, unseen: l.some(x => !x.seen), mine: l[0].mine, last: l[l.length - 1].created }));
  out.sort((a, b) => (b.mine - a.mine) || (b.unseen - a.unseen) || b.last - a.last); res.json(out); });
app.post('/api/stories', auth, upload.fields([{ name: 'file', maxCount: 1 }, { name: 'music', maxCount: 1 }]), async (req, res) => { const b = req.body || {}, me = req.user.id, f = req.files && req.files.file && req.files.file[0], mf = req.files && req.files.music && req.files.music[0];
  const kind = f ? (/^video\//.test(f.mimetype) ? 'video' : /^image\//.test(f.mimetype) ? 'photo' : null) : 'text'; if (!kind) return res.status(400).json({ error: 'Нужно фото или видео' });
  if (kind === 'text' && !String(b.text || '').trim()) return res.status(400).json({ error: 'Добавьте фото, видео или текст' });
  let space = null; if (b.as_id) { if (!await ctx.canPostStoryAs(me, b.as_type, +b.as_id)) return res.status(403).json({ error: `Истории от имени чата доступны администраторам при ${ctx.config.storyMinMembers}+ участниках` }); space = +b.as_id; }
  if (ctx.limit('story' + me, 30, 3600e3)) return res.status(429).json({ error: 'Слишком много историй' });
  const aud = ['all', 'contacts', 'close', 'selected'].includes(b.audience) ? b.audience : 'all', hours = [6, 12, 24, 48].includes(+b.hours) ? +b.hours : 24;
  const id = await I('INSERT INTO stories(owner_id,space_id,kind,file,text,bg,music,music_title,stickers,audience,allow,created,expires) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', me, space, kind, f ? '/uploads/' + f.filename : null, String(b.text || '').slice(0, 400),
    /^#[0-9a-f]{6}$/i.test(b.bg) ? b.bg : /^linear-gradient\([#0-9a-z, ()%.]+\)$/i.test(b.bg || '') ? b.bg : null, mf ? '/uploads/' + mf.filename : ctx.safeFile(b.music_url), String(b.music_title || (mf && mf.originalname) || '').slice(0, 80),
    JSON.stringify(parse(b.stickers, []).filter(x => x && typeof x.e === 'string').slice(0, 12).map(x => ({ e: x.e.slice(0, 8), x: Math.min(95, Math.max(5, +x.x || 50)), y: Math.min(95, Math.max(5, +x.y || 50)) }))), aud, JSON.stringify(parse(b.allow, []).map(Number).filter(Boolean).slice(0, 500)), now(), now() + hours * 3600e3);
  res.json(await view(await G('SELECT * FROM stories WHERE id=?', id), me)); });
app.get('/api/stories/user/:id', auth, async (req, res) => { const me = req.user.id, u = +req.params.id;   // активные + закреплённые/сохранённые в профиле
  res.json(await ctx.pmap(await ctx.pfilter(await A('SELECT * FROM stories WHERE owner_id=? AND space_id IS NULL AND (expires>? OR saved=1 OR pinned=1) ORDER BY pinned DESC,id DESC LIMIT 60', u, now()), s => canSee(s, me)), s => view(s, me))); });
const own = (id, me) => G('SELECT * FROM stories WHERE id=?', id), mineS = async (req) => { const s = await own(req.params.id); return s && (s.owner_id === req.user.id || (s.space_id && ctx.spCan(await ctx.spMember(s.space_id, req.user.id), 'post'))) ? s : null; };
app.post('/api/stories/:id/view', auth, async (req, res) => { const s = await own(req.params.id); if (!s || !await canSee(s, req.user.id) || (s.expires < now() && !s.saved && !s.pinned)) return res.sendStatus(404); if (s.owner_id !== req.user.id) await R('INSERT INTO story_views(story_id,user_id,ts) VALUES(?,?,?) ON CONFLICT DO NOTHING', s.id, req.user.id, now()); res.json({ ok: 1 }); });
app.post('/api/stories/:id/react', auth, async (req, res) => { const s = await own(req.params.id); if (!s || !await canSee(s, req.user.id)) return res.sendStatus(404); const e = String(req.body.emoji || '').slice(0, 8) || null;
  if (ctx.PERKS && ctx.PERKS.reactions.includes(e) && !await ctx.premiumActive(req.user.id)) return res.status(402).json({ error: 'Эта реакция — для Premium (бесплатно)' });
  await R('INSERT INTO story_views(story_id,user_id,ts,reaction) VALUES(?,?,?,?) ON CONFLICT(story_id,user_id) DO UPDATE SET reaction=excluded.reaction', s.id, req.user.id, now(), e);
  s.owner_id !== req.user.id && ctx.notify && await ctx.notify(s.owner_id, { title: 'Реакция на историю', body: ((await getUser(req.user.id)).name || '') + ' ' + e, tag: 'story' + s.id }, { from: req.user.id }); res.json({ ok: 1 }); });
app.post('/api/stories/:id/reply', auth, async (req, res) => { const s = await own(req.params.id), t = String(req.body.text || '').trim(); if (!s || !t || !await canSee(s, req.user.id) || s.owner_id === req.user.id) return res.sendStatus(400);
  await ctx.sendMessage(req.user.id, s.owner_id, '💬 Ответ на историю: ' + t.slice(0, 1000), { meta: { story: s.id } }); res.json({ ok: 1 }); });
app.get('/api/stories/:id/viewers', auth, async (req, res) => { const s = await mineS(req); if (!s) return res.sendStatus(403); res.json(await ctx.pmap(await A('SELECT * FROM story_views WHERE story_id=? ORDER BY ts DESC LIMIT 300', s.id), async v => ({ user: await getUser(v.user_id, req.user.id), ts: v.ts, reaction: v.reaction }))); });
app.delete('/api/stories/:id', auth, async (req, res) => { const s = await mineS(req); if (!s) return res.sendStatus(403); await R('DELETE FROM story_views WHERE story_id=?', s.id); await R('DELETE FROM stories WHERE id=?', s.id); res.json({ ok: 1 }); });
app.post('/api/stories/:id/pin', auth, async (req, res) => { const s = await mineS(req); if (!s) return res.sendStatus(403); await R('UPDATE stories SET pinned=?,saved=1 WHERE id=?', s.pinned ? 0 : 1, s.id); res.json({ pinned: !s.pinned }); });
app.post('/api/stories/:id/save', auth, async (req, res) => { const s = await mineS(req); if (!s) return res.sendStatus(403); await R('UPDATE stories SET saved=?,pinned=CASE WHEN ?=0 THEN 0 ELSE pinned END WHERE id=?', s.saved ? 0 : 1, s.saved ? 0 : 1, s.id); res.json({ saved: !s.saved }); });
app.post('/api/stories/:id/repost', auth, async (req, res) => { const s = await own(req.params.id), me = req.user.id; if (!s || s.owner_id === me || s.audience !== 'all' || s.expires < now() || !await canSee(s, me)) return res.status(403).json({ error: 'Эту историю нельзя репостить' });
  const id = await I('INSERT INTO stories(owner_id,kind,file,text,bg,music,music_title,stickers,audience,created,expires,repost_of) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', me, s.kind, s.file, s.text, s.bg, s.music, s.music_title, s.stickers, 'all', now(), now() + 24 * 3600e3, s.id);
  res.json(await view(await G('SELECT * FROM stories WHERE id=?', id), me)); });
app.get('/api/stories/settings', auth, async (req, res) => res.json({ hidden: await ctx.pmap(await A('SELECT hidden_id id FROM story_hidden WHERE owner_id=?', req.user.id), r => getUser(r.id, req.user.id)), close: await ctx.pmap(await A('SELECT friend_id id FROM story_close WHERE owner_id=?', req.user.id), r => getUser(r.id, req.user.id)) }));
app.post('/api/stories/settings', auth, async (req, res) => { const { list, user_id, on } = req.body || {}; const t = list === 'close' ? ['story_close', 'friend_id'] : list === 'hidden' ? ['story_hidden', 'hidden_id'] : null; if (!t || !user_id || +user_id === req.user.id) return res.sendStatus(400);
  on ? await R(`INSERT INTO ${t[0]} VALUES(?,?) ON CONFLICT DO NOTHING`, req.user.id, +user_id) : await R(`DELETE FROM ${t[0]} WHERE owner_id=? AND ${t[1]}=?`, req.user.id, +user_id); res.json({ ok: 1 }); });
setInterval(async () => { try { for (const s of await A('SELECT id FROM stories WHERE expires<? AND saved=0 AND pinned=0', now() - 7 * 864e5)) { await R('DELETE FROM story_views WHERE story_id=?', s.id); await R('DELETE FROM stories WHERE id=?', s.id); } } catch (e) { console.error('stories cleanup:', e.message); } }, 3600e3).unref();
};
