// Медиа: запись голосовых и «кружочков», редактор фото (обрезка/фильтры/текст), обрезка видео, панель эмодзи/стикеров/GIF
(() => {
const { $, $$, E, UI } = App;
const pick = (list, video) => list.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
const extOf = (mime, video) => /webm/.test(mime) ? '.webm' : /mp4/.test(mime) ? (video ? '.mp4' : '.m4a') : /ogg/.test(mime) ? '.ogg' : video ? '.webm' : '.webm';
const mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

// Запись: kind = 'voice' | 'circle' → File | null
function record(kind) { return new Promise(async res => {
  if (!navigator.mediaDevices || !window.MediaRecorder) { UI.toast('Запись не поддерживается этим браузером', 'err'); return res(null); }
  const video = kind === 'circle'; let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true }, video: video ? { facingMode: 'user', width: 480, height: 480 } : false }); } catch { UI.toast('Нет доступа к микрофону/камере', 'err'); return res(null); }
  const mime = pick(video ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']), rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined), chunks = []; let t0 = Date.now(), send = false, tm;
  const m = UI.modal({ title: video ? '⭕ Видеосообщение' : '🎤 Голосовое сообщение', sticky: true, noFocus: true, onClose: () => { clearInterval(tm); stream.getTracks().forEach(t => t.stop()); rec.state !== 'inactive' && rec.stop(); },
    body: `${video ? '<video id="pv" class="circle" style="margin:auto" muted playsinline autoplay></video>' : ''}<div class="rec" style="justify-content:center"><i></i><span id="tm">0:00</span></div>`,
    buttons: [{ text: 'Отмена', cls: 'alt', fn: () => res(null) }, { text: 'Отправить', fn: () => { send = true; } }] });
  if (video) $('#pv', m.body).srcObject = stream; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.onstop = () => { clearInterval(tm); stream.getTracks().forEach(t => t.stop()); if (send && chunks.length) { const type = (rec.mimeType || mime || (video ? 'video/webm' : 'audio/webm')).split(';')[0]; res(new File(chunks, (video ? 'circle' : 'voice') + extOf(type, video), { type })); } else res(null); };
  rec.start(250); tm = setInterval(() => { const s = (Date.now() - t0) / 1000; $('#tm', m.body).textContent = mmss(s); if (s >= (video ? 60 : 300)) { send = true; m.close(); } }, 300); }); }

// Редактор фото. opts.square — квадратная обрезка (для аватарок). → Blob | null
function editPhoto(file, opts = {}) { return new Promise(res => { const img = new Image(); img.src = URL.createObjectURL(file); img.onerror = () => res(file);
  img.onload = () => { let rot = 0, flip = 1, ratio = opts.square ? 1 : 0, txt = ''; const cv = document.createElement('canvas'), x = cv.getContext('2d'), v = id => +$('#' + id, m.body).value;
    const m = UI.modal({ title: opts.square ? 'Аватарка' : '🖼 Редактор фото', wide: true, sticky: true, onClose: () => res(null), body: `<div class="edit" style="display:flex;flex-direction:column;gap:8px"><div id="cvh" style="text-align:center"></div>
      <div class="line"><small style="width:90px;flex:none">Яркость</small><input type=range id=br min=50 max=150 value=100></div><div class="line"><small style="width:90px;flex:none">Контраст</small><input type=range id=co min=50 max=150 value=100></div>
      <div class="line"><small style="width:90px;flex:none">Насыщ.</small><input type=range id=sa min=0 max=200 value=100></div><div class="line"><small style="width:90px;flex:none">Размытие</small><input type=range id=bl min=0 max=8 value=0></div>
      <div class="line"><small style="width:90px;flex:none">Масштаб</small><input type=range id=zm min=100 max=300 value=100></div><div class="line"><small style="width:90px;flex:none">← →</small><input type=range id=ox min=-100 max=100 value=0></div><div class="line"><small style="width:90px;flex:none">↑ ↓</small><input type=range id=oy min=-100 max=100 value=0></div>
      <div class="line" style="flex-wrap:wrap"><button class="btn alt sm" data-o=r>⟳ Повернуть</button><button class="btn alt sm" data-o=f>⇋ Зеркало</button>${opts.square ? '' : '<button class="btn alt sm" data-a=0>Оригинал</button><button class="btn alt sm" data-a=1>1:1</button><button class="btn alt sm" data-a=1.7778>16:9</button><button class="btn alt sm" data-a=1.3333>4:3</button>'}</div>
      ${opts.square ? '' : '<input id=tx placeholder="Текст на фото">'}</div>`,
      buttons: [{ text: 'Отмена', cls: 'alt', fn: () => res(null) }, { text: opts.label || 'Готово', fn: () => { cv.toBlob(b => res(b), 'image/jpeg', .92); } }] });
    $('#cvh', m.body).appendChild(cv); cv.style.cssText = 'max-width:100%;max-height:46vh;border-radius:10px';
    const draw = () => { const sq = rot % 2, W = sq ? img.height : img.width, H = sq ? img.width : img.height, A = ratio || W / H, z = v('zm') / 100; let sw = W, sh = H; if (W / H > A) sw = H * A; else sh = W / A; sw /= z; sh /= z;
      const sx = (W - sw) / 2 * (1 + v('ox') / 100), sy = (H - sh) / 2 * (1 + v('oy') / 100), k = Math.min(1, 1600 / Math.max(sw, sh)); cv.width = Math.round(sw * k); cv.height = Math.round(sh * k);
      x.save(); x.filter = `brightness(${v('br')}%) contrast(${v('co')}%) saturate(${v('sa')}%) blur(${v('bl')}px)`; x.scale(k, k); x.translate(-sx, -sy); x.translate(W / 2, H / 2); x.rotate(rot * Math.PI / 2); x.scale(flip, 1); x.drawImage(img, -img.width / 2, -img.height / 2); x.restore(); x.filter = 'none';
      if (txt) { x.font = `bold ${cv.width / 12}px sans-serif`; x.fillStyle = '#fff'; x.strokeStyle = '#000'; x.lineWidth = cv.width / 160; x.textAlign = 'center'; x.strokeText(txt, cv.width / 2, cv.height * .9); x.fillText(txt, cv.width / 2, cv.height * .9); } };
    $$('input[type=range]', m.body).forEach(i => i.oninput = draw); const tx = $('#tx', m.body); tx && (tx.oninput = () => { txt = tx.value; draw(); });
    $$('[data-o]', m.body).forEach(b => b.onclick = () => { b.dataset.o === 'r' ? rot = (rot + 1) % 4 : flip *= -1; draw(); }); $$('[data-a]', m.body).forEach(b => b.onclick = () => { ratio = +b.dataset.a; draw(); }); draw(); }; }); }

