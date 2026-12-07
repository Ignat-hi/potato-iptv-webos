# Порт Enact `packages/webos` → `js/platform.js`

Дата: 2026-12-07. Линия: `porter-platform`.

## Источник и лицензия

- **enactjs/enact**, ветка `master`, коммит
  `882f16220af7eb13b0d883010edf522d48c39000`.
  - `packages/webos/platform/platform.js` — 4 290 байт;
  - `packages/webos/application/application.js` — 3 011 байт;
  - `packages/webos/keyboard/keyboard.js` — 502 байта;
  - `packages/webos/lastInputType/lastInputType.js` — 491 байт;
  - `packages/webos/LS2Request/LS2Request.js` — **не переносился**
    (promise/job-обёртка; `js/luna.js` уже даёт callback-транспорт).
- Лицензия: **Apache License 2.0**. Файла `NOTICE` в репозитории нет.
  Copyright (c) 2012-2025 LG Electronics — строка из `README.md`, раздел
  «Copyright and License Information». Полный текст лицензии —
  `licenses/Apache-2.0.txt`, файл входит в `.ipk`.
- Apache-2.0 §4(b): `js/platform.js` — **изменённый** файл; изменения
  перечислены ниже. Шапка файла содержит стандартное уведомление
  Apache-2.0 с copyright LG Electronics.

## Что именно перенесено

| Upstream | Взято | Не взято |
|---|---|---|
| `platform/platform.js` | таблица `WEBOS_VERSIONS` (Chrome 38→3, 53→4, 68→5, 79→6, 87→22, 94→23, 108→24, 120→25, 132→26), порядок regex'ов (точная таблица → `Web0S;.*Chrome/(\d+)` → `Web0S;`), логика `parseUserAgent` (`SmartTV` → `tv`; иначе `deviceInfo` → `open`/`unknown`, вызов `stageReady`), кеш `detect()` | экспорт `parseUserAgent` и объект `platform` с getter'ами `tv/open/unknown/chrome`; `parseUserAgent` слит в `detect(ua)` |
| `application/application.js` | только `platformBack()` | `fetchAppId`, `fetchAppInfo`, `fetchAppRootPath` — приложению не нужны, у него свои XHR/идентификатор |
| `keyboard/keyboard.js` | `isKeyboardVisible()` | — |
| `lastInputType/lastInputType.js` | URI `luna://com.webos.surfacemanager/getLastInputType`, `subscribe: true` | `LS2Request` и promise-семантика |

## Изменения относительно upstream

1. **Strict ES5.** `const`/`let`, стрелки, `??`, optional chaining, spread,
   `Object.keys`, `Array.prototype.map/forEach` заменены на `var`, `function`,
   обычные циклы и `typeof`-проверки. Проверено `acorn --ecma5`.
2. **Один глобал вместо ES-модулей.** `export default` / `export {}` →
   `window.OrbitPlatform`; всё тело — IIFE. Внутренняя фабрика
   `createPlatform(scope)` не экспортируется и существует только для
   self-test'а с фейковыми окнами.
3. **`detect(ua)`** — upstream `detect()` не принимал аргумент, а
   `parseUserAgent` был отдельным экспортом. Здесь явная строка UA
   разбирается без чтения и без записи в кеш; без аргумента — кешируется.
   Возвращаемый объект всегда содержит `webos`, при отсутствии окна/системы
   — `{webos: false, unknown: true}`.
4. **`platformBack()` расширен.** Upstream: `webOSSystem ?? PalmSystem` и
   вызов `platformBack`, если он есть. Здесь цепочка
   `window.webOSSystem.platformBack` → `window.webOS.platformBack` →
   `window.PalmSystem.platformBack` → `window.close()`. Каждый шаг в
   `try/catch`; отсутствующий или бросивший метод передаёт управление
   следующему; наружу не бросается ничего. Возврат — `Boolean`: `true`,
   если какой-то механизм был вызван, `false` — если не нашлось ни одного
   или единственный кандидат бросил.
5. **`isKeyboardVisible()` возвращает строгий Boolean.** Upstream отдавал
   значение свойства как есть (`undefined`, если свойства нет); для гейтов
   это неудобно.
6. **`getLastInputType(callback, luna?)`** — callback-транспорт вместо
   `new LS2Request().send(...)`. По умолчанию `window.OrbitLuna`; вызывающий
   может передать объект с `subscribe(uri, params, onData, onFail)` или
   `request(...)`. `subscribe` предпочтительнее. `callback(type, data)`
   вызывается на каждое обновление подписки; при отказе сервиса, отсутствии
   моста/метода или непригодном ответе — один раз `callback(null, data)`.
   Исключение из callback'а потребителя гасится. Возвращается handle
   транспорта (с `cancel()`) либо `null`. Ничего не бросает.
7. **Self-test внутри файла.** `node js/platform.js --self-test` — тихий
   прогон, код выхода 1 при провале; `node js/platform.js` — подробный.
   Upstream-тестов в этих четырёх файлах нет; harness написан с нуля на
   фейковых scope'ах, без fs/vm/сети.

## Не проверено на устройстве

