// CLIPWEN — ядро. Всё остальное лежит в modules/<имя>/index.js и подключается автоматически.
const express = require('express'), http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { Server } = require('socket.io'), { Pool, types } = require('pg'), { AsyncLocalStorage } = require('async_hooks'), jwt = require('jsonwebtoken'), multer = require('multer');
try { require('dotenv').config(); } catch {}

const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const UPLOADS = path.join(DATA, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });
// Секрет JWT: из окружения или генерируется один раз и хранится в data/secret.key
const secretFile = path.join(DATA, 'secret.key');
if (!process.env.JWT_SECRET && !fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(48).toString('hex'), { mode: 0o600 });
const SECRET = process.env.JWT_SECRET || fs.readFileSync(secretFile, 'utf8').trim();

// ---- PostgreSQL ----
// Подключение: DATABASE_URL (postgres://user:pass@host:5432/dbname) либо стандартные PG* переменные (PGHOST, PGUSER, PGPASSWORD, PGDATABASE…). SSL: PGSSLMODE=require
types.setTypeParser(20, Number); types.setTypeParser(1700, Number);   // BIGINT / NUMERIC → число JS (id, метки времени в мс, COUNT, SUM)
const pool = new Pool({ connectionString: process.env.DATABASE_URL || undefined, max: +process.env.PG_POOL_MAX || 10 });
pool.on('error', e => console.error('PostgreSQL (idle client):', e.message));
const als = new AsyncLocalStorage();   // внутри db.tx() все запросы идут через одно соединение этой транзакции
// В SQL остаются плейсхолдеры «?» (по порядку) и «@имя» (объект параметров) — превращаем их в $1, $2… (строки в '…' пропускаем)
function prep(sql, args) {
  const named = args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]), vals = named ? [] : args, idx = {}; let out = '', q = false, n = 0;
  for (let i = 0; i < sql.length; i++) { const c = sql[i];
    if (c === "'") q = !q;
    if (!q && c === '?') { out += '$' + ++n; continue; }
    if (!q && named && c === '@') { const m = /^\w+/.exec(sql.slice(i + 1)); if (m) { if (!(m[0] in idx)) { vals.push(args[0][m[0]]); idx[m[0]] = vals.length; } out += '$' + idx[m[0]]; i += m[0].length; continue; } }
    out += c; }
  return [out, vals];
}
const run = (sql, a) => { const [t, v] = prep(sql, a); return (als.getStore() || pool).query(t, v); };
const G = async (q, ...a) => (await run(q, a)).rows[0],                         // одна строка (или undefined)
  A = async (q, ...a) => (await run(q, a)).rows,                                // все строки
  R = async (q, ...a) => ({ changes: (await run(q, a)).rowCount }),             // INSERT/UPDATE/DELETE → { changes }
  I = async (q, ...a) => (await run(q + ' RETURNING id', a)).rows[0].id;        // INSERT → id новой строки
const db = { pool, exec: sql => (als.getStore() || pool).query(sql),              // DDL / несколько команд без параметров
  tx: async fn => { if (als.getStore()) return fn();                              // транзакция: db.tx(async () => { await R(...); ... }); при исключении — ROLLBACK
    const c = await pool.connect(); try { await c.query('BEGIN'); const r = await als.run(c, fn); await c.query('COMMIT'); return r; }
    catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); } } };
const addCol = (t, c, d) => db.exec(`ALTER TABLE ${t} ADD COLUMN IF NOT EXISTS ${c} ${d}`);
const pmap = (arr, f) => Promise.all(arr.map(f)), pfilter = async (arr, f) => { const ok = await Promise.all(arr.map(f)); return arr.filter((_, i) => ok[i]); };

