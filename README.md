# Potato IPTV — заготовка для LG OLED55E6V (webOS 3.0, прошивка 05.70.45)

Рабочее IPTV-приложение для webOS 3.0: плеер, переключение каналов, меню качества,
Wi-Fi-индикатор, mute, настройка анимаций и полное управление с пульта LG.
С версии 0.2.0 добавлены телепрограмма (EPG-сетка), поиск по каналам, избранное,
напоминания, catch-up/архив по атрибутам M3U, загрузка XMLTV с кешем и «сейчас/далее»,
а также клиент Xtream Codes. Всё — strict ES5, без библиотек, сеть только через
`XMLHttpRequest`; см. `docs/PORTING.md`.

```
appinfo.json           манифест webOS (type web, id com.orbit.iptv)
index.html             экраны TV-0 / TV-1 / TV-2 / TV-3 + оверлеи гида и поиска
css/style.css          вёрстка и дизайн-язык (без CSS-переменных)
css/guide.css          полноэкранная EPG-сетка
js/channels.js         КОНФИГ КАНАЛОВ + ORBIT_EPG_URL / ORBIT_XTREAM
js/app.js              ядро: плеер, фокус-машина, интеграция всех модулей
js/mseplayer.js        HLS через MSE: ленивый hls.js, ошибки/retry, teardown
js/vendor/hls.min.js   hls.js 0.14.17 UMD (Apache-2.0), грузится только для MSE
js/luna.js             мост PalmServiceBridge (request/subscribe/launch)
js/remote.js           карта кодов пульта LG -> имена действий
js/playlist.js         парсер M3U: tvg-*, catchup-*, EXTVLCOPT, EXTGRP
js/epg.js              XMLTV-парсер, url-tvg и «сейчас/далее»
js/catchup.js          catch-up/архив: шаблоны URL, режимы провайдеров
js/epglive.js          загрузка XMLTV по XHR, кеш localStorage, now/next
js/guide.js            DOM-сетка телепрограммы (фокус, прокрутка, «сейчас»)
js/xtream.js           клиент Xtream Codes: live, категории, short EPG, архив
js/search.js           поиск по каналам (ES5, ранжирование); поиск передач в UI не подключён
js/favorites.js        избранное в localStorage (схема с версией)
js/reminders.js        напоминания о передачах (due/fired, без дублей)
js/icons.js            иконочный набор (Lucide: ISC + MIT для Feather-иконок)
assets/logos/          логотипы каналов (ntv.png; НТВ включён через MSE)
assets/mascot.svg      маскот (векторная реконструкция из макета)
assets/appicon/        icon-80 / icon-130 для webOS
assets/playlists/      образец M3U: демо/тестовые потоки и пример формата
assets/icons/          исходные SVG Lucide + SOURCE.txt + LICENSE
tests/playlist.test.js 149 проверок парсера M3U и резолвера
tests/epg.test.js      201 проверка XMLTV
tests/catchup.test.js 176 проверок построения архивных URL
tests/epglive.test.js 217 проверок загрузки/кеша/применения EPG
tests/guide.test.js   252 проверки модели и DOM-сетки
tests/xtream.test.js  180 проверок Xtream Codes
tests/search.test.js  170 проверок поиска
tests/favorites.test.js 108 проверок избранного
tests/reminders.test.js 120 проверок напоминаний
tests/companion.test.js 307 проверок LAN-прокси
tests/luna.test.js    72 проверки моста PalmServiceBridge
tests/remote.test.js  43 проверки карты кодов пульта
tests/app-integration.test.js 125 проверок сквозной интеграции (плейлист↔каналы, EPG anchor)
tests/mseplayer.test.js 370 проверок MSE-движка (hls.js подменён, без jsdom)
tests/dom.smoke.js    470 проверок живого DOM (jsdom): пульт + интеграция
tools/build_ipk.py     сборка .ipk без ares-cli (ar + два tar.gz)
tools/companion/       опциональный LAN-прокси (dev, в .ipk не входит)
tools/make_appicons.py перегенерация иконок из mascot.svg
dist/                  готовые .ipk
_shots/                PNG-рендеры экранов (проверка дизайна, в пакет не входят)
docs/PORTING.md        план портирования open-source IPTV и лицензионная модель
LICENSE                MIT (проект), THIRD_PARTY_NOTICES.md — чужие лицензии
licenses/Apache-2.0.txt  полный текст Apache-2.0 (переведённые модули lennylxx)
```

---

## 1. Что уже работает

| Экран | Что делает |
|---|---|
| **TV-0 заставка** | Маскот + жирная надпись «POTATO IPTV», показывается 1.9 с при старте, любая клавиша пропускает |
| **TV-2 плеер** | Видео на весь экран, HLS нативно, спиннер при загрузке/буферизации, пауза/плей, баннер канала (номер + название + передача из EPG), mp4-фолбэк, карточка «СИГНАЛ ПОТЕРЯН» с «ПОВТОРИТЬ» |
| **TV-3 качество** | Стрелка ВВЕРХ, 480p/720p/1080p, галочка у текущего, выбор по OK, предпочтение в localStorage, бейдж качества в верхней строке |
| **TV-1 каналы** | Стрелка ВНИЗ или кнопка «плейлист», карусель крупных карточек, OK переключает канал, звёздочка избранного на карточке, обратно к плееру |
| **Телепрограмма** | INFO или кнопка в панели: сетка 6 часов × 30 минут, стрелки двигают фокус, OK включает канал или архивную передачу, BACK закрывает |
| **Поиск** | Красная кнопка или лупа в панели: ввод с системной клавиатуры webOS, результаты **по каналам** (`searchChannels`), DOWN/UP и OK. `searchProgrammes` в модуле есть, но UI его пока не вызывает |
| **Избранное** | Зелёная кнопка в плеере, ★ в панели: фильтр «только избранное», список переживает перезапуск |
| **Напоминания** | Зелёная кнопка в сетке: тост перед началом передачи, состояние в localStorage |

Плюс: Wi-Fi индикатор (4 дуги при `navigator.onLine`, крестик при offline; без luna и
подписок), mute одним действием,
настройка «Анимации: вкл/выкл», три стиля фокуса (залитая плитка / кольцо на пилюле /
кольцо на карточке) — и с пульта, и с мыши (`hover` = фокус, `click` = OK).

Чего в этой версии больше нет / что появилось:

| Было | Стало |
|---|---|
| Интерфейс висел поверх видео постоянно | Шапка и нижняя панель **автоскрываются через 5 с** просмотра; любая клавиша или движение указателя возвращают их; на паузе и в ошибке не прячутся |
| Шапка (Wi-Fi, mute, качество) была достижима только мышью | Стрелки ходят по всем зонам, включая шапку: в плеере `ВВЕРХ` из нижней панели → шапка, второй `ВВЕРХ` → меню качества |
| Плитка приложения в лаунчере светлая | `iconColor: #000000` в `appinfo.json` (именно он, а не `bgColor`/`bgImage`: на webOS 3.0+ те игнорируются) |
| Чёрный экран 7 с при запуске | `splashBackground: assets/splash.png` (1920×1080) — webOS показывает его сразу; поток грузится после заставки |
| Master-плейлисты с `EXT-X-MEDIA:TYPE=SUBTITLES` вешали webOS 3.0 | demo2/demo3 играют прямые media-варианты без EXT-X-MEDIA; master x36xhzz не используется (в эмуляторе ошибка 3), у demo1 сразу media-плейлист. Подробности — в комментариях `js/channels.js` |

---

## 2. Сборка .ipk

```bash
python tools/build_ipk.py            # -> dist/com.orbit.iptv_0.2.0_all.ipk
python tools/build_ipk.py --list     # показать состав пакета без сборки
python tools/make_splash.py          # перерисовать assets/splash.png (экран загрузки)
python tools/make_appicons.py        # перерисовать иконки из assets/mascot.svg
```

Скрипт не требует `ares-cli` и не тянет зависимостей: собирает `ar`-архив
(`debian-binary` + `control.tar.gz` + `data.tar.gz`), как это делает `ares-package`.
Каталоги `m3u/`, `Icon Pack/`, `Rough design template/`, `tools/`, `tests/`, `docs/`,
`dist/`, `_shots/` в пакет **не** попадают (списки исключений — в начале скрипта).
А `LICENSE`, `THIRD_PARTY_NOTICES.md`, `licenses/Apache-2.0.txt` и
`assets/icons/LICENSE` в пакет входят: уведомления должны сопровождать бинарную копию.

Проверить пакет не распаковывая:

```bash
python tests/test_ipk.py               # 26 проверок: ar, control, раскладка, файлы из appinfo, script/link из index.html, состав, байты
python tests/test_ipk.py --self-test   # + 26 саботаж-мутаций: тест обязан поймать каждую поломку
python tests/test_ipk.py другой.ipk    # проверить произвольный файл
```

Валидатор сверяет пакет с тем, что строит сам упаковщик LG (`webos-tools/cli`,
`lib/package.js`): `data.tar.gz` под `./usr/palm/applications/<id>/` плюс
`./usr/palm/packages/<id>/packageinfo.json`,
`control` с полями `Installed-Size` и `webOS-Package-Format-Version: 2`.
Плоская раскладка (`./appinfo.json` в корне архива) — именно то, из-за чего телевизор
отказывался ставить пакет: `appinstalld` ищет приложение по пути
`/usr/palm/applications/<id>/` и не находит его.

Кроме имён файлов тест сверяет их **байты** с деревом проекта и проверяет
`--self-test` на свежей сборке: если `js/app.js` правили, а `dist/*.ipk` забыли
пересобрать, это FAIL, а не тихий проход на старом пакете.

---

## 3. Установка

### 3.0 Что важно знать заранее

* Пакет **не подписан** — это обычный `ar` + два `tar.gz`, как и требует формат `.ipk`.
  Магазинный путь `luna://com.webos.appInstallService/install` внутри гоняет `pkgverifier`
  и на стоковой прошивке неподписанный пакет отклонит. Поэтому на root-телевизоре ставим
  тем путём, который эту проверку обходит: **сервис Homebrew Channel**
  (`org.webosbrew.hbchannel.service/install`) — он ровно для этого и сделан.
* Homebrew Channel **не** ставит произвольный `.ipk` «с флешки»: в его интерфейсе
  устанавливаются приложения из репозиториев. Свой пакет ставится через его luna-сервис
  (3.2) либо через `ares-install` (3.4).
* Контрольные суммы пакета, собранного из этого дерева
  (`com.orbit.iptv_0.2.0_all.ipk`, 181 096 байт):

  ```text
  md5    e4ea42c5b39788ad4ae4226fb6c1f03f
  sha256 443e96c891d663a7f0768959cf3f2cce0432295a9e9b53b9f405057823d3aa45
  ```

  Сборка воспроизводима: одинаковые исходники дают байт-в-байт тот же `.ipk`
  (mtime фиксирован, `SOURCE_DATE_EPOCH` переопределяет) — две сборки в разные
  каталоги дали одинаковый sha256. Поэтому суммы не «плывут» и их можно вставлять
  в `ipkHash`. Числа относятся к текущему дереву; после правок в `js/`, `css/` или
  `index.html` пересоберите пакет и пересчитайте их.

### 3.1 Сначала передайте файл на телевизор

Любой из способов; для 3.2 файл на телевизоре вообще не нужен — HBC скачает его сам.

**A. HTTP по локальной сети (рекомендуется для 3.2).** На компьютере:

```bash
cd dist
python -m http.server 8000
ipconfig            # нужен IPv4 компьютера, например 192.168.1.50
```

Проверка с любого устройства в сети: `http://192.168.1.50:8000/` должен отдать список файлов.

**B. Скачать прямо на телевизоре** (по SSH/телнету из HBC):

```sh
curl -k -o /tmp/orbit.ipk http://192.168.1.50:8000/com.orbit.iptv_0.2.0_all.ipk
md5sum /tmp/orbit.ipk          # должно совпасть с e4ea42c5... (см. 3.0)
```

**C. USB-флешка (FAT32).** Точка монтирования на разных прошивках разная, не угадывайте:

```sh
ls /media                 # обычно usb0 / usb1
mount | grep -i media     # или точный путь вроде /tmp/usb/sda/sda1
find /media -name '*.ipk' 2>/dev/null
```

**D. scp с компьютера** (если в HBC включён SSH и ваш ключ уже в `authorized_keys`):

```bash
scp -P 22 dist/com.orbit.iptv_0.2.0_all.ipk root@192.168.1.60:/tmp/
```

### 3.2 Путь 1 — через Homebrew Channel (root, без Developer Mode)