// Обрезка видео по времени (через запись фрагмента). → File | null
function editVideo(file) { return new Promise(res => { const url = URL.createObjectURL(file), can = HTMLVideoElement.prototype.captureStream || HTMLVideoElement.prototype.mozCaptureStream; let done = false;
  const fin = v => { if (!done) { done = true; res(v); } };
  const m = UI.modal({ title: '🎬 Видео', sticky: true, onClose: () => fin(null), body: `<video src="${url}" controls playsinline style="max-width:100%;border-radius:10px"></video>${can ? '<div class="line"><input id="s" type=number step=0.1 min=0 value=0 placeholder="Начало, с"><input id="e" type=number step=0.1 placeholder="Конец, с"></div><small>Можно обрезать по времени или отправить целиком.</small>' : ''}`,
    buttons: [{ text: 'Отмена', cls: 'alt', fn: () => fin(null) }, { text: 'Целиком', cls: 'alt', fn: () => fin(file) }, can && { text: 'Обрезать', keep: true, fn: async () => { const v = $('video', m.body), s = +$('#s', m.body).value || 0, e = +$('#e', m.body).value || v.duration; if (e <= s) return UI.toast('Конец должен быть позже начала', 'err');
      v.currentTime = s; await new Promise(r => v.onseeked = r); const st = (v.captureStream || v.mozCaptureStream).call(v), ch = [], mime = pick(['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']), mr = new MediaRecorder(st, mime ? { mimeType: mime } : undefined);
      mr.ondataavailable = d => d.data.size && ch.push(d.data); mr.onstop = () => { const t = (mr.mimeType || 'video/webm').split(';')[0]; fin(new File(ch, 'trim' + extOf(t, true), { type: t })); m.close(); }; UI.toast('Обрезка… дождитесь окончания фрагмента'); v.muted = false; mr.start(); v.play(); setTimeout(() => { mr.stop(); v.pause(); }, (e - s) * 1000 + 200); return false; } }].filter(Boolean) });
  const v = $('video', m.body); v.onloadedmetadata = () => { const e = $('#e', m.body); e && (e.value = v.duration.toFixed(1)); }; }); }