- **Сервис `luna://com.webos.surfacemanager/getLastInputType` — частный.**
  В документации webOS OSE у `com.webos.surfacemanager` этого метода нет.
  On-device атлас `ohmybahgosh/WEBOS-LUNA-SEND-ATLAS` видел его на webOS TV
  7.0, но поля ответа там помечены `inferred` и не описаны. Доступность и
  формат ответа на **webOS 3.0 (OLED55E6V, прошивка 05.70.45) не
  подтверждены**. Если сервис отсутствует или закрыт ACG, `js/luna.js`
  отдаст `onFail`, модуль вызовет `callback(null, data)`, и приложение
  останется на эвристике `mouseover`.
- Имя поля ответа принято `lastInputType` (как в имени метода Enact), с
  запасным `inputType`. Возможные значения (`remote`, `mouse`, `keyboard`,
  `gamepad`?) не документированы — модуль передаёт строку как есть.
- `webOSSystem.stageReady` и `deviceInfo.platformVersionMajor/Minor`
  относятся к open webOS и на TV-ветке не исполняются; на E6V не
  проверялись.
- UA E6V должен содержать `Web0S; ... Chrome/38...` → `version === 3`.
  Если прошивка отдаёт другой Chrome major, сработает generic-фолбэк
  (`webos: true`, `chrome: N`, без `version`), и `isWebOS3()` вернёт false.

### Что проверить на E6V

1. В Dev Mode shell: `luna-send -n 1 -f
   luna://com.webos.surfacemanager/getLastInputType '{}'` — существует ли
   метод, что в ответе (`returnValue`, поле типа, значения для пульта и
   мыши).
2. Подписка: `luna-send -i -f ... '{"subscribe":true}'` — приходят ли
   обновления при переключении «пульт ↔ мышь».
3. Доступность из обычного web-приложения (ACG: `surfaces.status`,
   `private`, `all`) — не требуется ли привилегий.
4. В консоли приложения: `OrbitPlatform.detect()` и
   `OrbitPlatform.version` — ожидается `webos:true, tv:true, chrome:38,
   version:3`.
5. `OrbitPlatform.isKeyboardVisible()` при открытой системной клавиатуре
   (поиск/URL) — `true`, после закрытия — `false`.

## Интеграция (файл сам ничего не подключает)

- `index.html`: новый `<script src="js/platform.js"></script>` поставить
  перед `js/app.js` (сейчас `app.js` — строка 197). Порядок с `js/luna.js`
  (строка 194) не критичен: транспорт `OrbitLuna` ищется в момент вызова,
  но для читаемости — после `luna.js`.
- `js/app.js:1807` `exitApp()`: заменить пару `window.close()` /
  `window.webOS.platformBack` на
  `if (window.OrbitPlatform && window.OrbitPlatform.platformBack()) { return; }`
  и оставить `toast(...)` только при `false`.
- `js/app.js:611` (`bindMouse` → `S.pointerActive`) и
  `js/app.js:2757-2765` (`pointerPing`): `getLastInputType` может
  выставлять «пульт активен» по `type !== 'mouse'`; текущую эвристику
  (3 с без `mousemove`, сброс на `keydown`, строка 2802) **сохранить как
  фолбэк** — сервис на 3.0 не подтверждён.
- Логирование: модуль пишет только при `window.ORBIT_DEBUG`, тем же
  префиксом `orbit:`, что `note()` в `js/app.js:58`.
- `tools/build_ipk.py` кладёт в пакет все файлы приложения, отдельная
  запись для `js/platform.js` не нужна.

## Проверки

```
node js/platform.js --self-test
passed: 157, failed: 0, checks: 157
RESULT: PASS
```

Саботаж: 28 мутаций (таблица версий, порядок regex, `SmartTV`, кеш,
`isWebOS3`, порядок и фолбэки `platformBack`, `this`, Boolean клавиатуры,
URI, `subscribe`/`request`, поля ответа, отсутствие моста, исключения
callback'а, дедупликация отказа) — **28 убито, 0 выжило**. Мутации
применялись к копиям файла во временном каталоге вне репозитория; каждый
вариант ронял хотя бы одну проверку.

Файл: `js/platform.js`, 32 375 байт, sha256
`7e7264af524fe353d34fd2fca95e7b3c3c1b0d3099298cb65adf4d387a734789`
(пересчитать после любых изменений файла).

## Предлагаемый блок для `THIRD_PARTY_NOTICES.md`

`THIRD_PARTY_NOTICES.md` в этой линии не редактировался (запрет на
изменение существующих файлов). Добавить в раздел
«Apache-2.0 — код переведён и изменён»:

```markdown
- **enactjs/enact** — https://github.com/enactjs/enact
  (Apache License 2.0, Copyright (c) 2012-2025 LG Electronics), коммит
  `882f16220af7eb13b0d883010edf522d48c39000`.
  - `js/platform.js` — ES5-перевод и доработка четырёх файлов
    `packages/webos/platform/platform.js`,
    `packages/webos/application/application.js` (только `platformBack`),
    `packages/webos/keyboard/keyboard.js`,
    `packages/webos/lastInputType/lastInputType.js`. Файл **изменён**:
    ES-модули заменены на один глобал `window.OrbitPlatform`, современный
    синтаксис переписан на strict ES5, `platformBack` получил цепочку
    `webOSSystem -> webOS -> PalmSystem -> window.close()`, `lastInputType`
    переведён на callback-транспорт `OrbitLuna`, добавлен self-test.
  - Полный текст Apache License 2.0 — `licenses/Apache-2.0.txt`; файл
    входит в `.ipk`. Шапка `js/platform.js` содержит уведомление
    Apache-2.0 и copyright LG Electronics.
```