Нужен установленный HBC с `Root status: ok` и включённым SSH/телнетом (Settings в HBC).
Выполняем **на телевизоре** (ssh root@IP или telnet):

```sh
luna-send -i -f luna://org.webosbrew.hbchannel.service/install '{
  "ipkUrl":"http://192.168.1.50:8000/com.orbit.iptv_0.2.0_all.ipk",
  "ipkHash":"443e96c891d663a7f0768959cf3f2cce0432295a9e9b53b9f405057823d3aa45",
  "subscribe":true
}'
```

`ipkUrl` здесь — **HTTP(S) URL**, а `ipkHash` — sha256 файла (HBC проверяет его после
скачивания). `-i` держит подписку и печатает все ответы, `-f` форматирует их как JSON;
`-n 1` завершил бы luna-send после первого ответа, поэтому его здесь нет — иначе
`statusText`/`progress` и финальное `"finished":true` не увидеть. Дальше:

```sh
luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"com.orbit.iptv"}'
```

Приложение должно появиться в списке приложений как **Potato IPTV** с маскотом.
Если `luna-send` ругается на неизвестный метод — HBC старее версии с сервисом установки:
обновите HBC (в нём самом: Homebrew Channel → Update).

### 3.3 Путь 2 — напрямую сервисом установки (нужен devmode)

```sh
# файл уже на телевизоре (3.1 B/C/D)
luna-send -i -f luna://com.webos.appInstallService/dev/install '{
  "id":"com.orbit.iptv",
  "ipkUrl":"/tmp/orbit.ipk",
  "subscribe":true
}'
```

`ipkUrl` тут — **абсолютный путь на телевизоре**, не URL. Метод `dev/install` по
документации доступен только в developer mode; включается так (если сервис есть):

```sh
luna-send -n 1 luna://com.webos.service.devmode/setDevMode '{"value":"true"}'
```

На webOS 3.0 этого сервиса может не быть — тогда путь недоступен, используйте 3.2.

Типовые ответы:

| Ответ | Что значит |
|---|---|
| `-2 invalid ipkUrl` | путь неверный/файла нет — проверьте `ls -l` на телевизоре |
| `errorText` про verify / signature | пакет не подписан → 3.2 или пересборка через `ares-package` (3.4) |
| `Failed to install ... Timeout` | установщик отдал пакет `appinstalld`, но тот не отчитался об успехе и клиент (Dev Manager / HBC) упёрся в свой таймаут. У прошлой сборки причина была одна: `data.tar.gz` с плоской раскладкой (файлы в корне вместо `usr/palm/applications/com.orbit.iptv/`). Проверка — `python tests/test_ipk.py` |
| `returnValue:true` + `statusValue:30` | установка завершена успешно |

Тот же пакет ставит и **webOS Dev Manager** (Windows/Android GUI, SSH к телевизору):
он кладёт `.ipk` в `/media/developer/temp/` и подписывается на
`luna://com.webos.appInstallService/dev/install` — то есть требует от пакета
ровно того же, что и 3.3. Если GUI показал `Timeout`, смотрите `details.state`
и `details.reason` в подписке из 3.3 — там будет причина, а не таймаут клиента.

Удаление приложения, поставленного так:

```sh
luna-send -i -f luna://com.webos.appInstallService/dev/remove '{"id":"com.orbit.iptv","subscribe":true}'
```

### 3.4 Путь 3 — ares-cli (запасной)

```bash
npm install -g @webos-tools/cli

# root-телевизор: обычный SSH (порт 22, пользователь root, ключ)
ssh-keygen -t rsa -b 2048        # создаст ~/.ssh/id_rsa и ~/.ssh/id_rsa.pub
# id_rsa.pub -> /home/root/.ssh/authorized_keys на телевизоре
# ВАЖНО: privatekey — это ИМЯ файла в ~/.ssh, а не путь. CLI склеивает
# path.join($HOME, '.ssh', value) (lib/base/novacom.js), поэтому ключ должен
# лежать в ~/.ssh, а в опции указывается только имя:
ares-setup-device -a webos -i username=root -i privatekey=id_rsa -i host=192.168.1.60 -i port=22

# стоковый телевизор: Developer Mode app, порт 9922, пользователь prisoner,
# passphrase с экрана. Ключ webos_rsa тоже кладём в ~/.ssh и передаём имя:
# cp /path/to/webos_rsa ~/.ssh/webos_rsa
# ares-setup-device -a webos -i username=prisoner -i privatekey=webos_rsa \
#   -i passphrase=XXXXXX -i host=192.168.1.60 -i port=9922

# root-телевизор: ставим через opkg (нужны root-права, devmode не нужен)
ares-install --device webos --opkg dist/com.orbit.iptv_0.2.0_all.ipk
# стоковый телевизор в devmode: без --opkg, через com.webos.appInstallService/dev/install
# ares-install --device webos dist/com.orbit.iptv_0.2.0_all.ipk

ares-launch  --device webos com.orbit.iptv
ares-inspect --device webos -o com.orbit.iptv    # DevTools/инспектор
```

Полезно: `ares-package . -o dist` пересоберёт `.ipk` своими руками. По умолчанию
пакет **не подписывается**: `ares-package` включает подпись только когда заданы
оба флага — `--sign` (приватный ключ) и `--certificate` (сертификат):

```bash
ares-package --sign ~/.ssh/id_rsa --certificate ./cert.pem -o dist
```

Без этой пары флагов пакет остаётся неподписанным, и стоковая прошивка его
отклонит; на root-телевизоре используйте путь 3.2 (HBC) или `--opkg`.

### 3.5 Проверка после установки

```sh
luna-send -n 1 luna://com.webos.applicationManager/launch '{"id":"com.orbit.iptv"}'
tail -f /var/log/messages | grep -i -E 'orbit|install'    # если что-то не так
```

Ожидаемое поведение: заставка с маскотом и надписью «POTATO IPTV» 1.9 с → плеер с
первым каналом списка (DEMO BBB), в шапке бейдж качества, иконка Wi-Fi и mute, снизу
три кнопки, фокус на паузе.

### 3.6 Удаление

* HBC: найти приложение в списке → **Uninstall**.
* Если ставили через `dev/install` — `dev/remove` (см. 3.3).
* Магазинным путём (`install`) — `luna://com.webos.appInstallService/remove`.

---
## 4. Кнопки пульта

