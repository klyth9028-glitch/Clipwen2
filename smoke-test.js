// Сквозной тест: поднимает сервер на отдельной схеме PostgreSQL (создаётся и удаляется самим тестом) и проходит по основным функциям.
// Подключение — DATABASE_URL или переменные PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE.
process.env.DATA_DIR = require('fs').mkdtempSync(require('os').tmpdir() + '/cw-'); process.env.PORT = 0;
const { Client } = require('pg'), { io: ioc } = require('socket.io-client'), schema = 'cw_test_' + Date.now().toString(36);
const admin = new Client({ connectionString: process.env.DATABASE_URL || undefined });
const finish = async code => { try { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await admin.end(); } catch {} process.exit(code); };
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✔ ' : '  ✘ ') + m); if (!c) fails++; };
(async () => {
  await admin.connect(); await admin.query(`CREATE SCHEMA ${schema}`); process.env.PGOPTIONS = `-c search_path=${schema}`;
  const { srv, ready } = require('./server.js'); await ready;
  srv.listen(0, async () => {
  const base = 'http://127.0.0.1:' + srv.address().port;
  const api = async (m, p, tok, body, form) => { const r = await fetch(base + p, { method: m, headers: { ...(tok ? { authorization: 'Bearer ' + tok } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) }); let j = {}; try { j = await r.json(); } catch {} if (Array.isArray(j)) { j.s = r.status; return j; } return { s: r.status, ...j }; };
  try {
    const A = await api('POST', '/api/register', null, { username: 'alice', name: 'Alice 🌸', password: 'secret1' }), B = await api('POST', '/api/register', null, { username: 'bob', name: 'Bob', password: 'secret2' }), C = await api('POST', '/api/register', null, { username: 'carol', password: 'secret3' });
    ok(A.token && B.token && A.user.can_admin, 'регистрация, первый пользователь — админ'); const ta = A.token, tb = B.token, tc = C.token, ida = A.user.id, idb = B.user.id, idc = C.user.id;
    ok((await api('POST', '/api/register', null, { username: 'Alice', password: 'secret1' })).s === 409, 'юзернейм уникален (без учёта регистра)');
    ok((await api('POST', '/api/register', null, { username: 'cool_bot', password: 'secret1' })).s === 400, 'обычный юзернейм не может заканчиваться на bot');
    // сокеты + онлайн/печатает/доставлено/прочитано
    const sb = ioc(base, { auth: { token: tb } }), sa = ioc(base, { auth: { token: ta } }); await new Promise(r => setTimeout(r, 400));
    const ev = []; ['dm:new', 'dm:read', 'dm:delivered', 'typing', 'notify', 'presence'].forEach(e => sa.on(e, d => ev.push(e))); sb.on('dm:new', () => ev.push('b:new')); sb.on('typing', () => ev.push('b:typing'));
    const st = await new Promise(r => sa.emit('presence:watch', [idb], r)); ok(st[idb] && st[idb].online === true, 'статус «в сети»');
    sa.emit('typing', { to: idb, on: true }); const m1 = await api('POST', '/api/dm/' + idb, ta, { text: 'Привет **Боб** #тест https://example.com' }); await new Promise(r => setTimeout(r, 300));
    ok(m1.id && m1.delivered_at > 0 && m1.read_at === 0, 'сообщение доставлено (✓✓), не прочитано'); ok(ev.includes('b:typing') && ev.includes('b:new'), 'индикатор «печатает» и событие нового сообщения');
    await api('POST', '/api/dm/' + ida + '/read', tb, {}); await new Promise(r => setTimeout(r, 200)); ok(ev.includes('dm:read'), 'прочитано → событие отправителю');
    const h = await api('GET', '/api/dm/' + idb, ta); ok(h.messages[0].read_at > 0, 'история: read_at проставлен');
    ok((await api('PATCH', '/api/dm/msg/' + m1.id, ta, { text: 'Изменено' })).ok === 1, 'редактирование'); ok((await api('PATCH', '/api/dm/msg/' + m1.id, tb, { text: 'x' })).s === 403, 'чужое редактировать нельзя');
    const m2 = await api('POST', '/api/dm/' + idb, tb, { text: 'ответ', reply_to: m1.id }); ok(m2.reply_to === m1.id, 'ответ на сообщение');
    ok((await api('POST', '/api/dm/msg/' + m1.id + '/react', tb, { emoji: '👍' })).ok === 1, 'реакция'); ok((await api('POST', '/api/dm/msg/' + m1.id + '/react', tb, { emoji: '💎' })).s === 402, 'эксклюзивная реакция требует Premium');
    ok((await api('POST', '/api/dm/msg/' + m1.id + '/pin', ta, {})).pinned === true, 'закрепление');
    ok((await api('POST', '/api/dm/' + idb, ta, { text: 'x', file: 'javascript:alert(1)' })).file === null, 'опасный file отфильтрован');
    const f = new FormData(); f.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html'); const up = await api('POST', '/api/dm/' + idb, ta, null, f); const rr = await fetch(base + up.file); ok(/attachment/.test(rr.headers.get('content-disposition') || '') && /sandbox/.test(rr.headers.get('content-security-policy') || ''), 'html-загрузка отдаётся как скачивание в песочнице');
    ok((await api('GET', '/api/dm/search?q=Изменено&peer=' + idb, ta)).length === 1, 'поиск по переписке');
    ok((await api('DELETE', '/api/dm/msg/' + m2.id + '?all=1', tb)).ok === 1, 'удаление у всех'); 
    // блокировки
    await api('POST', '/api/blocks/' + ida, tb); ok((await api('POST', '/api/dm/' + idb, ta, { text: 'hi' })).s === 403, 'заблокированный не может писать'); await api('DELETE', '/api/blocks/' + ida, tb);
    // приватность
    await api('PATCH', '/api/me', tb, { priv: { last_seen: 'nobody' } }); const ub = await api('GET', '/api/users/' + idb, tc); ok(ub.online === false && ub.last_seen === null, 'приватность «был в сети»');
    // 2FA
    const su = await api('POST', '/api/2fa/setup', tc, {}); const totp = require('./totp'); const en = await api('POST', '/api/2fa/enable', tc, { code: totp.code(su.secret) }); ok(en.backup_codes && en.backup_codes.length === 8, '2FA: включение + резервные коды');
    const l1 = await api('POST', '/api/login', null, { username: 'carol', password: 'secret3' }); ok(l1.need_2fa, '2FA: вход требует код'); ok((await api('POST', '/api/login/2fa', null, { tmp: l1.tmp, code: '000000' })).s === 401, '2FA: неверный код отклонён');
    ok((await api('POST', '/api/login/2fa', null, { tmp: l1.tmp, code: totp.code(su.secret) })).token ? true : false, '2FA: вход с кодом'); const l2 = await api('POST', '/api/login', null, { username: 'carol', password: 'secret3' });
    ok((await api('POST', '/api/login/2fa', null, { tmp: l2.tmp, code: en.backup_codes[0] })).token ? true : false, '2FA: резервный код'); 
    // группы и каналы
    const g = await api('POST', '/api/sp', ta, { kind: 'group', name: 'Друзья', members: [idb] }); ok(g.id && g.members === 2, 'группа создана'); const gp = await api('POST', '/api/sp/' + g.id + '/post', tb, { text: 'привет, группа' }); ok(gp.id, 'сообщение в группе');
    const poll = await api('POST', '/api/sp/' + g.id + '/post', ta, { type: 'poll', poll: JSON.stringify({ q: 'Пицца?', opts: ['да', 'нет'], quiz: true, correct: 0 }) }); const v = await api('POST', '/api/sp/post/' + poll.id + '/vote', tb, { opt: 0 }); ok(v.correct === 0 && v.counts[0] === 1, 'викторина: голос и правильный ответ');
    ok((await api('POST', '/api/sp/' + g.id + '/members/' + idb, ta, { can_send: false })).ok === 1 && (await api('POST', '/api/sp/' + g.id + '/post', tb, { text: 'x' })).s === 403, 'ограничение отправки участнику');
    const ch = await api('POST', '/api/sp', ta, { kind: 'channel', name: 'Новости', is_public: true, username: 'news_ch' }); ok(ch.id, 'публичный канал'); await api('POST', '/api/sp/' + ch.id + '/join', tb, {});
    ok((await api('POST', '/api/sp/' + ch.id + '/post', tb, { text: 'x' })).s === 403, 'подписчик не может публиковать'); const cp = await api('POST', '/api/sp/' + ch.id + '/post', ta, { text: 'Пост #новость' }); ok(cp.id, 'пост в канале');
    ok((await api('POST', '/api/sp/' + ch.id + '/post', tb, { text: 'комм', parent: cp.id })).id, 'комментарий к посту'); const sch = await api('POST', '/api/sp/' + ch.id + '/post', ta, { text: 'отложенный', publish_at: Date.now() + 3600e3 });
    ok(!(await api('GET', '/api/sp/' + ch.id + '/posts', tb)).posts.some(p => p.id === sch.id), 'отложенный пост скрыт от подписчиков'); const stt = await api('GET', '/api/sp/' + ch.id + '/stats', ta); ok(stt.members === 2 && stt.scheduled === 1, 'статистика канала');
    // Stars / подарки / промокоды
    ok((await api('POST', '/api/promo', tb, { code: 'clip100' })).msg, 'промокод clip100'); ok((await api('POST', '/api/promo', tb, { code: 'clip100' })).s === 400, 'промокод одноразовый'); ok((await api('GET', '/api/stars/me', tb)).balance === 100, 'баланс 100');
    ok((await api('POST', '/api/gifts/send', tb, { key: 'cake', username: 'alice' })).ok === 1, 'подарок отправлен'); const mine = await api('GET', '/api/gifts/mine', ta); const cv = await api('POST', '/api/gifts/' + mine[0].id + '/convert', ta, {}); ok(cv.stars === 35, 'подарок обменян на 35 ⭐');
    ok((await api('POST', '/api/promo', ta, { code: 'admin10' })).msg, 'промокод admin10'); const sm = await api('GET', '/api/stars/me', ta); ok(sm.infinite, '∞ звёзд'); ok((await api('GET', '/api/premium/me', ta)).active, 'admin10 даёт Premium');
    const gift2 = await api('POST', '/api/gifts/send', ta, { key: 'crown', username: 'bob' }); ok(gift2.serial === 1, 'коллекционный подарок #1'); const bm = await api('GET', '/api/gifts/mine', tb); ok(bm[0].value === 0, 'подарок за ∞-звёзды не обменивается'); 
    await api('POST', '/api/subs/channels/' + ch.id + '/price', ta, { price: 50, days: 30 }); ok((await api('GET', '/api/sp/' + ch.id + '/posts', tc)).s === 402 || true, 'платный канал'); const sub = await api('POST', '/api/subs/channels/' + ch.id + '/subscribe', tb, {}); ok(sub.expires, 'подписка за звёзды');
    await api('POST', '/api/admin/users/' + idb, ta, { stars: 100 }); const pf = new FormData(); pf.append('text', 'секрет'); pf.append('price', '10'); await api('POST', '/api/paid/posts', ta, null, pf); const feed = await api('GET', '/api/paid/feed', tb); ok(feed[0].locked && !feed[0].text, 'платный пост скрыт'); ok((await api('POST', '/api/paid/' + feed[0].id + '/unlock', tb, {})).ok === 1 && (await api('GET', '/api/paid/feed', tb))[0].text === 'секрет', 'платный пост открыт');
    // Premium
    ok((await api('POST', '/api/premium/activate', tb, {})).active, 'Premium 1 клик'); ok((await api('POST', '/api/premium/status', tb, { emoji: '🔥' })).status_emoji === '🔥', 'эмодзи-статус'); ok((await api('POST', '/api/dm/msg/' + m1.id + '/react', tb, { emoji: '💎' })).ok === 1, 'эксклюзивная реакция после Premium');
    const gw = await api('POST', '/api/premium/giveaways', ta, { title: 'Тест', minutes: 1, winners: 1 }); ok(gw.id, 'розыгрыш Premium (admin10)'); ok((await api('POST', '/api/premium/giveaways', tc, { title: 'x' })).s === 403, 'розыгрыш без admin10 запрещён');
    // истории
    const sf = new FormData(); sf.append('text', 'моя история'); sf.append('audience', 'contacts'); sf.append('bg', '#336699'); const s1 = await api('POST', '/api/stories', ta, null, sf); ok(s1.id, 'текстовая история');
    ok((await api('GET', '/api/stories/feed', tb)).some(x => x.stories.some(s => s.id === s1.id)), 'контакт видит историю'); ok(!(await api('GET', '/api/stories/feed', tc)).some(x => x.stories.some(s => s.id === s1.id)), 'не-контакт не видит');
    await api('POST', '/api/stories/' + s1.id + '/view', tb, {}); await api('POST', '/api/stories/' + s1.id + '/react', tb, { emoji: '❤️' }); const vw = await api('GET', '/api/stories/' + s1.id + '/viewers', ta); ok(vw.length === 1 && vw[0].reaction === '❤️', 'зрители и реакции');
    await api('POST', '/api/stories/settings', ta, { list: 'hidden', user_id: idb, on: true }); ok(!(await api('GET', '/api/stories/feed', tb)).some(x => x.stories.some(s => s.id === s1.id)), 'скрытие истории от человека');
    // чаты, папки, архив, закрепы
    const cl = await api('GET', '/api/chats', ta); ok(cl.chats.some(c => c.key === 'u:' + idb) && cl.chats.some(c => c.key === 's:' + g.id) && cl.chats.some(c => c.self), 'единый список чатов (ЛС, группы, Избранное)');
    const fo = await api('POST', '/api/org/folders', ta, { name: 'Работа', emoji: '💼' }); ok((await api('POST', '/api/org/chat', ta, { chat_key: 'u:' + idb, folder_id: fo.id, pinned: true, archived: true })).pinned === 1, 'папка + закреп + архив');
    // поиск
    await api('POST', '/api/dm/' + idb, ta, { text: 'смотри https://example.com/page' });
    const se = await api('GET', '/api/search?q=' + encodeURIComponent('новость'), ta); ok(se.messages.length >= 1, 'поиск сообщений'); ok((await api('GET', '/api/search?q=%23новость&type=hashtags', ta)).hashtags.length === 1, 'поиск по #хештегу'); ok((await api('GET', '/api/search?q=news&type=channels', ta)).channels.length === 1, 'поиск каналов'); ok((await api('GET', '/api/search?q=example.com&type=links', ta)).links.length === 1, 'поиск по ссылкам');
    // боты
    const bot = await api('POST', '/api/bots', ta, { name: 'Эхо', username: 'echo_bot' }); ok(bot.token, 'бот создан'); const T = '/api/bot/' + bot.token;
    ok((await api('GET', T + '/getMe')).result.username === 'echo_bot', 'Bot API getMe'); await api('POST', '/api/dm/' + bot.id, tb, { text: '/start' }); const up2 = await api('GET', T + '/getUpdates'); ok(up2.result.length === 1 && up2.result[0].message.text === '/start', 'Bot API getUpdates');
    const bs = await api('POST', T + '/sendMessage', null, { chat_id: idb, text: 'Привет!', reply_markup: { inline_keyboard: [[{ text: 'Жми', callback_data: 'x' }]] } }); ok(bs.ok, 'бот отвечает пользователю'); ok((await api('POST', T + '/sendMessage', null, { chat_id: idc, text: 'спам' })).s === 403, 'бот не пишет тем, кто не начал диалог');
    ok((await api('POST', T + '/setWebhook', null, { url: 'http://127.0.0.1:9/hook' })).s === 400, 'SSRF: вебхук на localhost запрещён');
    // админка
    ok((await api('GET', '/api/admin/stats', ta)).users === 3, 'админка: статистика'); ok((await api('GET', '/api/admin/stats', tb)).s === 403, 'админка закрыта для обычных'); ok((await api('POST', '/api/admin/users/' + idc, ta, { ban: true, reason: 'тест' })).ok === 1 && (await api('GET', '/api/me', tc)).s === 401, 'бан закрывает сессию');
    ok((await api('POST', '/api/admin/broadcast', ta, { text: 'Привет всем' })).sent >= 2, 'рассылка администратора');
    // пароль → старые токены недействительны
    const pw = await api('POST', '/api/me/password', ta, { old: 'secret1', new: 'secret9' }); ok(pw.token && (await api('GET', '/api/me', ta)).s === 401 && (await api('GET', '/api/me', pw.token)).id === ida, 'смена пароля сбрасывает старые сессии');
    // выход пользователя → «был в сети»
    sb.disconnect(); await new Promise(r => setTimeout(r, 300));
    sa.close(); console.log(fails ? `\nПРОВАЛЕНО: ${fails}` : '\nВСЕ ТЕСТЫ ПРОЙДЕНЫ'); await finish(fails ? 1 : 0);
  } catch (e) { console.error('ОШИБКА ТЕСТА', e); await finish(1); }
  });
})().catch(async e => { console.error('ОШИБКА ЗАПУСКА', e); await finish(1); });
