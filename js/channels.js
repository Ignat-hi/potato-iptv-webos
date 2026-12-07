/* ============================================================
   Orbit IPTV — channel configuration
   ------------------------------------------------------------
   ЧТОБЫ ДОБАВИТЬ КАНАЛ (например FX), НУЖНО РОВНО ДВЕ ВЕЩИ:
     1) добавить одну запись в массив ORBIT_CHANNELS ниже;
     2) положить логотип в assets/logos/<id>.png (или .svg / .jpg).
   Больше нигде править ничего не надо: карусель, нумерация,
   состояние фокуса, меню качества и баннер строятся из этого
   массива динамически.

   ПОЛЯ ЗАПИСИ
     id          строка, уникальная, = имя файла логотипа без расширения
     num         номер канала (необязательно: иначе берётся индекс+1)
     name        название для карточки-фолбэка и баннера
     group       группа/жанр (используется в баннере и в M3U)
     logo        точный путь к логотипу; пустая строка = показывать name текстом
     background  цвет подложки карточки ("#141414" по умолчанию, см. safeColor в app.js)
     streams     { "480": url, "720": url, "1080": url } — любые подмножества,
                 отсутствующие качества разрешаются фолбэком (см. playlist.js).
                 Ключ — честное качество ИМЕННО этого адреса: не заявляйте
                 "1080", если поток реально отдаёт 720.
     alt         необязательный массив резервных URL: пробуются по очереди,
                 когда основной поток не завёлся (гео-блок, битый CDN)
     mp4         необязательный mp4-фолбэк на случай ошибки HLS
     epg         необязательный { title: "..." } — статичная подпись в баннере;
                 «сейчас/далее» сюда не пишутся, их кладёт EPG-интеграция
                 (app.js: applyEpg), а title показывается, пока данных нет
     engine      'native' (по умолчанию) или 'mse'. MSE — только H.264+AAC
                 до 1080p; app.js сам отправляет HEVC/MP2/2160 на нативный путь
     codec       необязательно: 'hevc' | 'h264'. HEVC декодирует только
                 нативная трубка webOS 3.0, MSE/hls.js его не воспроизводит
     audio       необязательно: 'aac' | 'mp2'. MP2 — тоже только нативный путь
     variants    необязательно: { '2160': { codec: 'hevc', audio: 'aac' } } —
                 кодек конкретного качества, когда лестница смешанная

   ЛОГОТИПЫ: приложение запрашивает ровно путь из logo и ничего не
   перебирает — .png/.svg/.jpg это выбор файла, а не цепочка фолбэков.
   Если картинка не загрузилась, карточка показывает name текстом.
   Контейнер логотипа работает с object-fit: contain, поэтому логотип
   не растягивается.
   ============================================================ */

