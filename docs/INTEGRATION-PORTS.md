# Интеграция портов — точки подключения

Рабочий документ для интегратора. Каждый модуль уже готов и протестирован
изолированно; здесь — что именно подключить в `index.html`, `js/app.js` и CI.
Исходные отчёты портеров: `docs/research/port-notices/*.md` и сообщения лейнов.

Правила: только ES5 (`var`/`function`); на webOS 3.0 / Chromium 38 всё
проверяется установкой; каждый новый тест обязан падать при саботаже.

---

## 1. Теги в `index.html`

Стили — в `<head>` после `css/guide.css`:

```html
<link rel="stylesheet" href="css/dialog.css">
<link rel="stylesheet" href="css/osk.css">
```

Скрипты — перед `<script src="js/app.js">` (после `js/mseplayer.js`):

```html
<script src="js/keys.js"></script>
<script src="js/dialog.js"></script>
<script src="js/osk.js"></script>
<script src="js/hlsprobe.js"></script>
<script src="js/deadlist.js"></script>
<script src="js/awake.js"></script>
<script src="js/names.js"></script>
<script src="js/parental.js"></script>
<script src="js/platform.js"></script>
```

Порядок внутри блока не важен: модули не зависят друг от друга, только от
`window`/DOM, который к моменту вызова уже есть. `js/app.js` объявляет
точки вызова (см. ниже), поэтому он остаётся последним.

---

## 2. Модули и их API

| файл | глобал | назначение | тест |
|---|---|---|---|
| `js/keys.js` | `OrbitKeys` | повторы/удержание OK, стек экранов, геометрия навигации, цифровой буфер | `node js/keys.js --self-test` |
| `js/dialog.js` | `OrbitDialog` | модальный диалог HbbTV-стиля: `open/close/isOpen/handleKey` | `tests/dialog.test.js` |
| `js/osk.js` | `OrbitOSK` | экранная клавиатура ru/en/num (dipcore) | `tests/osk.test.js` |
| `js/hlsprobe.js` | `OrbitHlsProbe.probe` | предварительная проверка HLS (native-совместимость, ранжирование) | `tests/hlsprobe.test.js` |
| `js/deadlist.js` | `OrbitDeadlist.create` | мёртвые потоки: 2 сбоя / 3 дня, cap 300, эвристики провайдера | `tests/deadlist.test.js` |
| `js/awake.js` | `OrbitAwake` | защита от заставки/сна: start/stop/touch/status | `node js/awake.js --self-test` |
| `js/names.js` | `OrbitNames` | человеческие имена каналов (24k-фаззинг против upstream) | `node js/names.js --self-test` |
| `js/parental.js` | `OrbitParental` | PIN-замок + фильтр взрослого/скрытых каналов | `node js/parental.js --self-test` |
| `js/platform.js` | `OrbitPlatform` | выход из приложения на webOS (Luna) | `node js/platform.js --self-test` |

Точные сигнатуры — в шапке каждого файла и в его notice.

---

## 3. Точки вызова в `js/app.js`

Номера строк — на момент отчётов портеров; перед правкой перепроверить
`grep -n`. Все вызовы — только при наличии глобала (`typeof OrbitX !== 'undefined'`),
чтобы приложение не падало, если модуль не загрузился.

### parental (отчёт porter-parental)
- `js/app.js:331` (`initChannels`) — фильтровать ВИДИМЫЙ список через
  `OrbitParental.isVisible(channel)`; полный список хранить без изменений,
  иначе разблокировка не вернёт каналы.
- `js/app.js:1978` (`addChannelsFromPlaylist`) — тот же фильтр при добавлении.
- `js/app.js:1629` (`selectChannel`) — гейт `OrbitParental.needsPin(kind)` /
  `checkPin(pin)` перед показом скрытого.
- `js/app.js:2196` (`searchChannels`) и `js/app.js:2385` (`guide.show`) —
  фильтр видимости.
- `js/app.js:770` (`openSettings`) + `index.html:139` (settings tray) — строки
  ввода/смены PIN. PIN — convenience-lock, не безопасность (см. шапку файла).

### deadlist (отчёт porter-deadlist)
- `js/app.js:1133` (`onMediaFail`) → `noteFail(stableKey, httpStatus, undefined, playlistId)`.
- `js/app.js:1383` (событие `playing`) → `noteSuccess(key, undefined, playlistId)`.
- `js/app.js:416–459` (`renderRail`) и `js/guide.js:731` — бейдж «мёртв»
  по `isDead(key)`.
- Тост об отказе провайдера — `playlistHealth(id).warn` через существующий toast/panel.
- Хранилище — версионный ключ `orbit.deadlist.v1`, `localStorage`-совместимое.

### hlsprobe
- `resolveUrl` — перед отдачей URL нативному `<video>` прогнать
  `OrbitHlsProbe.probe(url)`; отказ — amber-карточка (native-only) или red
  (несовместим), зелёный — сразу играть. Не блокировать MSE-путь (`engine:'mse'`).

### awake
- `start()` при входе в плеер/полноэкранный режим, `stop()` при выходе;
  `touch()` на пультовые события. Не запускать на splash.

### platform
- Кнопка «Выход» в настройках → `OrbitPlatform.exitApp()` вместо `window.close()`.

### names
- `displayName(channel)` при рендере карточек/заголовка плеера; исходное
  `channel.name` не мутировать.

### keys/dialog/osk
- `keys`: счётчики нажатий и OK-hold — подключить в обработчик `keydown`
  до маршрутизации; цифровой буфер — в прямом вводе номера канала.
- `dialog`: `handleKey` — первым в обработчике, пока `isOpen()`; открытие/
  закрытие — вместо самодельных оверлеев (подтверждения удаления и т.п.).
- `osk`: замена нативной клавиатуры в поиске — `OrbitOSK.open(...)`;
  ввод с пульта — через `keys`-буфер.

---

## 4. CI — наборы

В блок «Модульные наборы (baseline + саботаж)» добавить:

```
node tests/keys.test.js
node tests/dialog.test.js
node tests/osk.test.js
node tests/hlsprobe.test.js
node tests/deadlist.test.js
node js/awake.js --self-test
node js/names.js --self-test
node js/parental.js --self-test
node js/platform.js --self-test
```

`tests/test_autofinder.py --self-test` уже добавлен lint-gate.

---

## 5. Уведомления и лицензии

`THIRD_PARTY_NOTICES.md` — свести записи из `docs/research/port-notices/`:
keys (APL-TV), dialog (HbbTV), osk (dipcore), deadlist (TiviBro),
parental (TiviBro), hlsprobe, awake, names, platform, epg/epglive (уже есть).
Для MIT/Apache-2.0 — текст лицензии в `licenses/`, в шапке файла — источник
и список изменений.

---

## 6. Порядок работ

1. Дождаться конца `ux-rework` (владеет `index.html` и `css/`).
2. Внести теги и вызовы одним проходом; после каждого модуля — его тест.
3. `python -I tools/lint.py` — гейт должен остаться зелёным.
4. `node tests/dom.smoke.js` и `node tests/app-integration.test.js` — не сломать
   существующие инварианты (18 каналов, НТВ engine:'mse').
5. Финальный IPK и E2E на эмуляторе.
