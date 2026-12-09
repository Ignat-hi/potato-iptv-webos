/*
 * js/locales/ru.js — русский интерфейс (язык по умолчанию).
 *
 * Ключи и их назначение: docs/design/I18N.md. Значения с {фигурными}
 * скобками подставляются через OrbitI18n.t(key, params); плюральные
 * ключи — объект {one, few, many}. Разрыв в panel.hint — три U+00A0.
 */
(function (root) {
  'use strict';

  var locale = {
    meta: {
      code: 'ru',
      name: 'Russian',
      nativeName: 'Русский',
      htmlLang: 'ru',
      dir: 'ltr'
    },
    strings: {
      /* общие подписи */
      'common.network': 'Сеть',
      'common.sound': 'Звук',
      'common.close': 'Закрыть',
      'common.on': 'Вкл',
      'common.off': 'Выкл',

      /* навигация */
      'nav.channels': 'Каналы',
      'nav.playlist': 'Плейлист',
      'nav.search': 'Поиск',
      'nav.guide': 'Телепрограмма',
      'nav.favorites': 'Только избранное',
      'nav.settings': 'Настройки',

      /* панель каналов */
      'panel.title': 'КАНАЛЫ',
      'panel.emptyTitle': 'НЕТ КАНАЛОВ',
      'panel.emptySub': 'плейлист не загружен или пуст',
      'panel.emptyFavorites': 'в избранном пусто — нажмите зелёную кнопку на канале',
      'panel.hint': 'OK — смотреть   INFO — программа',

      /* плеер */
      'media.play': 'Плей',
      'media.pause': 'Пауза',
      'sound.enable': 'Включить звук',
      'sound.disable': 'Выключить звук',
      'sound.on': 'Звук включён',
      'sound.off': 'Звук выключен',
      'status.onAir': 'сейчас в эфире',
      'status.archive': 'архив',
      'status.restoring': 'Восстанавливаем поток…',
      'status.tryingBackup': 'Пробуем резервный поток',
      'status.tryingMp4': 'HLS недоступен — пробуем mp4',

      /* качество */
      'quality.auto': 'AUTO',
      'quality.setByProvider': 'Качество задаёт провайдер',
      'quality.archiveByProvider': 'Качество архива задаёт провайдер',
      'quality.singleStream': 'У канала один поток — {quality}',
      'quality.unavailable': 'Качество {quality} недоступно',

      /* сеть */
      'network.off': 'Сеть выключена',
      'network.noInternet': 'Нет подключения к интернету',
      'network.connected': 'Подключено · уровень {level}/4',

      /* настройки */
      'settings.animations': 'Анимации',
      'settings.quality': 'Качество',
      'settings.oled': 'Защита OLED',
      'settings.language': 'Язык',
      'settings.languageChanged': 'Язык: {language}',

      /* поиск */
      'search.title': 'ПОИСК',
      'search.placeholder': 'Канал или передача',
      'search.inputLabel': 'Поиск канала или передачи',
      'search.prompt': 'ВВЕДИТЕ НАЗВАНИЕ',
      'search.empty': 'НИЧЕГО НЕ НАЙДЕНО',

      /* телепрограмма */
      'guide.title': 'ТЕЛЕПРОГРАММА',
      'guide.emptyTitle': 'НЕТ ПРОГРАММ',
      'guide.emptySub': 'Данные телепрограммы не загружены',
      'channel.fallbackName': 'Канал {n}',

      /* карточка ошибки */
      'error.title': 'СИГНАЛ ПОТЕРЯН',
      'error.defaultReason': 'поток недоступен',
      'error.retry': 'ПОВТОРИТЬ',
      'error.noChannel': 'нет канала в списке',
      'error.noStream': 'у канала не задан поток',
      'error.streamNotResponding': 'поток не отвечает',
      'error.archiveUnavailable': 'архив недоступен',
      'error.mseEngine': 'MSE-движок недоступен',
      'error.mseUnavailable': 'MSE недоступен на этом ТВ',
      'error.moduleMissing': '{module} не загружен',
      'error.techNoVideo': 'элемента video нет',
      'error.techNoCode': 'код ошибки не выставлен',
      'error.techNoUrl': 'URL не задан',

      /* тосты */
      'toast.playlistAdded': {
        one: 'Плейлист: +{n} канал',
        few: 'Плейлист: +{n} канала',
        many: 'Плейлист: +{n} каналов'
      },
      'toast.xtreamAdded': {
        one: 'Xtream: +{n} канал',
        few: 'Xtream: +{n} канала',
        many: 'Xtream: +{n} каналов'
      },
      'toast.playlistError': 'Плейлист: {error}',
      'toast.xtreamError': 'Xtream: не удалось загрузить каналы',
      'toast.favoriteAdded': '★ {name}',
      'toast.favoriteRemoved': 'Убрано: {name}',
      'toast.favoritesOnly': 'Только избранное ({n})',
      'toast.allChannels': 'Все каналы',
      'toast.epgLoading': 'EPG загружается…',
      'toast.epgMissing': 'Нет EPG: задайте ORBIT_EPG_URL',
      'toast.startsAt': 'Начнётся в {time}',
      'toast.archiveUnavailable': 'Архив для этой передачи недоступен',
      'toast.noProgramme': 'Под курсором нет передачи',
      'toast.programmePassed': 'Передача уже прошла',
      'toast.reminderSet': 'Напоминание: {name}',
      'toast.reminderSoon': 'Скоро: {title} · {channel}',
      'toast.remindersSummary': 'Напоминания: {n} · {title}',
      'toast.remindersMore': 'и ещё {n}',
      'toast.exitHint': 'Выход: закройте приложение кнопкой Home',

      /* загрузчик плейлиста */
      'playlist.timeout': 'таймаут плейлиста',
      'playlist.network': 'сеть недоступна',
      'playlist.sendFailed': 'запрос не отправлен',

      /* настройки: подписи редакторов */
      'settings.accent': 'Цвет фокуса',
      'settings.accentChannel': 'Цвет канала',
      'settings.accentFolder': 'Цвет папки',
      'settings.blackout': 'Чёрные метки',
      'settings.blackoutEdit': 'Правка меток',
      'settings.customAdd': 'Свой канал',
      'settings.branding': 'Имя и иконка',

      /* общие действия редакторов */
      'common.enter': 'Войти',
      'common.exit': 'Выход',

      /* редактор акцента */
      'theme.title': 'ЦВЕТ ФОКУСА',
      'theme.hint': 'Стрелки — тон и насыщенность · CH+ / CH− — яркость · OK — взять · BACK — отмена',
      'theme.noteGlobal': 'глобальный акцент · BACK — отмена',
      'theme.noteChannel': 'акцент канала «{name}» · BACK — отмена',
      'theme.noteFolder': 'акцент папки «{folder}» · BACK — отмена',
      'theme.contrast': 'Цвет не проходит по контрасту',

      /* свой канал */
      'custom.title': 'СВОЙ КАНАЛ',
      'custom.note': 'имя и адрес потока · BACK — отмена',
      'custom.name': 'Имя канала',
      'custom.namePlaceholder': 'Например, Первый HD',
      'custom.url': 'Адрес потока (HTTP или HLS)',
      'custom.urlPlaceholder': 'https://example.com/stream.m3u8',
      'custom.category': 'Категория (необязательно)',
      'custom.categoryPlaceholder': 'news, sport, movies…',
      'custom.save': 'Сохранить',
      'custom.cancel': 'Отмена',
      'custom.listTitle': 'СВОИ КАНАЛЫ',
      'custom.listEmpty': 'своих каналов пока нет',
      'custom.delete': 'Удалить',
      'custom.added': 'Канал добавлен',
      'custom.saved': 'Канал обновлён',
      'custom.deleted': 'Канал удалён',
      'custom.error.nameRequired': 'Укажите имя канала',
      'custom.error.nameInvalid': 'Имя содержит недопустимые символы',
      'custom.error.nameTooLong': 'Имя слишком длинное',
      'custom.error.urlRequired': 'Укажите адрес потока',
      'custom.error.urlInvalid': 'Нужен адрес http:// или https://',
      'custom.error.urlTooLong': 'Адрес слишком длинный',
      'custom.error.categoryInvalid': 'Категория содержит недопустимые символы',
      'custom.error.categoryTooLong': 'Категория слишком длинная',
      'custom.error.iconInvalid': 'Иконка недопустима',
      'custom.error.iconTooLong': 'Иконка слишком длинная',
      'custom.error.limit': 'Достигнут лимит своих каналов',
      'custom.error.patch': 'Нечего сохранять',
      'custom.error.notFound': 'Канал не найден',
      'custom.error.generic': 'Не удалось сохранить канал',

      /* имя и иконка канала */
      'brand.title': 'ИМЯ И ИКОНКА',
      'brand.note': 'пустое имя — вернуть исходное · BACK — отмена',
      'brand.name': 'Имя канала',
      'brand.namePlaceholder': 'Своё название',
      'brand.pack': 'Готовые иконки',
      'brand.emoji': 'Эмодзи',
      'brand.reset': 'Сброс',
      'brand.save': 'Сохранить',
      'brand.cancel': 'Отмена',
      'brand.saved': 'Имя и иконка сохранены',
      'brand.iconAria': 'Выбрать иконку {label}',

      /* оставшиеся подсказки */
      'toast.timewarpUnavailable': 'Перемотка недоступна',
      'toast.liveUnavailable': 'Прямой эфир недоступен',
      'toast.live': 'Прямой эфир',
      'toast.bufferStart': 'Начало буфера',
      'toast.selectChannelFirst': 'Сначала выберите канал',
      'toast.noChannelFolder': 'У канала нет папки',

      /* timewarp живого эфира */
      'tw.back10': 'Назад на 10 секунд',
      'tw.forward10': 'Вперёд на 10 секунд',
      'tw.buffer': 'Буфер эфира',
      'tw.live': 'К прямому эфиру',
      'tw.liveLabel': 'LIVE',

      /* папки и категории */
      'folders.all': 'Все каналы',
      'folders.favorites': 'Избранное',
      'folders.recent': 'Недавние',
      'folders.cat.news': 'Новости',
      'folders.cat.sport': 'Спорт',
      'folders.cat.movies': 'Кино',
      'folders.cat.series': 'Сериалы',
      'folders.cat.music': 'Музыка',
      'folders.cat.kids': 'Детям',
      'folders.cat.docs': 'Документальные',
      'folders.cat.regional': 'Региональные',
      'folders.cat.other': 'Другое',

      /* главный экран */
      'landing.title': 'ГЛАВНАЯ',
      'landing.aria': 'Главная',
      'landing.quick.search': 'Поиск',
      'landing.quick.guide': 'Гид',
      'landing.quick.settings': 'Настройки',
      'landing.hero.emptyTitle': 'Нет последнего канала',
      'landing.hero.emptySub': 'Выберите канал в списке — он появится здесь.',
      'landing.onAir': 'В эфире',
      'landing.liveNow': 'Прямой эфир',
      'landing.liveChannel': 'Живой канал',
      'landing.watch': 'Смотреть',
      'landing.channelFallback': 'Канал {num}',
      'landing.stat.channels': { one: 'канал', few: 'канала', many: 'каналов' },
      'landing.stat.folders': { one: 'папка', few: 'папки', many: 'папок' },
      'landing.stat.favorites': 'в избранном',
      'landing.row.favorites': 'Избранное',
      'landing.row.folders': 'Папки',
      'landing.row.channels': 'Сейчас в эфире',
      'landing.empty.favorites.title': 'НЕТ ИЗБРАННЫХ',
      'landing.empty.favorites.sub': 'Зелёная кнопка на канале добавит его сюда.',
      'landing.empty.folders.title': 'НЕТ ПАПОК',
      'landing.empty.folders.sub': 'Группы каналов появятся, когда загрузится плейлист.',
      'landing.empty.channels.title': 'НЕТ КАНАЛОВ',
      'landing.empty.channels.sub': 'Загрузите плейлист в настройках.',
      'landing.empty.generic.title': 'ПУСТО',
      'landing.hint.arrows': 'Стрелки — выбор',
      'landing.hint.ok': 'OK — открыть',
      'landing.hint.back': 'BACK — выход',
      'landing.date': '{weekday}, {day} {month}',
      'landing.weekday0': 'воскресенье',
      'landing.weekday1': 'понедельник',
      'landing.weekday2': 'вторник',
      'landing.weekday3': 'среда',
      'landing.weekday4': 'четверг',
      'landing.weekday5': 'пятница',
      'landing.weekday6': 'суббота',
      'landing.month0': 'января',
      'landing.month1': 'февраля',
      'landing.month2': 'марта',
      'landing.month3': 'апреля',
      'landing.month4': 'мая',
      'landing.month5': 'июня',
      'landing.month6': 'июля',
      'landing.month7': 'августа',
      'landing.month8': 'сентября',
      'landing.month9': 'октября',
      'landing.month10': 'ноября',
      'landing.month11': 'декабря'
    }
  };

  root.ORBIT_LOCALE_RU = locale;
  if (root.OrbitI18n && typeof root.OrbitI18n.register === 'function') {
    root.OrbitI18n.register('ru', locale);
  }
}(typeof window !== 'undefined' ? window : this));