| Кнопка | Код | Действие |
|---|---|---|
| ← → | 37 / 39 | перемещение фокуса внутри зоны |
| ↑ | 38 | вверх по зоне; в плеере: нижняя панель → шапка → **меню качества** |
| ↓ | 40 | **панель каналов** (из нижней панели) / вниз по зоне |
| OK (колесо) | 13 | выбор / переключение канала / подтверждение качества |
| BACK | 461 (и 27 / 8) | закрыть гид/поиск → карточка ошибки → настройки → качество → из панели каналов к плееру → к шапке → выход |
| PLAY / PAUSE | 415 / 19 (и 179, пробел) | пауза/плей |
| CH+ / CH− | 33 / 34 | следующий / предыдущий канал |
| MUTE | 449 | переключить звук |
| INFO | 457 | телепрограмма (EPG-сетка) |
| КРАСНАЯ | 403 | поиск |
| ЗЕЛЁНАЯ | 404 | избранное; в сетке — напоминание о передаче |
| СИНЯЯ | 406 | настройки (анимации / качество) |

Зоны фокуса: `header` (шапка плеера: бейдж качества, mute; Wi-Fi — индикатор вне зоны) → `player` (нижняя панель) →
`quality` (лоток качества) → `channels` (карусель) → `panelbar` (шестерёнка, ★, гид, поиск) →
`settings`. У оверлеев свои зоны: `guide` (сетка) и `searchbar` / `searchinput` / `search`.
Переходы описаны в `js/app.js → nav()`, там же одна точка правки, если захочется другая логика.
Пока открыт гид или поиск, стрелки и OK обрабатываются ими — нижняя панель и качество
в это время не перехватывают пульт. В поле поиска BACKSPACE и ←/→ остаются нативному
редактору webOS, иначе запрос невозможно набрать; DOWN уходит в список результатов.

Важное про достижимость: в плеере `ВВЕРХ` из нижней панели ведёт в шапку, второй `ВВЕРХ`
из шапки открывает меню качества; в панели каналов `ВВЕРХ` ведёт к карточкам, а из шапки
панели — только вниз/по горизонтали. Горизонтальные шаги замыкаются по краям, так что
любой элемент набирается за пару нажатий. Зоны собираются только из элементов **активного экрана**
(`rebuildZones()` фильтрует по `#screen-*`), иначе фокус уходил на невидимые кнопки другого экрана.

Мышь/Magic Remote работают параллельно: `mousemove` ставит фокус (только при реальном
движении указателя — иначе фокус «залипал»), `click` нажимает.

---

## 5. Как расширять

### 5.1 Добавить обычный канал

Одна запись в `js/channels.js` + файл логотипа:

```js
{
  id: 'fx',                       // = имя файла логотипа без расширения
  name: 'FX',
  group: 'Сериалы',
  logo: 'assets/logos/fx.png',    // '' -> карточка покажет название текстом
  background: '#ffffff',
  streams: { '1080': 'https://.../fx_1080.m3u8',
             '720':  'https://.../fx_720.m3u8' },
  alt: ['https://backup-cdn/.../fx_720.m3u8'],   // резерв, пробуется при ошибке
  mp4: '',                        // необязательный фолбэк
  epg: { title: 'Сейчас в эфире' }
}
```

Всё остальное произойдёт само: карточка, нумерация, карусель, фокус, меню качества,
баннер, сохранение текущего канала. **FX уже подготовлен именно так** — в конце
`js/channels.js` лежит закомментированный шаблон, раскомментируйте и подставьте свои
потоки. Логотип положите в `assets/logos/fx.png` (или `.svg` / `.jpg`).

Соглашение по логотипам: `assets/logos/<id>.<ext>`, и поле `logo` должно указывать ровно
на этот файл. Приложение **не перебирает расширения**: оно запрашивает только путь из
`logo`; если картинка не загрузилась, `img` скрывается, а карточка показывает `name`
текстом. Контейнер использует `object-fit: contain`, ничего не растягивается.

### 5.2 Свой плейлист M3U

Парсер уже есть (`js/playlist.js`), покрыт 149 тестами:

```bash
node tests/playlist.test.js ./js/playlist.js
```

Разбираются `#EXTM3U`, `#EXTINF` (включая атрибуты в любом порядке),
`url-tvg` / `x-tvg-url`, `tvg-id`, `tvg-name`, `tvg-logo`, `tvg-chno`,
`tvg-rec`, `group-title`, `catchup`, `catchup-source`, `catchup-days`,
`catchup-correction`, `timeshift`, `#EXTGRP` и `#EXTVLCOPT:http-user-agent`
/ `http-referrer`. Неизвестные строки пропускаются, битые записи не роняют
разбор.

Подключить список:

```js
// в консоли DevTools, либо в js/channels.js:
OrbitApp.loadPlaylistFromUrl('http://host/list.m3u', function (err, added) { ... });
```

Либо статически — прописать URL в `window.ORBIT_DEFAULT_PLAYLIST_URL` в конце
`js/channels.js`: каналы добавятся к списку при старте, дубликаты по `id` отсеиваются.
Формат, который точно разбирается, — в `assets/playlists/sample.m3u`.

### 5.3 EPG: XMLTV и «сейчас/далее»

`js/epg.js` — ES5-модуль без зависимостей (`window.OrbitEpg`):

```js
var source = OrbitEpg.parseUrlTvg(m3uText);   // url-tvg / x-tvg-url из шапки M3U
var epg = OrbitEpg.parseXmltv(xmlText, {
  from: Date.now() - 6 * 3600e3, to: Date.now() + 24 * 3600e3,
  channelIds: ['ntv'], limit: 5000, lang: 'ru'
});
var id = OrbitEpg.matchChannelId(channel, epg.channels);  // tvg-id -> id
var list = OrbitEpg.programmesFor(epg.programmes, id);
var nowNext = OrbitEpg.nowNext(list, Date.now());         // { now, next }
```

Проверки: `node tests/epg.test.js ./js/epg.js` — 201 проверка; саботаж:
`node tests/epg.test.js ./js/epg.js --self-test` — 49 мутаций, каждая обязана
уронить набор.

### 5.4 EPG в приложении: загрузка, кеш, сетка

Загрузчик — `js/epglive.js` (`window.OrbitEpgLive`), сетка — `js/guide.js`
(`window.OrbitGuide`). Включается в `js/channels.js`:

