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

      /* параметрлер: редактор белгілері */
      'settings.accent': 'Фокус түсі',
      'settings.accentChannel': 'Арна түсі',
      'settings.accentFolder': 'Қалта түсі',
      'settings.blackout': 'Қара белгілер',
      'settings.blackoutEdit': 'Белгілерді өңдеу',
      'settings.customAdd': 'Өз арнасы',
      'settings.branding': 'Атауы мен белгішесі',

      /* ортақ әрекеттер */
      'common.enter': 'Кіру',
      'common.exit': 'Шығу',

      /* акцент редакторы */
      'theme.title': 'ФОКУС ТҮСІ',
      'theme.hint': 'Бағыттар — реңк және қанықтық · CH+ / CH− — жарықтық · OK — таңдау · BACK — болдырмау',
      'theme.noteGlobal': 'жалпы акцент · BACK — болдырмау',
      'theme.noteChannel': '«{name}» арнасының акценті · BACK — болдырмау',
      'theme.noteFolder': '«{folder}» қалтасының акценті · BACK — болдырмау',
      'theme.contrast': 'Түс контрасттан өтпейді',

      /* өз арнасы */
      'custom.title': 'ӨЗ АРНАМ',
      'custom.note': 'атауы және ағын мекенжайы · BACK — болдырмау',
      'custom.name': 'Арна атауы',
      'custom.namePlaceholder': 'Мысалы, Первый HD',
      'custom.url': 'Ағын мекенжайы (HTTP немесе HLS)',
      'custom.urlPlaceholder': 'https://example.com/stream.m3u8',
      'custom.category': 'Санат (міндетті емес)',
      'custom.categoryPlaceholder': 'news, sport, movies…',
      'custom.save': 'Сақтау',
      'custom.cancel': 'Болдырмау',
      'custom.listTitle': 'ӨЗ АРНАЛАРЫМ',
      'custom.listEmpty': 'әзірге өз арналарым жоқ',
      'custom.delete': 'Жою',
      'custom.added': 'Арна қосылды',
      'custom.saved': 'Арна жаңартылды',
      'custom.deleted': 'Арна жойылды',
      'custom.error.nameRequired': 'Арна атауын жазыңыз',
      'custom.error.nameInvalid': 'Атауда рұқсат етілмеген таңбалар бар',
      'custom.error.nameTooLong': 'Атау тым ұзын',
      'custom.error.urlRequired': 'Ағын мекенжайын жазыңыз',
      'custom.error.urlInvalid': 'http:// немесе https:// мекенжайы керек',
      'custom.error.urlTooLong': 'Мекенжай тым ұзын',
      'custom.error.categoryInvalid': 'Санатта рұқсат етілмеген таңбалар бар',
      'custom.error.categoryTooLong': 'Санат тым ұзын',
      'custom.error.iconInvalid': 'Белгіше жарамсыз',
      'custom.error.iconTooLong': 'Белгіше тым ұзын',
      'custom.error.limit': 'Өз арналарының шегіне жеттіңіз',
      'custom.error.patch': 'Сақтайтын ештеңе жоқ',
      'custom.error.notFound': 'Арна табылмады',
      'custom.error.generic': 'Арнаны сақтау мүмкін болмады',

      /* арна атауы мен белгішесі */
      'brand.title': 'АТАУЫ МЕН БЕЛГІШЕСІ',
      'brand.note': 'бос атау — бастапқыны қайтарады · BACK — болдырмау',
      'brand.name': 'Арна атауы',
      'brand.namePlaceholder': 'Өз атауыңыз',
      'brand.pack': 'Дайын белгішелер',
      'brand.emoji': 'Эмодзи',
      'brand.reset': 'Қалпына келтіру',
      'brand.save': 'Сақтау',
      'brand.cancel': 'Болдырмау',
      'brand.saved': 'Атауы мен белгішесі сақталды',
      'brand.iconAria': '{label} белгішесін таңдау',

      /* қалған кеңестер */
      'toast.timewarpUnavailable': 'Айналдыру қолжетімсіз',
      'toast.liveUnavailable': 'Тікелей эфир қолжетімсіз',
      'toast.live': 'Тікелей эфир',
      'toast.bufferStart': 'Буфер басы',
      'toast.selectChannelFirst': 'Алдымен арнаны таңдаңыз',
      'toast.noChannelFolder': 'Бұл арнаның қалтасы жоқ',

      /* тікелей эфирдің timewarp */
      'tw.back10': '10 секунд артқа',
      'tw.forward10': '10 секунд алға',
      'tw.buffer': 'Эфир буфері',
      'tw.live': 'Тікелей эфирге',
      'tw.liveLabel': 'LIVE',

      /* папкалар мен санаттар */
      'folders.all': 'Барлық арналар',
      'folders.favorites': 'Таңдаулылар',
      'folders.recent': 'Жуырдағы',
      'folders.cat.news': 'Жаңалықтар',
      'folders.cat.sport': 'Спорт',
      'folders.cat.movies': 'Кино',
      'folders.cat.series': 'Сериалдар',
      'folders.cat.music': 'Музыка',
      'folders.cat.kids': 'Балаларға',
      'folders.cat.docs': 'Деректі фильмдер',
      'folders.cat.regional': 'Өңірлік',
      'folders.cat.other': 'Басқа',

      /* басты экран */
      'landing.title': 'БАСТЫ БЕТ',
      'landing.aria': 'Басты бет',
      'landing.quick.search': 'Іздеу',
      'landing.quick.guide': 'Гид',
      'landing.quick.settings': 'Параметрлер',
      'landing.hero.emptyTitle': 'Соңғы арна жоқ',
      'landing.hero.emptySub': 'Тізімнен арна таңдаңыз — ол осында пайда болады.',
      'landing.onAir': 'Эфирде',
      'landing.liveNow': 'Тікелей эфир',
      'landing.liveChannel': 'Эфирдегі арна',
      'landing.watch': 'Көру',
      'landing.channelFallback': 'Арна {num}',
      'landing.stat.channels': { one: 'арна', other: 'арна' },
      'landing.stat.folders': { one: 'қалта', other: 'қалта' },
      'landing.stat.favorites': 'таңдаулыларда',
      'landing.row.favorites': 'Таңдаулылар',
      'landing.row.folders': 'Қалталар',
      'landing.row.channels': 'Қазір эфирде',
      'landing.empty.favorites.title': 'ТАҢДАУЛЫЛАР ЖОҚ',
      'landing.empty.favorites.sub': 'Арнадағы жасыл түйме оны осында қосады.',
      'landing.empty.folders.title': 'ҚАЛТАЛАР ЖОҚ',
      'landing.empty.folders.sub': 'Плейлист жүктелгенде арна топтары пайда болады.',
      'landing.empty.channels.title': 'АРНАЛАР ЖОҚ',
      'landing.empty.channels.sub': 'Плейлистті параметрлерден жүктеңіз.',
      'landing.empty.generic.title': 'БОС',
      'landing.hint.arrows': 'Көрсеткілер — таңдау',
      'landing.hint.ok': 'OK — ашу',
      'landing.hint.back': 'BACK — шығу',
      'landing.date': '{weekday}, {day} {month}',
      'landing.weekday0': 'жексенбі',
      'landing.weekday1': 'дүйсенбі',
      'landing.weekday2': 'сейсенбі',
      'landing.weekday3': 'сәрсенбі',
      'landing.weekday4': 'бейсенбі',
      'landing.weekday5': 'жұма',
      'landing.weekday6': 'сенбі',
      'landing.month0': 'қаңтар',
      'landing.month1': 'ақпан',
      'landing.month2': 'наурыз',
      'landing.month3': 'сәуір',
      'landing.month4': 'мамыр',
      'landing.month5': 'маусым',
      'landing.month6': 'шілде',
      'landing.month7': 'тамыз',
      'landing.month8': 'қыркүйек',
      'landing.month9': 'қазан',
      'landing.month10': 'қараша',
      'landing.month11': 'желтоқсан'
    }
  };

  root.ORBIT_LOCALE_KK = locale;
  if (root.OrbitI18n && typeof root.OrbitI18n.register === 'function') {
    root.OrbitI18n.register('kk', locale);
  }
}(typeof window !== 'undefined' ? window : this));
