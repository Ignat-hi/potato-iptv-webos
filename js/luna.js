/* ============================================================
   Orbit IPTV — luna bus bridge (PalmServiceBridge)
   ------------------------------------------------------------
   ES5 only. Тонкая обёртка над PalmServiceBridge с обратным
   вызовом (никаких Promise и fetch):
     OrbitLuna.request(uri, params, onData, onFail)    один ответ
     OrbitLuna.subscribe(uri, params, onData, onFail)  поток ответов
     OrbitLuna.launch(appId, params, onData)           запуск приложения
   В обычном браузере OrbitLuna.available === false, вызывающий код
   обязан иметь фолбэк (см. app.js -> navigator.onLine).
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

  var OrbitLuna = {

    request: function (uri, params, onData, onFail) {
      if (!bridgeAvailable()) {
        if (onFail) { onFail({ returnValue: false, errorText: 'no bridge' }); }
        return null;
      }

      var bridge = new window.PalmServiceBridge();
      var settled = false;

      bridge.onservicecallback = function (raw) {
        var data = parse(raw);
        settled = true;
        if (data && data.returnValue === false) {
          if (onFail) { onFail(data); }
        } else if (onData) {
          onData(data || {});
        }
        safeCancel(bridge);
      };

      try {
        bridge.call(uri, JSON.stringify(params || {}));
      } catch (err) {
        swallow(err);
        if (onFail) { onFail({ returnValue: false, errorText: 'call failed' }); }
        return null;
      }

      return {
        cancel: function () {
          if (settled) { return; }
          safeCancel(bridge);
        }
      };
    },

    /* Подписка (subscribe:true). Возвращает handle с cancel().
       Для connectionmanager этот режим шлёт обновления при каждом
       изменении состояния Wi-Fi/провода. */
    subscribe: function (uri, params, onData, onFail) {
      if (!bridgeAvailable()) {
        if (onFail) { onFail({ returnValue: false, errorText: 'no bridge' }); }
        return null;
      }

      var body = params || {};
      body.subscribe = true;

      var bridge = new window.PalmServiceBridge();
      var got = false;

      bridge.onservicecallback = function (raw) {
        var data = parse(raw);
        if (!data) { return; }
        got = true;
        if (data.returnValue === false) {
          if (onFail) { onFail(data); }
          return;
        }
        if (onData) { onData(data); }
      };

      try {
        bridge.call(uri, JSON.stringify(body));
      } catch (err) {
        swallow(err);
        if (onFail) { onFail({ returnValue: false, errorText: 'call failed' }); }
        return null;
      }

      return {
        cancel: function () { safeCancel(bridge); },
        answered: function () { return got; }
      };
    },

    /* Запуск системного приложения. appId передаётся в поле id. */
    launch: function (appId, params, onData) {
      var p = {};
      if (params) { p.params = params; }
      p.id = appId;
      return OrbitLuna.request(
        'luna://com.webos.applicationManager/launch',
        p,
        function (res) { if (onData) { onData(res); } },
        function (err) { if (onData) { onData(err); } }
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
