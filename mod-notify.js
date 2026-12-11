// Уведомления: событие 'notify' в открытое приложение + Web Push, когда пользователь не в сети
const fs = require('fs'), path = require('path');
module.exports = async ctx => {
const { app, db, G, A, R, auth, parse } = ctx;
await db.exec(`CREATE TABLE IF NOT EXISTS push_subs(endpoint TEXT PRIMARY KEY,user_id BIGINT,sub TEXT)`);
let wp = null, vapid = null;
try { wp = require('web-push'); const f = path.join(ctx.DATA, 'vapid.json');
  vapid = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : (() => { const k = wp.generateVAPIDKeys(); fs.writeFileSync(f, JSON.stringify(k), { mode: 0o600 }); return k; })();
  wp.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', vapid.publicKey, vapid.privateKey); } catch { wp = null; }
app.get('/api/push/key', auth, (req, res) => res.json({ key: vapid ? vapid.publicKey : null }));
app.post('/api/push/subscribe', auth, async (req, res) => { const s = req.body && req.body.sub; if (!s || !s.endpoint) return res.sendStatus(400);
  await R('INSERT INTO push_subs VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,sub=excluded.sub', s.endpoint, req.user.id, JSON.stringify(s)); res.json({ ok: 1 }); });
app.post('/api/push/unsubscribe', auth, async (req, res) => { await R('DELETE FROM push_subs WHERE user_id=?', req.user.id); res.json({ ok: 1 }); });

// ctx.notify(кому, {title, body, url, tag}, {chatKey, from}) — учитывает «без звука», блокировки и тихие уведомления от незнакомых
ctx.notify = async (uid, p, o = {}) => {
  try {
    if (o.chatKey) { const m = await G('SELECT muted FROM chat_meta WHERE user_id=? AND chat_key=?', uid, o.chatKey); if (m && m.muted) return; }
    if (o.from) { if (await ctx.blocked(uid, o.from)) return;
      const pr = await G('SELECT active,settings FROM premium WHERE user_id=?', uid);
      if (pr && pr.active && parse(pr.settings).mute_unknown && !await ctx.isContact(uid, o.from)) return; }
    ctx.emitUser(uid, 'notify', p);
    if (wp && !ctx.isOnline(uid)) (await A('SELECT * FROM push_subs WHERE user_id=?', uid)).forEach(r =>
      wp.sendNotification(JSON.parse(r.sub), JSON.stringify(p), { TTL: 3600 }).catch(e => { if (e.statusCode === 404 || e.statusCode === 410) R('DELETE FROM push_subs WHERE endpoint=?', r.endpoint).catch(() => {}); }));
  } catch (e) { /* уведомления не должны ломать отправку */ }
};
};
