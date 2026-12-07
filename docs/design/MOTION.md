# Potato IPTV — motion system

Дата: 2026-12-07. Владелец: ux-anim. Файлы слоя: `js/anim.js`,
`css/anim.css`, `tests/anim.test.js`. Направление — продолжение
«НОЧНОЙ ПЕЧАТИ» (`docs/DESIGN.md`): движение читается как оттиск,
а не как веб-анимация.

## 1. Позиция

Движение отвечает на действие человека — открыл, развернул,
подтвердил — и молчит в остальное время. Один оркестрованный момент
на действие лучше, чем эффекты повсюду. Поэтому в слое семь
конечных движений, ни одного бесконечного цикла и ни одного
декоративного fade-and-slide «на всякий случай».

Правила:

- только `transform` и `opacity` — их композит дешёвый SoC 2016 года;
- длительности 120–320 ms: с 3 м это «щелчок», а не представление;
- движение стартует из состояния, которое элемент покидает, и
  заканчивается на его собственном CSS-состоянии — снятие класса
  не даёт скачка;
- никаких blur, больших теней, layout-свойств и постоянных таймеров;
- `prefers-reduced-motion` в Chromium 38 нет; доступностный путь —
  существующий переключатель «Анимации» (`html.no-anim`).

## 2. Токены времени

| Токен | ms | Где |
|---|---|---|
| `fast` | 120 | `focusScale`, `toastIn` |
| `base` | 200 | `screenFade`, `traySlide`, `bannerIn` |
| `slow` | 320 | `landingReveal`, `channelWipe` |

Токены заданы дважды и обязаны совпадать: `OrbitAnim.timings` в
`js/anim.js` и длительности в `css/anim.css`. Тест `tests/anim.test.js`
проверяет и значения, и наличие всех трёх длительностей в CSS.

## 3. Инвентарь движений

| Имя | Класс | Токен | Куда | Что означает |
|---|---|---|---|---|
| `screenFade` | `orbit-anim-screen-fade` | base | корень входящего `.screen` (вместе с `.is-active`) | экран проявляется из темноты |
| `traySlide` | `orbit-anim-tray-slide` + `orbit-anim-from-right`/`-left` | base | `.tray` (вместе с `.is-on`) | бумажный лоток выезжает из-под края кадра; `direction` по умолчанию `right` |
| `focusScale` | `orbit-anim-focus-scale` | fast | вновь сфокусированный элемент (`.card.is-focused`, `.ctl.is-focused`, …) | билет получает лёгкий оттиск, 1.5 %, и возвращается |
| `bannerIn` | `orbit-anim-banner-in` | base | `#banner` (вместе с `.is-on`) | билет канала «пришлёпывается» на картинку |
| `toastIn` | `orbit-anim-toast-in` | fast | `#toast` (вместе с `.is-on`) | бумажная записка падает сверху |
| `landingReveal` | `orbit-anim-landing-reveal` | slow | блоки лендинга, по одному через `stagger` | один оркестрованный приход главного экрана |
| `channelWipe` | `orbit-anim-channel-wipe` + направление | slow | слой `#channel-wipe` (`.orbit-wipe-layer`) | сиреневая линейка печатает смену канала и уходит |

Направления: `traySlide` по умолчанию `right` (лоток качества справа),
`channelWipe` по умолчанию `left`. `animate(el, 'traySlide', {
direction: 'left' })` — для настроек слева. Классы направлений
снимаются вместе с движением.

## 4. API и семантика

`window.OrbitAnim`:

```js
OrbitAnim.enable(bool)                 // вкл/выкл слой
OrbitAnim.isEnabled()                  // внутреннее состояние
OrbitAnim.animate(el, name, opts)      // один элемент
OrbitAnim.stagger(list, name, stepMs, opts)
OrbitAnim.cancel(el)                   // снять движение с элемента
OrbitAnim.cancelAll()
OrbitAnim.running()                    // для QA: активные + ожидающие старты
OrbitAnim.timings / OrbitAnim.motions  // read-only
```

`opts` — либо функция `done`, либо объект:

```js
{
  done: function () {},       // ровно один раз, после снятия класса
  duration: 500,              // перекрыть токен, ms
  direction: 'left' | 'right'
}
```

Контракт завершения:

- класс движения снимается **до** вызова `done`, поэтому в колбэке
  можно запускать следующее движение на том же элементе;
- вызывающий уже держит конечное состояние элемента (`.is-active`,
  `.is-on`, `.is-focused`): после снятия класса элемент остаётся в нём;
- при выключенных анимациях, отсутствующем элементе или неизвестном
  имени `animate` возвращает `false`, но `done` всё равно срабатывает
  на следующем тике — поток приложения не зависает;
- `cancel(el)` и `cancelAll()` снимают класс и гасят таймер; колбэк
  **не** вызывается;
- новый `animate` на том же элементе молча заменяет текущее движение
  (старый колбэк отбрасывается);
- `cancel(el)` для участника `stagger` отменяет всю последовательность;
  её общий `done` не вызывается;
- завершение — таймер, равный длительности, а не `transitionend`:
  чужая transition на элементе (`.screen`, `.tray`, `.banner` уже имеют
  свои) не может завершить движение раньше срока;