window.ORBIT_CHANNELS = [

  /* ---------------------------------------------------------
     НТВ — ВКЛЮЧЁН через MSE (hls.js), см. запись ntv ниже.

     История: 2026-12-06 днём все адреса отдавали 403 при пустом
     Referer (UA "...QtWebEngine/5.2.1 Chrome/38.0.2125.122
     Safari/537.36 WebAppManager") — именно такой запрос шлёт
     медиаэлемент. Вечером того же дня 403 больше не
     воспроизводится: все пять адресов ниже отвечают 200 (206 с
     Range) тому же профилю, а XHR из самой страницы приложения
     получает 200 и читает тело (346 байт за 314 мс).

     Но <video> по-прежнему не играет: loadstart, затем тихий
     stall — readyState 0, networkState 2, error нет. Плейлист,
     отдающий 404, даёт ровно такую же картину, то есть этот stall
     скрывает любую ошибку загрузки. Проверено и исключено:
       - gzip: тот же рабочий плейлист mux, сжатый gzip и отданный
         локально, играет (readyState 4);
       - живой плейлист без EXT-X-ENDLIST играет так же;
       - TLS: по plain http:// картина та же (stall);
       - Referer: с пустым Referer сервер отдаёт 200.
     Значит, ломается собственный fetch медиаэлемента к cdn.ntv.ru,
     а не контент и не заголовки.

     Байтовый relay работает: локальный сервер забирал плейлист
     (200, 367 байт) и сегменты (200, ~6,9 МБ) и отдавал их
     медиаэлементу — loadedmetadata, loadeddata, canplay, playing,
     readyState 4, buffered 60 с. Движок декодирует НТВ нормально;
     не работает только собственный fetch медиаэлемента.

     Решение без прокси и без LAN-relay — MSE: js/mseplayer.js
     лениво подключает hls.js 0.14.17 и качает HLS через XHR самой
     страницы (XHR к cdn.ntv.ru проверен: плейлист 200/456 байт,
     сегмент 200/914432 байта, первый байт 0x47). На телевизоре
     hls.js играет НТВ: MANIFEST_PARSED за 325 мс, readyState 4,
     currentTime 6.1 → 27.1 с, 528 кадров, буфер 12 → 42 с, ноль
     ошибок. Нативный <video> эти адреса по-прежнему не тянет —
     поэтому у записи engine: 'mse'.

     Адреса — готовые media-плейлисты (master/index.m3u8 не берём:
     в нём EXT-X-MEDIA, на котором нативный HLS webOS 3.0 зависает,
     да и hls.js для одного варианта master не нужен):
       tracks-v1a1/mono.m3u8 — 1920x1080
       tracks-v2a1/mono.m3u8 — 1280x720
       tracks-v3a1/mono.m3u8 — 1024x576
       tracks-v4a1/mono.m3u8 — 854x480
     --------------------------------------------------------- */

  /* ---------------------------------------------------------
     ДЕМО-каналы. Публичные тестовые HLS-потоки, нужны, чтобы
     карусель и переключение каналов были проверяемы сразу после
     установки. У каждого — один поток 720p, проверенный в
     эмуляторе webOS 3.0; других качеств у этих адресов нет,
     поэтому меню честно оставляет только 720.
     Логотипов у них нет намеренно — это штатная проверка
     текстового фолбэка карточки. Удалять/заменять можно свободно.

     Master с EXT-X-MEDIA:TYPE=SUBTITLES сюда нельзя: нативный HLS
     webOS 3.0 на такой группе зависает. Поэтому demo2/demo3 ходят
     на прямые TS-варианты без субтитров, а не на свои master'ы.
     Master x36xhzz тоже не берём: в эмуляторе он падает (код 3).
     --------------------------------------------------------- */
  {
    id: 'demo1',
    num: 1,
    name: 'DEMO BBB',
    group: 'Тест',
    logo: '',
    streams: {
      /* master x36xhzz в эмуляторе webOS 3.0 падает с кодом 3, а этот
         media-плейлист (720p) играет — поэтому здесь сразу media. */
      '720': 'https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8'
    },
    /* sintel trailer с media.w3.org отдавал 403 телевизору (проверено
       2026-12-06 тем же профилем: UA WebAppManager, пустой Referer) —
       поэтому фолбэк MDN flower.mp4: 206, 960x540, AAC-стерео.
       Тот же файл стоит у demo2; для демо-фолбэка это допустимо. */
    mp4: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    epg: { title: 'Big Buck Bunny 720p' }
  },
  {
    id: 'demo2',
    num: 2,
    name: 'DEMO BIPBOP',
    group: 'Тест',
    logo: '',
    streams: {
      /* master img_bipbop_adv_example_ts — с TYPE=SUBTITLES (зависание
         webOS 3.0), а прямой v5/prog_index.m3u8 идёт без звука (аудио
         отдельной группой). gear4 — классический 4x3: TS, звук и видео
         в одном сегменте, без EXT-X-MEDIA, 960x720; в эмуляторе играет. */
      '720': 'https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_4x3/gear4/prog_index.m3u8'
    },
    mp4: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    epg: { title: 'BipBop' }
  },
  {
    id: 'demo3',
    num: 3,
    name: 'DEMO TOS',
    group: 'Тест',
    logo: '',
    streams: {
      /* tos_ismc/main.m3u8 — master с TYPE=SUBTITLES, а его вариант
         tos_1080p — fMP4 (init.mp4/.m4s), который webOS 3.0 не тянет.
         Unified Streaming отдаёт тот же фильм обычным TS: звук и видео
         в одном сегменте, без EXT-X-MEDIA; в эмуляторе играет.
         1680x750 — ближайшее честное качество, 1080 у этого потока нет. */
      '720': 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/tears-of-steel-audio_eng=128002-video_eng=2200000.m3u8'
    },
    mp4: 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4',
    epg: { title: 'Tears of Steel' }
  },

  /* ---------------------------------------------------------
     НТВ — живой канал через MSE. Нативный <video> его CDN не
     тянет (stall без error, см. историю выше), поэтому здесь
     engine: 'mse' — app.js отдаёт поток js/mseplayer.js, который
     грузит hls.js и кормит MediaSource. Смена качества — та же,
     что у нативных каналов: резолвер берёт URL из streams.
     --------------------------------------------------------- */
  {
    id: 'ntv',
    num: 4,
    name: 'НТВ',
    group: 'Федеральные',
    logo: 'assets/logos/ntv.png',
    engine: 'mse',
    streams: {
      '1080': 'https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8',
      '720': 'https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8',
      '576': 'https://cdn.ntv.ru/ntv0_hd/tracks-v3a1/mono.m3u8',
      '480': 'https://cdn.ntv.ru/ntv0_hd/tracks-v4a1/mono.m3u8'
    }
  },

  /* ---------------------------------------------------------
     Одиннадцать каналов, проверенных 2026-12-07 на эмуляторе
     webOS 3.0 тем же медиаэлементом, что и на TV: loadstart →
     loadedmetadata → loadeddata → canplay (readyState 4) →
     playing, error нет. TRT World исключён: canplay, затем
     error 3 (сбой декодера). Все — нативный HLS, без engine.
     Ключ качества — честный для адреса.
     --------------------------------------------------------- */
  {
    id: 'dw-en',
    num: 5,
    name: 'DW English',
    group: 'Новости',
    logo: '',
    streams: {
      '720': 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/stream04/streamPlaylist.m3u8'
    }
  },
  {
    id: 'france24-en',
    num: 6,
    name: 'France 24',
    group: 'Новости',
    logo: '',
    streams: {
      /* media-плейлист без RESOLUTION; «HI» — 5 Мбит/с 720p. */
      '720': 'https://live.france24.com/hls/live/2037218/F24_EN_HI_HLS/master_5000.m3u8'
    }
  },
  {
    id: 'aljazeera-en',
    num: 7,
    name: 'Al Jazeera English',
    group: 'Новости',
    logo: '',
    streams: {
      '720': 'https://amg00222-amg00222c4-amgplt0002.playout.now3.amagi.tv/aljazeera-noscte/playlist720P.m3u8'
    }
  },
  {
    id: 'bloomberg',
    num: 8,
    name: 'Bloomberg TV',
    group: 'Новости',
    logo: '',
    streams: {
      '720': 'https://liveproduseast.global.ssl.fastly.net/us/Channel-USTV-AWS-virginia-2/Source-USTV-10000-1-slxdlg-BP-HD-4-86X4McEAF4SL_live.m3u8'
    }
  },
  {
    id: 'cgtn-en',
    num: 9,
    name: 'CGTN English',
    group: 'Новости',
    logo: '',
    streams: {
      '1080': 'https://english-livebkali.cgtn.com/live/encgtn_0.m3u8'
    }
  },
  {
    id: 'cnbc-uk',
    num: 10,
    name: 'CNBC UK',
    group: 'Новости',
    logo: '',
    streams: {
      '720': 'https://amg01079-nbcuuk-amg01079c2-samsung-gb-1258.playouts.now.amagi.tv/playlist720_p.m3u8'
    }
  },
  {
    id: 'nhk-world',
    num: 11,
    name: 'NHK World-Japan',
    group: 'Новости',
    logo: '',
    streams: {
      '720': 'https://nhk.lls.pbs.org/index_720p.m3u8'
    }
  },
  {
    id: 'redbull-tv',
    num: 12,
    name: 'Red Bull TV',
    group: 'Спорт',
    logo: '',
    streams: {
      '1080': 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master_6660.m3u8'
    }
  },
  {
    id: 'rt-doc',
    num: 13,
    name: 'RT Documentary',
    group: 'Документальные',
    logo: '',
    streams: {
      '540': 'https://rt-rtd.rttv.com/live/rtdoc/playlist_1600Kb.m3u8'
    }
  },
  {
    id: 'rt-de',
    num: 14,
    name: 'RT DE',
    group: 'Новости',
    logo: '',
    streams: {
      '720': 'https://rt-ger.rttv.com/live/rtdeutsch/playlist_2500Kb.m3u8'
    }
  },
  {
    id: 'euronews-en',
    num: 15,
    name: 'Euronews English',
    group: 'Новости',
    logo: '',
    streams: {
      '720': 'https://a-cdn.klowdtv.com/live3/euronews_720p/chunks.m3u8'
    }
  },

  /* ---------------------------------------------------------
     Love Nature 4K — 2160p HEVC, ТОЛЬКО нативный путь.

     Проверено с этой машины 2026-12-07 (evidence — docs/UI-NOTES.md):
       - плейлист-медиа HLS v3, 10 сегментов, без EXT-X-MEDIA;
       - сегменты .ts отдаются 200, PAT/PMT читаются;
       - PMT: stream_type 0x24 (HEVC) + 0x0F (AAC), звук в том же TS;
       - SPS: 3840x2160, profile level 153 (HEVC L5.1), 4:2:0.

     Master Love_Nature_4K.m3u8 содержит EXT-X-MEDIA:SUBTITLES, на
     котором нативный HLS webOS 3.0 зависает, поэтому здесь прямой
     вариант 2160p (тот же приём, что у НТВ). MSE этот поток не
     получит никогда: Chromium 38 HEVC не декодирует — app.js
     маршрутизирует его по codec/audio, а не по engine.

     Ограничение: у провайдера стоит гео-метка, с этой машины
     плейлист и сегменты отвечают 200; телевизор должен проверяться
     отдельно (эмулятор 4K HEVC программно не тянет).
     --------------------------------------------------------- */
  {
    id: 'love-nature-4k',
    num: 16,
    name: 'Love Nature 4K',
    group: 'Природа',
    logo: '',
    engine: 'native',
    codec: 'hevc',
    audio: 'aac',
    /* AVERAGE-BANDWIDTH мастер-плейлиста (проверено 2026-12-07):
       11281600 bps — полоса варианта видео+звук; отдельного
       видео-битрейта HLS не публикует. */
    variants: {
      '2160': { codec: 'hevc', audio: 'aac', vbr: 11282 }
    },
    /* только для меню качества: мастер отдаёт BANDWIDTH/CODECS по вариантам.
       Играем по-прежнему прямым 2160p-плейлистом из streams (у мастера
       EXT-X-MEDIA:SUBTITLES, на котором нативный HLS webOS 3.0 виснет). */
    metaUrl: 'https://pb-ehs1glsha1juy.akamaized.net/Love_Nature_4K.m3u8',
    streams: {
      '2160': 'https://pb-ehs1glsha1juy.akamaized.net/Love_Nature_4Kp2160.m3u8'
    },
    /* 1080p-вариант того же мастера (hvc1.1.6.L120, TS, HLS v3):
       резерв на случай, если 2160-й профиль не отдастся. */
    alt: ['https://pb-ehs1glsha1juy.akamaized.net/Love_Nature_4Kp1080_1.m3u8']
  },

  /* ---------------------------------------------------------
     ДИАГНОСТИКА ПЛЕЕРА — 3 канала (91-93). Проверено в эмуляторе
     webOS 3.0 (CDP-проба, та же страница, что идёт на TV).

     Что доказывает каждый:
       1 и 2 — master-vs-media: это один и тот же VOD (Big Buck
         Bunny). Master 1 в эмуляторе падает с кодом 3, а media-
         плейлист 2 играет. Значит, движку нельзя отдавать master —
         только готовый media-плейлист;
       3 — живой HLS: master с чужого CDN падает сразу с кодом 4.
         Нативный движок живых потоков не тянет; единственный
         живой канал (НТВ) играет через MSE, а не этим путём.

     CORS ни при чём: нативный <video> его не проверяет. У mux
     Access-Control-Allow-Origin: *, у НТВ его нет — для <video>
     разницы нет.

     НТВ идёт мимо этого пути: engine 'mse' (js/mseplayer.js).
     Нативный медиаэлемент на его CDN тихо зависает
     (readyState 0, networkState 2, без error) — подробности выше.

     Если ТЕСТ 2 играет — сеть и движок в порядке.
     --------------------------------------------------------- */
  {
    id: 'test1',
    num: 91,
    name: 'ТЕСТ 1 master',
    group: 'Диагностика',
    logo: '',
    streams: { '1080': 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
    epg: { title: 'master: в эмуляторе ошибка 3 — сравните с ТЕСТ 2' }
  },
  {
    id: 'test2',
    num: 92,
    name: 'ТЕСТ 2 media',
    group: 'Диагностика',
    logo: '',
    streams: {
      '720': 'https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8'
    },
    epg: { title: 'media-плейлист 720p: в эмуляторе играет' }
  },
  {
    id: 'test3',
    num: 93,
    name: 'ТЕСТ 3 живой HLS',
    group: 'Диагностика',
    logo: '',
    streams: {
      '720': 'https://demo.unified-streaming.com/k8s/live/stable/scte35.isml/.m3u8'
    },
    epg: { title: 'живой master: в эмуляторе ошибка 4 — не играет' }
  }

  /* ---------------------------------------------------------
     FX — ШАБЛОН НА БУДУЩЕЕ. Раскомментировать, когда появятся
     файл потока и логотип assets/logos/fx.png:

     {
       id: 'fx',
       name: 'FX',
       group: 'Сериалы',
       logo: 'assets/logos/fx.png',
       background: '#ffffff',
       streams: { '1080': 'https://.../fx_1080.m3u8',
                  '720':  'https://.../fx_720.m3u8' },
       mp4: '',
       epg: { title: 'Сейчас в эфире' }
     }
     --------------------------------------------------------- */
];

/* Необязательный плейлист по умолчанию: если задать URL, приложение
   при старте попробует загрузить его и добавить каналы к списку выше.
   Пустая строка = выключено. */
window.ORBIT_DEFAULT_PLAYLIST_URL = '';

/* Необязательный XMLTV EPG. Явный адрес важнее url-tvg из плейлиста.
   XHR не распаковывает тело .gz — давайте .xml либо адрес компаньона
   (tools/companion). Пустая строка = брать url-tvg из M3U. */
window.ORBIT_EPG_URL = '';

/* Необязательный Xtream Codes. url — база панели (http://host:port),
   логин/пароль — от панели. Каналы добавятся к списку выше, EPG
   подхватится из xmltv.php. null = выключено. */
window.ORBIT_XTREAM = null;
/* window.ORBIT_XTREAM = {
  url: 'http://192.168.1.50:8080',
  username: 'user',
  password: 'pass'
}; */