```js
/* явный адрес важнее url-tvg из плейлиста */
window.ORBIT_EPG_URL = 'https://provider.example/epg.xml';
```

Если `ORBIT_EPG_URL` пуст, адрес берётся из `url-tvg` / `x-tvg-url` шапки M3U.
Что происходит дальше:

* XHR c таймаутом 2 минуты (120 с); окно разбора — `now − 6 ч … now + 24 ч`, не больше
  24 передач **на канал** (глобального лимита нет — он резал документ по
  порядку и оставлял дальние каналы без программы), приоритет языка `ru`;
* из `url-tvg` выбирается первый `.xml`; `.gz` берётся только если обычного
  нет (XHR не распаковывает gzip — для `.gz` нужен LAN-прокси из 5.8);
* отфильтрованное окно кладётся в `localStorage` (ключ с версией и TTL 1 ч,
  до 20 000 передач; URL с логином/паролем Xtream в кеш не пишется),
  поэтому после перезапуска «сейчас/далее» доступны сразу;
* каждому каналу проставляется `epg.now` / `epg.next` / `epgId`; баннер и
  строка поиска показывают текущую передачу;
* раз в час — фоновое обновление. Если сеть недоступна, остаётся кеш.

`XHR` не распаковывает `.xml.gz` (это файл, а не `Content-Encoding`) —
давайте `.xml` либо адрес компаньона из 5.8.

Сетка открывается по INFO или кнопкой в панели: 6 часов по 30 минут,
`←/→` — время, `↑/↓` — канал (сетка сама прокручивается вслед за фокусом),
OK — эфир или архив (если есть catch-up), `ЗЕЛЁНАЯ` — напоминание,
BACK — закрыть. Публичный API для отладки:
`OrbitApp.openGuide()`, `OrbitApp.epg()`, `OrbitApp.epgStatus()`.

### 5.5 Catch-up / архив

`js/catchup.js` (`window.OrbitCatchup`) строит архивный URL из атрибутов
`#EXTINF`, которые сохраняет `js/playlist.js`:

```m3u
#EXTINF:-1 tvg-id="ntv" catchup="append" catchup-days="7"
  catchup-source="?utc=${start}&utcend=${stop}",НТВ
```

Поддерживаются режимы `append`, `default`, `shift`, `archive`, `timeshift`,
`vod` и семейство `flussonic` (`fs` = `flussonic-ts`). Переменные шаблона:
`${start}` / `${utc}`, `${end}` / `${utcend}`, `${lutc}` / `${now}` /
`${timestamp}`, `${duration}` (и `${duration:60}`), `${durmin}`, `${offset}`,
`${start_iso}` / `${end_iso}` / `${now_iso}`, `{Y}{m}{d}{H}{M}{S}`,
`{catchup-id}`, `{channel-id}`; директивы `{{shift:start:-5m}}` и
`{{shift:end:+10m}}`. Выбор передачи — в сетке: OK на прошедшей программе
включает архив, ошибка архива показывается отдельной карточкой и не
сваливается на прямой эфир.

Проверки: `node tests/catchup.test.js ./js/catchup.js` — 176; саботаж —
59 мутаций (`--self-test`).

### 5.6 Xtream Codes

`js/xtream.js` (`window.OrbitXtream`) — клиент `player_api.php`, `xmltv.php`
и архивных ссылок. Включается в `js/channels.js`:

```js
window.ORBIT_XTREAM = {
  url: 'http://192.168.1.50:8080',
  username: 'user',
  password: 'pass'
};
```

При старте каналы (`get_live_streams`) добавляются к списку из `js/channels.js`,
а `get_live_categories` даёт им группы; `server_info` — сдвиг часового пояса для
архива. Если `ORBIT_EPG_URL` не задан, адрес `xmltv.php` берётся из ответа панели
и грузится общим EPG-загрузчиком; модуль также умеет `get_short_epg` и архивные
ссылки для точечных запросов. Пароли не логируются.
Проверки: `node tests/xtream.test.js ./js/xtream.js` — 180; саботаж —
57 мутаций (`--self-test`).

### 5.7 Поиск, избранное, напоминания

* `js/search.js` — `searchChannels(channels, query)` и
  `searchProgrammes(programmes, channels, query)`; нормализация регистра,
  ранжирование по полям (название весомее группы и EPG), подсветка диапазонов.
  Интерфейс — оверлей `#search-root`: красная кнопка или лупа в панели.
  **UI вызывает только `searchChannels`**: результаты — по каналам, поиск
  передач в интерфейс пока не подключён.
* `js/favorites.js` — `orbit.favorites.v1` в `localStorage`; `★` в панели
  включает фильтр «только избранное», зелёная кнопка в плеере добавляет/убирает
  текущий канал, на карточке появляется звезда.
* `js/reminders.js` — `orbit.reminders.v1`; напоминание ставится зелёной
  кнопкой в сетке, проверка раз в 30 с, тост и отметка `fired` без повторов.

Проверки: search 170, favorites 108, reminders 120 (все с `--self-test`:
37, 26 и 30 мутаций соответственно).

### 5.8 Компаньон-прокси (опционально, вне `.ipk`)

`tools/companion/` — маленький Node-сервер только на встроенных модулях:
снимает CORS, распаковывает gzip/`.xml.gz`, ограничивает размер и таймаут,
кеширует ответы. На телевизоре не нужен и в пакет не входит.

```bash
node tools/companion/server.js --port 4567 --allow-hosts iptvx.one
```

```js
window.ORBIT_EPG_URL = 'http://192.168.1.10:4567/proxy?url=' +
  encodeURIComponent('https://iptvx.one/epg/epg.xml.gz');
```

Подробности, флаги и ограничения (нет digest-auth, нет авторизации самого
прокси) — в `tools/companion/README.md`. Не выставляйте его в интернет;
пустой `--allow-hosts` превращает прокси в SSRF-релей.

### 5.9 Точки расширения, оставленные намеренно

* **VOD/сериалы** — Xtream-клиент умеет только live:
  `get_live_categories` / `get_live_streams`; VOD-категорий и потоков в нём
  нет, экраны фильмов/серий не делались.
* **Запись/DVR** — нет; напоминания только показывают тост.
* **Ввод URL плейлиста с пульта** — список подключается кодом или конфигом;
  экранной клавиатуры для URL нет (в поиске системная клавиатура уже работает).
