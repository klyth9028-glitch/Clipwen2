// Боковая панель: список чатов (ЛС, группы, каналы), папки, архив, закрепы, глобальный поиск, меню
(() => {
const { $, $$, E, UI, api } = App;
let folder = 'all', rt, searchT; App.chats = []; App.folders = []; App.pinLimit = 5;
const GIFT_EMOJI = {};

function mount() { $('#app').innerHTML = `<aside id="side"><div class="side-top"><button class="ib" id="menu" aria-label="Меню">☰</button><input id="gs" placeholder="Поиск: люди, каналы, боты, #теги, ссылки" autocomplete="off"></div>
  <div id="stories"></div><div class="tabs" id="tabs"></div><div id="list"><div class="spin">Загрузка…</div></div><button class="fab" id="newc" aria-label="Новый чат">✏️</button></aside>
  <section id="main"><div class="empty-main">Выберите чат, чтобы начать общение</div></section>`;
  $('#menu').onclick = drawer; $('#newc').onclick = e => UI.menu([{ icon: '💬', text: 'Новое сообщение', fn: newDM }, { icon: '👥', text: 'Новая группа', fn: () => App.mods.spaces.create('group') }, { icon: '📢', text: 'Новый канал', fn: () => App.mods.spaces.create('channel') }, { icon: '🔎', text: 'Найти людей и каналы', fn: () => $('#gs').focus() }], e);
  const gs = $('#gs'); gs.oninput = () => { clearTimeout(searchT); searchT = setTimeout(() => globalSearch(gs.value.trim()), 280); };
  const s = App.socket, cur = () => App.cur; const rl = () => { clearTimeout(rt); rt = setTimeout(loadList, 250); };
  s.on('dm:new', d => { rl(); const c = cur(); c && c.kind === 'dm' && (d.a === c.id || d.b === c.id) && c.refresh(); });
  s.on('dm:changed', d => { rl(); const c = cur(); c && c.kind === 'dm' && (d.a === c.id || d.b === c.id) && c.refresh(); });
  s.on('dm:read', d => { rl(); const c = cur(); c && c.kind === 'dm' && c.id === d.by && c.refresh(); }); s.on('dm:delivered', d => { rl(); const c = cur(); c && c.kind === 'dm' && c.id === d.by && c.refresh(); });
  s.on('sp:new', d => { rl(); const c = cur(); c && c.kind !== 'dm' && c.id === d.space && c.refresh(d.parent); }); s.on('sp:changed', d => { rl(); const c = cur(); c && c.kind !== 'dm' && c.id === d.id && c.refresh(); });
  s.on('chats:changed', rl); s.on('typing', d => { const c = cur(); c && c.typing(d); });
  App.on('reconnect', () => { loadList(); App.cur && App.cur.refresh(); }); App.on('presence', p => { const ch = App.chats.find(c => c.kind === 'dm' && c.id === p.id); if (ch) { Object.assign(ch.user, { online: p.online, last_seen: p.last_seen }); renderList(); App.cur && App.cur.id === p.id && App.cur.kind === 'dm' && App.cur.status(); } });
  window.addEventListener('hashchange', () => openHash(location.hash)); window.addEventListener('focus', () => App.cur && App.cur.markRead());
  loadList().then(async () => { const j = new URLSearchParams(location.search).get('join'); if (j) { try { const sp = await api('/api/sp/join-invite', { body: { code: j } }); history.replaceState(null, '', '/'); await loadList(); openKey('s:' + sp.id); } catch (e) { UI.err(e); } } else openHash(location.hash); App.mods.stories.bar(); }); }

async function loadList() { try { const r = await api('/api/chats'); App.chats = r.chats; App.folders = r.folders; App.pinLimit = r.pin_limit; if (!$('#list')) return; if (!$('#gs').value) renderList(); App.updateTitle();
    const ids = App.chats.filter(c => c.kind === 'dm' && !c.self).map(c => c.id); ids.length && App.socket.emit('presence:watch', ids, o => { let ch = false; for (const id in o) { const c = App.chats.find(x => x.kind === 'dm' && x.id == id); if (c && (c.user.online !== o[id].online)) { c.user.online = o[id].online; c.user.last_seen = o[id].last_seen; ch = true; } } ch && !$('#gs').value && renderList(); }); } catch (e) { if (e.status !== 401) UI.err(e); } }

const tick = l => l && l.mine ? `<span class="tick ${l.status === 'read' ? 'r' : ''}">${l.status === 'sent' ? '✓' : '✓✓'}</span> ` : '';
function rowHTML(c) { const l = c.last, who = c.kind === 'group' && l && l.user && !l.mine ? App.fullName(l.user).split(' ')[0] + ': ' : l && l.mine && c.kind !== 'dm' ? 'Вы: ' : '';
  return `<div class="row ${App.cur && App.cur.key === c.key ? 'on' : ''}" data-k="${c.key}">${c.kind === 'dm' ? (c.self ? `<span class="av" style="--s:48px;background:var(--ac)">🔖</span>` : App.avOn({ ...c.user, avatar: c.user.avatar }, 48)) : App.av({ id: c.id, title: c.title, avatar: c.avatar }, 48)}
  <div class="mid"><div class="t"><b>${c.kind === 'channel' ? '📢 ' : c.kind === 'group' ? '👥 ' : ''}${c.kind === 'dm' && !c.self ? App.nameHTML(c.user) : E(c.title)}</b><small>${tick(l)}${c.ts ? App.listTime(c.ts) : ''}</small></div>
  <div class="l"><span>${l ? E(who) + E(App.preview(l)) : c.kind === 'dm' ? E(c.self ? 'Заметки для себя' : '@' + c.user.username) : 'Нет сообщений'}</span>${c.muted ? '🔕' : ''}${c.pinned ? '📌' : ''}${c.unread ? `<span class="badge ${c.muted ? 'mute' : ''}">${c.unread > 99 ? '99+' : c.unread}</span>` : ''}</div></div></div>`; }
function renderList() { const list = $('#list'); if (!list) return; const arch = App.chats.filter(c => c.archived), main = App.chats.filter(c => !c.archived), un = x => x.filter(c => !c.muted).reduce((a, c) => a + c.unread, 0);
  $('#tabs').innerHTML = [`<button data-f="all" class="${folder === 'all' ? 'on' : ''}">Все${un(main) ? ` <span class="badge">${un(main)}</span>` : ''}</button>`, ...App.folders.map(f => `<button data-f="${f.id}" class="${folder == f.id ? 'on' : ''}">${E(f.emoji)} ${E(f.name)}</button>`), arch.length ? `<button data-f="arch" class="${folder === 'arch' ? 'on' : ''}">📥 Архив (${arch.length})</button>` : ''].join('');
  $$('#tabs button').forEach(b => { b.onclick = () => { folder = b.dataset.f === 'all' || b.dataset.f === 'arch' ? b.dataset.f : +b.dataset.f; renderList(); }; if (b.dataset.f !== 'all' && b.dataset.f !== 'arch') b.oncontextmenu = e => { e.preventDefault(); folderMenu(App.folders.find(f => f.id == b.dataset.f), e); }; });
  if (folder !== 'all' && folder !== 'arch' && !App.folders.some(f => f.id === folder)) folder = 'all';
  const items = folder === 'arch' ? arch : folder === 'all' ? main : main.filter(c => c.folder_id === folder);
  list.innerHTML = items.map(rowHTML).join('') || `<div class="spin">${folder === 'arch' ? 'Архив пуст' : 'Чатов пока нет.<br>Нажмите ✏️, чтобы написать кому-нибудь или найти канал.'}</div>`; bindRows(list); }
function bindRows(root) { $$('.row[data-k]', root).forEach(r => { r.onclick = () => openKey(r.dataset.k); r.oncontextmenu = e => { e.preventDefault(); chatMenu(r.dataset.k, e); }; let t; r.ontouchstart = e => { t = setTimeout(() => { t = null; chatMenu(r.dataset.k, e); }, 520); }; r.ontouchend = r.ontouchmove = () => clearTimeout(t); }); }
function chatMenu(key, e) { const c = App.chats.find(x => x.key === key); if (!c) return; const set = async o => { try { await api('/api/org/chat', { body: { chat_key: key, ...o } }); loadList(); } catch (er) { UI.err(er); } };
  UI.menu([{ icon: '📌', text: c.pinned ? 'Открепить' : 'Закрепить', fn: () => set({ pinned: !c.pinned }) }, { icon: c.muted ? '🔔' : '🔕', text: c.muted ? 'Включить звук' : 'Без звука', fn: () => set({ muted: !c.muted }) },
    { icon: '📥', text: c.archived ? 'Вернуть из архива' : 'В архив', fn: () => set({ archived: !c.archived }) }, { icon: '📁', text: 'В папку…', fn: () => moveToFolder(c) },
    c.kind === 'dm' && !c.self && { icon: '🚫', text: 'Заблокировать', danger: true, fn: async () => { if (await UI.confirm('Заблокировать этого пользователя?', 'Заблокировать', true)) { await api('/api/blocks/' + c.id, { method: 'POST', body: {} }); UI.toast('Заблокирован'); } } },
    c.kind !== 'dm' && { icon: '🚪', text: 'Покинуть', danger: true, fn: async () => { if (await UI.confirm(`Покинуть «${c.title}»?`, 'Покинуть', true)) { await api(`/api/sp/${c.id}/leave`, { body: {} }); App.cur && App.cur.key === key && closeChat(); loadList(); } } }], e); }
function moveToFolder(c) { const m = UI.modal({ title: 'В папку', body: `<div class="line"><button class="btn alt" data-f="0">Без папки</button></div>${App.folders.map(f => `<div class="line"><button class="btn alt" data-f="${f.id}">${E(f.emoji)} ${E(f.name)}</button></div>`).join('')}<div class="line"><input id="nf" placeholder="Новая папка…"><button class="btn sm" id="af">＋</button></div>` });
  const put = async fid => { await api('/api/org/chat', { body: { chat_key: c.key, folder_id: fid || null } }); m.close(); loadList(); }; $$('[data-f]', m.body).forEach(b => b.onclick = () => put(+b.dataset.f));
  $('#af', m.body).onclick = async () => { const n = $('#nf', m.body).value.trim(); if (!n) return; try { const f = await api('/api/org/folders', { body: { name: n } }); put(f.id); } catch (e) { UI.err(e); } }; }
function folderMenu(f, e) { UI.menu([{ icon: '✏️', text: 'Переименовать', fn: async () => { const n = await UI.prompt('Название папки', f.name); n && (await api('/api/org/folders/' + f.id, { method: 'PATCH', body: { name: n } }), loadList()); } }, { icon: '🗑', text: 'Удалить папку', danger: true, fn: async () => { await api('/api/org/folders/' + f.id, { method: 'DELETE' }); loadList(); } }], e); }

// ---------- Открытие чатов ----------
async function openKey(key, jump) { let c = App.chats.find(x => x.key === key); const [k, id] = key.split(':');
  if (!c) { try { if (k === 'u') { const u = await api('/api/users/' + id); c = { key, kind: 'dm', id: +id, title: App.fullName(u), user: u, avatar: u.avatar, self: +id === App.user.id, unread: 0 }; } else { const s = await api('/api/sp/' + id); c = { key, kind: s.kind, id: +id, title: s.name, avatar: s.avatar, unread: 0, members: s.members }; } } catch (e) { return UI.err(e); } }
  App.cur && App.cur.destroy(); App.cur = App.mods.conv.open(c, jump); history.replaceState(null, '', '#' + key); $('#app').classList.add('chat-open'); renderList(); }
function openHash(h) { const m = /^#([us]:\d+)$/.exec(h || ''); if (m && (!App.cur || App.cur.key !== m[1])) openKey(m[1]); }
function closeChat() { App.cur && App.cur.destroy(); App.cur = null; $('#app').classList.remove('chat-open'); $('#main').innerHTML = '<div class="empty-main">Выберите чат, чтобы начать общение</div>'; history.replaceState(null, '', location.pathname); renderList(); }
async function newDM() { const u = await UI.pickUser('Новое сообщение'); u && openKey('u:' + u.id); }

// ---------- Глобальный поиск ----------
const TYPES = [['all', 'Всё'], ['users', 'Люди'], ['channels', 'Каналы'], ['groups', 'Группы'], ['bots', 'Боты'], ['messages', 'Сообщения'], ['links', 'Ссылки'], ['hashtags', '#Теги']]; let stype = 'all';
async function globalSearch(q) { if (!q) { renderList(); return; } const list = $('#list'); list.innerHTML = `<div class="tabs" id="st">${TYPES.map(([k, n]) => `<button data-t="${k}" class="${k === stype ? 'on' : ''}">${n}</button>`).join('')}</div><div id="sr"><div class="spin">Поиск…</div></div>`;
  $$('#st button').forEach(b => b.onclick = () => { stype = b.dataset.t; globalSearch(q); }); let d; try { d = await api(`/api/search?q=${encodeURIComponent(q)}&type=${stype}`); } catch (e) { return UI.err(e); } if ($('#gs').value.trim() !== q) return;
  const L = { users: 'Люди', bots: 'Боты', channels: 'Каналы', groups: 'Группы', messages: 'Сообщения', links: 'Ссылки', hashtags: 'Хештеги' }, sr = $('#sr'), acts = [];
  sr.innerHTML = Object.entries(d).filter(([, a]) => a.length).map(([k, a]) => `<h4 style="padding:0 12px">${L[k]}</h4>` + a.map(x => { const i = acts.push({ k, x }) - 1;
    if (k === 'links') return `<div class="row"><a href="${E(x)}" target="_blank" rel="noopener noreferrer nofollow">${E(x)}</a></div>`;
    if (k === 'users' || k === 'bots') return `<div class="row" data-a="${i}">${App.avOn(x, 40)}<div class="mid"><b>${App.nameHTML(x)}</b><br><small>@${E(x.username)} · ${E(App.lastSeen(x))}</small></div></div>`;
    if (k === 'channels' || k === 'groups') return `<div class="row" data-a="${i}">${App.av({ id: x.id, title: x.name, avatar: x.avatar }, 40)}<div class="mid"><b>${E(x.name)}</b><br><small>@${E(x.username || '')} · ${x.members} уч.</small></div>${x.joined ? '' : '<button class="btn sm">Открыть</button>'}</div>`;
    return `<div class="row" data-a="${i}"><div class="mid"><b>${E(x.title || '')}</b><div class="l"><span>${E(x.text)}</span><small>${App.listTime(x.ts)}</small></div></div></div>`; }).join('')).join('') || '<div class="spin">Ничего не найдено</div>';
  $$('[data-a]', sr).forEach(r => r.onclick = () => { const { k, x } = acts[r.dataset.a]; $('#gs').value = ''; renderList(); if (k === 'users' || k === 'bots') openKey('u:' + x.id); else if (k === 'channels' || k === 'groups') openKey('s:' + x.id); else openKey(x.chat, x.id); }); }

// ---------- Меню ☰ ----------
function drawer() { const u = App.user, d = UI.full('drawer', ''), items = [['👤', 'Мой профиль', () => App.mods.settings.profile()], ['👥', 'Новая группа', () => App.mods.spaces.create('group')], ['📢', 'Новый канал', () => App.mods.spaces.create('channel')], ['🔖', 'Избранное', () => openKey('u:' + u.id)],
  ['📷', 'Добавить историю', () => App.mods.stories.compose()], ['⭐', 'Stars и подарки', () => App.mods.panels.stars()], ['💎', 'Premium (бесплатно)', () => App.mods.panels.premium()], ['🔎', 'Поиск', () => $('#gs').focus()], ['🤖', 'Боты и API', () => App.mods.settings.bots()], ['🎨', 'Оформление', () => App.mods.settings.look()], ['⚙️', 'Настройки', () => App.mods.settings.main()],
  u.can_admin && ['🛡', 'Панель администратора', () => App.mods.admin.open()]].filter(Boolean);
  d.innerHTML = `<div><div class="me" id="dme">${App.av(u, 64)}<b style="font-size:18px">${App.nameHTML(u)}</b><small style="color:#fffc">@${E(u.username)}</small></div>${items.map((x, i) => `<div class="it" data-i="${i}"><i>${x[0]}</i>${x[1]}</div>`).join('')}<div class="sep"></div>
  ${App.accounts().filter(a => a.user.id !== u.id).map((a, i) => `<div class="it" data-s="${i}"><i>${App.av(a.user, 28)}</i>@${E(a.user.username)}</div>`).join('')}<div class="it" id="addacc"><i>➕</i>Добавить аккаунт</div><div class="it" id="lo" style="color:var(--danger)"><i>🚪</i>Выйти</div></div>`;
  d.onclick = e => { if (e.target === d) d.remove(); }; $$('[data-i]', d).forEach(el => el.onclick = () => { d.remove(); items[el.dataset.i][2](); }); const others = App.accounts().filter(a => a.user.id !== u.id);
  $$('[data-s]', d).forEach(el => el.onclick = () => { localStorage.cw_token = others[el.dataset.s].token; location.reload(); }); $('#addacc', d).onclick = () => { d.remove(); App.mods.auth.addAccount(); }; $('#lo', d).onclick = () => App.logout(); $('#dme', d).onclick = () => { d.remove(); App.mods.settings.profile(); }; }

App.mods.chats = { mount, loadList, renderList, openKey, openHash, closeChat, bindRows, newDM };
})();