// Панель эмодзи / стикеров / GIF
const EMO = { 'Смайлы': '😀😃😄😁😆😅😂🤣🥲☺️😊😇🙂🙃😉😌😍🥰😘😗😙😚😋😛😝😜🤪🤨🧐🤓😎🥸🤩🥳😏😒😞😔😟😕🙁☹️😣😖😫😩🥺😢😭😤😠😡🤬🤯😳🥵🥶😱😨😰😥😓🤗🤔🤭🤫🤥😶😐😑😬🙄😯😦😧😮😲🥱😴🤤😪😵🤐🥴🤢🤮🤧😷🤒🤕🤑🤠😈👿👹👺🤡💩👻💀☠️👽🤖🎃', 'Жесты': '👋🤚🖐✋🖖👌🤌🤏✌️🤞🤟🤘🤙👈👉👆🖕👇☝️👍👎✊👊🤛🤜👏🙌👐🤲🤝🙏✍️💅🤳💪🦾🦵🦶👂👃🧠👀👁👅👄', 'Сердца': '❤️🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝💟', 'Природа': '🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🙈🙉🙊🐔🐧🐦🐤🦆🦅🦉🦇🐺🐗🐴🦄🐝🐛🦋🐌🐞🐜🐢🐍🦎🐙🦑🦀🐠🐬🐳🦈🌵🎄🌲🌳🌴🌱🌿🍀🍁🍂🌺🌸🌼🌻🌞🌝🌙⭐🌟✨⚡🔥🌈☀️⛅☁️❄️💧🌊', 'Еда': '🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍒🍑🥭🍍🥥🥝🍅🥑🍆🥕🌽🌶🥔🍞🥐🧀🍳🥞🥓🍔🍟🍕🌭🌮🌯🥗🍝🍜🍣🍤🍦🍩🍪🎂🍰🍫🍬🍭☕🍵🍺🍷🥂🍸', 'Разное': '⚽🏀🏈⚾🎾🏐🎱🏓🎮🎯🎲🎸🎹🎤🎧🎬🎨🚗🚕🚌🚑🚒🚓🚀✈️🚁⛵🏠🏝🗽🎉🎊🎁🎈🏆🥇💎👑💰📱💻⌨️📷📚✏️📌📎🔑🔒💡⏰' };
const FREE_ST = ['😀', '😂', '🥰', '😎', '😭', '😡', '👍', '🙏', '🎉', '🔥', '❤️', '💩', '🤝', '😴', '🤯', '🥳', '😱', '🤔'];
const gifs = () => { try { return JSON.parse(localStorage.cw_gifs || '[]'); } catch { return []; } };
async function picker(cb, tab = 'emoji') { let perks = { stickers: [], reactions: [] }, active = false; try { const p = await App.api('/api/premium/me'); perks = p.perks; active = p.active; } catch {}
  const m = UI.modal({ title: false, body: '<div class="tabs" style="margin:-12px -16px 0"></div><div id="pb" style="min-height:260px;max-height:50vh;overflow:auto"></div>' }), tabs = $('.tabs', m.body), pb = $('#pb', m.body);
  const render = t => { tab = t; tabs.innerHTML = [['emoji', '😀 Эмодзи'], ['sticker', '🎭 Стикеры'], ['gif', 'GIF']].map(([k, n]) => `<button class="${k === t ? 'on' : ''}" data-t="${k}">${n}</button>`).join(''); $$('button', tabs).forEach(b => b.onclick = () => render(b.dataset.t));
    if (t === 'emoji') { pb.innerHTML = Object.entries(EMO).map(([k, v]) => `<h4>${k}</h4><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(40px,1fr))">${[...new Intl.Segmenter('ru', { granularity: 'grapheme' }).segment(v)].map(s => `<button data-e="${s.segment}" style="font-size:24px">${s.segment}</button>`).join('')}</div>`).join('');
      $$('[data-e]', pb).forEach(b => b.onclick = () => cb.emoji && cb.emoji(b.dataset.e)); }
    if (t === 'sticker') { pb.innerHTML = `<div class="grid">${FREE_ST.map(s => `<button data-s="${s}" style="font-size:40px">${s}</button>`).join('')}${perks.stickers.map(s => `<button data-s="${s}" data-p="1" class="${active ? '' : 'lock'}" style="font-size:40px">${s}</button>`).join('')}</div>${active ? '' : '<small>🔒 Эксклюзивные стикеры — для Premium (в Clipwen он бесплатный: Меню → Premium)</small>'}`;
      $$('[data-s]', pb).forEach(b => b.onclick = () => { if (b.dataset.p && !active) return UI.toast('Включите Premium — это бесплатно', 'err'); m.close(); cb.sticker && cb.sticker(b.dataset.s); }); }
    if (t === 'gif') { const g = gifs(); pb.innerHTML = `<div class="line"><input id="gu" placeholder="Ссылка на GIF (https://…)"><button class="btn sm" id="gs">Отправить</button></div><div class="line"><label class="btn alt sm" style="text-align:center">Загрузить GIF<input type=file accept="image/gif,video/mp4,video/webm,image/webp" hidden id="gf"></label></div>${g.length ? `<h4>Недавние</h4><div class="grid" style="grid-template-columns:repeat(3,1fr)">${g.map(u => `<img src="${E(u)}" data-g="${E(u)}" loading="lazy">`).join('')}</div>` : ''}`;
      const useUrl = u => { const a = [u, ...gifs().filter(x => x !== u)].slice(0, 30); localStorage.cw_gifs = JSON.stringify(a); m.close(); cb.gif && cb.gif({ url: u }); };
      $('#gs', pb).onclick = () => { const u = $('#gu', pb).value.trim(); /^https:\/\/\S+$/.test(u) ? useUrl(u) : UI.toast('Нужна ссылка https://…', 'err'); }; $$('[data-g]', pb).forEach(i => i.onclick = () => useUrl(i.dataset.g)); $('#gf', pb).onchange = e => { const f = e.target.files[0]; if (f) { m.close(); cb.gif && cb.gif({ file: f }); } }; } };
  render(tab); return m; }

App.mods.media = { record, editPhoto, editVideo, picker, EMO };
})();