* **Проводная сеть / уровень сигнала** — сейчас индикатор берёт только
  `navigator.onLine` (4 дуги / крестик). `OrbitLuna.subscribe` — точка
  расширения: через него можно подписаться на luna-сервис сети, если
  понадобятся SSID или уровень сигнала.
* **Настройки качества/анимаций** — лоток `#settings-tray` уже открывается шестерёнкой и
  синей кнопкой; новые строки добавляются одним `<button data-setting="...">`.
* **Мультиязычность** — все строки интерфейса лежат в HTML и в `app.js` (toast-сообщения).

---

## 6. Дизайн-токены

| Роль | Значение |
|---|---|
| Фон | `#000000` (OLED) |
| Панели, шапки | `#141414` |
| Элементы, текст, линии | `#FFFFFF` |
| Линии-разделители | `2px`, на всю ширину 1920 |
| Акцент фокуса | `#ff2d78` |
| Нижняя панель | `120px`, иконки `76px` |
| Шапка | `96px`, иконки `48px` |
| Пункты качества | текст `38px`, пилюля `88px` |
| Карточка канала | `300px` (внутри `272px`) + кольцо фокуса `7px` с отступом `7px` |

Никаких градиентов, теней, blur и CSS-переменных. Появление/исчезновение экранов и
накладок — `opacity` + `visibility` за 160/180 мс, сдвиг карусели — `transform` 200 мс;
переключение фокуса меняет `background-color`/`border-color` за 140 мс (это обратная
связь, а не анимация входа). Тумблер «Анимации» выключает все переходы и анимации,
кроме бесконечного вращения спиннера (`1.15s linear infinite`) — это индикатор
загрузки, а не декор.

---

## 7. Потоки по умолчанию

В списке сейчас **восемнадцать** каналов: три демо, НТВ, одиннадцать
проверенных прямых каналов и три диагностических. Порядок карточек совпадает
с номерами: 1–15, затем 91–93.

| № | Канал | Группа | Качество в `streams` | Поток | mp4-фолбэк |
|---|---|---|---|---|---|
| 1 | DEMO BBB (`demo1`) | Тест | 720 | `test-streams.mux.dev/x36xhzz/url_0/...m3u8` (media) | MDN `flower.mp4` |
| 2 | DEMO BIPBOP (`demo2`) | Тест | 720 | Apple `bipbop_4x3/gear4` (TS, без EXT-X-MEDIA) | MDN `flower.mp4` |
| 3 | DEMO TOS (`demo3`) | Тест | 720 | Unified Streaming ToS (TS, без EXT-X-MEDIA) | test-videos 1MB |
| 4 | НТВ (`ntv`) | Федеральные | 480/576/720/1080 | `cdn.ntv.ru/ntv0_hd/tracks-v{4,3,2,1}a1/mono.m3u8` — только через MSE (`engine: 'mse'`) | — |
| 5 | DW English (`dw-en`) | Новости | 720 | `dwamdstream102.akamaized.net/.../streamPlaylist.m3u8` | — |
| 6 | France 24 (`france24-en`) | Новости | 720 | `live.france24.com/.../F24_EN_HI_HLS/master_5000.m3u8` (media без `RESOLUTION`) | — |
| 7 | Al Jazeera English (`aljazeera-en`) | Новости | 720 | `amg00222-...amagi.tv/aljazeera-noscte/playlist720P.m3u8` | — |
| 8 | Bloomberg TV (`bloomberg`) | Новости | 720 | `liveproduseast.global.ssl.fastly.net/.../Source-USTV-...-live.m3u8` | — |
| 9 | CGTN English (`cgtn-en`) | Новости | 1080 | `english-livebkali.cgtn.com/live/encgtn_0.m3u8` | — |
| 10 | CNBC UK (`cnbc-uk`) | Новости | 720 | `amg01079-...playouts.now.amagi.tv/playlist720_p.m3u8` | — |
| 11 | NHK World-Japan (`nhk-world`) | Новости | 720 | `nhk.lls.pbs.org/index_720p.m3u8` | — |
| 12 | Red Bull TV (`redbull-tv`) | Спорт | 1080 | `rbmn-live.akamaized.net/.../master_6660.m3u8` | — |
| 13 | RT Documentary (`rt-doc`) | Документальные | 540 | `rt-rtd.rttv.com/live/rtdoc/playlist_1600Kb.m3u8` | — |
| 14 | RT DE (`rt-de`) | Новости | 720 | `rt-ger.rttv.com/live/rtdeutsch/playlist_2500Kb.m3u8` | — |
| 15 | Euronews English (`euronews-en`) | Новости | 720 | `a-cdn.klowdtv.com/live3/euronews_720p/chunks.m3u8` | — |
| 91 | ТЕСТ 1 master (`test1`) | Диагностика | 1080 | `test-streams.mux.dev/x36xhzz/x36xhzz.m3u8` (master; в эмуляторе ошибка 3) | — |
| 92 | ТЕСТ 2 media (`test2`) | Диагностика | 720 | `test-streams.mux.dev/x36xhzz/url_0/...m3u8` (media; играет) | — |
| 93 | ТЕСТ 3 живой HLS (`test3`) | Диагностика | 720 | `demo.unified-streaming.com/k8s/live/...` (master; в эмуляторе ошибка 4) | — |

Одиннадцать каналов №5–15 добавлены 2026-12-07 по проверке на эмуляторе
webOS 3.0 тем же медиаэлементом, что и на телевизоре: `loadstart` →
`loadedmetadata` → `loadeddata` → `canplay` (`readyState 4`) → `playing`,
`error` нет. TRT World не добавлен: `canplay`, затем `error 3` (сбой
декодера). У DW в плейлисте стоит `#EXT-X-KEY:METHOD=NONE` — это отсутствие
шифрования, а не ошибка; URL оставлен как есть. У France 24 плейлист media
без `RESOLUTION`, ключ `720` — тег «HI» отдаёт 5 Мбит/с 720p.

У демо-каналов и у новых прямых каналов по одному потоку: качества, которых
у адреса нет, в меню помечаются `is-off`, и выбор такой пилюли показывает
«Качество … недоступно», а не перезапускает поток. Сторож первого кадра — 45 с
(у зарубежных CDN цель сегмента 21 с, нативному HLS нужно набрать буфер из
нескольких сегментов).

### НТВ: MSE вместо нативного HLS

