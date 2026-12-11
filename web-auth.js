// Вход, регистрация (уникальный юзернейм), 2FA, добавление аккаунта
(() => {
const { $, $$, E, UI } = App, api = App.api;
const form = (reg) => `<h1>Clipwen</h1><div class="muted" style="text-align:center">${reg ? 'Создайте аккаунт' : 'Войдите в аккаунт'}</div>
 ${reg ? `<div class="line"><input id="nm" placeholder="Имя" maxlength=64 autocomplete="given-name"><input id="sn" placeholder="Фамилия (необязательно)" maxlength=64></div>` : ''}
 <div class="line"><input id="un" placeholder="${reg ? 'Юзернейм (уникальный) — a-z, 0-9, _' : 'Юзернейм'}" autocapitalize="off" autocomplete="username" maxlength=32>${reg ? '<button class="btn alt sm" id="rnd" title="Подобрать свободный">🎲</button>' : ''}</div>
 ${reg ? '<small id="uc"></small>' : ''}<input id="pw" type="password" placeholder="Пароль (мин. 6 символов)" autocomplete="${reg ? 'new-password' : 'current-password'}">
 <button class="btn" id="go">${reg ? 'Зарегистрироваться' : 'Войти'}</button><button class="btn alt" id="sw">${reg ? 'Уже есть аккаунт' : 'Создать аккаунт'}</button>`;
function show(reg, host, onDone) { const root = host || $('#app'); root.innerHTML = `<div class="auth" id="authbox">${form(reg)}</div>`; const q = s => $(s, root);
  if (reg) { let t; q('#un').oninput = () => { clearTimeout(t); t = setTimeout(async () => { const v = q('#un').value.trim().toLowerCase(); if (!v) return q('#uc').textContent = ''; const r = await api('/api/username/check?u=' + encodeURIComponent(v), { noauth: true });
      q('#uc').innerHTML = r.ok ? '<span style="color:var(--ok)">✔ Юзернейм свободен</span>' : `<span style="color:var(--danger)">✘ ${E(r.reason)}${r.suggestion ? ` — <a href="#" id="sg">@${E(r.suggestion)}</a>` : ''}</span>`; const sg = q('#sg'); sg && (sg.onclick = e => { e.preventDefault(); q('#un').value = r.suggestion; q('#un').oninput(); }); }, 300); };
    q('#rnd').onclick = async () => { q('#un').value = (await api('/api/username/suggest?base=' + encodeURIComponent(q('#nm').value || 'user'), { noauth: true })).username; q('#un').oninput(); }; }
  q('#sw').onclick = () => show(!reg, host, onDone);
  const go = async () => { try { const body = { username: q('#un').value.trim(), password: q('#pw').value }; if (reg) { body.name = q('#nm').value.trim() || body.username; body.surname = q('#sn').value.trim(); }
      let r = await api(reg ? '/api/register' : '/api/login', { body, noauth: true }); if (r.need_2fa) r = await twofa(r.tmp); if (r) (onDone || App.setSession)(r.token, r.user); } catch (e) { UI.err(e); } };
  q('#go').onclick = go; $$('input', root).forEach(i => i.onkeydown = e => e.key === 'Enter' && go()); }
const twofa = tmp => new Promise(res => { let done = false; UI.modal({ title: '🔐 Код подтверждения', sticky: true, onClose: () => !done && res(null), body: '<div class="muted">Введите 6-значный код из приложения-аутентификатора или резервный код.</div><input id="c" inputmode="numeric" autocomplete="one-time-code" placeholder="123456">',
  buttons: [{ text: 'Войти', fn: async (ov, b) => { try { const r = await api('/api/login/2fa', { body: { tmp, code: $('#c', b).value }, noauth: true }); done = true; res(r); } catch (e) { UI.err(e); return false; } } }] }); });
// Добавление ещё одного аккаунта без выхода из текущего
function addAccount() { const m = UI.modal({ title: 'Добавить аккаунт', body: '<div id="ah"></div>' }); show(false, $('#ah', m.body), (t, u) => { App.saveAccount(t, u); localStorage.cw_token = t; location.reload(); }); $('h1', m.body).remove(); }
App.mods.auth = { show: () => show(false), addAccount };
})();
