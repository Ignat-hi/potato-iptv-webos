/* ============================================================
   Orbit IPTV — remote control key map
   ------------------------------------------------------------
   LG magic remote (webOS 3.0) шлёт обычные keydown-события с keyCode.
   Здесь они сводятся к именам действий, app.js подписывается одной
   функцией OrbitRemote.bind(handlers).

   Коды пульта LG / webOS 3.0:
     37 / 38 / 39 / 40   стрелки влево / вверх / вправо / вниз
     13                  OK (колесо/центр)
     461                 BACK
     27                  ESC (дубль BACK)
     8                   BACKSPACE (дубль BACK в браузере)
     415                 PLAY       -> 'play'
     19                  PAUSE      -> 'pause'
     179                 PLAY_PAUSE -> 'togglePlay' (некоторые прошивки)
     32                  пробел     -> 'togglePlay' (браузер)
     33 / 34             CHANNEL UP / DOWN
     403 / 404 / 405 / 406   красная / зелёная / жёлтая / синяя
     457                 INFO
     449                 MUTE
     48..57              0..9
   ============================================================ */

(function () {
  'use strict';

  var MAP = {
    37: 'left',
    38: 'up',
    39: 'right',
    40: 'down',
    13: 'ok',
    461: 'back',
    27: 'back',
    8: 'back',
    415: 'play',
    19: 'pause',
    179: 'togglePlay',
    32: 'togglePlay',
    33: 'channelUp',
    34: 'channelDown',
    403: 'red',
    404: 'green',
    405: 'yellow',
    406: 'blue',
    457: 'info',
    449: 'mute',
    48: 'num0', 49: 'num1', 50: 'num2', 51: 'num3', 52: 'num4',
    53: 'num5', 54: 'num6', 55: 'num7', 56: 'num8', 57: 'num9'
  };

  var OrbitRemote = {

    MAP: MAP,

    /* handlers = { left: fn, up: fn, ... } — отсутствующие игнорируются */
    bind: function (handlers) {
      var listener = function (e) {
        var code = e.keyCode || e.which;
        var tag = e.target && e.target.tagName;

        /* В поле ввода текст принадлежит редактору: BACKSPACE, стрелки
           редактирования, пробел и цифры не перехватываем, иначе нельзя
           набрать «Первый HD» или «2x2», а пробел ставит эфир на паузу.
           DOWN обрабатывает сам обработчик поля (переход к результатам),
           остальные клавиши (OK, UP, цветные, BACK) идут приложению. */
        if (tag === 'INPUT' || tag === 'TEXTAREA') {
          if (code === 8 || code === 37 || code === 39 || code === 32 ||
              code === 40 || (code >= 48 && code <= 57)) { return; }
        }

        var action = MAP[code];
        if (!action) { return; }

        /* Обработчик ищем ДО preventDefault: клавиша, для которой
           приложение не зарегистрировало функцию (жёлтая, цифры),
           не гасится и остаётся системе, как обещает контракт bind(). */
        var fn = handlers[action];
        if (typeof fn !== 'function') { return; }

        /* гасим встроенную навигацию webOS / прокрутку страницы */
        if (e.preventDefault) { e.preventDefault(); }
        e.returnValue = false;

        fn(e);
      };

      document.addEventListener('keydown', listener, false);
      return listener;
    }
  };

  window.OrbitRemote = OrbitRemote;

}());
