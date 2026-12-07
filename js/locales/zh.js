/*
 * js/locales/zh.js — 简体中文界面.
 *
 * Key inventory and call sites: docs/design/I18N.md. 简体字；CJK 字形由系统
 * 字体提供，见文档「字体」一节。面板提示的间隔是三个 U+00A0。
 */
(function (root) {
  'use strict';

  var locale = {
    meta: {
      code: 'zh',
      name: 'Chinese',
      nativeName: '中文',
      htmlLang: 'zh-CN',
      dir: 'ltr'
    },
    strings: {
      /* 通用 */
      'common.network': '网络',
      'common.sound': '声音',
      'common.close': '关闭',
      'common.on': '开',
      'common.off': '关',

      /* 导航 */
      'nav.channels': '频道',
      'nav.playlist': '播放列表',
      'nav.search': '搜索',
      'nav.guide': '节目单',
      'nav.favorites': '仅收藏',
      'nav.settings': '设置',

      /* 频道面板 */
      'panel.title': '频道',
      'panel.emptyTitle': '暂无频道',
      'panel.emptySub': '播放列表未加载或为空',
      'panel.emptyFavorites': '收藏为空 — 在频道上按绿色键',
      'panel.hint': 'OK 观看   INFO 节目单',

      /* 播放器 */
      'media.play': '播放',
      'media.pause': '暂停',
      'sound.enable': '开启声音',
      'sound.disable': '关闭声音',
      'sound.on': '声音已开启',
      'sound.off': '声音已关闭',
      'status.onAir': '正在播出',
      'status.archive': '回看',
      'status.restoring': '正在恢复码流…',
      'status.tryingBackup': '正在尝试备用码流',
      'status.tryingMp4': 'HLS 不可用 — 正在尝试 mp4',

      /* 画质 */
      'quality.auto': '自动',
      'quality.setByProvider': '画质由服务商决定',
      'quality.archiveByProvider': '回看画质由服务商决定',
      'quality.singleStream': '该频道只有一个码流 — {quality}',
      'quality.unavailable': '{quality} 画质不可用',

      /* 网络 */
      'network.off': '网络已关闭',
      'network.noInternet': '未连接互联网',
      'network.connected': '已连接 · 信号 {level}/4',

      /* 设置 */
      'settings.animations': '动画',
      'settings.quality': '画质',
      'settings.oled': 'OLED 保护',
      'settings.language': '语言',
      'settings.languageChanged': '语言：{language}',

      /* 搜索 */
      'search.title': '搜索',
      'search.placeholder': '频道或节目',
      'search.inputLabel': '搜索频道或节目',
      'search.prompt': '请输入名称',
      'search.empty': '未找到',

      /* 节目单 */
      'guide.title': '节目单',
      'guide.emptyTitle': '暂无节目',
      'guide.emptySub': '节目单数据未加载',
      'channel.fallbackName': '频道 {n}',

      /* 错误卡片 */
      'error.title': '信号丢失',
      'error.defaultReason': '码流不可用',
      'error.retry': '重试',
      'error.noChannel': '列表中没有频道',
      'error.noStream': '该频道未设置码流',
      'error.streamNotResponding': '码流无响应',
      'error.archiveUnavailable': '回看不可用',
      'error.mseEngine': 'MSE 引擎不可用',
      'error.mseUnavailable': '此电视不支持 MSE',
      'error.moduleMissing': '{module} 未加载',
      'error.techNoVideo': '缺少 video 元素',
      'error.techNoCode': '未设置错误代码',
      'error.techNoUrl': '未设置 URL',

      /* 提示条 */
      'toast.playlistAdded': '播放列表：+{n} 个频道',
      'toast.xtreamAdded': 'Xtream：+{n} 个频道',
      'toast.playlistError': '播放列表：{error}',
      'toast.xtreamError': 'Xtream：无法加载频道',
      'toast.favoriteAdded': '★ {name}',
      'toast.favoriteRemoved': '已移除：{name}',
      'toast.favoritesOnly': '仅收藏（{n}）',
      'toast.allChannels': '所有频道',
      'toast.epgLoading': '正在加载节目单…',
      'toast.epgMissing': '无节目单数据：请设置 ORBIT_EPG_URL',
      'toast.startsAt': '{time} 开始',
      'toast.archiveUnavailable': '该节目暂无回看',
      'toast.noProgramme': '此处没有节目',
      'toast.programmePassed': '该节目已结束',
      'toast.reminderSet': '已设置提醒：{name}',
      'toast.reminderSoon': '即将开始：{title} · {channel}',
      'toast.remindersSummary': '提醒：{n} · {title}',
      'toast.remindersMore': '另有 {n} 个',
      'toast.exitHint': '退出：按 Home 键关闭应用',

      /* 播放列表加载 */
      'playlist.timeout': '播放列表超时',
      'playlist.network': '网络不可用',
      'playlist.sendFailed': '请求未发送',

      /* 直播时移 */
      'tw.back10': '后退 10 秒',
      'tw.forward10': '前进 10 秒',
      'tw.buffer': '直播缓冲',
      'tw.live': '回到直播',
      'tw.liveLabel': '直播'
    }
  };

  root.ORBIT_LOCALE_ZH = locale;
  if (root.OrbitI18n && typeof root.OrbitI18n.register === 'function') {
    root.OrbitI18n.register('zh', locale);
  }
}(typeof window !== 'undefined' ? window : this));
