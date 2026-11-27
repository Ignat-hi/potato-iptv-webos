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
     logo        путь к логотипу; пустая строка = показывать name текстом
     background  цвет подложки карточки ("#141414" по умолчанию)
     streams     { "480": url, "720": url, "1080": url } — любые подмножества,
                 отсутствующие качества разрешаются фолбэком (см. playlist.js)
     alt         необязательный массив резервных URL: пробуются по очереди,
                 когда основной поток не завёлся (гео-блок, битый CDN)
     mp4         необязательный mp4-фолбэк на случай ошибки HLS
     epg         необязательный { title: "..." } — то, что видно в баннере

   ЛОГОТИПЫ: .png -> .svg -> .jpg -> текст названия. Контейнер логотипа
   работает с object-fit: contain, поэтому логотип не растягивается.
   Если файла нет — карточка не ломается, просто показывает имя (name).
   ============================================================ */

window.ORBIT_CHANNELS = [

  /* ---------------------------------------------------------
     НТВ — боевой канал.

     Что даёт лог телевизора:
         MEDIA_ERR_SRC_NOT_SUPPORTED · rs=0 · ns=3
     Кодек ни при чём: ns=3 (NETWORK_NO_SOURCE) + rs=0 значит, что
     не загрузился сам МАНИФЕСТ.

     Замерено с ПК (каждый ответ повторён 3-6 раз):
       - CDN НТВ не отдаёт Access-Control-Allow-Origin, но демо BIPBOP
         играет и без него — значит не CORS;
       - gzip на CDN НТВ НЕСТАБИЛЕН: официальный адрес с ?filter.tracks=
         в 18:40 приезжал gzip 6/6, в 19:10 — чистый 3/3. Видео-варианты
         tracks-v* сжаты почти всегда, аудио (tracks-a1) — нет;
       - сегменты чистые: 200, video/MP2T, Accept-Ranges, без Referer.

     Поэтому выбирать один адрес бессмысленно — пробуем три подряд через
     штатный механизм резервов (alt):
       1) master ntv0_foreign/index.m3u8 — официальный, без параметров;
       2) media ntv0_foreign/mono.m3u8 — тот же поток без обёртки;
       3) тот же вариант с ?filter.tracks=v1a1 — этот параметр снимает gzip.
     Какой заиграет — покажет телевизор, вручную ничего не надо.

     Качество одно (720p, H.264 Main@3.1, 1280x720, 3.41 Мбит/с): других
     вариантов у НТВ нет, поэтому 1080/480 в меню честно помечаются
     недоступными, а не врут.
     --------------------------------------------------------- */
  {
    id: 'ntv',
    num: 1,
    name: 'НТВ',
    group: 'Общественные',
    logo: 'assets/logos/ntv.png',
    background: '#141414',
    streams: {
      '720': 'https://cdn.ntv.ru/ntv0_foreign/index.m3u8'
    },
    alt: [
      'https://cdn.ntv.ru/ntv0_foreign/mono.m3u8',
      'https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8?filter.tracks=v1a1',
      'https://cdn2.ntv.ru/ntv0_foreign/mono.m3u8'
    ],
    mp4: '',
    epg: { title: 'Новости' }
  },

  /* ---------------------------------------------------------
     ДЕМО-каналы. Публичные тестовые HLS-потоки, нужны, чтобы
     карусель, переключение и меню качества были проверяемы
     сразу после установки. Логотипов у них нет намеренно —
     это штатная проверка текстового фолбэка карточки.
     Удалять/заменять можно свободно.
     --------------------------------------------------------- */
  {
    id: 'demo1',
    num: 2,
    name: 'DEMO BBB',
    group: 'Тест',
    logo: '',
    background: '#141414',
    streams: {
      '1080': 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      '720':  'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      '480':  'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
    },
    mp4: 'https://media.w3.org/2010/05/sintel/trailer.mp4',
    epg: { title: 'Big Buck Bunny' }
  },
  {
    id: 'demo2',
    num: 3,
    name: 'DEMO BIPBOP',
    group: 'Тест',
    logo: '',
    background: '#141414',
    streams: {
      '1080': 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8',
      '720':  'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8',
      '480':  'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_ts/master.m3u8'
    },
    mp4: 'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
    epg: { title: 'BipBop' }
  },
  {
    id: 'demo3',
    num: 4,
    name: 'DEMO TOS',
    group: 'Тест',
    logo: '',
    background: '#141414',
    streams: {
      '1080': 'https://test-streams.mux.dev/tos_ismc/main.m3u8',
      '720':  'https://test-streams.mux.dev/tos_ismc/main.m3u8',
      '480':  'https://test-streams.mux.dev/tos_ismc/main.m3u8'
    },
    mp4: 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4',
    epg: { title: 'Tears of Steel' }
  },

  /* ---------------------------------------------------------
     ДИАГНОСТИКА ПЛЕЕРА — 7 каналов. Нужны, чтобы отличить друг от друга
     причины, которые с ПК выглядят одинаково: CORS, форма плейлиста,
     gzip и «движок вообще не умеет живой эфир».

     Как читать результат (достаточно сказать, какие играют):
       2 и 3 играют      -> media-плейлисты и отсутствие CORS не мешают;
       3 нет, 7 да       -> мешает именно gzip (7 — тот же поток с обходом);
       4, 7 нет, 6 да    -> проблема только у CDN НТВ (6 — чужой живой);
       1-7 не играют     -> движок не тянет живой HLS вовсе.
     --------------------------------------------------------- */
  {
    id: 'test1',
    num: 91,
    name: 'ТЕСТ 1 master CORS',
    group: 'Диагностика',
    logo: '',
    background: '#141414',
    streams: { '1080': 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8' },
    epg: { title: 'master-плейлист, CORS есть' }
  },
  {
    id: 'test2',
    num: 92,
    name: 'ТЕСТ 2 media CORS',
    group: 'Диагностика',
    logo: '',
    background: '#141414',
    streams: {
      '1080': 'https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8'
    },
    epg: { title: 'media-плейлист, CORS есть' }
  },
  {
    id: 'test3',
    num: 93,
    name: 'ТЕСТ 3 НТВ без CORS',
    group: 'Диагностика',
    logo: '',
    background: '#141414',
    streams: { '1080': 'https://cdn.ntv.ru/ntv0_foreign/mono.m3u8' },
    epg: { title: 'media-плейлист НТВ, CORS нет' }
  },
  {
    id: 'test4',
    num: 94,
    name: 'ТЕСТ 4 НТВ офиц.',
    group: 'Диагностика',
    logo: '',
    background: '#141414',
    streams: {
      '1080': 'https://cdn.ntv.ru/ntv0_foreign/index.m3u8?filter.tracks=v2v1a1l1t1'
    },
    epg: { title: 'официальный адрес из API НТВ' }
  },
  {
    id: 'test5',
    num: 95,
    name: 'ТЕСТ 5 НТВ Стиль',
    group: 'Диагностика',
    logo: '',
    background: '#141414',
    streams: { '1080': 'https://cdn.ntv.ru/th_style/index.m3u8' },
    epg: { title: 'живой эфир НТВ, другой канал того же CDN' }
  },
  {
    id: 'test6',
    num: 96,
    name: 'ТЕСТ 6 чужой live',
    group: 'Диагностика',
    logo: '',
    background: '#141414',
    streams: {
      '1080': 'https://demo.unified-streaming.com/k8s/live/stable/scte35.isml/.m3u8'
    },
    epg: { title: 'живой HLS с чужого CDN, чистый целиком' }
  },
  {
    id: 'test7',
    num: 97,
    name: 'ТЕСТ 7 НТВ без gzip',
    group: 'Диагностика',
    logo: '',
    background: '#141414',
    streams: {
      '1080': 'https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8?filter.tracks=v1a1'
    },
    epg: { title: 'тот же поток НТВ, но копия без сжатия' }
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
