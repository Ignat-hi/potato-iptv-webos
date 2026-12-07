/*
 * js/locales/kk.js — қазақша интерфейс.
 *
 * Key inventory and call sites: docs/design/I18N.md. Сандардан кейін
 * көптік жалғауы қолданылмайды, сондықтан санақ жолдары бір формада.
 */
(function (root) {
  'use strict';

  var locale = {
    meta: {
      code: 'kk',
      name: 'Kazakh',
      nativeName: 'Қазақша',
      htmlLang: 'kk',
      dir: 'ltr'
    },
    strings: {
      /* ортақ белгілер */
      'common.network': 'Желі',
      'common.sound': 'Дыбыс',
      'common.close': 'Жабу',
      'common.on': 'Қосулы',
      'common.off': 'Өшірулі',

      /* навигация */
      'nav.channels': 'Арналар',
      'nav.playlist': 'Ойнату тізімі',
      'nav.search': 'Іздеу',
      'nav.guide': 'Телебағдарлама',
      'nav.favorites': 'Тек таңдаулылар',
      'nav.settings': 'Параметрлер',

      /* арналар панелі */
      'panel.title': 'АРНАЛАР',
      'panel.emptyTitle': 'АРНА ЖОҚ',
      'panel.emptySub': 'ойнату тізімі жүктелмеген немесе бос',
      'panel.emptyFavorites': 'таңдаулылар бос — арнада жасыл түймені басыңыз',
      'panel.hint': 'OK — көру   INFO — бағдарлама',

      /* плеер */
      'media.play': 'Ойнату',
      'media.pause': 'Кідірту',
      'sound.enable': 'Дыбысты қосу',
      'sound.disable': 'Дыбысты өшіру',
      'sound.on': 'Дыбыс қосулы',
      'sound.off': 'Дыбыс өшірулі',
      'status.onAir': 'қазір эфирде',
      'status.archive': 'мұрағат',
      'status.restoring': 'Ағын қалпына келтірілуде…',
      'status.tryingBackup': 'Қосалқы ағынды сынап көрү',
      'status.tryingMp4': 'HLS қолжетімсіз — mp4 сынап көрү',

      /* сапа */
      'quality.auto': 'AUTO',
      'quality.setByProvider': 'Сапаны провайдер белгілейді',
      'quality.archiveByProvider': 'Мұрағат сапасын провайдер белгілейді',
      'quality.singleStream': 'Арнада бір ағын — {quality}',
      'quality.unavailable': '{quality} сапасы қолжетімсіз',

      /* желі */
      'network.off': 'Желі өшірулі',
      'network.noInternet': 'Интернетке қосылым жоқ',
      'network.connected': 'Қосылған · деңгей {level}/4',

      /* параметрлер */
      'settings.animations': 'Анимациялар',
      'settings.quality': 'Сапа',
      'settings.oled': 'OLED қорғанысы',
      'settings.language': 'Тіл',
      'settings.languageChanged': 'Тіл: {language}',

      /* іздеу */
      'search.title': 'ІЗДЕУ',
      'search.placeholder': 'Арна немесе бағдарлама',
      'search.inputLabel': 'Арна немесе бағдарлама іздеу',
      'search.prompt': 'АТАУЫН ЕНГІЗІҢІЗ',
      'search.empty': 'ЕШТЕҢЕ ТАБЫЛМАДЫ',

      /* телебағдарлама */
      'guide.title': 'ТЕЛЕБАҒДАРЛАМА',
      'guide.emptyTitle': 'БАҒДАРЛАМА ЖОҚ',
      'guide.emptySub': 'Телебағдарлама деректері жүктелмеген',
      'channel.fallbackName': 'Арна {n}',

      /* қате карточкасы */
      'error.title': 'СИГНАЛ ЖОҒАЛДЫ',
      'error.defaultReason': 'ағын қолжетімсіз',
      'error.retry': 'ҚАЙТАЛАУ',
      'error.noChannel': 'тізімде арна жоқ',
      'error.noStream': 'арнаға ағын орнатылмаған',
      'error.streamNotResponding': 'ағын жауап бермейді',
      'error.archiveUnavailable': 'мұрағат қолжетімсіз',
      'error.mseEngine': 'MSE қозғалтқышы қолжетімсіз',
      'error.mseUnavailable': 'Бұл теледидарда MSE қолжетімсіз',
      'error.moduleMissing': '{module} жүктелмеген',
      'error.techNoVideo': 'video элементі жоқ',
      'error.techNoCode': 'қате коды орнатылмаған',
      'error.techNoUrl': 'URL орнатылмаған',

      /* тосттар */
      'toast.playlistAdded': 'Ойнату тізімі: +{n} арна',
      'toast.xtreamAdded': 'Xtream: +{n} арна',
      'toast.playlistError': 'Ойнату тізімі: {error}',
      'toast.xtreamError': 'Xtream: арналарды жүктеу мүмкін болмады',
      'toast.favoriteAdded': '★ {name}',
      'toast.favoriteRemoved': 'Алынды: {name}',
      'toast.favoritesOnly': 'Тек таңдаулылар ({n})',
      'toast.allChannels': 'Барлық арналар',
      'toast.epgLoading': 'EPG жүктелуде…',
      'toast.epgMissing': 'EPG жоқ: ORBIT_EPG_URL орнатыңыз',
      'toast.startsAt': '{time} басталады',
      'toast.archiveUnavailable': 'Бұл бағдарлама үшін мұрағат қолжетімсіз',
      'toast.noProgramme': 'Бұл жерде бағдарлама жоқ',
      'toast.programmePassed': 'Бағдарлама әлдеқашан өтті',
      'toast.reminderSet': 'Еске салу: {name}',
      'toast.reminderSoon': 'Жақында: {title} · {channel}',
      'toast.remindersSummary': 'Еске салулар: {n} · {title}',
      'toast.remindersMore': 'тағы {n}',
      'toast.exitHint': 'Шығу: қолданбаны Home түймесімен жабыңыз',

      /* ойнату тізімін жүктеу */
      'playlist.timeout': 'ойнату тізімі күту уақыты бітті',
      'playlist.network': 'желі қолжетімсіз',
      'playlist.sendFailed': 'сұрау жіберілмеді',

      /* тікелей эфирдің timewarp */
      'tw.back10': '10 секунд артқа',
      'tw.forward10': '10 секунд алға',
      'tw.buffer': 'Эфир буфері',
      'tw.live': 'Тікелей эфирге',
      'tw.liveLabel': 'LIVE'
    }
  };

  root.ORBIT_LOCALE_KK = locale;
  if (root.OrbitI18n && typeof root.OrbitI18n.register === 'function') {
    root.OrbitI18n.register('kk', locale);
  }
}(typeof window !== 'undefined' ? window : this));