Медиаэлемент webOS 3.0 не может напрямую забрать поток с `cdn.ntv.ru`.
Проверено 2026-12-07: адреса отвечают 200 (206 с `Range`) тому же профилю, что
шлёт медиаэлемент, а XHR из страницы приложения получает 200 и читает тело. Но
`<video>` стоит на `loadstart`: `readyState 0`, `networkState 2`, `error` нет —
точно так же выглядит и плейлист, отдающий 404, то есть stall скрывает любую
ошибку загрузки. Gzip, TLS и `Referer` исключены; ломается собственный fetch
медиаэлемента.

Поэтому у записи `ntv` стоит `engine: 'mse'`: `js/app.js` отдаёт такой канал
`js/mseplayer.js`, который лениво подключает `js/vendor/hls.min.js` (hls.js
0.14.17, Apache-2.0) и качает HLS через XHR самой страницы, кормя сегменты в
`MediaSource`. На телевизоре это проверено: `MANIFEST_PARSED` за 325 мс,
`readyState 4`, `currentTime` 6.1 → 27.1 с, 528 декодированных кадров, буфер
12 → 42 с, ноль ошибок. Прокси и LAN-relay не нужны.

Потоки — готовые media-плейлисты (не `index.m3u8`: в master есть
`EXT-X-MEDIA`, на котором нативный HLS зависает, а hls.js для одного варианта
master не нужен):

| Ключ | Разрешение | URL |
|---|---|---|
| `1080` | 1920x1080 | `https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8` |
| `720` | 1280x720 | `https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8` |
| `576` | 1024x576 | `https://cdn.ntv.ru/ntv0_hd/tracks-v3a1/mono.m3u8` |
| `480` | 854x480 | `https://cdn.ntv.ru/ntv0_hd/tracks-v4a1/mono.m3u8` |

Смена качества у MSE-канала идёт тем же путём, что у нативных: резолвер берёт
URL из `streams`, hls.js перезапускается. Fatal-ошибки hls.js (после двух
сетевых и одной медиа-попытки) уходят в общую карточку «Сигнал потерян» и
кнопку «ПОВТОРИТЬ»; отсутствие vendor-скрипта или `MediaSource` показывает ту
же карточку с настоящей причиной, а не молчаливый спиннер.

Демо-каналы нужны, чтобы карусель и меню качества были проверяемы сразу после
установки. Логотипов у демо и у каналов №5–15 нет намеренно: это штатная
проверка текстового фолбэка карточки. У НТВ логотип есть
(`assets/logos/ntv.png`), поэтому его карточка проверяет ветку `img.card-logo`.
Демо и диагностику можно удалять свободно.

---

## 8. Как проверить, что ничего не сломалось

```bash
# 1) модульные наборы: baseline + саботаж.
#    --self-test прогоняет мутации и требует, чтобы каждая уронила набор.
node tests/playlist.test.js ./js/playlist.js --self-test
node tests/epg.test.js ./js/epg.js --self-test
node tests/catchup.test.js ./js/catchup.js --self-test
node tests/epglive.test.js ./js/epglive.js ./js/epg.js --self-test
node tests/xtream.test.js ./js/xtream.js --self-test
node tests/search.test.js ./js/search.js --self-test
node tests/favorites.test.js ./js/favorites.js --self-test
node tests/reminders.test.js ./js/reminders.js --self-test
node tests/companion.test.js --self-test
node tests/luna.test.js ./js/luna.js --self-test
node tests/remote.test.js ./js/remote.js --self-test
node tests/mseplayer.test.js ./js/mseplayer.js --self-test

# 2) живой DOM: экраны, зоны фокуса, пульт, меню качества, mute,
#    анимации, «Сигнал потерян», автоскрытие, достижимость кнопок,
#    EPG → баннер, гид, поиск, избранное, напоминания, архив.
#    В PowerShell (в bash %TEMP% не раскрывается):
```

```powershell
npm install --prefix "$env:TEMP\orbit-domtest" jsdom
node tests/guide.test.js ./js/guide.js "$env:TEMP\orbit-domtest\node_modules\jsdom" --self-test
node tests/dom.smoke.js "$env:TEMP\orbit-domtest\node_modules\jsdom" --self-test
```

```bash
# 3) пакет собирается в temp-каталог и проверяется (ar, control, раскладка, состав)
python tools/build_ipk.py --out "$TEMP/iptv-docs-build"
python -I tests/test_ipk.py "$TEMP/iptv-docs-build/com.orbit.iptv_0.2.0_all.ipk" --self-test
python tools/build_ipk.py --list
```

Все наборы проверены на «саботаж»: при поломке логики (например, галочка качества
перестаёт обновляться) они падают — значит они действительно что-то проверяют.
Замеры на этом дереве:

| Набор | Проверок | Саботаж-мутаций |
|---|---:|---:|
| playlist | 149 | 36 |
| epg | 201 | 49 |
| catchup | 176 | 59 |
| epglive | 217 | 51 |
| guide | 252 | 41 |
| xtream | 180 | 57 |
| search | 170 | 37 |
| favorites | 108 | 26 |
| reminders | 120 | 30 |
| companion | 307 | 29 |
| luna | 72 | 9 |
| remote | 43 | 7 |
| mseplayer | 370 | 41 |
| app-integration | 125 | 19 |
| **модульные, всего** | **2490** | **491** |
| DOM (jsdom) | 470 | 24 |
| **JS, всего** | **2960** | **515** |
| пакет (`test_ipk.py`) | 26 | 26 |

`_shots/` — рендеры четырёх экранов (Chrome headless, 1920×1080) от 2026-11-26;
они старше текущих `app.js`/`style.css`, поэтому используйте их как референс
компоновки, а не как снимок текущего UI. В `.ipk` не попадают.

### CI и автоматические релизы

`.github/workflows/ci.yml` — два задания:

| задание | когда | что делает |
|---|---|---|
| `test` | каждый push и pull request | линт-гейт (ESLint, JSHint, Ruff, Pylint), 13 модульных наборов с `--self-test`, jsdom-наборы `dom.smoke` и `app-integration`, сборка `.ipk` в temp + `test_ipk.py --self-test`; `.ipk` сохраняется артефактом |
| `release` | push в `main` и ручной запуск | собирает `.ipk` из коммита и публикует GitHub Release `v<version>` с файлом, sha256/md5 и готовым блоком `ipkHash` для HBC |

### Линт-гейт

