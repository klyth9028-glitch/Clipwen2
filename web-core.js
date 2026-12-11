// Ядро интерфейса: API, сокет, модальные окна, меню, форматирование, уведомления, тема
(() => {
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const E = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const App = window.App = { token: localStorage.cw_token || null, user: null, mods: {}, $, $$, E, cur: null, presence: {}, ice: [{ urls: 'stun:stun.l.google.com:19302' }], cfg: {} };
const bus = new EventTarget(); App.on = (e, f) => bus.addEventListener(e, ev => f(ev.detail)); App.emit = (e, d) => bus.dispatchEvent(new CustomEvent(e, { detail: d }));

// ---------- API ----------
App.api = async (path, o = {}) => { const h = {}; if (App.token && !o.noauth) h.authorization = 'Bearer ' + App.token; let body;
  if (o.form) body = o.form; else if (o.body !== undefined) { h['content-type'] = 'application/json'; body = JSON.stringify(o.body); }
  let r; try { r = await fetch(path, { method: o.method || (body ? 'POST' : 'GET'), headers: h, body }); } catch { throw new Error('Нет соединения с сервером'); }
  let j = null; try { j = await r.json(); } catch {}
  if (r.status === 401 && App.token && !o.noauth) { App.dropAccount(); }
  if (!r.ok) { const e = new Error((j && (j.error || j.description)) || 'Ошибка ' + r.status); e.status = r.status; e.data = j; throw e; } return j; };
App.fd = o => { const f = new FormData(); for (const k in o) if (o[k] !== undefined && o[k] !== null) f.append(k, o[k]); return f; };
App.accounts = () => { try { return JSON.parse(localStorage.cw_accounts || '[]'); } catch { return []; } };
App.saveAccount = (token, user) => { const a = App.accounts().filter(x => x.user.id !== user.id); a.push({ token, user: { id: user.id, username: user.username, name: user.name, avatar: user.avatar } }); localStorage.cw_accounts = JSON.stringify(a); };
App.dropAccount = () => { const a = App.accounts().filter(x => x.token !== App.token); localStorage.cw_accounts = JSON.stringify(a); delete localStorage.cw_token;
  if (a.length) { localStorage.cw_token = a[0].token; } location.reload(); };
App.setSession = (token, user) => { App.saveAccount(token, user); localStorage.cw_token = token; location.reload(); };

// ---------- Время ----------
const p2 = n => String(n).padStart(2, '0');
App.hm = t => { const d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()); };
App.dayLabel = t => { const d = new Date(t), n = new Date(), y = new Date(Date.now() - 864e5); const same = (a, b) => a.toDateString() === b.toDateString();
  return same(d, n) ? 'Сегодня' : same(d, y) ? 'Вчера' : d.toLocaleDateString('ru', { day: 'numeric', month: 'long', year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric' }); };
App.listTime = t => { if (!t) return ''; const d = new Date(t), n = new Date(); return d.toDateString() === n.toDateString() ? App.hm(t) : Date.now() - t < 6 * 864e5 ? d.toLocaleDateString('ru', { weekday: 'short' }) : d.toLocaleDateString('ru', { day: 'numeric', month: 'short' }); };
App.lastSeen = u => { if (!u) return ''; if (u.is_bot) return 'бот'; if (u.online) return 'в сети'; if (u.hidden_seen || !u.last_seen) return 'был(а) недавно'; const m = Math.floor((Date.now() - u.last_seen) / 60000);
  if (m < 1) return 'был(а) только что'; if (m < 60) return `был(а) ${m} мин. назад`; const d = new Date(u.last_seen), n = new Date();
  if (d.toDateString() === n.toDateString()) return 'был(а) сегодня в ' + App.hm(u.last_seen); if (new Date(Date.now() - 864e5).toDateString() === d.toDateString()) return 'был(а) вчера в ' + App.hm(u.last_seen); return 'был(а) ' + d.toLocaleDateString('ru'); };

App.plural = (n, a, b, c) => { const m = Math.abs(n) % 100, k = m % 10; return m > 10 && m < 20 ? c : k > 1 && k < 5 ? b : k === 1 ? a : c; };
// ---------- Аватары и имена ----------
const col = id => `hsl(${(Math.abs(+id || 0) * 47) % 360},55%,48%)`;
App.av = (o, s = 48) => { if (!o) return ''; const t = o.title || [o.name, o.surname].filter(Boolean).join(' ') || o.username || '?', L = [...t.trim()][0] || '?', st = `--s:${s}px;background:${col(o.id)}`;
  if (o.avatar) return /\.(mp4|webm)$/i.test(o.avatar) ? `<span class="av" style="${st}"><video src="${E(o.avatar)}" autoplay loop muted playsinline></video></span>` : `<span class="av" style="${st}"><img src="${E(o.avatar)}" alt="" loading="lazy"></span>`;
  return `<span class="av" style="${st}">${E(L.toUpperCase())}</span>`; };
App.avOn = (o, s = 48) => `<span class="avw">${App.av(o, s)}${o && o.online ? '<i class="dot"></i>' : ''}</span>`;
App.fullName = u => u ? [u.name, u.surname].filter(Boolean).join(' ') || u.username : '';
App.nameHTML = u => u ? E(App.fullName(u)) + (u.status ? ' ' + E(u.status) : '') + (u.premium ? ' <span class="pr" title="Premium">⭐</span>' : '') : '';

// ---------- Форматирование текста: **жирный** __курсив__ ~~зачёркнутый~~ `код` ```блок``` ----------
App.fmt = t => { const code = []; let s = E(t).replace(/```([\s\S]*?)```/g, (_, c) => { code.push(`<pre style="margin:4px 0;overflow:auto"><code>${c.replace(/^\n/, '')}</code></pre>`); return '\u0000' + (code.length - 1) + '\u0000'; })
    .replace(/`([^`\n]+)`/g, (_, c) => { code.push(`<code style="background:rgba(127,127,127,.2);padding:0 4px;border-radius:4px">${c}</code>`); return '\u0000' + (code.length - 1) + '\u0000'; });
  s = s.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/__([^_\n]+)__/g, '<i>$1</i>').replace(/~~([^~\n]+)~~/g, '<s>$1</s>')
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer nofollow">$1</a>').replace(/(^|[\s(])#([\wа-яёА-ЯЁ]{2,40})/g, '$1<a class="tag" data-tag="$2">#$2</a>').replace(/(^|[\s(])@([a-zA-Z0-9_]{3,32})/g, '$1<a class="tag" data-user="$2">@$2</a>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => code[+i]); };
App.preview = (m) => ({ photo: '🖼 Фото', video: '🎬 Видео', file: '📎 ' + (m.fname || 'Файл'), voice: '🎤 Голосовое', circle: '⭕ Видеосообщение', sticker: m.text || 'Стикер', gif: 'GIF', gift: '🎁 Подарок', poll: '📊 Опрос' })[m.type] || (m.text || '').replace(/\n/g, ' ').slice(0, 100);

// ---------- UI ----------
const layer = () => $('#layer');
const UI = App.UI = {
  toast(msg, type) { const t = document.createElement('div'); t.className = 'toast ' + (type || ''); t.textContent = msg; $('#toasts').appendChild(t); setTimeout(() => t.remove(), type === 'err' ? 4500 : 2800); },
  err(e) { UI.toast(e.message || String(e), 'err'); },
  modal(o) { const ov = document.createElement('div'); ov.className = 'ov'; const close = () => { ov.remove(); o.onClose && o.onClose(); };
    ov.innerHTML = `<div class="modal ${o.wide ? 'wide' : ''}">${o.title !== false ? `<h3><span>${o.title || ''}</span><button class="ib" data-x>✕</button></h3>` : ''}<div class="mb"></div>${o.buttons ? '<div class="mf"></div>' : ''}</div>`;
    const body = $('.mb', ov); typeof o.body === 'string' ? body.innerHTML = o.body : o.body && body.appendChild(o.body);
    (o.buttons || []).forEach(b => { const x = document.createElement('button'); x.className = 'btn ' + (b.cls || ''); x.textContent = b.text; x.onclick = async () => { try { const r = b.fn ? await b.fn(ov, body) : undefined; if (r !== false && !b.keep) close(); } catch (e) { UI.err(e); } }; $('.mf', ov).appendChild(x); });
    ov.onmousedown = e => { if (e.target === ov && !o.sticky) close(); }; const x = $('[data-x]', ov); x && (x.onclick = close); layer().appendChild(ov); const f = $('input,textarea', body); f && !o.noFocus && !/Android|iPhone/i.test(navigator.userAgent) && f.focus(); return { el: ov, body, close }; },
  confirm(text, ok = 'Да', danger) { return new Promise(r => { let done = false; const m = UI.modal({ title: false, body: `<div style="padding:8px 0;white-space:pre-wrap">${E(text)}</div>`, onClose: () => !done && r(false), buttons: [{ text: 'Отмена', cls: 'alt', fn: () => { done = true; r(false); } }, { text: ok, cls: danger ? 'danger' : '', fn: () => { done = true; r(true); } }] }); }); },
  prompt(title, val = '', ph = '', multi) { return new Promise(r => { let done = false; const m = UI.modal({ title: E(title), body: multi ? `<textarea rows=4 placeholder="${E(ph)}">${E(val)}</textarea>` : `<input value="${E(val)}" placeholder="${E(ph)}">`, onClose: () => !done && r(null),
    buttons: [{ text: 'Отмена', cls: 'alt', fn: () => { done = true; r(null); } }, { text: 'OK', fn: (ov, b) => { done = true; r($('input,textarea', b).value); } }] }); const i = $('input', m.body); i && (i.onkeydown = e => e.key === 'Enter' && $('.mf .btn:last-child', m.el).click()); }); },
  // items: {icon,text,fn,danger} | {html} ; позиция — по событию
  menu(items, ev) { UI.closeMenu(); const m = document.createElement('div'); m.className = 'menu'; m.id = 'ctxmenu';
    items.filter(Boolean).forEach(i => { if (i.html) { const d = document.createElement('div'); d.innerHTML = i.html; i.bind && i.bind(d); m.appendChild(d); return; } const b = document.createElement('button'); b.className = i.danger ? 'danger' : ''; b.innerHTML = `<span>${i.icon || ''}</span><span>${E(i.text)}</span>`; b.onclick = () => { UI.closeMenu(); i.fn(); }; m.appendChild(b); });
    document.body.appendChild(m); const w = m.offsetWidth, h = m.offsetHeight; let x = ev && (ev.clientX ?? (ev.touches && ev.touches[0].clientX)) || innerWidth / 2, y = ev && (ev.clientY ?? (ev.touches && ev.touches[0].clientY)) || innerHeight / 2;
    m.style.left = Math.max(6, Math.min(x, innerWidth - w - 6)) + 'px'; m.style.top = Math.max(6, Math.min(y, innerHeight - h - 6)) + 'px'; setTimeout(() => { const off = e => { if (!m.contains(e.target)) { UI.closeMenu(); document.removeEventListener('pointerdown', off, true); } }; document.addEventListener('pointerdown', off, true); }, 0); return m; },
  closeMenu() { const m = $('#ctxmenu'); m && m.remove(); },
  full(cls, html) { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; layer().appendChild(d); return d; },
  lightbox(src, video) { const l = UI.full('light', video ? `<video src="${E(src)}" controls autoplay playsinline></video>` : `<img src="${E(src)}">`); l.onclick = e => { if (e.target.tagName !== 'VIDEO') l.remove(); }; },
  // выбор пользователя (контакты из чатов + поиск)
  pickUser(title = 'Выберите человека', multi) { return new Promise(r => { let sel = new Map(), done = false; const m = UI.modal({ title, onClose: () => !done && r(multi ? [] : null),
    body: `<input placeholder="Имя или @юзернейм"><div id="pl" style="display:flex;flex-direction:column"></div>`, buttons: multi ? [{ text: 'Готово', fn: () => { done = true; r([...sel.values()]); } }] : null });
    const inp = $('input', m.body), pl = $('#pl', m.body); const show = list => { pl.innerHTML = list.map(u => `<div class="row" data-id="${u.id}">${App.avOn(u, 40)}<div class="mid"><b>${App.nameHTML(u)}</b><br><small>@${E(u.username)}</small></div>${multi ? `<input type=checkbox ${sel.has(u.id) ? 'checked' : ''}>` : ''}</div>`).join('') || '<div class="spin">Никого не найдено</div>';
      $$('.row', pl).forEach((row, i) => row.onclick = e => { const u = list[i]; if (multi) { sel.has(u.id) ? sel.delete(u.id) : sel.set(u.id, u); $('input', row).checked = sel.has(u.id); } else { done = true; r(u); m.close(); } }); };
    show((App.chats || []).filter(c => c.kind === 'dm' && !c.self && !c.user.is_bot).map(c => c.user)); let t; inp.oninput = () => { clearTimeout(t); t = setTimeout(async () => { const q = inp.value.trim(); show(q ? await App.api('/api/users/search?q=' + encodeURIComponent(q)) : (App.chats || []).filter(c => c.kind === 'dm' && !c.self).map(c => c.user)); }, 250); }; }); },
  spinner: '<div class="spin">Загрузка…</div>'
};
App.openUser = async id => { try { const u = await App.api('/api/users/' + id); App.mods.settings.profileOf(u); } catch (e) { UI.err(e); } };

// ---------- Звук и уведомления ----------
let ac; App.beep = () => { if (localStorage.cw_sound === '0') return; try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); const o = ac.createOscillator(), g = ac.createGain(); o.connect(g); g.connect(ac.destination); o.frequency.value = 880; g.gain.setValueAtTime(.08, ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + .25); o.start(); o.stop(ac.currentTime + .25); } catch {} };
App.notifyOn = () => localStorage.cw_notify !== '0';
App.onNotify = p => { if (!App.notifyOn()) return; const here = App.cur && p.chat === App.cur.key && !document.hidden; if (here) return; App.beep();
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') { navigator.serviceWorker && navigator.serviceWorker.ready.then(r => r.showNotification(p.title, { body: p.body, tag: p.tag, icon: '/icon.svg', data: { url: p.url } })).catch(() => new Notification(p.title, { body: p.body })); return; }
  if (!document.hidden) { const t = document.createElement('div'); t.className = 'toast note'; t.innerHTML = `<b>${E(p.title)}</b><span>${E(p.body)}</span>`; t.onclick = () => { t.remove(); p.chat && App.mods.chats.openKey(p.chat); }; $('#toasts').appendChild(t); setTimeout(() => t.remove(), 5000); } };
App.unreadTotal = () => (App.chats || []).filter(c => !c.muted && !c.archived).reduce((a, c) => a + c.unread, 0);
App.updateTitle = () => { const n = App.unreadTotal(); document.title = (n ? `(${n}) ` : '') + 'Clipwen'; if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); };
App.enablePush = async () => { try { if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false; if (Notification.permission === 'default') await Notification.requestPermission(); if (Notification.permission !== 'granted') return false;
  const { key } = await App.api('/api/push/key'); if (!key) return true; const reg = await navigator.serviceWorker.ready; let sub = await reg.pushManager.getSubscription();
  if (!sub) { const raw = atob(key.replace(/-/g, '+').replace(/_/g, '/')), arr = Uint8Array.from(raw, c => c.charCodeAt(0)); sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: arr }); }
  await App.api('/api/push/subscribe', { body: { sub: sub.toJSON() } }); return true; } catch { return false; } };

// ---------- Тема и оформление ----------
App.applyPrefs = (p = {}) => { const r = document.documentElement; r.dataset.theme = p.theme || 'auto'; r.style.setProperty('--ac', p.accent || '#2a8cff'); r.style.setProperty('--r', (p.radius ?? 14) + 'px'); document.body.style.fontSize = (p.font || 16) + 'px';
  const img = localStorage.cw_bg_img; img ? r.style.setProperty('--chat-bg', `url(${img})`) : p.chat_bg ? r.style.setProperty('--chat-bg', p.chat_bg) : r.style.removeProperty('--chat-bg'); localStorage.cw_prefs = JSON.stringify(p); };
try { App.applyPrefs(JSON.parse(localStorage.cw_prefs || '{}')); } catch {}

// ---------- Запуск ----------
App.connect = () => { const s = App.socket = io({ auth: { token: App.token } }); s.on('connect_error', e => { if (e.message === 'auth') App.dropAccount(); });
  s.on('connect', () => App.emit(s.recovered ? 'reconnect' : 'connected')); s.on('notify', p => App.onNotify(p)); s.on('presence', p => { App.presence[p.id] = p; App.emit('presence', p); }); return s; };
App.boot = async () => { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {}); navigator.serviceWorker && navigator.serviceWorker.addEventListener('message', e => e.data && e.data.open && App.mods.chats && App.mods.chats.openHash(e.data.open));
  try { App.cfg = await App.api('/api/config', { noauth: true }); App.ice = App.cfg.ice; } catch {}
  if (!App.token) return App.mods.auth.show(); try { App.user = await App.api('/api/me'); } catch { return App.mods.auth.show(); }
  App.saveAccount(App.token, App.user); App.connect(); App.api('/api/prefs').then(App.applyPrefs).catch(() => {}); App.mods.chats.mount(); App.mods.calls.init(); document.addEventListener('visibilitychange', App.updateTitle);
  if (App.notifyOn() && 'Notification' in window && Notification.permission === 'granted') App.enablePush(); };
App.logout = () => { App.api('/api/push/unsubscribe', { method: 'POST', body: {} }).catch(() => {}); App.dropAccount(); };
})();
