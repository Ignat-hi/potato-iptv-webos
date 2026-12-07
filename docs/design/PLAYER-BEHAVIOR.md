# Player behaviour — уход из плеера, мини-плеер, выход и кнопка «Плейлист»

Дата: 2026-12-07. Полоса: ux-player (ROADMAP #17).
Модуль: `js/pipmode.js` (`window.OrbitPip`). Тесты: `tests/pipmode.test.js`.
Этот документ — точная инструкция для integration-полосы: модуль и тесты уже
готовы, `js/app.js`, `index.html` и `css/style.css` не редактировались.

Проверка модуля:

```
node tests/pipmode.test.js ./js/pipmode.js            # 140 проверок
node tests/pipmode.test.js ./js/pipmode.js --self-test # baseline + 19 мутантов
```

Номера строк ниже — на момент написания; функции ищутся по именам, app.js
правится параллельно другими полосами.

---

## 1. Задача

1. Уход с экрана плеера в меню не должен оставлять канал орущим из-под меню
   без картинки. Два разрешённых поведения:
   - `pause` (по умолчанию) — поток ставится на паузу;
   - `pip` — тот же `#video-wrap` сжимается в угол поверх меню и звучит ровно
     на −50 % (громкость элемента = base × 0.5).
2. Крестик в шапке панели (`#panel-close`) закрывает **приложение**, а не
   панель. Порядок стратегий: `OrbitPlatform.exit()` → Luna
   `applicationManager/close` → `window.close()`.
3. Кнопка «Плейлист» (`#ctl-list`) в плеере сейчас дублирует «Дом»
   (`#ctl-home`): обе ветки `act()` падают в `openPanel()`. Нужен отдельный
   маршрут, чтобы «Дом» мог уйти на лендинг (ROADMAP #11), а «Плейлист»
   остался входом в ряд каналов.

Ограничения платформы: ES5, Chromium 38, без CSS-переменных, без второго
`<video>`, только `transform`/`opacity`.

---

## 2. Состояния

```
                        leavePlayer()  (behavior='pause', поток играет)
   attached ───────────────────────────────────────────────► away/paused
      ▲                                                          │
      │        returnToPlayer() {pausedByMenu:true}              │
      └──────────────────────────────────────────────────────────┘

                        leavePlayer()  (behavior='pip', поток играет)
   attached ───────────────────────────────────────────────► away/pip
      ▲                                     volume = base × 0.5,
      │                                     класс orbit-pip на #screen-player
      │        returnToPlayer() {wasPip:true}
      └──────────────────────────────────────────────────────────┘
                                     volume = base, класс снят
```

Стрелки — вызовы модуля; app.js зовёт `leavePlayer()` из `showScreen()`,
когда активный экран меняется с `player` на любой другой, и
`returnToPlayer()`, когда возвращается на `player` (не со сплэша).

| Ситуация | `leavePlayer()` | Состояние |
|---|---|---|
| поток играет, `pause` | `pause()`, `action:'paused'` | away/paused |
| поток играет, `pip`, разметка есть | `volume=base*0.5`, класс `orbit-pip`, `action:'pip'` | away/pip |
| поток уже стоит (`paused`/`ended`) | `action:'none'`, причина `not-playing` | без изменений |
| открыта карточка ошибки (`errorMode`) | `action:'none'`, причина `error` | без изменений |
| нет `<video>` | `action:'none'`, причина `no-video` | без изменений |
| нет `#screen-player`/`#video-wrap` | честная деградация в паузу, `behavior:'pause'`, причина `no-elements` | away/paused |
| повторный `leavePlayer()` в away/pip | звук не делится второй раз | away/pip |
| `behavior` сменили с `pip` на `pause`, пока стоим в углу | звук восстановлен, класс снят, затем пауза | away/paused |

Возврат (`returnToPlayer`) синхронный, без таймеров:

- `restored: true` — громкость вернулась к base (или был PIP);
- `wasPip: true` — снят класс и transform;
- `pausedByMenu: true` — поток был поставлен на паузу именно меню; app.js
  решает, возобновлять ли (см. §5). Флаг одноразовый: второй возврат даёт
  `false`.

`abort()` = возврат без намерения продолжать: громкость восстановлена, PIP
снят, `pausedByMenu:false`. Для карточки ошибки и закрытия приложения.

Настройки переживают перезапуск (localStorage): `orbit.leave` —
`'pause'|'pip'` (по умолчанию `pause`), `orbit.pip.corner` —
`'br'|'bl'|'tr'|'tl'` (по умолчанию `br`). `setBehavior('bogus')` и
`setCorner('center')` ничего не пишут и возвращают действующее значение.

---

## 3. Геометрия мини-плеера

`#stage` — дизайн-бокс 1920×1080, JS масштабирует его под окно
(`fitStage()`), поэтому вся геометрия задана в этих координатах и не зависит
от разрешения телевизора.

| Параметр | Значение | Комментарий |
|---|---|---|
| ширина | 480 | ровно ¼ сцены, `scale = 480/1920 = 0.25` |
| высота | 270 | производная: `width × 1080/1920` |
| safe-area отступ | 48 | с каждой стороны от выбранного угла; UI приложения живёт на 56–88 px |
| origin | `0 0` | `transform-origin` на `#video-wrap` |
| transform | `translate3d(x, y, 0) scale(0.25)` | `-webkit-transform` дублируется |

| Угол | x | y |
|---|---|---|
| `br` (по умолчанию) | 1392 | 762 |
| `bl` | 48 | 762 |
| `tr` | 1392 | 48 |
| `tl` | 48 | 48 |

`controller.geometry()` возвращает
`{corner, x, y, width, height, scale, margin}`; `setCorner()` / `setBehavior()`
— единственные сеттеры, `width`/`margin` задаются опциями `create({width,
margin})` (для QA и будущей настройки; в приложении пока дефолты).

### Как это нарисовано

`#video-wrap` не переезжает в DOM и не дублируется: меняется только его
transform. Второй `<video>` не создаётся никогда — MSE-инстанс и нативный
`src` продолжают работать с тем же элементом.

Модуль один раз инжектирует `<style id="orbit-pip-style">` в `<head>`:
CSS-файл принадлежит другой полосе, а класс должен жить ровно столько,
сколько длится мини-плеер.

```css
#screen-player.orbit-pip {
  opacity: 1; visibility: visible; z-index: 4;
  background: transparent; pointer-events: none;
  -webkit-transition: none; transition: none;
}
#screen-player.orbit-pip .hdr,
#screen-player.orbit-pip .ctlbar,
#screen-player.orbit-pip .hdiv,
#screen-player.orbit-pip .tray,
#screen-player.orbit-pip .twbar { display: none; }
#screen-player.orbit-pip #video-wrap {
  -webkit-transform-origin: 0 0; transform-origin: 0 0;
  -webkit-transition: -webkit-transform 240ms cubic-bezier(.2,.7,.3,1);
  transition: transform 240ms cubic-bezier(.2,.7,.3,1);
  box-shadow: 0 0 0 8px rgba(242,229,204,.22); /* 2 px после scale */
}
```

Почему так, а не «поднять панель»:

- `.screen` в покое имеет `opacity:0; visibility:hidden`, а панель — сплошной
  чёрный фон. Поэтому PIP-экран обязан быть видимым **и** выше панели.
- Класс `orbit-pip` намеренно **не** добавляет `is-active`: `rebuildZones()`
  в app.js собирает зоны только с активных экранов, иначе кнопки плеера
  попали бы в зоны панели.
- `z-index: 4` — выше панели (2), ниже карточки ошибки (24), лотков (40)
  и OLED-затемнения (45). Мини-плеер не перекрывает модальные поверхности.
- `pointer-events:none` — «дыра» над меню не ловит мышь Magic Remote.
- Уход в угол — 240 ms; возврат — родной кроссфейд `.screen` (180 ms),
  отдельной анимации роста нет: экран проявляется уже полноэкранным.
- `#banner` и `#spinner` живут внутри `#video-wrap` и сжимаются вместе с ним.
  Панель timewarp (`#tw-bar`) дополнительно скрыта правилом `.twbar`: на
  практике она и так невидима (включается только на паузе живого MSE,
  `twVisible()`), но мини-плеер не должен зависеть от этого совпадения.
- Любая новая хром-панель, добавленная внутрь `#screen-player`, обязана
  попасть в этот список скрытия (`.hdr`, `.ctlbar`, `.hdiv`, `.tray`,
  `.twbar`), иначе она всплывёт над меню вместе с мини-плеером.

---

## 4. Громкость и mute

- В момент ухода в PIP модуль запоминает `base = clamp(video.volume, 0, 1)`
  и ставит `video.volume = base * 0.5` — ровно −50 %, без округления.
- `base` запоминается **один раз**: повторный `leavePlayer()` в PIP не делит
  звук ещё раз (иначе 0.5 → 0.25).
- `video.muted` модуль не трогает. Выключенный звук остаётся выключенным;
  громкость элемента всё равно halved, и после `unmute` мини-плеер звучит
  тише. На возврате `volume = base`, `muted` — как был.
- Если base = 0, applied = 0 (нулевая громкость остаётся нулевой).
- Клавиши громкости телевизора управляют TV-аудио, а не `video.volume`:
  PIP −50 % считается от того значения, которое выставило приложение
  (обычно 1.0; отдельного микшера в app.js нет).
- `toggleMute()` в app.js при включении звука поднимает `volume` до 1 только
  если он был ровно 0. В PIP (volume = base×0.5) включение mute обратно
  оставит 0.5 — это ожидаемо, возврат в плеер восстановит base.

---

## 5. Точный патч app.js для integration-полосы

### 5.1. Подключение модуля

`index.html`, перед `js/app.js`:

```html
<script src="js/oled.js"></script>
<script src="js/pipmode.js"></script>   <!-- + эта строка -->
<script src="js/app.js"></script>
```

app.js обращается к модулю защитно (`window.OrbitPip && ...`), поэтому
порядок не критичен, но до app.js — правильно.

### 5.2. Уход и возврат — единственная точка, `showScreen()`

Патч вставляется в `showScreen()` (сейчас ~строка 829) сразу после
переключения классов и **до** `syncTimewarp()`/`rebuildZones()`; `prev`
нужно запомнить первой строкой. Так возврат снимает паузу раньше, чем
`syncTimewarp()` решит, показывать ли полосу буфера, — лишней вспышки
timewarp на возврате не будет.

```js
function showScreen(name) {
  var prev = S.screen;                 /* + новая строка */
  S.screen = name;
  removeClass($('screen-splash'), 'is-active');
  removeClass($('screen-player'), 'is-active');
  removeClass($('screen-panel'), 'is-active');
  addClass($('screen-' + name), 'is-active');

  /* + новый блок: уход/возврат живого канала */
  if (prev === 'player' && name !== 'player') {
    leavePlayerForMenu();
  } else if (name === 'player' && prev !== 'player' && prev !== 'splash') {
    returnToPlayerFromMenu();
  }

  /* панель timewarp принадлежит плееру: на панели каналов её нет */
  syncTimewarp();
  rebuildZones();
  showUi();
}
```

Новые функции — рядом с `goPlayer()`/`openPanel()`:

```js
/* Уход с плеера: модуль сам решает пауза или мини-плеер. */
function leavePlayerForMenu() {
  if (!window.OrbitPip) { return; }
  var r = window.OrbitPip.leavePlayer({ errorMode: S.errorMode });
  /* Модуль поставил поток на паузу в обход togglePlay(): синхронизируем
     состояние и сторож, иначе кнопка PLAY покажет «пауза», а watchdog
     уведёт «молчащий» поток на резерв. */
  if (r.action === 'paused') {
    S.paused = true;
    clearTimeout(S.timers.watchdog);
    clearStallWatch();
    setSpinner(false);
    markPlayButton();
  }
}

/* Возврат на плеер: восстановить звук и, если меню само поставило паузу,
   продолжить эфир. */
function returnToPlayerFromMenu() {
  if (!window.OrbitPip) { return; }
  var r = window.OrbitPip.returnToPlayer();
  if (!r.pausedByMenu) { return; }   /* PIP не ставил паузу */
  var v = videoEl();
  if (!v || !S.paused) { return; }   /* канал уже переключили/запустили */
  try { v.play(); } catch (e) { note(e); }
  S.paused = false;
  if (!S.playing) { armWatchdog(); }
  markPlayButton();
}
```

`syncTimewarp()` в `showScreen()` вызывается уже после этого блока и увидит
`S.paused === false`, поэтому полоса буфера не мелькнёт.

Почему не `togglePlay()`: он показывает тост «Плей» и сам зовёт
`armWatchdog`; на возврате из меню тост — лишний шум. Код выше повторяет
play-ветку `togglePlay()` без тоста. Если тост приемлем, можно заменить тело
`returnToPlayerFromMenu` на `if (r.pausedByMenu && S.paused) { togglePlay(); }`
— поведение то же.

Проверка «канал уже переключили» обязательна: выбор канала на панели
(`selectChannel` → `playCurrent` → `goPlayer`) сбрасывает `S.paused` в
`false`; без guard `togglePlay()` поставил бы новый канал на паузу.

Крючок в `showScreen` покрывает и панель каналов, и будущий лендинг, и
любой новый полноэкранный маршрут. Он же срабатывает на стрелку ВНИЗ из
плеера (`nav()` → `openPanel()`), а не только на кнопки «Дом»/«Плейлист».
Если «Плейлист» когда-нибудь станет оверлеем (а не экраном),
`leavePlayer()`/`returnToPlayer()` придётся звать явно в его open/close.

### 5.3. Крестик панели `#panel-close` → закрыть приложение

Сейчас в `act()`, ветка `zone === 'header'` (~строка 2190):

```js
if (el.id === 'panel-close') { goPlayer(); return; }
```

Патч:

```js
if (el.id === 'panel-close') { quitFromHeader(); return; }
```

Новая функция рядом с `exitApp()` (~строка 2446):

```js
/* Крестик панели закрывает приложение, а не возвращает в плеер. */
function quitFromHeader() {
  if (!window.OrbitPip) { exitApp(); return; }  /* старый билд без модуля */
  if (window.OrbitPip.quitApp() === 'none') {
    toast('Выход: закройте приложение кнопкой Home');
  }
}
```

Рекомендуется тем же телом заменить `exitApp()` (BACK из шапки плеера):
сейчас он пробует `window.close()` первым и не пробует Luna; после замены
BACK и крестик идут одним маршрутом.

```js
function exitApp() {
  if (window.OrbitPip) {
    if (window.OrbitPip.quitApp() === 'none') {
      toast('Выход: закройте приложение кнопкой Home');
    }
    return;
  }
  /* ... старый фолбэк: window.close() → webOS.platformBack() → toast ... */
}
```

BACK с панели каналов при этом остаётся «назад в плеер» (`goBack()`:
`if (S.screen === 'panel') { goPlayer(); return; }`) — закрытие только по
крестику, как просил оператор.

`quitApp()` возвращает имя сработавшей стратегии:

| Возврат | Что вызвано |
|---|---|
| `'platform.exit'` | `window.OrbitPlatform.exit()`, если метод есть и не вернул `false` |
| `'luna.close'` | `OrbitLuna.request('luna://com.webos.applicationManager/close', {id:'com.orbit.iptv'})` вернул handle |
| `'window.close'` | `window.close()`; также сюда уводит синхронный/асинхронный отказ Luna |
| `'none'` | ни `window.close`, ни мост недоступны (или close бросил) |

Детали:

- `OrbitLuna.available` — живой getter; при `false` (браузер/эмулятор без
  PalmServiceBridge) Luna не вызывается вовсе.
- `applicationManager/close` не входит в публичный API webOS 3.0 (в app.js
  это уже отмечено). Поэтому отказ сервиса (`returnValue:false`) в `onFail`
  уводит в `window.close()`; стратегия при этом уже отрапортована как
  `luna.close` — приложение закрывается фолбэком.
- `OrbitPlatform.exit` в текущем `js/platform.js` **нет** (там
  `platformBack()`). Стратегия просто пропускается. Если integration-полоса
  захочет её включить, однострочный патч в `js/platform.js`:
  `OrbitPlatform.exit = OrbitPlatform.platformBack;` — но это файл другой
  полосы, решение за интеграцией.
- `appId` настраивается: `quitApp({appId:'com.example.app'})`; по умолчанию
  `'com.orbit.iptv'` (appinfo.json).

### 5.4. Кнопка «Плейлист» — разделение маршрутов

Сейчас (~строка 2181):

```js
if (zone === 'player') {
  if (el.id === 'ctl-play') { togglePlay(); return; }
  openPanel();               /* дом и плейлист ведут в панель каналов */
  return;
}
```

Патч:

```js
if (zone === 'player') {
  if (el.id === 'ctl-play') { togglePlay(); return; }
  if (el.id === 'ctl-list') { openPlaylist(); return; }  /* ПАТЧ: плейлист */
  openPanel();                                           /* ctl-home: дом */
  return;
}
```

И функция рядом с `openPanel()`:

```js
/* «Плейлист» — это ряд каналов (#rail) на экране панели. Отдельный вход
   нужен, чтобы «Дом» мог уйти на лендинг (ROADMAP #11), не меняя маршрут
   списка. Пока лендинга нет, обе кнопки открывают панель, но точки входа
   уже разные: лендинг меняет только ветку ctl-home. */
function openPlaylist() {
  openPanel();
}
```

Честно о состоянии: **полного визуального различия кнопок сегодня быть не
может** — в приложении нет третьего экрана, а «плейлист» и есть панель с
рядом каналов (README: «Стрелка ВНИЗ или кнопка „плейлист“»). Патч устраняет
причину бага — один общий fallthrough — и фиксирует разные маршруты. Когда
лендинг появится, `ctl-home` меняется на `openHome()`, `ctl-list` не
трогается.

Опция, если различие нужно немедленно: `openPlaylist()` может сбрасывать
фильтр избранного перед открытием панели (`S.favoritesOnly = false` +
`refreshRail()`/`syncFavoritesButton()`), тогда «Плейлист» всегда показывает
весь список. Это меняет UX без решения оператора — в патч по умолчанию не
входит.

Отдельный helper в `js/pipmode.js` для этой кнопки не добавлен намеренно:
действие — навигация app.js, а обёртка вокруг `openPanel()` только добавила
бы слой. Полезный helper здесь уже есть — `leavePlayer()`, который
`openPanel()` получает через крючок `showScreen()`.

### 5.5. Карточка ошибки — оборвать PIP

В `showError()` (~строка 1903), сразу после `v.pause()`:

```js
var v = videoEl();
if (v) { try { v.pause(); } catch (e) { note(e); } }
if (window.OrbitPip) { window.OrbitPip.abort(); }   /* + новая строка */
```

`abort()` вернёт громкость к base и снимет класс `orbit-pip`: иначе
следующий канал, запущенный из панели, унаследует −50 % до возврата в плеер.
Карточка ошибки (`z-index:24`) и так перекрывает мини-плеер, но звук и
состояние должны быть чистыми.

### 5.6. Опционально: строка настройки «Уход из плеера»

Модуль только хранит настройку; UI — за полосой настроек. Если строка
добавляется в `#settings-tray` (`index.html`):

```html
<button class="q-pill fz-settings" data-setting="leave" type="button">
  <span class="q-label">Уход из плеера</span><span class="q-value">Пауза</span>
</button>
```

`syncSettings()` (~строка 2130):

```js
if (what === 'leave') {
  cell.textContent = (window.OrbitPip && window.OrbitPip.behavior() === 'pip')
    ? 'Мини-плеер' : 'Пауза';
}
```

`act()`, ветка `zone === 'settings'`:

```js
if (what === 'leave') {
  var pipOn = window.OrbitPip && window.OrbitPip.behavior() === 'pip';
  if (window.OrbitPip) { window.OrbitPip.setBehavior(pipOn ? 'pause' : 'pip'); }
  syncSettings();
  return;
}
```

Копирайт — существительные без глаголов: «Пауза» / «Мини-плеер».

---

## 6. Крайние случаи

### 6.1. Карточка ошибки
Модуль отказывается включать PIP при `errorMode: true` (мёртвый поток в углу
не нужен). `showError()` вызывает `abort()` (§5.5). Если ошибка случилась,
когда зритель уже в меню с PIP, карточка появляется поверх (`z-index:24`),
PIP снимается, звук восстанавливается.

### 6.2. Нативный путь против MSE
- **MSE (hls.js/MediaSource)**: видео — обычный DOM-слой композитора,
  transform предка масштабирует картинку предсказуемо. Это основной путь
  проверки в эмуляторе.
- **Нативный HLS (`<video src>`/platform pipeline)**: на части прошивок
  webOS 3.0 видео отдаётся в отдельный аппаратный слой, который может
  игнорировать CSS-transform. Тогда PIP либо останется полноэкранным, либо
  даст чёрный прямоугольник. Модуль это не детектирует.
  - Обязательная проверка на E6V: нативный канал → уйти в панель с
    `behavior='pip'` → мини-плеер виден и уменьшен?
  - Если нет — переключить `leaveBehavior` на `pause` (глобально или для
    нативных каналов) либо гнать H.264+AAC через MSE.
  - Эмулятор (софт-декод) этот случай не воспроизводит и доказательством не
    является.

### 6.3. OLED / screen off
`js/oled.js` считает видео живым только при
`#screen-player.is-active` (`videoIsPlaying()`). PIP намеренно не ставит
`is-active` (см. §3), поэтому меню с мини-плеером для OLED — статичный экран:

- 90 s без пульта → затемнение 28 %, 5 min → 55 %, 20 min → полностью
  чёрный экран (там же и мини-плеер);
- `#oled-dim` имеет `z-index:45` и затемняет PIP вместе с меню;
- pixel shift продолжает двигать общий слой `#oled-shift`, в котором лежат
  и меню, и мини-плеер (инжектированные селекторы идут по `#screen-player`,
  а не `#stage > ...`, поэтому перенос в `#oled-shift` их не ломает).

Это осознанное поведение: меню статично, защита панели важнее. Если оператор
захочет, чтобы живой PIP не затемнялся, integration добавляет таймер:
`if (OrbitPip.isPipActive()) { OrbitOled.simulateActivity(); }` раз в ~30 s.
Без решения оператора не включаем — это меняет существующую защиту OLED.

### 6.4. Пауза и «стоящий» поток
Если зритель сам поставил паузу и ушёл в меню, `leavePlayer()` вернёт
`action:'none'` (`not-playing`) — ничего не меняется, кадр остаётся на
скрытом экране плеера. Возврат не возобновляет: `pausedByMenu:false`,
решение остаётся за зрителем.

### 6.5. Переключение канала из меню
- **Pause-режим**: выбор канала на панели запускает `playCurrent()` при
  `S.paused=false`; возврат в плеер видит `pausedByMenu:true`, но guard
  `!S.paused` не даёт поставить новый канал на паузу.
- **PIP-режим**: новый поток стартует с унаследованной громкостью
  `base×0.5` (app.js не сбрасывает `video.volume` при смене URL). Это
  ожидаемо: мини-плеер должен звучать тихо и после переключения. Возврат
  восстановит base.

### 6.6. Закрытие приложения в PIP
`quitApp()` не обязан снимать PIP: окно уходит целиком. Если стратегия
вернула `'none'` и приложение осталось жить, состояние PIP не тронуто —
крестик можно нажать снова.

### 6.7. Гид, поиск и лоток настроек — это оверлеи, а не экраны
`openGuide()`, `openSearch()` и `openSettings()` не меняют `S.screen`:
плеер остаётся активным, видео продолжает играть под оверлеем. Крючок
`showScreen()` поэтому их не трогает, и текущее поведение сохраняется.
Если оператор захочет паузу и для них, integration добавляет явные вызовы:
`leavePlayerForMenu()` в open и `returnToPlayerFromMenu()` в close (для гида
— с сохранением `guideReturn`). По умолчанию не включаем: это меняет
привычный сценарий «гид поверх эфира» и требует решения, а не догадки.

### 6.8. Нет разметки / старый билд
Если `#screen-player` или `#video-wrap` отсутствуют (урезанная сборка),
PIP деградирует в паузу с `reason:'no-elements'`. Если не подключён сам
модуль, app.js работает по-старому (`window.OrbitPip` проверяется).

---

## 7. API модуля (сводка)

```js
var pip = OrbitPip.create({
  window: window,          // для localStorage/close/OrbitPlatform/OrbitLuna
  document: document,
  storage: window.localStorage, // можно null — настройки будут сессионными
  video: el, screen: el, wrap: el, // опционально, иначе по id
  width: 480, margin: 48   // опционально
});

pip.behavior();                 // 'pause' | 'pip'
pip.setBehavior('pip');         // -> действующее значение
pip.corner();                   // 'br' | 'bl' | 'tr' | 'tl'
pip.setCorner('bl');
pip.geometry();                 // {corner,x,y,width,height,scale,margin}
pip.leavePlayer({errorMode:false});
pip.returnToPlayer();
pip.abort();
pip.isPipActive();
pip.quitApp({appId, platform, luna, window}); // 'platform.exit'|'luna.close'|'window.close'|'none'
```

`leavePlayer()` возвращает
`{behavior, action, reason, wasPlaying, pausedByMenu, volume:{base,applied},
pip, geometry}`; `returnToPlayer()`/`abort()` —
`{restored, wasPip, pausedByMenu, volume}` (+`aborted` у abort).

Те же методы доступны на самом `OrbitPip` (ленивый экземпляр на реальных
`window`/`document`), плюс константы `keys`, `defaults`, `closeUri`, `appId`.

---

## 8. Проверка

```
node tests/pipmode.test.js ./js/pipmode.js              # 140 PASS
node tests/pipmode.test.js ./js/pipmode.js --self-test  # 19/19 мутантов убиты
python -I tools/lint.py                                 # гейт (ESLint/JSHint/Ruff/Pylint)
.lint/node_modules/.bin/eslint.cmd js/pipmode.js tests/pipmode.test.js
.lint/node_modules/.bin/jshint.cmd js/pipmode.js tests/pipmode.test.js
```

Саботаж покрывает: отсутствие деления громкости, повторное деление,
запоминание base, восстановление, ошибку, дефолт поведения, валидацию,
оба угла по X/Y, снятие класса, флаг `pausedByMenu`, порядок стратегий
выхода, отказ Luna, переименование класса, деградацию без разметки и
восстановление звука при смене режима.

Integration-полосе: добавить набор в CI (`.github/workflows/ci.yml`, шаг
«Модульные наборы (baseline + саботаж)»):

```
node tests/pipmode.test.js ./js/pipmode.js --self-test
```

Что доказано только на host-тестах и требует приёмки на устройстве:
масштабирование нативного видеоплоскости (§6.2) и фактическое закрытие
окна через Luna `applicationManager/close` (§5.3). Эмулятор закрывает
приложение через `window.close()` (мост PalmServiceBridge отсутствует).
