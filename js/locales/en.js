/*
 * js/locales/en.js — English UI.
 *
 * Key inventory and call sites: docs/design/I18N.md. The panel hint gap
 * is three U+00A0 (same as the Russian source markup).
 */
(function (root) {
  'use strict';

  var locale = {
    meta: {
      code: 'en',
      name: 'English',
      nativeName: 'English',
      htmlLang: 'en',
      dir: 'ltr'
    },
    strings: {
      /* shared labels */
      'common.network': 'Network',
      'common.sound': 'Sound',
      'common.close': 'Close',
      'common.on': 'On',
      'common.off': 'Off',

      /* navigation */
      'nav.channels': 'Channels',
      'nav.playlist': 'Playlist',
      'nav.search': 'Search',
      'nav.guide': 'TV guide',
      'nav.favorites': 'Favorites only',
      'nav.settings': 'Settings',

      /* channel panel */
      'panel.title': 'CHANNELS',
      'panel.emptyTitle': 'NO CHANNELS',
      'panel.emptySub': 'playlist not loaded or empty',
      'panel.emptyFavorites': 'favorites are empty — press the green button on a channel',
      'panel.hint': 'OK — watch   INFO — guide',

      /* player */
      'media.play': 'Play',
      'media.pause': 'Pause',
      'sound.enable': 'Unmute',
      'sound.disable': 'Mute',
      'sound.on': 'Sound on',
      'sound.off': 'Sound off',
      'status.onAir': 'on air now',
      'status.archive': 'archive',
      'status.restoring': 'Restoring the stream…',
      'status.tryingBackup': 'Trying the backup stream',
      'status.tryingMp4': 'HLS is unavailable — trying mp4',

      /* quality */
      'quality.auto': 'AUTO',
      'quality.setByProvider': 'Quality is set by the provider',
      'quality.archiveByProvider': 'Archive quality is set by the provider',
      'quality.singleStream': 'This channel has one stream — {quality}',
      'quality.unavailable': 'Quality {quality} is not available',

      /* network */
      'network.off': 'Network is off',
      'network.noInternet': 'No internet connection',
      'network.connected': 'Connected · signal {level}/4',

      /* settings */
      'settings.animations': 'Animations',
      'settings.quality': 'Quality',
      'settings.oled': 'OLED care',
      'settings.language': 'Language',
      'settings.languageChanged': 'Language: {language}',

      /* search */
      'search.title': 'SEARCH',
      'search.placeholder': 'Channel or programme',
      'search.inputLabel': 'Search for a channel or programme',
      'search.prompt': 'ENTER A NAME',
      'search.empty': 'NOTHING FOUND',

      /* TV guide */
      'guide.title': 'TV GUIDE',
      'guide.emptyTitle': 'NO PROGRAMMES',
      'guide.emptySub': 'Guide data is not loaded',
      'channel.fallbackName': 'Channel {n}',

      /* error card */
      'error.title': 'SIGNAL LOST',
      'error.defaultReason': 'stream unavailable',
      'error.retry': 'RETRY',
      'error.noChannel': 'no channel selected',
      'error.noStream': 'no stream set for this channel',
      'error.streamNotResponding': 'stream is not responding',
      'error.archiveUnavailable': 'archive unavailable',
      'error.mseEngine': 'MSE engine is unavailable',
      'error.mseUnavailable': 'MSE is not available on this TV',
      'error.moduleMissing': '{module} is not loaded',
      'error.techNoVideo': 'no video element',
      'error.techNoCode': 'no error code set',
      'error.techNoUrl': 'no URL set',

      /* toasts */
      'toast.playlistAdded': {
        one: 'Playlist: +{n} channel',
        other: 'Playlist: +{n} channels'
      },
      'toast.xtreamAdded': {
        one: 'Xtream: +{n} channel',
        other: 'Xtream: +{n} channels'
      },
      'toast.playlistError': 'Playlist: {error}',
      'toast.xtreamError': 'Xtream: could not load channels',
      'toast.favoriteAdded': '★ {name}',
      'toast.favoriteRemoved': 'Removed: {name}',
      'toast.favoritesOnly': 'Favorites only ({n})',
      'toast.allChannels': 'All channels',
      'toast.epgLoading': 'Loading EPG…',
      'toast.epgMissing': 'No EPG: set ORBIT_EPG_URL',
      'toast.startsAt': 'Starts at {time}',
      'toast.archiveUnavailable': 'Archive is not available for this programme',
      'toast.noProgramme': 'No programme here',
      'toast.programmePassed': 'This programme has already aired',
      'toast.reminderSet': 'Reminder set: {name}',
      'toast.reminderSoon': 'Starting soon: {title} · {channel}',
      'toast.remindersSummary': 'Reminders: {n} · {title}',
      'toast.remindersMore': 'and {n} more',
      'toast.exitHint': 'To exit, press Home on the remote',

      /* playlist loader */
      'playlist.timeout': 'playlist timed out',
      'playlist.network': 'network unavailable',
      'playlist.sendFailed': 'request not sent',

      /* settings: editor labels */
      'settings.accent': 'Focus colour',
      'settings.accentChannel': 'Channel colour',
      'settings.accentFolder': 'Folder colour',
      'settings.blackout': 'Logo masks',
      'settings.blackoutEdit': 'Edit masks',
      'settings.customAdd': 'Custom channel',
      'settings.branding': 'Name & icon',

      /* shared editor actions */
      'common.enter': 'Enter',
      'common.exit': 'Exit',

      /* accent editor */
      'theme.title': 'FOCUS COLOUR',
      'theme.hint': 'Arrows — hue and saturation · CH+ / CH− — brightness · OK — pick · BACK — cancel',
      'theme.noteGlobal': 'global accent · BACK — cancel',
      'theme.noteChannel': 'channel accent “{name}” · BACK — cancel',
      'theme.noteFolder': 'folder accent “{folder}” · BACK — cancel',
      'theme.contrast': 'Colour fails the contrast check',

      /* custom channel */
      'custom.title': 'CUSTOM CHANNEL',
      'custom.note': 'name and stream URL · BACK — cancel',
      'custom.name': 'Channel name',
      'custom.namePlaceholder': 'For example, Channel One HD',
      'custom.url': 'Stream URL (HTTP or HLS)',
      'custom.urlPlaceholder': 'https://example.com/stream.m3u8',
      'custom.category': 'Category (optional)',
      'custom.categoryPlaceholder': 'news, sport, movies…',
      'custom.save': 'Save',
      'custom.cancel': 'Cancel',
      'custom.listTitle': 'CUSTOM CHANNELS',
      'custom.listEmpty': 'no custom channels yet',
      'custom.delete': 'Delete',
      'custom.added': 'Channel added',
      'custom.saved': 'Channel updated',
      'custom.deleted': 'Channel deleted',
      'custom.error.nameRequired': 'Enter a channel name',
      'custom.error.nameInvalid': 'The name contains invalid characters',
      'custom.error.nameTooLong': 'The name is too long',
      'custom.error.urlRequired': 'Enter a stream URL',
      'custom.error.urlInvalid': 'The URL must start with http:// or https://',
      'custom.error.urlTooLong': 'The URL is too long',
      'custom.error.categoryInvalid': 'The category contains invalid characters',
      'custom.error.categoryTooLong': 'The category is too long',
      'custom.error.iconInvalid': 'The icon is invalid',
      'custom.error.iconTooLong': 'The icon is too long',
      'custom.error.limit': 'Custom channel limit reached',
      'custom.error.patch': 'Nothing to save',
      'custom.error.notFound': 'Channel not found',
      'custom.error.generic': 'Could not save the channel',

      /* channel name and icon */
      'brand.title': 'NAME & ICON',
      'brand.note': 'empty name restores the original · BACK — cancel',
      'brand.name': 'Channel name',
      'brand.namePlaceholder': 'Custom name',
      'brand.pack': 'Bundled icons',
      'brand.emoji': 'Emoji',
      'brand.reset': 'Reset',
      'brand.save': 'Save',
      'brand.cancel': 'Cancel',
      'brand.saved': 'Name and icon saved',
      'brand.iconAria': 'Choose icon {label}',

      /* remaining hints */
      'toast.timewarpUnavailable': 'Seeking is not available',
      'toast.liveUnavailable': 'Live TV is not available',
      'toast.live': 'Live TV',
      'toast.selectChannelFirst': 'Select a channel first',
      'toast.noChannelFolder': 'This channel has no folder',

      /* live timewarp */
      'tw.back10': 'Back 10 seconds',
      'tw.forward10': 'Forward 10 seconds',
      'tw.buffer': 'Live buffer',
      'tw.live': 'Go live',
      'tw.liveLabel': 'LIVE'
    }
  };

  root.ORBIT_LOCALE_EN = locale;
  if (root.OrbitI18n && typeof root.OrbitI18n.register === 'function') {
    root.OrbitI18n.register('en', locale);
  }
}(typeof window !== 'undefined' ? window : this));