// Логины хранятся как есть, а уникальность и поиск — без учёта регистра (индексы по lower(username)).
// Все «INT»-поля — BIGINT: в них лежат id и метки времени в миллисекундах (не влезают в 32 бита).
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users(id BIGSERIAL PRIMARY KEY,username TEXT NOT NULL,name TEXT DEFAULT '',surname TEXT DEFAULT '',pass TEXT NOT NULL,
 avatar TEXT,bio TEXT DEFAULT '',created BIGINT,last_seen BIGINT DEFAULT 0,is_admin INT DEFAULT 0,banned INT DEFAULT 0,ban_reason TEXT,
 totp_secret TEXT,totp_on INT DEFAULT 0,backup_codes TEXT DEFAULT '[]',tv INT DEFAULT 0,priv TEXT DEFAULT '{}',
 is_bot INT DEFAULT 0,bot_token TEXT UNIQUE,bot_owner BIGINT,bot_hook TEXT,bot_about TEXT DEFAULT '');
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_username ON users(lower(username));
CREATE TABLE IF NOT EXISTS blocks(user_id BIGINT,blocked_id BIGINT,PRIMARY KEY(user_id,blocked_id));
CREATE TABLE IF NOT EXISTS avatars(id BIGSERIAL PRIMARY KEY,user_id BIGINT,url TEXT,created BIGINT);
CREATE TABLE IF NOT EXISTS premium(user_id BIGINT PRIMARY KEY,active INT DEFAULT 0,status_emoji TEXT,anim_avatar TEXT,hide_ads INT DEFAULT 1,settings TEXT DEFAULT '{}',via TEXT,since BIGINT);
CREATE TABLE IF NOT EXISTS reports(id BIGSERIAL PRIMARY KEY,user_id BIGINT,kind TEXT,ref TEXT,reason TEXT,created BIGINT,resolved INT DEFAULT 0);
`;

const app = express(), srv = http.createServer(app);
const io = new Server(srv, { maxHttpBufferSize: 1e6 });
app.set('trust proxy', 1); app.disable('x-powered-by');
// Express 4 не ловит ошибки async-обработчиков: оборачиваем, чтобы они попадали в общий обработчик ошибок
for (const m of ['get', 'post', 'put', 'patch', 'delete', 'all']) { const orig = app[m].bind(app);
  app[m] = (p, ...h) => h.length ? orig(p, ...h.flat().map(f => typeof f !== 'function' ? f : (req, res, next) => { try { const r = f(req, res, next); r && r.catch && r.catch(next); } catch (e) { next(e); } })) : orig(p); }
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' }); next(); });
app.use(express.json({ limit: '2mb' }));

// Загрузки: опасные типы (html/svg/js) отдаются только как скачивание и в песочнице → нет XSS из чужих файлов
const INLINE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp4', '.webm', '.mov', '.mp3', '.ogg', '.m4a', '.wav', '.oga', '.opus', '.weba']);
app.use('/uploads', express.static(UPLOADS, { index: false, setHeaders: (res, f) => {
  res.set('Content-Security-Policy', "default-src 'none'; sandbox; media-src 'self'; img-src 'self'");
  if (!INLINE.has(path.extname(f).toLowerCase())) res.set('Content-Disposition', 'attachment'); } }));
const upload = multer({ storage: multer.diskStorage({ destination: UPLOADS,
  filename: (r, f, cb) => cb(null, Date.now() + '-' + crypto.randomBytes(6).toString('hex') + (path.extname(f.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8))) }),
  limits: { fileSize: (+process.env.MAX_UPLOAD_MB || 100) * 1048576 } });

// ---- Авторизация ----
const sign = u => jwt.sign({ id: u.id, tv: u.tv || 0 }, SECRET, { expiresIn: '90d' });
const verify = async tok => { const p = jwt.verify(tok, SECRET); const u = await G('SELECT id,tv,banned,is_admin,is_bot FROM users WHERE id=?', p.id);
  if (!u || u.banned || (u.tv || 0) !== (p.tv || 0)) throw new Error('auth'); return u; };
const auth = async (req, res, next) => { let u; try { u = await verify((req.headers.authorization || '').slice(7)); } catch { return res.status(401).json({ error: 'Требуется вход' }); } req.user = u; next(); };
const adminOnly = (req, res, next) => req.user.is_admin ? next() : res.status(403).json({ error: 'Только для администратора' });

// ---- Присутствие (онлайн / был в сети) ----
const socks = new Map(); // uid -> Set(socket.id)
const isOnline = id => (socks.get(+id) || { size: 0 }).size > 0;
const parse = (s, d = {}) => { try { return JSON.parse(s) || d; } catch { return d; } };
const blocked = async (a, b) => !!await G('SELECT 1 x FROM blocks WHERE (user_id=? AND blocked_id=?) OR (user_id=? AND blocked_id=?)', a, b, b, a);
const isContact = async (a, b) => +a === +b || !!await G('SELECT 1 x FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) LIMIT 1', a, b, b, a);
async function pub(u, viewer) {   // публичный профиль с учётом приватности
  if (!u) return null; const pv = parse(u.priv), me = viewer && +viewer === u.id;
  const p = await G('SELECT active,status_emoji,anim_avatar FROM premium WHERE user_id=?', u.id) || {};
  const av = pv.avatar || 'all', showAv = me || av === 'all' || (av === 'contacts' && viewer && await isContact(u.id, viewer));
  const ls = pv.last_seen || 'all', showLs = me || u.is_bot || ls === 'all' || (ls === 'contacts' && viewer && await isContact(u.id, viewer));
  return { id: u.id, username: u.username, name: u.name, surname: u.surname, bio: u.bio, is_bot: !!u.is_bot, is_admin: !!u.is_admin,
    avatar: showAv ? (p.active && p.anim_avatar) || u.avatar : null, premium: !!p.active, status: p.active ? p.status_emoji : null,
    online: showLs ? isOnline(u.id) : false, last_seen: showLs ? u.last_seen : null, hidden_seen: !showLs };
}
const getUser = async (id, viewer) => pub(await G('SELECT * FROM users WHERE id=?', id), viewer);
const getUserByName = async (n, viewer) => pub(await G('SELECT * FROM users WHERE lower(username)=?', String(n || '').replace(/^@/, '').toLowerCase()), viewer);

const hooks = [];
const ctx = { app, io, db, G, A, R, I, addCol, pmap, pfilter, auth, adminOnly, upload, UPLOADS, DATA, SECRET, sign, verify, pub, getUser, getUserByName, parse, isOnline, blocked, isContact,
  onSocket: f => hooks.push(f), config: { storyMinMembers: +process.env.STORY_MIN_MEMBERS || 5, turn: process.env.TURN_URL ? { urls: process.env.TURN_URL, username: process.env.TURN_USER, credential: process.env.TURN_PASS } : null },
  // безопасная проверка пути к файлу, который клиент хочет «переслать»
  safeFile: f => typeof f === 'string' && (/^\/uploads\/[\w.\-]+$/.test(f) || /^https:\/\/[^\s"'<>]{4,500}$/.test(f)) ? f : null,
  emitUser: (id, ev, d) => io.to('u' + id).emit(ev, d) };
// простой ограничитель частоты (по ключу)
const hits = new Map();
ctx.limit = (key, n, ms) => { const t = Date.now(), a = (hits.get(key) || []).filter(x => t - x < ms); a.push(t); hits.set(key, a); return a.length > n; };
setInterval(() => { const t = Date.now(); for (const [k, a] of hits) if (!a.some(x => t - x < 3600e3)) hits.delete(k); }, 600e3).unref();

io.use((s, next) => { verify(s.handshake.auth.token).then(u => { s.user = u; next(); }, () => next(new Error('auth'))); });
const logErr = ev => e => console.error('socket ' + ev + ':', e && e.message);
io.on('connection', s => {
  const id = s.user.id; s.join('u' + id);
  const on = s.on.bind(s); s.on = (ev, f) => on(ev, (...a) => { try { const r = f(...a); r && r.catch && r.catch(logErr(ev)); } catch (e) { logErr(ev)(e); } });   // async-обработчики событий не должны ронять процесс
  if (!socks.has(id)) socks.set(id, new Set()); socks.get(id).add(s.id);
  if (socks.get(id).size === 1) { io.to('p' + id).emit('presence', { id, online: true }); }
  s.on('presence:watch', async (ids, ack) => { if (!Array.isArray(ids)) return; const out = {};
    await pmap(ids.slice(0, 300), async x => { x = +x; if (!x) return; s.join('p' + x); const u = await getUser(x, id); if (u) out[x] = { online: u.online, last_seen: u.last_seen, hidden: u.hidden_seen }; });
    typeof ack === 'function' && ack(out); });
  s.on('typing', async ({ to, space, on }) => { const ev = { from: id, space: space || null, on: on !== false };
    if (space) s.to('s' + space).emit('typing', ev); else if (to && !await blocked(id, +to)) io.to('u' + to).emit('typing', ev); });
  hooks.forEach(h => { try { Promise.resolve(h(s)).catch(logErr('hook')); } catch (e) { logErr('hook')(e); } });   // хуки модулей регистрируют s.on синхронно, остальное (запросы к БД) — в фоне
  s.on('disconnect', async () => { const set = socks.get(id); set && set.delete(s.id);
    if (!set || !set.size) { socks.delete(id); const t = Date.now(); await R('UPDATE users SET last_seen=? WHERE id=?', t, id);
      const u = await getUser(id); io.to('p' + id).emit('presence', { id, online: false, last_seen: u && u.hidden_seen ? null : t }); } });
});
ctx.disconnectUser = id => io.in('u' + id).disconnectSockets(true);

// ---- Подключение модулей (порядок важен: ядро-зависимости идут первыми) ----
// Каждый модуль может быть async (создаёт свои таблицы). Пока идёт инициализация, держим advisory-lock — несколько процессов не создают схему одновременно.
const ORDER = ['auth', 'notify', 'messages', 'spaces', 'calls', 'premium', 'stars', 'stories', 'search', 'org', 'bots', 'admin'];
const ready = (async () => {
  const lock = await pool.connect();
  try {
    await lock.query('SELECT pg_advisory_lock(7276263)');
    await db.exec(SCHEMA);
    const dirs = fs.readdirSync(__dirname).filter(f => /^mod-[\w-]+\.js$/.test(f)).map(f => f.slice(4, -3));
    for (const m of [...ORDER.filter(m => dirs.includes(m)), ...dirs.filter(m => !ORDER.includes(m)).sort()]) { await require('./mod-' + m + '.js')(ctx); console.log('✔ модуль', m); }
  } finally { await lock.query('SELECT pg_advisory_unlock(7276263)').catch(() => {}); lock.release(); }

  app.get('/api/config', (req, res) => res.json({ ice: [{ urls: 'stun:stun.l.google.com:19302' }, ...(ctx.config.turn ? [ctx.config.turn] : [])], storyMinMembers: ctx.config.storyMinMembers }));
  app.get('/healthz', async (req, res) => { try { await G('SELECT 1 x'); res.json({ ok: true }); } catch { res.status(503).json({ ok: false }); } });
  app.get('/docs', (req, res) => res.type('text/plain; charset=utf-8').send(fs.readFileSync(path.join(__dirname, 'API.md'), 'utf8')));
  // Клиентские файлы лежат рядом с server.js и называются web-*. Отдаём ТОЛЬКО их (серверный код наружу не виден).
  const sendWeb = f => (req, res) => res.sendFile(path.join(__dirname, f));
  app.get('/', sendWeb('web-index.html')); app.get('/index.html', sendWeb('web-index.html')); app.get('/sw.js', (req, res) => { res.set('Service-Worker-Allowed', '/'); res.sendFile(path.join(__dirname, 'web-sw.js')); });
  app.get('/manifest.webmanifest', sendWeb('web-manifest.webmanifest')); app.get('/icon.svg', sendWeb('web-icon.svg'));
  app.get(/^\/(web-[\w-]+\.(?:js|css))$/, (req, res) => res.sendFile(path.join(__dirname, req.params[0])));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Не найдено' }));
  app.use((err, req, res, next) => { if (err) console.error(err.message);
    // некорректный id/число в запросе (PostgreSQL: 22P02 invalid_text_representation, 22003 numeric_value_out_of_range) — это ошибка клиента, а не сервера
    if (err && (err.code === '22P02' || err.code === '22003')) return res.status(400).json({ error: 'Некорректный запрос' });
    res.status(err.status || 500).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Файл слишком большой' : 'Ошибка сервера' }); });
})();

const port = process.env.PORT || 3000;
if (require.main === module) ready.then(() => srv.listen(port, '0.0.0.0', () => console.log('Clipwen запущен: http://localhost:' + port)), e => { console.error('Не удалось запустить:', e); process.exit(1); });
module.exports = { srv, ctx, ready, pool };
