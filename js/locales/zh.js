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

      /* 设置：编辑器标签 */
      'settings.accent': '焦点颜色',
      'settings.accentChannel': '频道颜色',
      'settings.accentFolder': '分组颜色',
      'settings.blackout': '台标遮罩',
      'settings.blackoutEdit': '编辑遮罩',
      'settings.customAdd': '自定义频道',
      'settings.branding': '名称与图标',

      /* 通用操作 */
      'common.enter': '进入',
      'common.exit': '退出',

      /* 强调色编辑器 */
      'theme.title': '焦点颜色',
      'theme.hint': '方向键 — 色相与饱和度 · CH+ / CH− — 亮度 · OK — 采用 · BACK — 取消',
      'theme.noteGlobal': '全局强调色 · BACK — 取消',
      'theme.noteChannel': '频道「{name}」强调色 · BACK — 取消',
      'theme.noteFolder': '分组「{folder}」强调色 · BACK — 取消',
      'theme.contrast': '颜色未通过对比度检查',

      /* 自定义频道 */
      'custom.title': '自定义频道',
      'custom.note': '名称与流地址 · BACK — 取消',
      'custom.name': '频道名称',
      'custom.namePlaceholder': '例如：CCTV-1 HD',
      'custom.url': '流地址（HTTP 或 HLS）',
      'custom.urlPlaceholder': 'https://example.com/stream.m3u8',
      'custom.category': '分类（可选）',
      'custom.categoryPlaceholder': 'news, sport, movies…',
      'custom.save': '保存',
      'custom.cancel': '取消',
      'custom.listTitle': '我的频道',
      'custom.listEmpty': '还没有自定义频道',
      'custom.delete': '删除',
      'custom.added': '频道已添加',
      'custom.saved': '频道已更新',
      'custom.deleted': '频道已删除',
      'custom.error.nameRequired': '请填写频道名称',
      'custom.error.nameInvalid': '名称含有不允许的字符',
      'custom.error.nameTooLong': '名称过长',
      'custom.error.urlRequired': '请填写流地址',
      'custom.error.urlInvalid': '需要 http:// 或 https:// 地址',
      'custom.error.urlTooLong': '地址过长',
      'custom.error.categoryInvalid': '分类含有不允许的字符',
      'custom.error.categoryTooLong': '分类过长',
      'custom.error.iconInvalid': '图标无效',
      'custom.error.iconTooLong': '图标过长',
      'custom.error.limit': '已达到自定义频道上限',
      'custom.error.patch': '没有可保存的内容',
      'custom.error.notFound': '未找到频道',
      'custom.error.generic': '无法保存频道',

      /* 频道名称与图标 */
      'brand.title': '名称与图标',
      'brand.note': '清空名称可恢复原名 · BACK — 取消',
      'brand.name': '频道名称',
      'brand.namePlaceholder': '自定义名称',
      'brand.pack': '内置图标',
      'brand.emoji': '表情符号',
      'brand.reset': '重置',
      'brand.save': '保存',
      'brand.cancel': '取消',
      'brand.saved': '名称与图标已保存',
      'brand.iconAria': '选择图标 {label}',

      /* 其余提示 */
      'toast.timewarpUnavailable': '无法时移',
      'toast.liveUnavailable': '无法观看直播',
      'toast.live': '直播',
      'toast.bufferStart': '缓冲区起点',
      'toast.selectChannelFirst': '请先选择频道',
      'toast.noChannelFolder': '该频道没有分组',

      /* 直播时移 */
      'tw.back10': '后退 10 秒',
      'tw.forward10': '前进 10 秒',
      'tw.buffer': '直播缓冲',
      'tw.live': '回到直播',
      'tw.liveLabel': '直播',

      /* 文件夹与分类 */
      'folders.all': '所有频道',
      'folders.favorites': '收藏',
      'folders.recent': '最近',
      'folders.cat.news': '新闻',
      'folders.cat.sport': '体育',
      'folders.cat.movies': '电影',
      'folders.cat.series': '剧集',
      'folders.cat.music': '音乐',
      'folders.cat.kids': '儿童',
      'folders.cat.docs': '纪实',
      'folders.cat.regional': '地方',
      'folders.cat.other': '其他',

      /* 主屏幕 */
      'landing.title': '主页',
      'landing.aria': '主页',
      'landing.quick.search': '搜索',
      'landing.quick.guide': '指南',
      'landing.quick.settings': '设置',
      'landing.hero.emptyTitle': '没有最近观看的频道',
      'landing.hero.emptySub': '从列表中选择频道，它就会显示在这里。',
      'landing.onAir': '直播中',
      'landing.liveNow': '直播',
      'landing.liveChannel': '直播频道',
      'landing.watch': '观看',
      'landing.channelFallback': '频道 {num}',
      'landing.stat.channels': { other: '个频道' },
      'landing.stat.folders': { other: '个分组' },
      'landing.stat.favorites': '个收藏',
      'landing.row.favorites': '收藏',
      'landing.row.folders': '分组',
      'landing.row.channels': '正在播出',
      'landing.empty.favorites.title': '暂无收藏',
      'landing.empty.favorites.sub': '在频道上按绿色按钮即可添加。',
      'landing.empty.folders.title': '暂无分组',
      'landing.empty.folders.sub': '加载播放列表后会显示频道分组。',
      'landing.empty.channels.title': '暂无频道',
      'landing.empty.channels.sub': '请在设置中加载播放列表。',
      'landing.empty.generic.title': '空',
      'landing.hint.arrows': '方向键 — 选择',
      'landing.hint.ok': 'OK — 打开',
      'landing.hint.back': 'BACK — 退出',
      'landing.date': '{month}{day}日 {weekday}',
      'landing.weekday0': '星期日',
      'landing.weekday1': '星期一',
      'landing.weekday2': '星期二',
      'landing.weekday3': '星期三',
      'landing.weekday4': '星期四',
      'landing.weekday5': '星期五',
      'landing.weekday6': '星期六',
      'landing.month0': '1月',
      'landing.month1': '2月',
      'landing.month2': '3月',
      'landing.month3': '4月',
      'landing.month4': '5月',
      'landing.month5': '6月',
      'landing.month6': '7月',
      'landing.month7': '8月',
      'landing.month8': '9月',
      'landing.month9': '10月',
      'landing.month10': '11月',
      'landing.month11': '12月'
    }
  };

  root.ORBIT_LOCALE_ZH = locale;
  if (root.OrbitI18n && typeof root.OrbitI18n.register === 'function') {
    root.OrbitI18n.register('zh', locale);
  }
}(typeof window !== 'undefined' ? window : this));
