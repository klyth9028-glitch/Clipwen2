// Clipwen Stars: кошелёк, промокоды, подарки (обычные и коллекционные), платные публикации, платные каналы
module.exports = async ctx => {
const { app, db, G, A, R, I, auth, upload, getUser, getUserByName, blocked } = ctx;
await db.exec(`
CREATE TABLE IF NOT EXISTS wallet(user_id BIGINT PRIMARY KEY,balance BIGINT DEFAULT 0,infinite INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS stars_tx(id BIGSERIAL PRIMARY KEY,user_id BIGINT,delta BIGINT,reason TEXT,created_at BIGINT);
CREATE TABLE IF NOT EXISTS promos(code TEXT PRIMARY KEY,stars INT DEFAULT 0,infinite INT DEFAULT 0,premium INT DEFAULT 0,max_uses INT DEFAULT 0,used INT DEFAULT 0,active INT DEFAULT 1);
CREATE TABLE IF NOT EXISTS promo_used(user_id BIGINT,code TEXT,PRIMARY KEY(user_id,code));
CREATE TABLE IF NOT EXISTS gifts_owned(id BIGSERIAL PRIMARY KEY,owner_id BIGINT,from_id BIGINT,gift_key TEXT,serial INT,paid INT,note TEXT,anon INT,converted INT DEFAULT 0,created_at BIGINT);
CREATE TABLE IF NOT EXISTS gift_mint(gift_key TEXT PRIMARY KEY,minted INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS paid_posts(id BIGSERIAL PRIMARY KEY,author_id BIGINT,text TEXT,media_url TEXT,price INT,created_at BIGINT);
CREATE TABLE IF NOT EXISTS paid_unlocks(post_id BIGINT,user_id BIGINT,PRIMARY KEY(post_id,user_id));
CREATE TABLE IF NOT EXISTS chan_prices(channel_id BIGINT PRIMARY KEY,price INT,days INT);
CREATE TABLE IF NOT EXISTS chan_subs(channel_id BIGINT,user_id BIGINT,expires_at BIGINT,PRIMARY KEY(channel_id,user_id));`);
await R("INSERT INTO promos(code,stars) VALUES('clip100',100) ON CONFLICT DO NOTHING"); await R("INSERT INTO promos(code,infinite,premium) VALUES('admin10',1,1) ON CONFLICT DO NOTHING");
const now = () => Date.now(), w = async u => await G('SELECT * FROM wallet WHERE user_id=?', u) || { balance: 0, infinite: 0 };
const E = m => Object.assign(new Error(m), { user: true });   // «ожидаемая» ошибка внутри транзакции → откат и ответ клиенту
const log = (u, d, r) => R('INSERT INTO stars_tx(user_id,delta,reason,created_at) VALUES(?,?,?,?)', u, d, r, now());
const add = async (u, n, r) => { await R('INSERT INTO wallet(user_id,balance) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET balance=wallet.balance+?', u, n, n); await log(u, n, r); };
// списание одним условным UPDATE: два параллельных запроса не потратят одни и те же звёзды (в SQLite это обеспечивал единственный поток)
const spend = async (u, n, r) => { if ((await w(u)).infinite) { await log(u, 0, r + ' (∞)'); return true; }
  if (!(await R('UPDATE wallet SET balance=balance-? WHERE user_id=? AND balance>=?', n, u, n)).changes) return false; await log(u, -n, r); return true; };
// платёж: если платит «бесконечный» аккаунт, продавец звёзд не получает (защита от накрутки)
const pay = async (b, s, n, r) => { const inf = (await w(b)).infinite; if (!await spend(b, n, r)) return false; if (!inf && s) await add(s, n, '+' + r); return true; };
ctx.stars = { balance: async u => (await w(u)).balance, add, spend, pay };
const tx = f => db.tx(f);
app.get('/api/stars/me', auth, async (req, res) => { const x = await w(req.user.id); res.json({ balance: x.balance, infinite: !!x.infinite, tx: await A('SELECT * FROM stars_tx WHERE user_id=? ORDER BY id DESC LIMIT 30', req.user.id) }); });
// единое поле промокодов (Stars и Premium)
const promoH = async (req, res) => { const c = String(req.body.code || '').trim().toLowerCase(), u = req.user.id; if (ctx.limit('promo' + u, 10, 600e3)) return res.status(429).json({ error: 'Слишком много попыток' });
  const p = await G('SELECT * FROM promos WHERE code=? AND active=1', c); if (!p || (p.max_uses && p.used >= p.max_uses)) return res.status(400).json({ error: 'Промокод не найден или закончился' });
  if (await G('SELECT 1 x FROM promo_used WHERE user_id=? AND code=?', u, c)) return res.status(400).json({ error: 'Промокод уже использован' });
  const out = [];
  try { await tx(async () => {
    if (!(await R('INSERT INTO promo_used VALUES(?,?) ON CONFLICT DO NOTHING', u, c)).changes) throw E('Промокод уже использован');
    if (!(await R('UPDATE promos SET used=used+1 WHERE code=? AND (max_uses=0 OR used<max_uses)', c)).changes) throw E('Промокод не найден или закончился');
    if (p.stars) { await add(u, p.stars, 'Промокод ' + c); out.push('+' + p.stars + ' ⭐'); }
    if (p.infinite) { await R('INSERT INTO wallet(user_id,infinite) VALUES(?,1) ON CONFLICT(user_id) DO UPDATE SET infinite=1', u); await log(u, 0, 'Промокод ' + c + ' (∞)'); out.push('∞ звёзд'); }
    if (p.premium) { await ctx.grantPremium(u, 'promo'); out.push('Premium'); } }); }
  catch (e) { if (!e.user) throw e; return res.status(400).json({ error: e.message }); }
  res.json({ msg: 'Активировано: ' + (out.join(', ') || 'готово') }); };
app.post('/api/promo', auth, promoH); app.post('/api/stars/promo', auth, promoH);

// ---- Подарки ----
const GIFTS = [{ key: 'bear', emoji: '🧸', name: 'Мишка', price: 25 }, { key: 'heart', emoji: '💝', name: 'Сердце', price: 15 }, { key: 'cake', emoji: '🎂', name: 'Торт', price: 50 }, { key: 'rocket', emoji: '🚀', name: 'Ракета', price: 100 },
  { key: 'diamond', emoji: '💎', name: 'Алмаз', price: 500, collectible: 1, supply: 100 }, { key: 'crown', emoji: '👑', name: 'Корона', price: 1000, collectible: 1, supply: 50 }, { key: 'unicorn', emoji: '🦄', name: 'Единорог', price: 2000, collectible: 1, supply: 10 }];
const Gf = k => GIFTS.find(g => g.key === k), minted = async k => ((await G('SELECT minted m FROM gift_mint WHERE gift_key=?', k)) || {}).m || 0;
const val = o => o.paid ? Math.floor(Gf(o.gift_key).price * .7) : 0;
app.get('/api/gifts/catalog', auth, async (req, res) => res.json(await ctx.pmap(GIFTS, async g => ({ ...g, left: g.collectible ? g.supply - await minted(g.key) : null }))));
app.post('/api/gifts/send', auth, async (req, res) => { const g = Gf(req.body.key), to = await getUserByName(req.body.username || '') || (req.body.user_id && await getUser(+req.body.user_id)), me = req.user.id;
  if (!g || !to || to.is_bot) return res.status(400).json({ error: 'Подарок или получатель не найден' }); if (to.id === me) return res.status(400).json({ error: 'Себе дарить нельзя' }); if (await blocked(me, to.id)) return res.status(403).json({ error: 'Невозможно отправить' });
  let serial = null; try { await tx(async () => {
    // номер выпуска занимаем атомарно (строка gift_mint блокируется до конца транзакции); если звёзд не хватит — откат вернёт номер
    if (g.collectible) { const r = await G('INSERT INTO gift_mint(gift_key,minted) VALUES(?,1) ON CONFLICT(gift_key) DO UPDATE SET minted=gift_mint.minted+1 WHERE gift_mint.minted<? RETURNING minted', g.key, g.supply); if (!r) throw E('Тираж распродан'); serial = r.minted; }
    const inf = (await w(me)).infinite; if (!await spend(me, g.price, 'Подарок ' + g.name)) throw E('Не хватает звёзд');
    await R('INSERT INTO gifts_owned(owner_id,from_id,gift_key,serial,paid,note,anon,created_at) VALUES(?,?,?,?,?,?,?,?)', to.id, me, g.key, serial, inf ? 0 : 1, String(req.body.note || '').slice(0, 200), req.body.anon ? 1 : 0, now()); }); }
  catch (e) { if (!e.user) throw e; return res.status(e.message.startsWith('Не хватает') ? 402 : 400).json({ error: e.message }); }
  await ctx.sendMessage(me, to.id, `${g.emoji} Подарок: ${g.name}${serial ? ' #' + serial : ''}${req.body.note ? '\n' + String(req.body.note).slice(0, 200) : ''}`, { type: 'gift', meta: { gift: g.key, serial } }); res.json({ ok: 1, serial }); });
app.get('/api/gifts/mine', auth, async (req, res) => res.json(await ctx.pmap(await A('SELECT * FROM gifts_owned WHERE owner_id=? AND converted=0 ORDER BY id DESC', req.user.id), async o => ({ ...o, ...Gf(o.gift_key), id: o.id, from: o.anon ? null : await getUser(o.from_id, req.user.id), value: val(o) }))));
app.post('/api/gifts/:id/convert', auth, async (req, res) => { const o = await G('SELECT * FROM gifts_owned WHERE id=? AND owner_id=? AND converted=0', req.params.id, req.user.id); if (!o) return res.sendStatus(404);
  const v = val(o), done = await tx(async () => { if (!(await R('UPDATE gifts_owned SET converted=1 WHERE id=? AND converted=0', o.id)).changes) return false; if (v) await add(req.user.id, v, 'Обмен подарка'); return true; });
  if (!done) return res.sendStatus(404); res.json({ stars: v }); });

// ---- Платные публикации ----
app.post('/api/paid/posts', auth, upload.single('media'), async (req, res) => { const p = Math.max(1, Math.min(10000, +req.body.price || 0)); if (!req.body.text && !req.file) return res.sendStatus(400);
  await R('INSERT INTO paid_posts(author_id,text,media_url,price,created_at) VALUES(?,?,?,?,?)', req.user.id, String(req.body.text || '').slice(0, 2000), req.file ? '/uploads/' + req.file.filename : null, p, now()); res.json({ ok: 1 }); });
app.get('/api/paid/feed', auth, async (req, res) => res.json(await ctx.pmap(await A('SELECT * FROM paid_posts ORDER BY id DESC LIMIT 50'), async p => { const open = p.author_id === req.user.id || !!await G('SELECT 1 x FROM paid_unlocks WHERE post_id=? AND user_id=?', p.id, req.user.id);
  return { id: p.id, price: p.price, author: await getUser(p.author_id, req.user.id), locked: !open, text: open ? p.text : null, media_url: open ? p.media_url : null, preview: (p.text || '').slice(0, 20) + '…' }; })));
app.post('/api/paid/:id/unlock', auth, async (req, res) => { const p = await G('SELECT * FROM paid_posts WHERE id=?', req.params.id); if (!p) return res.sendStatus(404); if (await G('SELECT 1 x FROM paid_unlocks WHERE post_id=? AND user_id=?', p.id, req.user.id)) return res.json({ ok: 1 });
  try { await tx(async () => { if (!(await R('INSERT INTO paid_unlocks VALUES(?,?) ON CONFLICT DO NOTHING', p.id, req.user.id)).changes) return;   // уже открыто параллельным запросом — второй раз не списываем
    if (!await pay(req.user.id, p.author_id, p.price, 'Платная публикация')) throw E('Не хватает звёзд'); }); } catch (e) { if (!e.user) throw e; return res.status(402).json({ error: 'Не хватает звёзд' }); } res.json({ ok: 1 }); });

// ---- Платные подписки на каналы ----
ctx.chanPrice = async cid => { const p = await G('SELECT price,days FROM chan_prices WHERE channel_id=?', cid); return p && p.price ? p : null; };
ctx.hasChannelAccess = async (cid, u) => { const p = await ctx.chanPrice(cid), s = await G('SELECT owner_id FROM sp WHERE id=?', cid); if (!p || !s || s.owner_id === u) return true; const x = await G('SELECT expires_at e FROM chan_subs WHERE channel_id=? AND user_id=?', cid, u); return !!x && x.e > now(); };
app.get('/api/subs/channels/:id', auth, async (req, res) => { const c = +req.params.id, p = await ctx.chanPrice(c), s = await G('SELECT expires_at e FROM chan_subs WHERE channel_id=? AND user_id=?', c, req.user.id); res.json({ price: p ? p.price : 0, days: p ? p.days : 30, access: await ctx.hasChannelAccess(c, req.user.id), expires: s ? s.e : null }); });
app.post('/api/subs/channels/:id/price', auth, async (req, res) => { const c = +req.params.id, s = await G("SELECT * FROM sp WHERE id=? AND kind='channel'", c); if (!s || s.owner_id !== req.user.id) return res.status(403).json({ error: 'Только владелец канала' });
  await R('INSERT INTO chan_prices VALUES(?,?,?) ON CONFLICT(channel_id) DO UPDATE SET price=excluded.price,days=excluded.days', c, Math.max(0, Math.min(100000, +req.body.price || 0)), Math.max(1, Math.min(365, +req.body.days || 30))); res.json({ ok: 1 }); });
app.post('/api/subs/channels/:id/subscribe', auth, async (req, res) => { const c = +req.params.id, p = await ctx.chanPrice(c), s = await G('SELECT * FROM sp WHERE id=?', c); if (!p || !s) return res.status(400).json({ error: 'Канал бесплатный' });
  let e; try { await tx(async () => { if (!await pay(req.user.id, s.owner_id, p.price, 'Подписка на канал «' + s.name + '»')) throw E('Не хватает звёзд'); const x = await G('SELECT expires_at e FROM chan_subs WHERE channel_id=? AND user_id=?', c, req.user.id);
    e = Math.max(now(), x ? x.e : 0) + p.days * 864e5; await R('INSERT INTO chan_subs VALUES(?,?,?) ON CONFLICT(channel_id,user_id) DO UPDATE SET expires_at=excluded.expires_at', c, req.user.id, e);
    await R('INSERT INTO sp_mem VALUES(?,?,?,?,1,0,?,0) ON CONFLICT DO NOTHING', c, req.user.id, 'member', '{}', now()); }); } catch (err) { if (!err.user) throw err; return res.status(402).json({ error: 'Не хватает звёзд' }); }
  ctx.io.in('u' + req.user.id).socketsJoin('s' + c); ctx.emitUser(req.user.id, 'chats:changed', {}); res.json({ expires: e }); });
};
