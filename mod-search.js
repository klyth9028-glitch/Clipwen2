// Глобальный поиск: люди, боты, каналы, группы, сообщения, ссылки, #хештеги
module.exports = async ctx => {
const { app, G, A, auth, pub, getUser } = ctx;
const esc = s => '%' + s.replace(/[%_\\]/g, '\\$&') + '%';
app.get('/api/search', auth, async (req, res) => { const me = req.user.id, raw = String(req.query.q || '').trim().replace(/^@/, ''), t = req.query.type || 'all', o = {}; if (!raw) return res.json(o);
  const want = k => t === 'all' || t === k, L = esc(raw), hashQ = String(req.query.q || '').trim().startsWith('#') || t === 'hashtags', ww = raw.replace(/^#/, '');
  const dmRows = () => A(`SELECT * FROM messages WHERE ((from_id=@me AND hide_from=0) OR (to_id=@me AND hide_to=0)) AND text ILIKE @q ESCAPE '\\' ORDER BY id DESC LIMIT 200`, { me, q: esc(hashQ ? '#' + ww : raw) });
  const spRows = () => { const q = esc(hashQ ? '#' + ww : raw); return A(`SELECT p.*,s.name sname,s.kind skind FROM sp_post p JOIN sp s ON s.id=p.space_id WHERE p.parent IS NULL AND p.text ILIKE ? ESCAPE '\\' AND (publish_at=0 OR publish_at<=?) AND p.space_id IN (SELECT space_id FROM sp_mem WHERE user_id=? AND banned=0) ORDER BY p.id DESC LIMIT 200`, q, Date.now(), me); };
  const msgs = async () => [...await ctx.pmap(await dmRows(), async m => { const peer = m.from_id === me ? m.to_id : m.from_id, u = await getUser(peer, me); return { chat: 'u:' + peer, title: m.from_id === peer && peer === me ? 'Избранное' : u && (u.name || u.username), id: m.id, text: m.text.slice(0, 160), ts: m.ts }; }),
    ...(await spRows()).map(p => ({ chat: 's:' + p.space_id, title: p.sname, id: p.id, text: p.text.slice(0, 160), ts: p.ts }))].sort((a, b) => b.ts - a.ts);
  if (want('users')) o.users = await ctx.pmap(await A(`SELECT * FROM users WHERE banned=0 AND is_bot=0 AND (username ILIKE ? ESCAPE '\\' OR name ILIKE ? ESCAPE '\\' OR surname ILIKE ? ESCAPE '\\') LIMIT 20`, L, L, L), u => pub(u, me));
  if (want('bots')) o.bots = await ctx.pmap(await A(`SELECT * FROM users WHERE is_bot=1 AND banned=0 AND (username ILIKE ? ESCAPE '\\' OR name ILIKE ? ESCAPE '\\') LIMIT 20`, L, L), u => pub(u, me));
  const spq = async kind => ctx.pmap(await A(`SELECT * FROM sp WHERE kind=? AND is_public=1 AND (name ILIKE ? ESCAPE '\\' OR username ILIKE ? ESCAPE '\\') LIMIT 20`, kind, L, L), async s => ({ ...await ctx.spaceInfo(s, me), joined: !!await ctx.spMember(s.id, me) }));
  if (want('channels')) o.channels = await spq('channel'); if (want('groups')) o.groups = await spq('group');
  let allMsgs = null; const getMsgs = async () => allMsgs || (allMsgs = await msgs());   // дорогой запрос — выполняем не более одного раза
  if (want('messages') && !hashQ) o.messages = (await getMsgs()).slice(0, 40);
  if (t === 'links' || t === 'all') o.links = [...new Set((await getMsgs()).flatMap(m => m.text.match(/https?:\/\/[^\s]+/g) || []).filter(l => l.toLowerCase().includes(raw.toLowerCase())))].slice(0, 20);
  if (hashQ) o.hashtags = (await getMsgs()).filter(m => new RegExp('#' + ww.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(m.text)).slice(0, 40);
  res.json(o); });
};