Те же четыре линтера проверяются в CI до тестов; локально их запускает
`tools/lint.py`:

```bash
npm install --prefix .lint eslint@8.57.1 jshint@2.13.6 --no-audit --no-fund
python -m pip install --user ruff==0.17.6 pylint==4.1.5
python tools/lint.py
```

| линтер | версия | конфиг | что проверяет |
|---|---|---|---|
| ESLint | 8.57.1 | `.eslintrc.json` | `eslint:recommended`; ES5 для `js/**`, Node — для `tests/**` и `tools/**`; `--max-warnings 0` |
| JSHint | 2.13.6 | `.jshintrc`, `.jshintignore` | ES5, `undef`, общие глобалы модулей `Orbit*` |
| Ruff | 0.17.6 | `ruff.toml` | Python 3.13, набор E/F/W/I, строки до 120 |
| Pylint | 4.1.5 | `pylintrc` | только ошибки (E): синтаксис, импорты, имена |

`tools/lint.py` возвращает 0, только если чисты все четыре линтера. JS-пакет
ставится в `.lint/` (в git не попадает); CI ставит те же версии во временный
каталог. `js/vendor/**`, `dist/**`, `_shots/**`, `assets/**` и
`review-reports-*` исключены из линта.

Версия берётся из `appinfo.json`: подняли её и запушили в `main` — появился новый релиз. Релиз с уже существующей версией повторно не создаётся; ручной запуск с `force_release` перезаливает файл в существующий релиз (`gh release upload --clobber`). `dist/` в git не хранится — релизный `.ipk` собирается CI из источника.

## 9. Ограничения платформы и кода

* Только ES5: `var`, обычные `function`. Статический скан всех `js/*.js` не находит
  ни `let/const`, ни стрелок, ни шаблонных строк, ни `Promise`/`fetch`, ни `class`.
  Единственное исключение — вендорный `js/vendor/hls.min.js`: это готовый
  ES5-UMD-сборник hls.js 0.14.17, он не наш код и подключается только для
  каналов с `engine: 'mse'`.
* HLS играет нативный `<video>` webOS 3.0. Для CDN, который нативный fetch не
  тянет (НТВ), есть один MSE-путь: `js/mseplayer.js` + hls.js. Других
  библиотек и движков нет; hls.min.js грузится лениво и только при первом
  MSE-канале.
* Сеть запрашивается только через `XMLHttpRequest`: `js/app.js`
  (`loadPlaylistFromUrl`), `js/epglive.js` (XMLTV) и `js/xtream.js`
  (`player_api.php`). `js/playlist.js` — чистый парсер, XHR в нём нет.
* В обычном браузере приложение тоже открывается (`index.html` двойным кликом), Wi-Fi
  индикатор работает от `navigator.onLine`. Кнопка сети — это `span` с `role="img"`
  (индикатор, не кнопка): она не входит в зону фокуса, и OK по ней ничего не делает;
  системные настройки сети приложение не открывает.
* `disableBackHistoryAPI: true` — кнопка BACK приходит в приложение, поэтому выход
  реализован явно: `window.close()`, затем `webOS.platformBack()`, иначе тост
  «Выход: закройте приложение кнопкой Home». `applicationManager/close` не
  используется — он не документирован в публичном API.
* Иконки — Lucide (ISC; для иконок, производных от Feather, — MIT), пути
  скачаны, не нарисованы; тексты обеих лицензий — в `assets/icons/LICENSE`.
  `wifi4` — равномерно отмасштабированный x1.12 реальный трёхдуговой веер Lucide
  (в `js/app.js` дуги собираются своей лестницей 0–4, чтобы уровень не «прыгал»
  между иконками).
* Маскот собран как **векторная реконструкция**: в `Rough design template/Untitled.pdf` он лежит
  растром (JPEG + маска), поэтому с него снят контур по пикселям и собран в SVG
  (`assets/mascot.svg`): совпадение с источником IoU ≈ 0.93, единый штрих, 2 глаза-диска,
  две ножки, поднятая рука с антенной и 5 штрихов-сигнала — ровно как в макете
  (в брифе упоминались 3–4, но в самом макете их пять).
  Если хотите другую иконку — `python tools/make_appicons.py` перерисует PNG из `mascot.svg`.

## 10. Известные ограничения заготовки

1. Нет VOD/сериалов и DVR: Xtream-клиент умеет только live + short EPG + архив;
   записи передач не делаются, напоминания показывают тост.
2. Нет ввода URL плейлиста с пульта (экранной клавиатуры для URL): список
   подключается кодом или конфигом, как описано в 5.2. В поиске системная
   клавиатура webOS уже используется.
3. Карусель не имеет «страничного» прыжка — только по одной карточке (для текущих
   18 каналов этого достаточно; при больших списках добавьте шаг в `nav()`).
4. EPG ограничен окном `−6 ч … +24 ч` и 24 передачами на канал: это осознанный
   компромисс по памяти Chromium 38. Глобального лимита нет, поэтому программа
   есть у всех каналов плейлиста, а не только у первых в XMLTV. В кеш пишется
   не больше 20 000 передач; полная неделя в `localStorage` не влезет.
   Сдвиг часового пояса панели Xtream берётся из `server_info` (`time_now` минус
   `timestamp`) и передаётся в timeshift-URL архива.
5. `.xml.gz` напрямую не читается (XHR не распаковывает тело файла) — нужен
   `.xml` или компаньон-прокси из 5.8. Компаньон не поддерживает digest-auth.
6. `channels.js` — обычный массив, а не `channels.json`; при желании вынести в JSON
   достаточно заменить `initChannels()` на XHR + `OrbitPlaylist.parseM3U`-подобный разбор.
7. Переключение качества перезагружает поток и пытается вернуть позицию (`currentTime`),
   но live-поток seek обычно игнорирует — это нормально для прямого эфира.
8. Гид виртуализирован: в DOM живут только видимые ряды плюс два запаса,
   программы индексируются по каналу один раз. Ориентир с desktop-jsdom
   (замер при разработке): 3000 каналов × 90 000 передач — построение модели
   68 мс, показ 83 мс, 13 рядов / 156 ячеек в DOM вместо 36 000. Карусель по-прежнему создаёт
   карточку на каждый канал (это дёшево), но логотипы грузятся только в окне
   вокруг фокуса, а не все 3000 сразу. Для очень больших провайдеров всё равно
   лучше ограничить live-список.
