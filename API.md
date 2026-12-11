# Clipwen API для разработчиков

Базовый адрес — ваш сервер, например `https://example.com`. Документация доступна по адресу `/docs`.

## 1. Боты (как в Telegram)

1. В приложении: **Меню → Боты и API → Новый бот**. Юзернейм бота обязан заканчиваться на `bot`.
2. Скопируйте токен вида `12:AbCd…`. Все методы вызываются по адресу:

```
https://example.com/api/bot/<ТОКЕН>/<метод>
```

Параметры — query-строкой или JSON-телом (`Content-Type: application/json`). Ответ всегда `{"ok":true,"result":…}` или `{"ok":false,"description":"…"}`.

| Метод | Параметры | Что делает |
|---|---|---|
| `getMe` | — | Данные бота |
| `getUpdates` | `offset`, `limit` | Новые события (long-polling без ожидания). Передайте `offset = последний update_id + 1`, чтобы подтвердить прочитанное |
| `sendMessage` | `chat_id`, `text`, `reply_markup`, `reply_to_message_id` | Отправить сообщение человеку, который **сам написал боту** (защита от спама) |
| `editMessageText` | `message_id`, `text`, `reply_markup` | Изменить своё сообщение |
| `deleteMessage` | `message_id` | Удалить своё сообщение |
| `sendChatAction` | `chat_id` | Показать «печатает…» |
| `answerCallbackQuery` | — | Подтвердить нажатие кнопки |
| `setWebhook` / `deleteWebhook` / `getWebhookInfo` | `url` | Получать события POST-запросом на ваш **публичный** HTTPS/HTTP-адрес (адреса localhost и внутренней сети запрещены) |

**Кнопки под сообщением:**
```json
{"chat_id": 5, "text": "Выберите", "reply_markup": {"inline_keyboard": [[{"text":"Да","callback_data":"yes"},{"text":"Сайт","url":"https://example.com"}]]}}
```

**Обновления (`getUpdates` / webhook):**
```json
{"update_id": 7, "message": {"message_id": 31, "from": {"id": 5, "username": "alice", "first_name": "Алиса"}, "chat": {"id": 5, "type": "private"}, "date": 1760000000, "text": "/start"}}
{"update_id": 8, "callback_query": {"id": "…", "from": {…}, "message": {"message_id": 32, "chat": {"id": 5}}, "data": "yes"}}
```

### Пример: эхо-бот на Node.js 18+
```js
const T = 'ТОКЕН', U = 'https://example.com/api/bot/' + T, call = (m, b) => fetch(`${U}/${m}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b || {}) }).then(r => r.json());
let offset = 0;
setInterval(async () => {
  const { result = [] } = await call('getUpdates', { offset });
  for (const u of result) { offset = u.update_id + 1; if (u.message) await call('sendMessage', { chat_id: u.message.chat.id, text: 'Вы сказали: ' + u.message.text }); }
}, 1500);
```

## 2. REST API пользователя

Получите токен: `POST /api/login {"username","password"}` → `{"token","user"}` (если включена 2FA, ответ `{"need_2fa":true,"tmp"}` → `POST /api/login/2fa {"tmp","code"}`). Дальше заголовок `Authorization: Bearer <token>`. Регистрация: `POST /api/register {"username","name","surname","password"}`.

| Раздел | Маршруты |
|---|---|
| Профиль | `GET/PATCH /api/me`, `POST /api/me/avatar` (multipart `file`), `GET /api/users/:id`, `GET /api/users/search?q=`, `GET /api/username/check?u=` |
| Личные сообщения | `GET /api/dm/:userId`, `POST /api/dm/:userId` (multipart: `type`,`text`,`file`,`reply_to`), `PATCH/DELETE /api/dm/msg/:id`, `POST /api/dm/msg/:id/react|pin`, `POST /api/dm/:userId/read` |
| Группы и каналы | `POST /api/sp`, `GET/PATCH/DELETE /api/sp/:id`, `GET /api/sp/:id/posts`, `POST /api/sp/:id/post`, `POST /api/sp/:id/join`, `GET /api/sp/:id/members`, `GET /api/sp/:id/stats` |
| Чаты | `GET /api/chats`, `POST /api/org/chat` (архив/закреп/папка/без звука), `/api/org/folders` |
| Поиск | `GET /api/search?q=&type=all|users|bots|channels|groups|messages|links|hashtags` |
| Истории | `GET /api/stories/feed`, `POST /api/stories`, `POST /api/stories/:id/view|react|reply|pin|save|repost` |
| Stars | `GET /api/stars/me`, `POST /api/promo`, `GET /api/gifts/catalog`, `POST /api/gifts/send`, `POST /api/gifts/:id/convert` |
| Premium | `GET /api/premium/me`, `POST /api/premium/activate` |
| Безопасность | `POST /api/2fa/setup|enable|disable`, `POST /api/me/password`, `/api/blocks` |

## 3. События реального времени (Socket.IO)

Подключение: `io(url, { auth: { token } })`.

| Событие (сервер → клиент) | Данные |
|---|---|
| `dm:new`, `dm:changed` | `{a, b, id}` — в личном чате появилось/изменилось сообщение |
| `dm:delivered`, `dm:read` | `{by}` — собеседник получил / прочитал |
| `sp:new`, `sp:changed` | `{space | id, …}` — события групп и каналов |
| `typing` | `{from, space, on}` |
| `presence` | `{id, online, last_seen}` — после `presence:watch([ids])` |
| `notify` | `{title, body, chat, url}` — уведомление |
| `call:*` | сигналинг WebRTC (`call:incoming`, `call:signal`, …) |

Клиент → сервер: `typing {to | space}`, `presence:watch [ids]`, `call:invite`, `call:invite-space`, `call:join`, `call:signal`, `call:leave`.

## 4. Ограничения
Частота запросов ограничена (вход, регистрация, отправка, боты — 30 запросов/с на бота). Загрузки до `MAX_UPLOAD_MB` МБ.
