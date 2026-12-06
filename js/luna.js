/* ============================================================
   Orbit IPTV — luna bus bridge (PalmServiceBridge)
   ------------------------------------------------------------
   ES5 only. Тонкая обёртка над PalmServiceBridge с обратным
   вызовом (никаких Promise и fetch):
     OrbitLuna.request(uri, params, onData, onFail)    один ответ
     OrbitLuna.subscribe(uri, params, onData, onFail)  поток ответов
     OrbitLuna.launch(appId, params, onData, onFail)   запуск приложения
     OrbitLuna.getStatus(onData, onFail)               статус сети
   В обычном браузере OrbitLuna.available === false, вызывающий код
   обязан иметь фолбэк (см. app.js -> navigator.onLine).

   Ошибки доставки/разбора приходят в onFail с errorCode: -1 —
   так же, как в официальной webOSTV.js ServiceRequest.
   ============================================================ */

(function () {
  'use strict';

  /* Мост проверяем КАЖДЫЙ раз, а не один раз при разборе файла:
     на webOS 3.0 window.PalmServiceBridge иногда появляется позже первого
     кадра, и закешированный false отключал luna на всю сессию. */
  function bridgeAvailable() {
    return typeof window.PalmServiceBridge === 'function';
  }

  /* Отменённый или уже собранный мост бросает исключение в старом
     WebKit — это штатная ситуация, гасим её. */
  function safeCancel(bridge) {
    try {
      bridge.cancel();
    } catch (err) {
      swallow(err);
    }
  }

  /* Ловит ошибки разбора ответа/вызова: возвращает null и пишет в
     консоль, только если включён отладочный флаг. */
  function swallow(err) {
    if (window.ORBIT_DEBUG && window.console && err) {
      window.console.log('orbit:', err);
    }
    return null;
  }

  function parse(raw) {
    if (!raw) { return null; }
    if (typeof raw === 'object') { return raw; }
    try {
      return JSON.parse(raw);
    } catch (err) {
      return swallow(err);
    }
  }

  /* Синтезированная ошибка: тот же shape, что у ответа luna. */
  function failure(text) {
    return { returnValue: false, errorCode: -1, errorText: text };
  }

  var OrbitLuna = {

    request: function (uri, params, onData, onFail) {
      if (!bridgeAvailable()) {
        if (onFail) { onFail(failure('no bridge')); }
        return null;
      }

      var bridge = new window.PalmServiceBridge();
      var settled = false;
      var cancelled = false;

      bridge.onservicecallback = function (raw) {
        if (cancelled || settled) { return; }
        var data = parse(raw);
        settled = true;
        if (!data) {
          if (onFail) { onFail(failure('bad response')); }
          safeCancel(bridge);
          return;
        }
        if (data.returnValue === false) {
          if (onFail) { onFail(data); }
        } else if (onData) {
          onData(data);
        }
        safeCancel(bridge);
      };

      try {
        bridge.call(uri, JSON.stringify(params || {}));
      } catch (err) {
        swallow(err);
        cancelled = true;
        safeCancel(bridge);
        if (onFail) { onFail(failure('call failed')); }
        return null;
      }

      return {
        cancel: function () {
          if (settled) { return; }
          cancelled = true;
          safeCancel(bridge);
        }
      };
    },

    /* Подписка (subscribe:true). Возвращает handle с cancel().
       Для connectionmanager этот режим шлёт обновления при каждом
       изменении состояния Wi-Fi/провода. */
    subscribe: function (uri, params, onData, onFail) {
      if (!bridgeAvailable()) {
        if (onFail) { onFail(failure('no bridge')); }
        return null;
      }

      /* Клонируем params: вызывающий вправе переиспользовать объект,
         а замороженный объект не должен ронять вызов. */
      var body = {};
      var key;
      if (params) {
        for (key in params) {
          if (Object.prototype.hasOwnProperty.call(params, key)) {
            body[key] = params[key];
          }
        }
      }
      body.subscribe = true;

      var bridge = new window.PalmServiceBridge();
      var got = false;
      var cancelled = false;

      bridge.onservicecallback = function (raw) {
        if (cancelled) { return; }
        var data = parse(raw);
        if (!data) {
          cancelled = true;
          if (onFail) { onFail(failure('bad response')); }
          safeCancel(bridge);
          return;
        }
        got = true;
        if (data.returnValue === false) {
          /* отказ в подписке терминален — поток больше не придёт */
          cancelled = true;
          if (onFail) { onFail(data); }
          safeCancel(bridge);
          return;
        }
        if (onData) { onData(data); }
      };

      try {
        bridge.call(uri, JSON.stringify(body));
      } catch (err) {
        swallow(err);
        cancelled = true;
        safeCancel(bridge);
        if (onFail) { onFail(failure('call failed')); }
        return null;
      }

      return {
        cancel: function () {
          cancelled = true;
          safeCancel(bridge);
        },
        answered: function () { return got; }
      };
    },

    /* Запуск системного приложения. appId передаётся в поле id;
       ошибки идут в onFail, а не в onData. */
    launch: function (appId, params, onData, onFail) {
      var p = {};
      if (params) { p.params = params; }
      p.id = appId;
      return OrbitLuna.request(
        'luna://com.webos.applicationManager/launch',
        p,
        onData,
        onFail
      );
    },

    /* Есть ли вообще интернет по мнению системы (без подписки). */
    getStatus: function (onData, onFail) {
      return OrbitLuna.request(
        'luna://com.webos.service.connectionmanager/getStatus',
        {},
        onData,
        onFail
      );
    }
  };

  window.OrbitLuna = OrbitLuna;

  /* available — живое свойство, а не снимок на момент загрузки скрипта. */
  try {
    Object.defineProperty(OrbitLuna, 'available', {
      enumerable: true,
      get: bridgeAvailable
    });
  } catch (err) {
    OrbitLuna.available = bridgeAvailable();
    swallow(err);
  }

}());
