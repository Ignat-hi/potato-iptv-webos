/* ============================================================
   Orbit IPTV — DOM smoke test (node + jsdom, без зависимостей в проекте)

   Проверяет, что ядро действительно работает, а не «написано»:
   загрузка всех скриптов, карусель из конфига, экраны, зоны фокуса,
   переходы пультом, меню качества, тумблер анимаций, mute,
   карточка «Сигнал потерян» и кнопка «Повторить».

   Запуск:
       npm install jsdom          # один раз, ВНЕ каталога проекта
       node tests/dom.smoke.js [путь-к-jsdom]

   jsdom берётся из NODE_PATH или из аргумента. В .ipk тесты не попадают
   (см. EXCLUDE_DIRS в tools/build_ipk.py).
   ============================================================ */

'use strict';

var path = require('path');

var ROOT = path.resolve(__dirname, '..');
var INDEX = path.join(ROOT, 'index.html');

/* глотаем ожидаемые ошибки кандидатов, не теряя диагностику */
function skip(err) {
  if (process.env.ORBIT_DEBUG && err) { console.error('orbit-test:', err.message); }
}

function loadJsdom() {
  var candidates = [
    process.argv[2],
    'jsdom',
    path.join(process.env.TEMP || '/tmp', 'orbit-domtest', 'node_modules', 'jsdom')
  ];
  var i;
  for (i = 0; i < candidates.length; i++) {
    if (!candidates[i]) { continue; }
    try { return require(candidates[i]); } catch (err) { skip(err); /* следующий */ }
  }
  console.error('jsdom не найден. Поставьте его вне проекта:');
  console.error('  mkdir %TEMP%\\orbit-domtest && cd %TEMP%\\orbit-domtest && npm install jsdom');
  console.error('  node tests/dom.smoke.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
  process.exit(2);
}

var JSDOM = loadJsdom().JSDOM;

var pass = 0;
var fail = 0;

function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`PASS ${name}`); }
  else { fail++; console.log(`FAIL ${name}${extra ? `  -> ${extra}` : ''}`); }
}

function eq(name, actual, expected) {
  ok(`${name} == ${JSON.stringify(expected)}`, actual === expected, `got ${JSON.stringify(actual)}`);
}

function key(win, code) {
  var ev = new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'keyCode', { value: code });
  Object.defineProperty(ev, 'which', { value: code });
  win.document.dispatchEvent(ev);
}

function hasClass(el, cls) {
  return !!(el && el.classList && el.classList.contains(cls));
}

function focusedText(win) {
  var el = win.document.querySelector('.is-focused');
  if (!el) { return null; }
  if (el.getAttribute('data-quality')) { return `q:${el.getAttribute('data-quality')}`; }
  if (el.getAttribute('data-setting')) { return `s:${el.getAttribute('data-setting')}`; }
  if (el.getAttribute('data-ch')) { return `c:${el.getAttribute('data-ch')}`; }
  return el.id || el.className;
}

JSDOM.fromFile(INDEX, {
  runScripts: 'dangerously',
  resources: 'usable',
  pretendToBeVisual: true,
  url: `file://${INDEX.replace(/\\/g, '/')}`,
  beforeParse: function (window) {
    /* jsdom не умеет играть медиа — ставим управляемые заглушки,
       чтобы проверить нашу логику, а не декодер */
    window.HTMLMediaElement.prototype.play = function () { this.__played = true; };
    window.HTMLMediaElement.prototype.pause = function () { this.__paused = true; };
    window.HTMLMediaElement.prototype.load = function () {};

    /* у file:// источника localStorage в jsdom непрозрачный (SecurityError),
       поэтому подсовываем эквивалент в памяти — проверяем НАШ код записи */
    var usable = true;
    var mem = {};
    try { window.localStorage.getItem('probe'); } catch (err) { skip(err); usable = false; }
    if (!usable) {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
          getItem: function (k) {
            return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null;
          },
          setItem: function (k, v) { mem[k] = String(v); },
          removeItem: function (k) { delete mem[k]; }
        }
      });
    }
  }
}).then(function (dom) {
  dom.window.addEventListener('load', function () {
    setTimeout(function () {
      try { run(dom.window); } catch (err) {
        fail++;
        console.log(`FAIL исключение: ${err && err.stack ? err.stack : err}`);
      }
      console.log(`\npassed: ${pass}, failed: ${fail}`);
      console.log(`RESULT: ${fail === 0 ? 'PASS' : 'FAIL'}`);
      try { dom.window.close(); } catch (err) { skip(err); }
      process.exit(fail === 0 ? 0 : 1);
    }, 60);
  });
}).catch(function (err) {
  console.error(`не удалось загрузить index.html: ${err}`);
  process.exit(2);
});