- таймеров-циклов нет: `setInterval` и `requestAnimationFrame` не
  используются, после завершения не остаётся ни одного таймера.

`enable(false)` отменяет всё текущее и ставит `html.no-anim`;
`enable(true)` снимает класс. Слой также читает `html.no-anim` перед
каждым запуском, поэтому настройка «Анимации» соблюдается, даже если
`app.js` только переключает класс.

`stagger(list, name, stepMs, opts)`:

- порядок — порядок списка; шаг по умолчанию 0;
- `null`/отсутствующие элементы пропускаются и не занимают шаг;
- пустой список — `false` и `done` на следующем тике;
- общий `done` — после завершения последнего элемента.

## 5. Контракт интеграции

Слой создан только новыми файлами; `index.html`, `app.js`,
`css/style.css` не менялись. Интеграционной полосе нужно:

1. **Подключить файлы.** В `index.html` после `css/style.css`:

   ```html
   <link rel="stylesheet" href="css/anim.css">
   ```

   Перед `js/app.js` (после остальных модулей):

   ```html
   <script src="js/anim.js"></script>
   ```

2. **Настройка.** В `setAnimations()` оставить существующий
   `toggleClass(document.documentElement, 'no-anim', !S.animations)` и
   добавить делегирование:

   ```js
   if (window.OrbitAnim) { window.OrbitAnim.enable(S.animations); }
   ```

3. **Экраны.** В `showScreen(name)` после `addClass(..., 'is-active')`:

   ```js
   if (window.OrbitAnim) {
     window.OrbitAnim.animate($('screen-' + name), 'screenFade');
   }
   ```

   Заставка (`splash`) имеет собственный тайминг — её можно не
   анимировать этим слоем.

4. **Лотки.** В `openQualityTray`/`openSettings` после `is-on`:

   ```js
   OrbitAnim.animate($('quality-tray'), 'traySlide', { direction: 'right' });
   OrbitAnim.animate($('settings-tray'), 'traySlide', { direction: 'left' });
   ```

5. **Баннер и тост.** В `bannerShow()` после `is-on`:

   ```js
   OrbitAnim.animate($('banner'), 'bannerIn');
   ```

   В `toast()` после `is-on`:

   ```js
   OrbitAnim.animate(t, 'toastIn');
   ```

6. **Фокус.** Там, где ставится `.is-focused` на новый элемент
   (карточка, клавиша, строка гида), вызвать `focusScale` только если
   фокус действительно сменился. Не запускать на повторное событие
   того же элемента.

7. **Лендинг (полоса ux-landing).** Один раз на вход в экран:

   ```js
   OrbitAnim.stagger(qsa('.landing-block'), 'landingReveal', 50);
   ```

   Шаг 40–60 ms, не больше одного reveal на вход; на навигацию по
   плиткам — только `focusScale`.

8. **Смена канала.** Добавить в разметку плеера слой

   ```html
   <div id="channel-wipe" class="orbit-wipe-layer"></div>
   ```

   и на подтверждённую смену канала (не на каждое движение фокуса):

   ```js
   OrbitAnim.animate($('channel-wipe'), 'channelWipe');
   ```

   `.orbit-wipe-layer` — готовая линейка 1920×4 px на середине кадра;
   интеграция может переставить её, анимация трогает только `scaleX`
   и `opacity`.

9. **Отмена.** При закрытии лотка/баннера/тоста раньше срока
   существующее снятие `.is-on` достаточно; для строгой семантики
   можно добавить `OrbitAnim.cancel(el)` — колбэк не сработает.

Чего слой не делает: не анимирует видео, спиннер загрузки (это
бесконечный цикл в `css/style.css`), прокрутку полки (у `#rail` свой
`transform` 200 ms) и не вмешивается в OLED-сдвиг/затемнение
(`js/oled.js`).

## 6. Reduced motion и производительность

- «Анимации» = `html.no-anim`: `css/style.css` гасит все переходы и
  анимации, `js/anim.js` не ставит классы и завершает колбэки
  следующим тиком. Это единственный доступностный переключатель на
  webOS 3.0.
- В `css/anim.css` дополнительно стоит
  `@media (prefers-reduced-motion: reduce)` — для новых движков;
  Chromium 38 блок игнорирует. Таймеры JS при этом всё равно
  завершаются по расписанию, чтобы логика не зависала.
- Все движения — `transform`/`opacity`, `translate3d` для композитного
  слоя, конечные, 120–320 ms. Память под таймеры — один таймер на
  движение; `cancelAll()` очищает всё.

## 7. Проверка

```powershell
node tests/anim.test.js ./js/anim.js
node tests/anim.test.js ./js/anim.js --self-test
```

Базовый прогон: 208 проверок, 0 FAIL. Саботаж: 19 мутантов, каждый
роняет хотя бы одну проверку — включая «анимация идёт при выключенных
анимациях», «колбэк никогда не вызывается», «класс не снимается»,
«cancel не гасит таймер», «stagger игнорирует шаг» и «внешний
`html.no-anim` игнорируется».

CSS-контракт проверяется тем же тестом: все семь классов присутствуют,
есть `@keyframes`/`@-webkit-keyframes`, нет `infinite`, CSS-переменных,
`grid`, `gap`, `backdrop-filter`.
