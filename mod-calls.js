// Сигналинг WebRTC: личные и групповые (mesh, до 8 человек) аудио/видео-звонки. Доступ к комнате — только по приглашению.
module.exports = async ctx => {
const { io, G, A, getUser, parse, blocked, isContact } = ctx;
const rooms = new Map(); // room -> {allowed:Set(uid), video, owner, members:Map(socketId->uid), space}
const MAX = 8;
ctx.onSocket(s => {
  const me = s.user.id;
  const leave = () => { const r = rooms.get(s.callRoom); if (!r) return; r.members.delete(s.id); s.to('call' + s.callRoom).emit('call:left', { id: s.id, user: me }); s.leave('call' + s.callRoom);
    if (!r.members.size) setTimeout(() => { const q = rooms.get(s.callRoom); if (q && !q.members.size) rooms.delete(s.callRoom); }, 60000); s.callRoom = null; };
  s.on('call:invite', async ({ to, video }, ack) => { to = +to; const peer = await G('SELECT * FROM users WHERE id=? AND banned=0 AND is_bot=0', to); if (!peer || to === me) return ack && ack({ error: 'Пользователь не найден' });
    if (await blocked(me, to)) return ack && ack({ error: 'Звонок невозможен' }); const cp = parse(peer.priv).calls || 'all';
    if (cp === 'nobody' || (cp === 'contacts' && !await isContact(me, to))) return ack && ack({ error: 'Пользователь ограничил входящие звонки' });
    if (!ctx.isOnline(to)) return ack && ack({ error: 'Пользователь не в сети' });
    const room = s.callRoom && rooms.has(s.callRoom) ? s.callRoom : 'c' + me + '-' + Date.now().toString(36); const r = rooms.get(room) || { allowed: new Set([me]), video: !!video, owner: me, members: new Map() };
    r.allowed.add(to); rooms.set(room, r); io.to('u' + to).emit('call:incoming', { room, from: await getUser(me, to), video: !!video, group: r.allowed.size > 2 }); ack && ack({ room }); });
  s.on('call:invite-space', async ({ space, video }, ack) => { const m = await ctx.spMember(+space, me), sp = await G('SELECT * FROM sp WHERE id=?', +space); if (!m || !sp || sp.kind !== 'group') return ack && ack({ error: 'Только для групп' });
    const room = 'g' + sp.id, r = rooms.get(room) || { allowed: new Set(), video: !!video, owner: me, members: new Map(), space: sp.id }; r.space = sp.id;
    const mem = (await A('SELECT user_id FROM sp_mem WHERE space_id=? AND banned=0', sp.id)).map(x => x.user_id); mem.forEach(u => r.allowed.add(u)); rooms.set(room, r);
    await ctx.pmap(mem, async u => u !== me && !await blocked(me, u) && io.to('u' + u).emit('call:incoming', { room, from: await getUser(me, u), video: !!video, group: true, space: { id: sp.id, name: sp.name } })); ack && ack({ room }); });
  s.on('call:join', async ({ room }, ack) => { const r = rooms.get(room); if (!r || !r.allowed.has(me)) return ack && ack({ error: 'Звонок недоступен' }); if (r.members.size >= MAX) return ack && ack({ error: 'В звонке максимум ' + MAX + ' участников' });
    if (s.callRoom && s.callRoom !== room) leave(); s.callRoom = room; s.join('call' + room);
    const prev = [...r.members]; r.members.set(s.id, me);   // место в комнате занимаем сразу, до запросов к БД (иначе лимит MAX можно обойти)
    const peers = await ctx.pmap(prev, async ([sid, uid]) => ({ id: sid, user: await getUser(uid, me) })); s.to('call' + room).emit('call:joined', { id: s.id, user: await getUser(me) }); ack && ack({ peers, video: r.video }); });
  s.on('call:signal', ({ to, data }) => { const t = io.sockets.sockets.get(to); if (t && s.callRoom && t.callRoom === s.callRoom) t.emit('call:signal', { from: s.id, data }); });
  s.on('call:decline', ({ room, to }) => { io.to('u' + to).emit('call:declined', { room, by: me }); });
  s.on('call:leave', leave); s.on('disconnect', leave);
});
};