function run(win) {
  var doc = win.document;

  /* --- 1. модули загрузились --- */
  ok('js/icons.js загружен', typeof win.OrbitIcons === 'object' && !!win.OrbitIcons.home);
  ok('js/playlist.js загружен', typeof win.OrbitPlaylist === 'object');
  ok('js/channels.js загружен', Object.prototype.toString.call(win.ORBIT_CHANNELS) === '[object Array]');
  ok('js/luna.js загружен', typeof win.OrbitLuna === 'object');
  ok('js/remote.js загружен', typeof win.OrbitRemote === 'object');
  ok('js/app.js загружен', typeof win.OrbitApp === 'object');
  ok('в браузере luna недоступна', win.OrbitLuna.available === false);

  /* --- 2. каналы и карусель построены из конфига --- */
  eq('каналов в конфиге', win.ORBIT_CHANNELS.length, doc.querySelectorAll('#rail .card').length);
  ok('в конфиге есть каналы', win.ORBIT_CHANNELS.length > 0, String(win.ORBIT_CHANNELS.length));
  eq('НТВ первым', win.OrbitApp.channels()[0].name, 'НТВ');
  eq('номер канала НТВ', win.OrbitApp.channels()[0].num, 1);
  ok('у НТВ есть логотип', win.OrbitApp.channels()[0].logo === 'assets/logos/ntv.png');
  ok('у демо-канала логотипа нет', win.OrbitApp.channels()[1].logo === '');
  ok('карточка без логотипа показывает текст',
    doc.querySelectorAll('#rail .card .card-txt')[1].textContent === 'DEMO BBB');

  /* --- 3. заставка TV-0 --- */
  ok('стартует с заставки', hasClass(doc.getElementById('screen-splash'), 'is-active'));
  ok('на заставке есть маскот', !!doc.querySelector('#splash-mascot-img'));
  ok('на заставке есть надпись POTATO IPTV',
    doc.querySelector('.splash-word').textContent === 'POTATO IPTV');
  key(win, 13);   /* любая клавиша пропускает заставку */
  ok('после клавиши уходим в плеер', hasClass(doc.getElementById('screen-player'), 'is-active'));
  ok('заставка скрыта', !hasClass(doc.getElementById('screen-splash'), 'is-active'));

  /* --- 4. зоны фокуса собраны --- */
  ok('фокус по умолчанию в нижней панели', focusedText(win) === 'ctl-play', focusedText(win));
  ok('иконка паузы отрисована', !!doc.querySelector('#ctl-play svg'));
  ok('иконка дома отрисована', !!doc.querySelector('#ctl-home svg'));
  ok('иконка плейлиста отрисована', !!doc.querySelector('#ctl-list svg'));

  /* --- 5. TV-1: панель каналов --- */
  key(win, 40);   /* DOWN */
  ok('DOWN открывает панель каналов', hasClass(doc.getElementById('screen-panel'), 'is-active'));

  /* карусель: короткий ряд должен быть отцентрован, а не прижат влево */
  var rail = doc.getElementById('rail');
  var m = /translate3d\((-?\d+)px/.exec(rail.style.transform || '');
  var cards = win.ORBIT_CHANNELS.length;
  var totalW = cards * 300 + (cards - 1) * 56;
  var railFits = totalW <= 1920 - 88 * 2;
  var railExpected = railFits ? Math.round((1920 - totalW) / 2) : 88;
  eq('ряд карточек стоит по правилу карусели',
    m ? parseInt(m[1], 10) : null, railExpected);

  var nameCells = doc.querySelectorAll('#rail .card-txt');
  ok('длинное имя уменьшает кегль',
    parseFloat(nameCells[1].style.fontSize) < parseFloat(nameCells[0].style.fontSize),
    nameCells[0].textContent + '=' + nameCells[0].style.fontSize +
    ' / ' + nameCells[1].textContent + '=' + nameCells[1].style.fontSize);

  eq('фокус на текущем канале', focusedText(win), 'c:0');
  ok('кольцо фокуса = класс на карточке', hasClass(doc.querySelectorAll('#rail .card')[0], 'is-focused'));

  key(win, 39);   /* RIGHT */
  eq('RIGHT двигает карусель', focusedText(win), 'c:1');
  key(win, 37);   /* LEFT */
  eq('LEFT двигает карусель назад', focusedText(win), 'c:0');
  key(win, 39);
  key(win, 13);   /* OK на второй карточке */
  ok('OK возвращает в плеер', hasClass(doc.getElementById('screen-player'), 'is-active'));
  eq('канал переключился', win.OrbitApp.state.channel, 1);
  eq('баннер показал номер', doc.getElementById('banner-num').textContent, '02');
  eq('баннер показал название', doc.getElementById('banner-name').textContent, 'DEMO BBB');
  ok('баннер виден', hasClass(doc.getElementById('banner'), 'is-on'));

  /* --- 6. TV-3: меню качества ---
     UP из нижней панели ведёт в шапку (бейдж/wi-fi/звук), второй UP —
     в лоток качества. Так достижимы и шапка, и меню стрелками. */
  key(win, 38);   /* UP -> шапка */
  eq('UP ведёт в шапку', focusedText(win), 'badge-quality');
  key(win, 38);   /* UP -> лоток качества */
  ok('второй UP открывает лоток качества', hasClass(doc.getElementById('quality-tray'), 'is-on'));
  eq('фокус на текущем качестве', focusedText(win), 'q:1080');
  ok('галочка у текущего качества',
    hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="1080"]'), 'is-current'));
  ok('у 1080p есть отрисованная галочка',
    !!doc.querySelector('#quality-tray .q-pill[data-quality="1080"] .q-check svg'));

  key(win, 38);   /* UP -> 720p */
  eq('UP двигает фокус по пилюлям', focusedText(win), 'q:720');
  key(win, 13);   /* OK */
  eq('качество применилось', win.OrbitApp.state.quality, 720);
  eq('бейдж качества в шапке', doc.getElementById('badge-quality').textContent, '720p');
  eq('предпочтение сохранено', win.localStorage.getItem('orbit.quality'), '720');
  ok('лоток закрылся', !hasClass(doc.getElementById('quality-tray'), 'is-on'));
  ok('галочка переехала на 720p',
    hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="720"]'), 'is-current'));
  ok('с 1080p галочка снята',
    !hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="1080"]'), 'is-current'));
  ok('фокус вернулся в нижнюю панель', focusedText(win) === 'ctl-play');

  /* --- 7. BACK закрывает слои --- */
  key(win, 38);            /* в шапку */
  key(win, 38);            /* открыть качество */
  key(win, 461);           /* BACK */
  ok('BACK закрывает меню качества', !hasClass(doc.getElementById('quality-tray'), 'is-on'));
  key(win, 40);            /* в панель каналов */
  key(win, 461);           /* BACK -> плеер */
  ok('BACK из панели ведёт в плеер', hasClass(doc.getElementById('screen-player'), 'is-active'));

  /* --- 8. mute одним действием --- */
  eq('звук изначально включён', win.OrbitApp.state.muted, false);
  key(win, 449);
  eq('MUTE выключил звук', win.OrbitApp.state.muted, true);
  eq('состояние сохранено', win.localStorage.getItem('orbit.muted'), '1');
  key(win, 449);
  eq('MUTE вернул звук', win.OrbitApp.state.muted, false);

  /* --- 9. настройки: анимации вкл/выкл --- */
  key(win, 406);   /* СИНЯЯ */
  ok('синяя кнопка открывает настройки', hasClass(doc.getElementById('settings-tray'), 'is-on'));
  eq('фокус в настройках', focusedText(win), 's:anim');
  key(win, 13);    /* OK по строке «Анимации» */
  ok('анимации выключились', win.OrbitApp.state.animations === false);
  ok('на html появился no-anim', hasClass(doc.documentElement, 'no-anim'));
  key(win, 13);
  ok('анимации включились обратно', win.OrbitApp.state.animations === true);
  key(win, 40);    /* DOWN -> «Качество» */
  eq('вторая строка вниз = Качество', focusedText(win), 's:quality');
  key(win, 13);
  ok('OK на «Качество» открывает лоток качества',
    hasClass(doc.getElementById('quality-tray'), 'is-on'));

  /* --- 10. ошибка потока и «Повторить» --- */
  var video = doc.getElementById('video');
  var errEv = doc.createEvent('Event');
  errEv.initEvent('error', false, false);
  video.dispatchEvent(errEv);          /* первая ошибка -> mp4-фолбэк */
  ok('первая ошибка не показывает карточку (пробуем mp4)',
    !hasClass(doc.getElementById('error-card'), 'is-on'));
  win.OrbitApp.state.failing = false;
  video.dispatchEvent(errEv);          /* вторая ошибка -> «Сигнал потерян» */
  ok('вторая ошибка показывает карточку', hasClass(doc.getElementById('error-card'), 'is-on'));
  eq('фокус ушёл на кнопку повтора', focusedText(win), 'btn-retry');
  key(win, 13);                        /* OK -> повторить */
  ok('ПОВТОРИТЬ перезапускает поток', !hasClass(doc.getElementById('error-card'), 'is-on'));
  eq('после повтора фокус вернулся в плеер', focusedText(win), 'ctl-play');
  key(win, 39);                        /* RIGHT — должны ходить */
  eq('после повтора стрелки работают', focusedText(win), 'ctl-list');
  key(win, 37);
  win.OrbitApp.refresh();

  /* --- 11. Wi-Fi индикатор в браузере --- */
  ok('Wi-Fi иконка отрисована', !!doc.querySelector('#btn-wifi svg'));
  ok('Wi-Fi иконка в шапке панели отрисована', !!doc.querySelector('#panel-wifi svg'));
  ok('у иконки есть подпись состояния', !!doc.getElementById('btn-wifi').getAttribute('title'));

  /* --- 12. спиннер --- */
  ok('спиннер существует', !!doc.querySelector('#spinner svg'));

  /* --- 13. масштаб сцены под окно --- */
  ok('сцена 1920x1080 задана', doc.getElementById('stage') !== null);

  /* --- 14. каждая кнопка достижима стрелками ---
     Систематический обход: из штатного фокуса перебираем ВСЕ упорядоченные
     пары стрелок (16 вариантов) и записываем, куда попадает фокус.
     Проверяемое утверждение: любой элемент интерфейса набирается за
     не более двух нажатий стрелок с обычного места. */
  var keys = [38, 39, 40, 37];   /* UP RIGHT DOWN LEFT */
  var visited = {};
  var playerLeaks = {};
  var panelLeaks = {};

  /* «Утечка» — кнопка одного экрана получила фокус на другом экране.
     Проверяем именно текущий экран, а не весь прогон: DOWN с плеера
     штатно открывает панель, и её кнопки там законны. */
  function record(seen) {
    var target = focusedText(win);
    var screen = win.OrbitApp.state.screen;
    seen[target] = true;
    if (screen === 'player' && (target === 'panel-close' || target === 'panel-wifi')) {
      playerLeaks[target] = true;
    }
    if (screen === 'panel' && (target === 'btn-mute' || target === 'badge-quality')) {
      panelLeaks[target] = true;
    }
  }

  /* Обход в глубину на 3 нажатия: 4^3 = 64 маршрута от штатного фокуса. */
  function walk(reset, seen, depth, trail) {
    var i;
    var t;
    if (depth === 0) {
      record(seen);
      return;
    }
    for (i = 0; i < keys.length; i++) {
      reset();
      for (t = 0; t < trail.length; t++) { key(win, trail[t]); }
      record(seen);
      key(win, keys[i]);
      walk(reset, seen, depth - 1, trail.concat([keys[i]]));
    }
  }

  function hasQualityFocus(seen) {
    var k;
    for (k in seen) {
      if (Object.prototype.hasOwnProperty.call(seen, k) && k.indexOf('q:') === 0) { return true; }
    }
    return false;
  }

  /* Состав зон — прямой тест фикса. Одного «достижимо хоть как-то» мало:
     при общих зонах panel-close находился через wrap-around на чужом индексе
     шапки, хотя на панели его соседи были невидимы. */
  win.OrbitApp.refresh();
  var zonesPlayer = win.OrbitApp.zones();
  eq('на плеере в шапке 2 кнопки (бейдж и звук)', zonesPlayer.header, 2);
  eq('на плеере в нижней панели 3 кнопки', zonesPlayer.player, 3);

  win.OrbitApp.openPanel();
  var zonesPanel = win.OrbitApp.zones();
  eq('на панели в шапке только 1 кнопка (закрыть)', zonesPanel.header, 1);
  eq('в зоне плеера на панели пусто (экран неактивен)', zonesPanel.player, 0);
  win.OrbitApp.refresh();
  win.OrbitApp.state.attempt = 0;
  win.OrbitApp.state.failing = false;

  walk(function () { win.OrbitApp.refresh(); }, visited, 3, []);
  ok('стрелками достижима шапка (бейдж)', !!visited['badge-quality'], JSON.stringify(visited));
  ok('иконка wi-fi не участвует в фокусе шапки', !visited['btn-wifi'], JSON.stringify(visited));
  ok('стрелками достижим mute', !!visited['btn-mute']);
  ok('стрелками достижимы кнопки плеера',
    !!visited['ctl-home'] && !!visited['ctl-list'] && !!visited['ctl-play']);
  ok('стрелками достижимо меню качества', hasQualityFocus(visited), JSON.stringify(visited));
  ok('стрелками открывается панель каналов', !!visited['c:0']);
  ok('на плеер не утекают кнопки панели',
    !playerLeaks['panel-close'] && !playerLeaks['panel-wifi'], JSON.stringify(playerLeaks));

  var panelVisited = {};
  walk(function () { win.OrbitApp.openPanel(); }, panelVisited, 2, []);
  ok('в панели стрелками достижима кнопка настроек',
    !!panelVisited['btn-settings'], JSON.stringify(panelVisited));
  ok('в панели стрелками достижимо закрытие', !!panelVisited['panel-close']);
  ok('в панели иконка wi-fi тоже вне фокуса', !panelVisited['panel-wifi'], JSON.stringify(panelVisited));
  ok('на панели не утекают кнопки плеера',
    !panelLeaks['btn-mute'] && !panelLeaks['badge-quality'], JSON.stringify(panelLeaks));
  win.OrbitApp.refresh();

  /* --- 15. wi-fi — чистый индикатор: клик ничего не делает --- */
  var toastBefore = doc.getElementById('toast').textContent;
  var lunaCalls = 0;
  if (win.OrbitLuna) {
    win.OrbitLuna.launch = function () { lunaCalls = lunaCalls + 1; };
    win.OrbitLuna.subscribe = function () { lunaCalls = lunaCalls + 1; };
  }
  doc.getElementById('btn-wifi').click();
  ok('клик по wi-fi не вызывает системные API', lunaCalls === 0, `вызовов: ${lunaCalls}`);
  ok('клик по wi-fi не показывает никаких сообщений',
    doc.getElementById('toast').textContent === toastBefore,
    doc.getElementById('toast').textContent);
  win.dispatchEvent(new win.Event('offline'));
  ok('offline переключает индикатор в «нет сети»',
    doc.getElementById('btn-wifi').getAttribute('title').indexOf('Нет подключения') >= 0,
    doc.getElementById('btn-wifi').getAttribute('title'));
  win.dispatchEvent(new win.Event('online'));
  ok('online возвращает «подключено»',
    doc.getElementById('btn-wifi').getAttribute('title').indexOf('Подключено') >= 0,
    doc.getElementById('btn-wifi').getAttribute('title'));

  /* --- 16. автоскрытие: 4 с без событий, любое событие возвращает UI --- */
  win.OrbitApp.refresh();
  win.OrbitApp.goPlayer();
  win.OrbitApp.state.playing = true;
  win.OrbitApp.state.paused = false;
  ok('автоскрытие настроено в диапазоне 3–5 с',
    win.OrbitApp.uiHideMs >= 3000 && win.OrbitApp.uiHideMs <= 5000,
    String(win.OrbitApp.uiHideMs));

  ok('сторож первого кадра ждёт 40–60 с (у CDN НТВ сегмент 21 с)',
    win.OrbitApp.watchdogMs >= 40000 && win.OrbitApp.watchdogMs <= 60000,
    String(win.OrbitApp.watchdogMs));
  win.OrbitApp.state.playing = false;
  win.OrbitApp.showUi();
  var dogBefore = win.OrbitApp.state.timers.watchdog;
  var aliveEv = doc.createEvent('Event');
  aliveEv.initEvent('progress', false, false);
  doc.getElementById('video').dispatchEvent(aliveEv);
  ok('прогресс загрузки продлевает ожидание кадра',
    win.OrbitApp.state.timers.watchdog !== dogBefore,
    `${dogBefore} -> ${win.OrbitApp.state.timers.watchdog}`);
  win.OrbitApp.state.playing = true;

  win.OrbitApp.showUi();
  ok('во время просмотра таймер скрытия взведён', !!win.OrbitApp.state.timers.ui);

  var timerBefore = win.OrbitApp.state.timers.ui;
  var moveEv = doc.createEvent('Event');
  moveEv.initEvent('mousemove', false, false);
  doc.dispatchEvent(moveEv);
  ok('движение мыши перевзводит таймер',
    win.OrbitApp.state.timers.ui !== timerBefore,
    `${timerBefore} -> ${win.OrbitApp.state.timers.ui}`);

  win.OrbitApp.hideUi();
  ok('интерфейс скрылся во время просмотра', hasClass(doc.getElementById('stage'), 'ui-off'));
  key(win, 38);   /* UP — экран не меняется, виден только эффект показа UI */
  ok('клавиша пульта возвращает интерфейс',
    !hasClass(doc.getElementById('stage'), 'ui-off'));

  /* фокус теперь в шапке — возвращаем его в плеер, чтобы DOWN логично открыл панель */
  win.OrbitApp.goPlayer();
  win.OrbitApp.state.playing = true;
  win.OrbitApp.state.paused = false;
  win.OrbitApp.hideUi();
  ok('перед DOWN интерфейс снова скрыт',
    hasClass(doc.getElementById('stage'), 'ui-off'));
  key(win, 40);   /* DOWN — клавиша и показывает UI, и работает */
  ok('и сразу работает как обычная (открывает панель)',
    hasClass(doc.getElementById('screen-panel'), 'is-active'));
  ok('панель открылась уже с видимым интерфейсом',
    !hasClass(doc.getElementById('stage'), 'ui-off'));
  key(win, 461);  /* BACK — назад в плеер */
  win.OrbitApp.refresh();
  win.OrbitApp.state.playing = true;
  win.OrbitApp.state.paused = false;

  win.OrbitApp.hideUi();
  ok('перед проверкой паузы UI снова скрыт', hasClass(doc.getElementById('stage'), 'ui-off'));
  win.OrbitApp.state.paused = true;
  win.OrbitApp.showUi();
  ok('на паузе интерфейс не прячется', !hasClass(doc.getElementById('stage'), 'ui-off'));
  win.OrbitApp.hideUi();
  ok('и остаётся видимым даже без событий', !hasClass(doc.getElementById('stage'), 'ui-off'));
  win.OrbitApp.state.paused = false;
  win.OrbitApp.state.paused = false;

  /* --- 17. НТВ: master-плейлист и никакого gzip (иначе SRC_NOT_SUPPORTED) --- */
  var ntv = win.OrbitApp.channels()[0];
  var ntvKeys = [];
  var nk;
  for (nk in ntv.streams) {
    if (Object.prototype.hasOwnProperty.call(ntv.streams, nk)) { ntvKeys.push(nk); }
  }
  ok('НТВ: объявлено одно качество (остальные не врут)',
    ntvKeys.length === 1 && ntvKeys[0] === '720', JSON.stringify(ntv.streams));
  ok('НТВ: резервные потоки заданы', ntv.alt && ntv.alt.length === 3, JSON.stringify(ntv.alt));
  ok('НТВ: основной поток — master index.m3u8 из API',
    ntv.streams['720'] === 'https://cdn.ntv.ru/ntv0_foreign/index.m3u8', ntv.streams['720']);

  var ntvUrls = [ntv.streams['720']].concat(ntv.alt);
  var gz;
  var rawVariant = '';
  for (gz = 0; gz < ntvUrls.length; gz++) {
    /* вариант tracks-v* допустим только вместе с filter.tracks:
       без параметра сервер отдаёт его в gzip */
    if (ntvUrls[gz].indexOf('tracks-v') >= 0 &&
        ntvUrls[gz].indexOf('filter.tracks=') < 0) {
      rawVariant = ntvUrls[gz];
    }
  }
  ok('НТВ не берёт tracks-v* без filter.tracks (сервер отдаёт его в gzip)',
    rawVariant === '', rawVariant);
  ok('НТВ: первый резерв — тот же поток без параметров',
    ntv.alt[0] === 'https://cdn.ntv.ru/ntv0_foreign/mono.m3u8', ntv.alt[0]);
  ok('НТВ — master, а не media-плейлист',
    /\/index\.m3u8$/.test(ntv.streams['720']), ntv.streams['720']);
  ok('НТВ идёт по https', ntv.streams['720'].indexOf('https://') === 0, ntv.streams['720']);

  /* --- 18. резервный CDN реально включается при ошибке потока --- */
  win.OrbitApp.selectChannel(0);          /* НТВ: mp4 нет, alt есть */
  var v2 = doc.getElementById('video');
  v2.src = ntv.streams['720'];
  win.OrbitApp.state.attempt = 0;
  win.OrbitApp.state.failing = false;
  var errEv2 = doc.createEvent('Event');
  errEv2.initEvent('error', false, false);
  v2.dispatchEvent(errEv2);
  ok('ошибка основного потока переводит на резервный CDN',
    String(v2.src) === ntv.alt[0], String(v2.src));
  ok('на резерве карточка ошибки не показывается',
    !hasClass(doc.getElementById('error-card'), 'is-on'));
  /* второй отказ сразу, но уже на резервном URL: дебаунс не должен его съесть.
     Состояние S.failing здесь НЕ сбрасываем — иначе тест не видит дебаунс вообще. */
  var att0 = ntv.alt.length;            /* как будто все резервы уже перебраны */
  win.OrbitApp.state.attempt = att0;
  v2.dispatchEvent(errEv2);
  ok('быстрый отказ резерва не глушится дебаунсом',
    win.OrbitApp.state.attempt === att0 + 1,
    `attempt ${att0} -> ${win.OrbitApp.state.attempt}`);
  ok('резервы кончились — показываем «сигнал потерян»',
    hasClass(doc.getElementById('error-card'), 'is-on'));

  /* Диагностика в карточке: без неё на телевизоре не отличить
     «сеть не дошла» от «формат не понят». */
  Object.defineProperty(v2, 'error', { value: { code: 4 }, configurable: true });
  win.OrbitApp.state.failing = false;
  win.OrbitApp.state.failUrl = '';
  win.OrbitApp.state.attempt = att0;
  v2.dispatchEvent(errEv2);
  var tech = doc.getElementById('err-tech').textContent;
  ok('в карточке ошибки виден код медиастека',
    tech.indexOf('MEDIA_ERR_SRC_NOT_SUPPORTED') >= 0, tech);
  ok('в карточке ошибки виден хост потока', tech.indexOf('cdn') >= 0, tech);
  win.OrbitApp.retry();
  win.OrbitApp.refresh();

  /* программный pause() при переключении канала — не пауза зрителя */
  win.OrbitApp.selectChannel(1);
  var pauseEv = doc.createEvent('Event');
  pauseEv.initEvent('pause', false, false);
  doc.getElementById('video').dispatchEvent(pauseEv);
  ok('пауза при загрузке канала не включает паузу',
    win.OrbitApp.state.paused === false, `paused=${win.OrbitApp.state.paused}`);

  /* --- 19. «Качество» из настроек, вызванных с панели: должен быть плеер --- */
  win.OrbitApp.openPanel();
  key(win, 406);                        /* СИНЯЯ -> настройки */
  ok('настройки открываются с панели', hasClass(doc.getElementById('settings-tray'), 'is-on'));
  key(win, 40);                         /* DOWN -> Качество */
  eq('в настройках из панели фокус на Качество', focusedText(win), 's:quality');
  key(win, 13);                         /* OK */
  ok('Качество из панели переводит на плеер',
    hasClass(doc.getElementById('screen-player'), 'is-active'));
  ok('и открывает лоток качества', hasClass(doc.getElementById('quality-tray'), 'is-on'));
  ok('фокус в лотке, а не на мёртвой зоне',
    focusedText(win).indexOf('q:') === 0, focusedText(win));
  key(win, 461);                        /* закрыть лоток */
}
