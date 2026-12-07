/*
 * tests/epg.test.js — проверка js/epg.js без зависимостей.
 * Запуск:  node tests/epg.test.js ./js/epg.js
 * Саботаж: node tests/epg.test.js ./js/epg.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 *
 * Каждая проверка печатает PASS/FAIL, код выхода 1 при любом FAIL.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/epg.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_PATH = ARGS[argIndex];
    break;
  }
}
MODULE_PATH = path.resolve(MODULE_PATH);

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) {
      console.log('PASS ' + pad(checks) + ' ' + label);
    }
  } else {
    failed = failed + 1;
    failures.push(label + (detail ? ' -> ' + detail : ''));
    if (VERBOSE) {
      console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : ''));
    }
  }
  return ok;
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  return check(a === e, label, 'expected ' + e + ', got ' + a);
}

function truthy(label, value, detail) {
  return check(!!value, label, detail || ('got ' + JSON.stringify(value)));
}

function loadModule(source) {
  var sandbox = { window: {}, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitEpg;
}

/* ---------------------------------------------------------------------------
 * Фикстуры. Время в XMLTV — московское (+0300), проверяем перевод в UTC:
 *   P1 = 09:00–10:00 +0300 = 06:00–07:00Z
 *   P2 = 10:00–11:00 +0300 = 07:00–08:00Z
 *   P3 = 11:30–12:00 +0300 = 08:30–09:00Z (атрибуты stop/start в обратном порядке)
 * ------------------------------------------------------------------------ */
var P1_START = Date.UTC(2026, 10, 29, 6, 0, 0);
var P1_STOP = Date.UTC(2026, 10, 29, 7, 0, 0);
var P2_START = P1_STOP;
var P3_START = Date.UTC(2026, 10, 29, 8, 30, 0);
var P3_STOP = Date.UTC(2026, 10, 29, 9, 0, 0);

var XMLTV = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<tv date="20261129">',
  '  <channel id="ntv"><display-name>НТВ</display-name><display-name>NTV</display-name></channel>',
  '  <channel id="fx"><display-name lang="en">FX</display-name></channel>',
  '  <programme start="20261129090000 +0300" stop="20261129100000 +0300" channel="ntv">',
  '    <title lang="en">Morning News</title>',
  '    <title lang="ru">Утренние новости &amp; погода</title>',
  '    <desc>Новости дня</desc>',
  '    <category>Новости</category>',
  '  </programme>',
  '  <programme start="20261129100000 +0300" stop="20261129110000 +0300" channel="ntv">',
  '    <title>Дневник</title>',
  '    <desc>Описание</desc>',
  '  </programme>',
  '  <programme channel="fx" stop="20261129120000 +0300" start="20261129113000 +0300">',
  '    <title><![CDATA[Сериал &amp; кино]]></title>',
  '  </programme>',
  '</tv>'
].join('\n');

var ENTITY_XML = [
  '<tv><channel id="e"><display-name>E</display-name></channel>',
  '<programme start="20261129120000 +0000" stop="20261129130000 +0000" channel="e">',
  '<title>&#1053;&#x41F;&amp;&lt;&gt;&quot;&apos;&nbsp;</title>',
  '</programme></tv>'
].join('');

var ICON_XML = [
  '<tv><channel id="i"><display-name>I</display-name></channel>',
  '<programme start="20261129120000 +0000" stop="20261129130000 +0000" channel="i">',
  '<title>Icon</title><icon src="https://logos.example/i.png" />',
  '</programme></tv>'
].join('');

var SINGLE_QUOTE_XML = [
  "<tv><channel id='sq'><display-name lang='ru'>Канал</display-name></channel>",
  "<programme stop='20261129130000 +0000' channel='sq' start='20261129120000 +0000'>",
  "<title lang='ru'>Название</title></programme></tv>"
].join('');

var MALFORMED_XML = [
  '<tv>',
  '<programme start="bad" stop="20261129100000 +0000" channel="x"><title>Bad start</title></programme>',
  '<programme start="20261129090000 +0000" channel="x"><title>No stop</title></programme>',
  '<programme start="20261129090000 +0000" stop="20261129100000 +0000"><title>No channel</title></programme>',
  '<programme start="20261129090000 +0000" stop="20261129100000 +0000" channel="x"><title>Truncated'
].join('');

var WS_XML = [
  '<tv><programme start="20261129120000 +0000" stop="20261129130000 +0000" channel="w">',
  '<title>  Много\n   пробелов  </title></programme></tv>'
].join('');

var ENTITY_TITLE = 'НП&<>' + '"' + "'" + '&nbsp;';

function pad4(value) {
  var text = String(value);
  while (text.length < 4) { text = '0' + text; }
  return text;
}

function xmltvStamp(ms) {
  var date = new Date(ms);
  return pad4(date.getUTCFullYear()) + pad(date.getUTCMonth() + 1) + pad(date.getUTCDate()) +
    pad(date.getUTCHours()) + pad(date.getUTCMinutes()) + pad(date.getUTCSeconds()) + ' +0000';
}

/* 15-минутная сетка вокруг CAP_ANCHOR: 24 программы в 6-часовом look-back
   (i = -24..-1) и 48 впереди (i = 0..47); окно — ровно [-6ч, +24ч). */
var CAP_ANCHOR = Date.UTC(2026, 10, 29, 12, 0, 0);
var CAP_SLOT = 15 * 60 * 1000;
var CAP_XML = (function () {
  var lines = ['<tv><channel id="cap"><display-name>CAP</display-name></channel>'];
  var i;
  for (i = -24; i < 48; i++) {
    lines.push('<programme channel="cap" start="' + xmltvStamp(CAP_ANCHOR + i * CAP_SLOT) +
      '" stop="' + xmltvStamp(CAP_ANCHOR + (i + 1) * CAP_SLOT) + '">' +
      '<title>P' + i + '</title></programme>');
  }
  lines.push('</tv>');
  return lines.join('');
}());

/* Документ не по времени: «Later» идёт раньше «OnAir», который в эфире. */
var AIRING_XML = [
  '<tv><channel id="a"><display-name>A</display-name></channel>',
  '<programme channel="a" start="' + xmltvStamp(CAP_ANCHOR + 3600000) +
    '" stop="' + xmltvStamp(CAP_ANCHOR + 7200000) + '"><title>Later</title></programme>',
  '<programme channel="a" start="' + xmltvStamp(CAP_ANCHOR - 3600000) +
    '" stop="' + xmltvStamp(CAP_ANCHOR + 1800000) + '"><title>OnAir</title></programme>',
  '</tv>'
].join('');

var LANG_XML = [
  '<tv><programme channel="l" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title lang="en">English</title>',
  '<title lang="ru-RU">Русский</title>',
  '</programme></tv>'
].join('');

var XML_LANG_XML = [
  '<tv><programme channel="l" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title lang="en">English</title>',
  '<title xml:lang="ru">XML-язык</title>',
  '</programme></tv>'
].join('');

var SELF_CLOSING_XML = [
  '<tv><channel id="s"/>',
  '<programme channel="s" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title/><desc>D</desc><title>Real</title><icon src="https://self.example/i.png"/>',
  '</programme></tv>'
].join('');

var COMMENT_XML = [
  '<tv>',
  '<channel id="c"><display-name>C</display-name></channel>',
  '<!-- <programme channel="c" start="20261129100000 +0000" stop="20261129110000 +0000">',
  '<title>Commented</title></programme> -->',
  '<programme channel="c" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title>A</title></programme>',
  '</tv>'
].join('');

var COMMENT_CDATA_XML = [
  '<tv><programme channel="c" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title><![CDATA[a <!-- b --> c]]></title></programme></tv>'
].join('');

var MIXED_CDATA_XML = [
  '<tv><programme channel="c" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title>Foo <![CDATA[Bar <b>&amp;</b>]]> Baz</title></programme></tv>'
].join('');

var QUOTE_GT_XML = [
  '<tv><channel id="q"><display-name>Q</display-name></channel>',
  "<programme channel='a>b' start='20261129120000 +0000' stop='20261129130000 +0000'>",
  '<title lang="x>y">GT</title></programme></tv>'
].join('');

var RATING_ICON_XML = [
  '<tv><programme channel="i" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title>R</title>',
  '<rating system="MPAA"><value>PG</value><icon src="https://star.example/s.png"/></rating>',
  '</programme></tv>'
].join('');

var DIRECT_ICON_AFTER_RATING_XML = [
  '<tv><programme channel="i" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title>R</title>',
  '<rating><icon src="https://star.example/s.png"/><value>PG</value></rating>',
  '<icon src="https://direct.example/i.png"/>',
  '</programme></tv>'
].join('');

var PROTO_XML = [
  '<tv><channel id="__proto__"><display-name>P</display-name></channel>',
  '<programme channel="__proto__" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title>Proto</title></programme></tv>'
].join('');

var ZERO_XML = [
  '<tv><channel id="z"><display-name>Z</display-name></channel>',
  '<programme channel="z" start="20261129090000 +0000" stop="20261129090000 +0000">',
  '<title>Zero</title></programme>',
  '<programme channel="z" start="20261129080000 +0000" stop="20261129080000 +0000">',
  '<title>Before</title></programme>',
  '</tv>'
].join('');

/* --- богатые поля XMLTV (порт TiviBro progFlag/withSub) ------------------ */
var RICH_XML = [
  '<tv><channel id="r"><display-name>R</display-name></channel>',
  '<programme channel="r" start="20261129120000 +0000" stop="20261129130000 +0000">',
  '<title>College Football</title>',
  '<sub-title>Dartmouth at Princeton</sub-title>',
  '<episode-num system="xmltv_ns">0.4.</episode-num>',
  '<new/>',
  '</programme>',
  '<programme channel="r" start="20261129130000 +0000" stop="20261129140000 +0000">',
  '<title>Дневник</title>',
  '<sub-title>Выпуск 5</sub-title>',
  '<episode-num system="onscreen">S01E02</episode-num>',
  '<live/>',
  '</programme>',
  '<programme channel="r" start="20261129140000 +0000" stop="20261129150000 +0000">',
  '<title>Film</title>',
  '<episode-num system="xmltv_ns">.12.</episode-num>',
  '<premiere/>',
  '</programme>',
  '<programme channel="r" start="20261129150000 +0000" stop="20261129160000 +0000">',
  '<title>Old</title>',
  '<previously-shown start="20200101000000 +0000"/>',
  '</programme>',
  '</tv>'
].join('');

function subProgramme(index, title, subTitle) {
  var start = xmltvStamp(Date.UTC(2026, 10, 29, 12 + index, 0, 0));
  var stop = xmltvStamp(Date.UTC(2026, 10, 29, 13 + index, 0, 0));
  return '<programme channel="m" start="' + start + '" stop="' + stop + '">' +
    '<title>' + title + '</title><sub-title>' + subTitle + '</sub-title></programme>';
}

var SUB_MERGE_XML = '<tv><channel id="m"><display-name>M</display-name></channel>' +
  subProgramme(0, 'NFL Football [HD]', 'Dartmouth at Princeton') +
  subProgramme(1, 'Football', 'A vs. B') +
  subProgramme(2, 'Basketball', 'Barcelona @ Real Madrid') +
  subProgramme(3, 'Football', 'Just a show') +
  subProgramme(4, 'Football', 'A at ' + new Array(82).join('B')) +
  subProgramme(5, 'Football: A at B', 'A at B') +
  subProgramme(6, 'News', 'A at B') +
  '</tv>';

function episodeProgramme(index, inner) {
  var start = xmltvStamp(Date.UTC(2026, 10, 29, 12 + index, 0, 0));
  var stop = xmltvStamp(Date.UTC(2026, 10, 29, 13 + index, 0, 0));
  return '<programme channel="e" start="' + start + '" stop="' + stop + '">' +
    '<title>E' + index + '</title>' + inner + '</programme>';
}

var EPISODE_XML = '<tv><channel id="e"><display-name>E</display-name></channel>' +
  episodeProgramme(0, '<episode-num system="xmltv_ns">0.5.</episode-num>') +
  episodeProgramme(1, '<episode-num system="xmltv_ns">.12.</episode-num>') +
  episodeProgramme(2, '<episode-num system="xmltv_ns">2.</episode-num>') +
  episodeProgramme(3, '<episode-num system="xmltv_ns">1..</episode-num>') +
  episodeProgramme(4, '<episode-num system="xmltv_ns">0.5.0/2</episode-num>') +
  episodeProgramme(5, '<episode-num system="onscreen">E07</episode-num>') +
  episodeProgramme(6, '<episode-num system="onscreen">Ep. 7</episode-num>') +
  episodeProgramme(7, '<episode-num system="onscreen">S01E02</episode-num>' +
    '<episode-num system="xmltv_ns">5.5.</episode-num>') +
  episodeProgramme(8, '<episode-num system="onscreen">garbage</episode-num>' +
    '<episode-num system="xmltv_ns">1.1.</episode-num>') +
  episodeProgramme(9, '<episode-num system="xmltv_ns"></episode-num>') +
  '</tv>';

/* Переходы на летнее/зимнее время в Европе: 29.03.2026 и 25.10.2026. */
var DST_SPRING_XML = [
  '<tv><programme channel="d" start="20260329013000 +0100" stop="20260329023000 +0100">',
  '<title>Spring</title></programme></tv>'
].join('');
var DST_AUTUMN_XML = [
  '<tv><programme channel="d" start="20261025023000 +0200" stop="20261025033000 +0200">',
  '<title>Autumn</title></programme></tv>'
].join('');

/* ---------------------------------------------------------------------------
 * Набор проверок. Возвращает счётчики; печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */
function runSuite(epg) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var api = ['parseUrlTvg', 'parseXmltv', 'parseXmltvDate', 'matchChannelId',
    'nowNext', 'programmesFor', 'decodeEntities', 'setSourceOffset',
    'sourceOffset', 'clearSourceOffsets', 'formatOffset'];
  var index;
  for (index = 0; index < api.length; index++) {
    check(epg && typeof epg[api[index]] === 'function',
      'API ' + api[index] + ' exists',
      'typeof = ' + typeof (epg && epg[api[index]]));
  }
  if (!epg || typeof epg.parseXmltv !== 'function') {
    return summary();
  }

  /* --- 1. parseUrlTvg ---------------------------------------------------- */
  var tvg = epg.parseUrlTvg('#EXTM3U url-tvg="https://iptvx.one/epg/epg.xml.gz"\n#EXTINF:-1,НТВ\nhttp://x/1.m3u8');
  same('parseUrlTvg double quotes -> url', tvg.url, 'https://iptvx.one/epg/epg.xml.gz');
  same('parseUrlTvg double quotes -> urls', tvg.urls, ['https://iptvx.one/epg/epg.xml.gz']);

  tvg = epg.parseUrlTvg("#EXTM3U x-tvg-url='https://epg.example/a.xml'");
  same('parseUrlTvg single quotes + x-tvg-url alias', tvg.url, 'https://epg.example/a.xml');

  tvg = epg.parseUrlTvg('#EXTM3U url-tvg="https://a.example/1.xml,https://b.example/2.xml"');
  same('parseUrlTvg comma separated -> both urls',
    tvg.urls, ['https://a.example/1.xml', 'https://b.example/2.xml']);
  same('parseUrlTvg comma separated -> first url', tvg.url, 'https://a.example/1.xml');

  tvg = epg.parseUrlTvg('#EXTM3U url-tvg="ftp://bad.example/e.xml"\nhttp://x');
  same('parseUrlTvg ignores non-http urls', tvg.urls, []);

  tvg = epg.parseUrlTvg('\uFEFF#EXTM3U url-tvg="https://bom.example/e.xml"\r\n#PLAYLIST:IPTVru\r\n\r\n#EXTINF:-1,НТВ\r\nhttp://x');
  same('parseUrlTvg reads BOM+CRLF header', tvg.url, 'https://bom.example/e.xml');

  tvg = epg.parseUrlTvg('#EXTM3U url-tvg="https://dup.example/e.xml"\n#EXTM3U url-tvg="https://dup.example/e.xml"');
  same('parseUrlTvg deduplicates urls', tvg.urls, ['https://dup.example/e.xml']);

  tvg = epg.parseUrlTvg('#EXTINF:-1,No header\nhttp://x');
  same('parseUrlTvg without #EXTM3U -> empty', tvg.url, '');

  var junkTvgOk = true;
  var junkTvg = [null, undefined, 0, 123, {}, []];
  for (index = 0; index < junkTvg.length; index++) {
    try {
      var junkResult = epg.parseUrlTvg(junkTvg[index]);
      if (!junkResult || junkResult.url !== '' || junkResult.urls.length !== 0) {
        junkTvgOk = false;
      }
    } catch (error) {
      junkTvgOk = false;
    }
  }
  truthy('parseUrlTvg never throws on junk', junkTvgOk);

  /* --- 2. parseXmltvDate ------------------------------------------------- */
  same('date +0300', epg.parseXmltvDate('20261129090000 +0300'), P1_START);
  same('date -0530', epg.parseXmltvDate('20261129120000 -0530'), Date.UTC(2026, 10, 29, 17, 30, 0));
  same('date without zone is UTC', epg.parseXmltvDate('20261129120000'), Date.UTC(2026, 10, 29, 12, 0, 0));
  same('date without space before zone', epg.parseXmltvDate('20261129120000+0300'),
    Date.UTC(2026, 10, 29, 9, 0, 0));
  same('date with extra spaces', epg.parseXmltvDate(' 20261129120000   +0300 '),
    Date.UTC(2026, 10, 29, 9, 0, 0));
  same('leap day 2024-02-29', epg.parseXmltvDate('20240229000000 +0000'),
    Date.UTC(2024, 1, 29, 0, 0, 0));
  same('invalid 2023-02-29 -> null', epg.parseXmltvDate('20230229000000 +0000'), null);
  same('invalid month 13 -> null', epg.parseXmltvDate('20261329000000 +0000'), null);
  same('invalid day 32 -> null', epg.parseXmltvDate('20261132000000 +0000'), null);
  same('invalid hour 26 -> null', epg.parseXmltvDate('20261129260000 +0000'), null);
  same('invalid offset +2400 -> null', epg.parseXmltvDate('20261129120000 +2400'), null);
  same('short date -> null', epg.parseXmltvDate('2026112912000'), null);
  same('trailing garbage after zone -> null', epg.parseXmltvDate('20261129120000 +0300x'), null);
  same('junk date -> null',
    [epg.parseXmltvDate(''), epg.parseXmltvDate(null), epg.parseXmltvDate(undefined), epg.parseXmltvDate('abc')],
    [null, null, null, null]);

  /* xmltv.dtd разрешает усечённые даты: недостающие поля — 1/0. */
  same('partial date YYYY', epg.parseXmltvDate('2026'), Date.UTC(2026, 0, 1, 0, 0, 0));
  same('partial date YYYYMM', epg.parseXmltvDate('202611'), Date.UTC(2026, 10, 1, 0, 0, 0));
  same('partial date YYYYMMDD', epg.parseXmltvDate('20261129'), Date.UTC(2026, 10, 29, 0, 0, 0));
  same('partial date YYYYMMDDhh', epg.parseXmltvDate('2026112912'),
    Date.UTC(2026, 10, 29, 12, 0, 0));
  same('partial date YYYYMMDDhhmm', epg.parseXmltvDate('202611291230'),
    Date.UTC(2026, 10, 29, 12, 30, 0));
  same('partial date with zone', epg.parseXmltvDate('20261129 +0300'),
    Date.UTC(2026, 10, 28, 21, 0, 0));
  same('invalid partial month -> null', epg.parseXmltvDate('202613'), null);
  same('partial 30 february -> null', epg.parseXmltvDate('20260230'), null);

  /* Date.UTC отображает годы 0-99 в 1900-1999 — год должен остаться своим. */
  var earlyYear = new Date(epg.parseXmltvDate('00010101000000 +0000'));
  same('year 1 is not shifted to 1901',
    [earlyYear.getUTCFullYear(), earlyYear.getUTCMonth(), earlyYear.getUTCDate()], [1, 0, 1]);
  var earlyZone = new Date(epg.parseXmltvDate('00010101003000 +0300'));
  same('year fix applies before the zone offset',
    [earlyZone.getUTCFullYear(), earlyZone.getUTCMonth(), earlyZone.getUTCDate(),
      earlyZone.getUTCHours(), earlyZone.getUTCMinutes()], [0, 11, 31, 21, 30]);
  same('year 0000 -> null', epg.parseXmltvDate('00000101000000 +0000'), null);

  /* --- 3. parseXmltv: каналы и программы --------------------------------- */
  var parsed = epg.parseXmltv(XMLTV);
  same('xmltv channels count', parsed.channels.length, 2);
  same('xmltv channel ids', [parsed.channels[0].id, parsed.channels[1].id], ['ntv', 'fx']);
  same('xmltv ntv display names', parsed.channels[0].names, ['НТВ', 'NTV']);
  same('xmltv programmes count', parsed.programmes.length, 3);

  var p1 = parsed.programmes[0];
  same('programme channel', p1.channel, 'ntv');
  same('programme start offset parsed', p1.start, P1_START);
  same('programme stop parsed', p1.stop, P1_STOP);
  same('programme first title without lang', p1.title, 'Morning News');
  same('programme desc', p1.desc, 'Новости дня');
  same('programme category', p1.category, 'Новости');
  same('programme icon empty when absent', p1.icon, '');

  var ru = epg.parseXmltv(XMLTV, { lang: 'ru' });
  same('programme prefers ru title', ru.programmes[0].title, 'Утренние новости & погода');
  var en = epg.parseXmltv(XMLTV, { lang: 'en' });
  same('programme lang=en keeps English title', en.programmes[0].title, 'Morning News');

  /* Язык сравнивается по основному подтегу: 'ru' == 'ru-RU' == 'ru_RU'. */
  same('lang matches region subtag',
    epg.parseXmltv(LANG_XML, { lang: 'ru' }).programmes[0].title, 'Русский');
  same('requested region subtag matches plain lang',
    epg.parseXmltv(LANG_XML, { lang: 'ru-RU' }).programmes[0].title, 'Русский');
  same('requested underscore region matches',
    epg.parseXmltv(LANG_XML, { lang: 'ru_RU' }).programmes[0].title, 'Русский');
  same('xml:lang attribute accepted',
    epg.parseXmltv(XML_LANG_XML, { lang: 'ru' }).programmes[0].title, 'XML-язык');

  var p3 = parsed.programmes[2];
  same('attributes in any order: fx start', p3.start, P3_START);
  same('attributes in any order: fx stop', p3.stop, P3_STOP);
  same('CDATA title is literal', p3.title, 'Сериал &amp; кино');

  /* --- 4. окно, каналы, limit ------------------------------------------- */
  var windowed = epg.parseXmltv(XMLTV, {
    from: Date.UTC(2026, 10, 29, 6, 30), to: Date.UTC(2026, 10, 29, 7, 30)
  });
  same('window keeps overlapping programmes', windowed.programmes.length, 2);

  var fromOnly = epg.parseXmltv(XMLTV, { from: P1_STOP });
  same('from == P1.stop drops P1', fromOnly.programmes.length, 2);

  var toOnly = epg.parseXmltv(XMLTV, { to: P2_START });
  same('to == P2.start drops P2', toOnly.programmes.length, 1);

  var onlyNtv = epg.parseXmltv(XMLTV, { channelIds: ['ntv'] });
  same('channelIds filter', onlyNtv.programmes.length, 2);

  var onlyFx = epg.parseXmltv(XMLTV, { channelIds: ['fx'] });
  same('channelIds filter single', onlyFx.programmes.length, 1);
  same('channelIds filter keeps channel', onlyFx.programmes[0].channel, 'fx');

  var limited = epg.parseXmltv(XMLTV, { limit: 2 });
  same('limit caps programmes', limited.programmes.length, 2);

  /* perChannel — ограничение на канал: глобальный limit режет документ
     по порядку и оставляет дальние каналы без телепрограммы вовсе. */
  var perChannel = epg.parseXmltv(XMLTV, { perChannel: 1 });
  same('perChannel caps each channel', perChannel.programmes.length, 2);
  same('perChannel keeps the second channel', perChannel.programmes[1].channel, 'fx');
  var perBoth = epg.parseXmltv(XMLTV, { limit: 3, perChannel: 1 });
  same('perChannel works together with limit', perBoth.programmes.length, 2);
  same('perBoth keeps ntv P1',
    [perBoth.programmes[0].channel, perBoth.programmes[0].start], ['ntv', P1_START]);
  same('perBoth keeps fx P3',
    [perBoth.programmes[1].channel, perBoth.programmes[1].start], ['fx', P3_START]);
  var limitBinds = epg.parseXmltv(XMLTV, { limit: 1, perChannel: 1 });
  same('limit still binds globally with perChannel', limitBinds.programmes.length, 1);
  same('limit keeps document order with perChannel', limitBinds.programmes[0].channel, 'ntv');

  /* perChannel применяется внутри окна, а не к документу. */
  var windowCap = epg.parseXmltv(XMLTV, { from: P2_START, perChannel: 1 });
  same('window + perChannel keeps one per channel', windowCap.programmes.length, 2);
  same('window + perChannel picks first in window',
    [windowCap.programmes[0].title, windowCap.programmes[1].title],
    ['Дневник', 'Сериал &amp; кино']);

  /* anchor: 6-часовой look-back не должен съедать бюджет now/next. */
  var capAll = epg.parseXmltv(CAP_XML, {
    from: CAP_ANCHOR - 21600000, to: CAP_ANCHOR + 86400000,
    perChannel: 24, anchor: CAP_ANCHOR
  });
  var capPast = 0;
  var capFuture = 0;
  var capFirstFuture = null;
  for (index = 0; index < capAll.programmes.length; index++) {
    if (capAll.programmes[index].stop <= CAP_ANCHOR) {
      capPast++;
    } else {
      capFuture++;
      if (!capFirstFuture) {
        capFirstFuture = capAll.programmes[index];
      }
    }
  }
  same('anchor keeps look-back programmes', capPast, 24);
  same('anchor caps only forward programmes', capFuture, 24);
  same('anchor keeps the programme at the anchor',
    capFirstFuture && capFirstFuture.title, 'P0');
  var capNn = epg.nowNext(epg.programmesFor(capAll.programmes, 'cap'), CAP_ANCHOR);
  same('anchor: now survives the 6h look-back', capNn.now && capNn.now.title, 'P0');
  same('anchor: next survives the 6h look-back', capNn.next && capNn.next.title, 'P1');
  same('anchor accepts a Date', epg.parseXmltv(CAP_XML, {
    from: CAP_ANCHOR - 21600000, to: CAP_ANCHOR + 86400000,
    perChannel: 24, anchor: new Date(CAP_ANCHOR)
  }).programmes.length, 48);

  /* Передача в эфире остаётся, даже если лимит уже израсходован. */
  var airing = epg.parseXmltv(AIRING_XML, { perChannel: 1, anchor: CAP_ANCHOR });
  same('anchor keeps the airing programme over the cap', airing.programmes.length, 2);
  var airingNn = epg.nowNext(airing.programmes, CAP_ANCHOR);
  same('anchor airing programme is now', airingNn.now && airingNn.now.title, 'OnAir');

  /* Date вместо epoch ms в границах окна. */
  var dateWindowed = epg.parseXmltv(XMLTV, {
    from: new Date(Date.UTC(2026, 10, 29, 6, 30)),
    to: new Date(Date.UTC(2026, 10, 29, 7, 30))
  });
  same('Date objects accepted as window bounds', dateWindowed.programmes.length, 2);

  /* Положительные дробные limit/perChannel не должны становиться 0. */
  same('fractional limit floors to 1',
    epg.parseXmltv(XMLTV, { limit: 0.5 }).programmes.length, 1);
  same('fractional perChannel floors to 1',
    epg.parseXmltv(XMLTV, { perChannel: 0.5 }).programmes.length, 2);

  /* channelIds: пробелы срезаются, '__proto__' — обычный ключ. */
  same('channelIds entries are trimmed',
    epg.parseXmltv(XMLTV, { channelIds: [' ntv '] }).programmes.length, 2);
  same('channelIds __proto__ is a plain key',
    epg.parseXmltv(PROTO_XML, { channelIds: ['__proto__'] }).programmes.length, 1);

  /* --- 5. сущности и CDATA ----------------------------------------------- */
  var entity = epg.parseXmltv(ENTITY_XML);
  same('numeric and named entities decoded', entity.programmes[0].title, ENTITY_TITLE);
  same('decodeEntities hex surrogate pair length', epg.decodeEntities('&#x1F600;').length, 2);
  same('decodeEntities surrogate high', epg.decodeEntities('&#x1F600;').charCodeAt(0), 0xD83D);
  same('decodeEntities surrogate low', epg.decodeEntities('&#x1F600;').charCodeAt(1), 0xDE00);
  same('decodeEntities unknown entity stays', epg.decodeEntities('&unknown;'), '&unknown;');
  same('decodeEntities zero code stays', epg.decodeEntities('&#0;'), '&#0;');
  same('decodeEntities uppercase AMP', epg.decodeEntities('&AMP;'), '&');
  same('decodeEntities null -> empty', epg.decodeEntities(null), '');

  var iconParsed = epg.parseXmltv(ICON_XML);
  same('icon src extracted', iconParsed.programmes[0].icon, 'https://logos.example/i.png');

  var sq = epg.parseXmltv(SINGLE_QUOTE_XML);
  same('single-quoted attributes parsed',
    [sq.channels[0].id, sq.programmes[0].channel, sq.programmes[0].title],
    ['sq', 'sq', 'Название']);

  same('title whitespace collapsed', epg.parseXmltv(WS_XML).programmes[0].title, 'Много пробелов');

  /* --- 5a. самозакрытые теги, смешанный CDATA, комментарии, '>' ---------- */
  var selfClosing = epg.parseXmltv(SELF_CLOSING_XML);
  same('self-closing channel kept', selfClosing.channels.length, 1);
  same('self-closing channel has no names', selfClosing.channels[0].names, []);
  same('self-closing title skipped, next title used', selfClosing.programmes[0].title, 'Real');
  same('self-closing desc still read', selfClosing.programmes[0].desc, 'D');
  same('self-closing icon src read', selfClosing.programmes[0].icon,
    'https://self.example/i.png');

  same('mixed text and CDATA concatenated',
    epg.parseXmltv(MIXED_CDATA_XML).programmes[0].title, 'Foo Bar <b>&amp;</b> Baz');

  var comments = epg.parseXmltv(COMMENT_XML);
  same('commented-out programme ignored',
    [comments.programmes.length, comments.programmes[0].title], [1, 'A']);
  same('comment markers inside CDATA are preserved',
    epg.parseXmltv(COMMENT_CDATA_XML).programmes[0].title, 'a <!-- b --> c');

  var quoteGt = epg.parseXmltv(QUOTE_GT_XML, { channelIds: ['a>b'] });
  same('> inside quoted channel attribute does not end the tag',
    quoteGt.programmes.length, 1);
  same('> inside quoted attribute: channel kept', quoteGt.programmes[0].channel, 'a>b');
  same('> inside quoted title attribute does not end the tag',
    quoteGt.programmes[0].title, 'GT');

  same('icon inside rating block is not a programme icon',
    epg.parseXmltv(RATING_ICON_XML).programmes[0].icon, '');
  same('direct icon after a rating block is found',
    epg.parseXmltv(DIRECT_ICON_AFTER_RATING_XML).programmes[0].icon,
    'https://direct.example/i.png');

  /* нулевая длина: точка на границе from остаётся, более ранняя — нет. */
  var zeroFrom = epg.parseXmltv(ZERO_XML, { from: Date.UTC(2026, 10, 29, 9) });
  same('zero-length programme at from is kept', zeroFrom.programmes.length, 1);
  same('zero-length programme at from keeps its title', zeroFrom.programmes[0].title, 'Zero');

  /* --- 5b. богатые поля XMLTV -------------------------------------------- */
  var rich = epg.parseXmltv(RICH_XML);
  same('rich: sub-title parses', rich.programmes[0].subTitle, 'Dartmouth at Princeton');
  same('rich: sports sub-title merged into the title',
    rich.programmes[0].title, 'College Football: Dartmouth at Princeton');
  same('rich: xmltv_ns is zero-based', rich.programmes[0].episode, 'S1 E5');
  same('rich: new flag',
    [rich.programmes[0].isNew, rich.programmes[0].isLive,
      rich.programmes[0].isPremiere, rich.programmes[0].isRepeat],
    [true, false, false, false]);
  same('rich: non-sports sub-title kept but not merged',
    [rich.programmes[1].title, rich.programmes[1].subTitle], ['Дневник', 'Выпуск 5']);
  same('rich: onscreen episode', rich.programmes[1].episode, 'S1 E2');
  same('rich: live flag', rich.programmes[1].isLive, true);
  same('rich: xmltv_ns missing season -> E only', rich.programmes[2].episode, 'E13');
  same('rich: premiere flag', rich.programmes[2].isPremiere, true);
  same('rich: previously-shown -> repeat', rich.programmes[3].isRepeat, true);
  same('rich: absent flags are false',
    [rich.programmes[3].isNew, rich.programmes[3].isLive, rich.programmes[3].isPremiere],
    [false, false, false]);
  same('rich: absent fields are empty strings',
    [rich.programmes[3].subTitle, rich.programmes[3].episode], ['', '']);

  var merged = epg.parseXmltv(SUB_MERGE_XML);
  same('sub-title merge: bracket suffix preserved', merged.programmes[0].title,
    'NFL Football: Dartmouth at Princeton [HD]');
  same('sub-title merge: vs.', merged.programmes[1].title, 'Football: A vs. B');
  same('sub-title merge: @', merged.programmes[2].title,
    'Basketball: Barcelona @ Real Madrid');
  same('sub-title merge: needs a game marker in the sub-title',
    merged.programmes[3].title, 'Football');
  same('sub-title merge: 80-char cap', merged.programmes[4].title, 'Football');
  same('sub-title merge: existing text not duplicated',
    merged.programmes[5].title, 'Football: A at B');
  same('sub-title merge: non-game title untouched', merged.programmes[6].title, 'News');

  var episodes = epg.parseXmltv(EPISODE_XML);
  var episodeText = [];
  for (index = 0; index < episodes.programmes.length; index++) {
    episodeText.push(episodes.programmes[index].episode);
  }
  same('episode-num: xmltv_ns and onscreen forms', episodeText,
    ['S1 E6', 'E13', 'S3', 'S2', 'S1 E6', 'E7', 'E7', 'S1 E2', 'S2 E2', '']);

  /* --- 5c. сдвиг времени источника --------------------------------------- */
  var shiftedForward = epg.parseXmltv(XMLTV, { offsetMinutes: 120 });
  same('offset: +2h start', shiftedForward.programmes[0].start, P1_START + 7200000);
  same('offset: +2h stop', shiftedForward.programmes[0].stop, P1_STOP + 7200000);
  same('offset: duration unchanged',
    shiftedForward.programmes[0].stop - shiftedForward.programmes[0].start, 3600000);
  var shiftedBack = epg.parseXmltv(XMLTV, { offsetMinutes: -30 });
  same('offset: -30 min',
    [shiftedBack.programmes[0].start, shiftedBack.programmes[0].stop],
    [P1_START - 1800000, P1_STOP - 1800000]);
  same('offset: numeric string accepted',
    epg.parseXmltv(XMLTV, { offsetMinutes: '120' }).programmes[0].start,
    P1_START + 7200000);
  same('offset: junk means no shift',
    epg.parseXmltv(XMLTV, { offsetMinutes: 'junk' }).programmes[0].start, P1_START);

  /* Сдвиг применяется до фильтра по окну: без него та же граница режет P1,
     со сдвигом — нет. Иначе «сейчас» и кеш живут в чужом поясе. */
  var offsetWindow = epg.parseXmltv(XMLTV, {
    offsetMinutes: 120,
    from: P1_START + 5400000,
    to: P1_START + 14400000
  });
  same('offset: applied before the window filter',
    [offsetWindow.programmes[0].title, offsetWindow.programmes[0].start],
    ['Morning News', P1_START + 7200000]);
  same('offset: without a shift the same window starts later',
    epg.parseXmltv(XMLTV, { from: P1_START + 5400000, to: P1_START + 14400000 })
      .programmes[0].title, 'Дневник');

  /* DST: сдвиг — фиксированные минуты, а не пересчёт местной зоны. */
  var dstSpring = epg.parseXmltv(DST_SPRING_XML, { offsetMinutes: 60 }).programmes[0];
  same('offset: spring-forward boundary', [dstSpring.start, dstSpring.stop],
    [Date.UTC(2026, 2, 29, 1, 30), Date.UTC(2026, 2, 29, 2, 30)]);
  var dstAutumn = epg.parseXmltv(DST_AUTUMN_XML, { offsetMinutes: -60 }).programmes[0];
  same('offset: fall-back boundary', [dstAutumn.start, dstAutumn.stop],
    [Date.UTC(2026, 9, 24, 23, 30), Date.UTC(2026, 9, 25, 0, 30)]);

  /* Карта «источник -> минуты». */
  epg.clearSourceOffsets();
  same('offset map: default zero', epg.sourceOffset('https://epg.example/a.xml'), 0);
  truthy('offset map: set returns true',
    epg.setSourceOffset('https://epg.example/a.xml', 90));
  same('offset map: lookup trims the URL',
    epg.sourceOffset('  https://epg.example/a.xml  '), 90);
  same('offset map: applied by sourceUrl',
    epg.parseXmltv(XMLTV, { sourceUrl: 'https://epg.example/a.xml' }).programmes[0].start,
    P1_START + 5400000);
  same('offset map: explicit offsetMinutes wins',
    epg.parseXmltv(XMLTV, {
      sourceUrl: 'https://epg.example/a.xml', offsetMinutes: -30
    }).programmes[0].start, P1_START - 1800000);
  same('offset map: options.offsets beats the registry',
    epg.parseXmltv(XMLTV, {
      sourceUrl: 'https://epg.example/a.xml',
      offsets: { 'https://epg.example/a.xml': 60 }
    }).programmes[0].start, P1_START + 3600000);
  epg.setSourceOffset('https://epg.example/a.xml', -30);
  same('offset map: a changed offset moves the programme (cache key)',
    epg.parseXmltv(XMLTV, { sourceUrl: 'https://epg.example/a.xml' }).programmes[0].start,
    P1_START - 1800000);
  same('offset map: empty URL is rejected', epg.setSourceOffset('  ', 60), false);
  epg.clearSourceOffsets();
  same('offset map: clear resets', epg.sourceOffset('https://epg.example/a.xml'), 0);

  same('formatOffset: zero', epg.formatOffset(0), '0');
  same('formatOffset: +2 h', epg.formatOffset(120), '+2 ч');
  same('formatOffset: -30 min', epg.formatOffset(-30), '-30 мин');
  same('formatOffset: hours and minutes', epg.formatOffset(90), '+1 ч 30 мин');
  same('formatOffset: junk is zero', epg.formatOffset('x'), '0');

  /* --- 6. мусор и усечённый XML ----------------------------------------- */
  var mal = epg.parseXmltv(MALFORMED_XML);
  same('malformed programmes: only the valid one kept', mal.programmes.length, 1);
  same('malformed keeps the programme with no stop', mal.programmes[0].title, 'No stop');
  same('missing stop -> stop equals start', mal.programmes[0].stop, mal.programmes[0].start);

  var junkParsedOk = true;
  var junkParsed = null;
  var junkThrew = '';
  try {
    junkParsed = [];
    var junkInputs = [null, undefined, 0, {}, '', 'not xml at all'];
    for (index = 0; index < junkInputs.length; index++) {
      junkParsed.push(epg.parseXmltv(junkInputs[index]));
    }
  } catch (error) {
    junkThrew = String(error);
  }
  same('parseXmltv never throws', junkThrew, '');
  for (index = 0; index < junkParsed.length; index++) {
    if (junkParsed[index].channels.length !== 0 || junkParsed[index].programmes.length !== 0) {
      junkParsedOk = false;
    }
  }
  truthy('parseXmltv junk -> empty result', junkParsedOk);

  /* --- 7. matchChannelId ------------------------------------------------- */
  same('match by exact tvg-id', epg.matchChannelId({ tvgId: 'ntv', name: 'X' }, parsed.channels), 'ntv');
  same('match tvg-id case-insensitive', epg.matchChannelId({ tvgId: 'NTV' }, parsed.channels), 'ntv');
  same('match by display-name', epg.matchChannelId({ name: 'НТВ' }, parsed.channels), 'ntv');
  same('match by normalized display-name',
    epg.matchChannelId({ name: 'НТВ (HD)' }, [{ id: 'ntv', names: ['НТВ HD'] }]), 'ntv');
  same('match returns empty when nothing matches',
    epg.matchChannelId({ tvgId: 'zzz', name: 'Нет такого' }, parsed.channels), '');
  same('match tolerates junk', [epg.matchChannelId(null, null), epg.matchChannelId({}, [])], ['', '']);
  same('exact id wins over display-name collision',
    epg.matchChannelId({ tvgId: 'fx', name: 'НТВ' }, parsed.channels), 'fx');
  same('match by tvg-name when display name differs',
    epg.matchChannelId({ tvgId: '', name: 'НТВ HD', tvgName: 'НТВ' },
      [{ id: 'ntv', names: ['НТВ'] }]), 'ntv');
  same('match by tvg-name against display-name',
    epg.matchChannelId({ name: 'X', tvgName: 'NTV' }, parsed.channels), 'ntv');

  /* --- 8. nowNext -------------------------------------------------------- */
  var nn = epg.nowNext(parsed.programmes, P1_START);
  same('nowNext at exact start -> now P1', nn.now && nn.now.title, 'Morning News');
  same('nowNext at exact start -> next P2', nn.next && nn.next.title, 'Дневник');

  nn = epg.nowNext(parsed.programmes, P1_STOP);
  same('nowNext at exact stop -> now P2', nn.now && nn.now.title, 'Дневник');
  same('nowNext at exact stop -> next P3', nn.next && nn.next.title, 'Сериал &amp; кино');

  var gapNow = Date.UTC(2026, 10, 29, 8, 15, 0);
  nn = epg.nowNext(parsed.programmes, gapNow);
  same('nowNext in gap -> now null', nn.now, null);
  same('nowNext in gap -> next P3', nn.next && nn.next.title, 'Сериал &amp; кино');

  nn = epg.nowNext(parsed.programmes, P3_STOP + 3600000);
  same('nowNext after the last stop -> nothing', [nn.now, nn.next], [null, null]);

  var unsorted = [parsed.programmes[2], parsed.programmes[0], parsed.programmes[1]];
  nn = epg.nowNext(unsorted, P1_START + 1800000);
  same('nowNext unsorted input picks P1', nn.now && nn.now.title, 'Morning News');
  same('nowNext unsorted input picks nearest next', nn.next && nn.next.title, 'Дневник');

  var single = [parsed.programmes[0]];
  nn = epg.nowNext(single, P1_STOP);
  same('nowNext exact stop with no successor -> now null', nn.now, null);
  nn = epg.nowNext(single, P1_START);
  same('nowNext exact start with single programme -> now P1', nn.now && nn.now.title, 'Morning News');

  var overlapping = [
    { channel: 'x', start: Date.UTC(2026, 10, 29, 6, 0), stop: Date.UTC(2026, 10, 29, 8, 0), title: 'A' },
    { channel: 'x', start: Date.UTC(2026, 10, 29, 7, 0), stop: Date.UTC(2026, 10, 29, 9, 0), title: 'B' }
  ];
  nn = epg.nowNext(overlapping, Date.UTC(2026, 10, 29, 7, 30));
  same('nowNext overlapping programmes -> latest start wins', nn.now && nn.now.title, 'B');

  nn = epg.nowNext([{ channel: 'x', start: P1_START, stop: P1_START, title: 'zero' }], P1_START);
  same('nowNext zero-length programme is not "now"', nn.now, null);

  nn = epg.nowNext(null, P1_START);
  same('nowNext junk list -> nulls', [nn.now, nn.next], [null, null]);
  nn = epg.nowNext([null, {}, { start: 'x' }], P1_START);
  same('nowNext junk items -> nulls', [nn.now, nn.next], [null, null]);

  /* Number(null) === 0: пустой start/stop — не эпоха и не «сейчас». */
  nn = epg.nowNext([{ channel: 'x', start: null, stop: 1000, title: 'bad' }], 500);
  same('nowNext ignores null start', [nn.now, nn.next], [null, null]);
  nn = epg.nowNext([{ channel: 'x', start: '', stop: 1000, title: 'bad' }], 500);
  same('nowNext ignores empty start', [nn.now, nn.next], [null, null]);
  nn = epg.nowNext([{ channel: 'x', start: 100, stop: null, title: 'no stop' }], 150);
  same('nowNext does not treat a null stop as zero', nn.now, null);

  /* --- 9. programmesFor -------------------------------------------------- */
  var ntvList = epg.programmesFor(parsed.programmes, 'ntv');
  same('programmesFor filters channel', ntvList.length, 2);
  same('programmesFor sorts by start', [ntvList[0].start, ntvList[1].start], [P1_START, P2_START]);
  var reversed = epg.programmesFor([parsed.programmes[1], parsed.programmes[0]], 'ntv');
  same('programmesFor sorts reversed input', reversed[0].title, 'Morning News');
  same('programmesFor unknown channel -> empty', epg.programmesFor(parsed.programmes, 'zzz').length, 0);

  return summary();
}

function summary() {
  return {
    passed: passed,
    failed: failed,
    checks: checks,
    failures: failures.slice(0)
  };
}

function printSummary(result) {
  console.log('');
  console.log('passed: ' + result.passed + ', failed: ' + result.failed + ', total: ' + result.checks);
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  ' + result.failures[index]);
  }
}

/* ---------------------------------------------------------------------------
 * Саботаж: каждая мутация — одна точечная правка исходника. Если после неё
 * набор остался зелёным, значит проверки не проверяют это место.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'entity amp returns the raw entity',
    search: "return '&';",
    replace: "return '&amp;';"
  },
  {
    name: 'timezone sign ignored',
    search: '(sign === 45 ? -1 : 1)',
    replace: '(sign === 45 ? 1 : 1)'
  },
  {
    name: 'month length not validated',
    search: 'day > daysInMonth(year, month)',
    replace: 'day > 31'
  },
  {
    name: 'now boundary: start < now instead of start <= now',
    search: 'start <= when && when < stop',
    replace: 'start < when && when < stop'
  },
  {
    name: 'stop boundary: now <= stop instead of now < stop',
    search: 'start <= when && when < stop',
    replace: 'start <= when && when <= stop'
  },
  {
    name: 'window end is exclusive -> inclusive',
    search: 'if (to !== null && start >= to) {',
    replace: 'if (to !== null && start > to) {'
  },
  {
    name: 'CDATA not unwrapped',
    search: 'var open = text.indexOf(CDATA_OPEN, index);',
    replace: 'var open = -1;'
  },
  {
    name: 'preferred language ignored',
    search: 'if (lang && hasPreferred) { return preferred; }',
    replace: 'if (false) { return preferred; }'
  },
  {
    name: 'display-name matching disabled',
    search: 'if (normalizeKey(names[inner]) === name) {',
    replace: 'if (false) {'
  },
  {
    name: 'limit ignored',
    search: 'if (limit && programmes.length >= limit) {',
    replace: 'if (false) {'
  },
  {
    name: 'per-channel limit ignored',
    search: 'if (perChannel) {',
    replace: 'if (false) {'
  },
  {
    name: 'x-tvg-url alias ignored',
    search: "if (value === undefined) { value = attributes['x-tvg-url']; }",
    replace: "if (false) { value = ''; }"
  },
  {
    name: 'hex entity parsed as decimal',
    search: 'hex ? 16 : 10',
    replace: '10'
  },
  {
    name: 'per-channel cap ignores the anchor',
    search: 'var eligible = anchor === null || stop > anchor;',
    replace: 'var eligible = true;'
  },
  {
    name: 'airing programme is not exempt from the cap',
    search: 'if (seen >= perChannel && !airing) {',
    replace: 'if (seen >= perChannel) {'
  },
  {
    name: 'language region subtag ignored',
    search: 'var cut = text.search(/[_-]/);',
    replace: 'var cut = -1;'
  },
  {
    name: 'tvg-name matching disabled',
    search: 'var candidates = [normalizeKey(source.name), normalizeKey(source.tvgName)];',
    replace: 'var candidates = [normalizeKey(source.name)];'
  },
  {
    name: 'self-closing child tags pair with the next close tag',
    search: 'return /\\/\\s*>$/.test(tagText);',
    replace: 'return false;'
  },
  {
    name: 'partial XMLTV dates rejected',
    search: 'digits !== 4 && digits !== 6 && digits !== 8 && digits !== 10 && digits !== 12 && digits !== 14',
    replace: 'digits !== 14'
  },
  {
    name: 'XML comments parsed as elements',
    search: "xmlText.indexOf('<!--') < 0 ? xmlText : stripComments(xmlText)",
    replace: 'xmlText'
  },
  {
    name: 'channelIds entries are not trimmed',
    search: "var key = '#' + trimText(channelIds[index]);",
    replace: "var key = '#' + toText(channelIds[index]);"
  },
  {
    name: 'channelIds keys lose the # prefix',
    search: "hasOwn(channelIds, '#' + channel)",
    replace: 'hasOwn(channelIds, channel)'
  },
  {
    name: 'tag end ignores quoted attributes',
    search: 'quote = code;',
    replace: 'quote = 0;'
  },
  {
    name: 'two-digit year fix skipped',
    search: 'corrected.setUTCFullYear(year);',
    replace: 'corrected.setUTCFullYear(year + 1900);'
  },
  {
    name: 'null start treated as epoch zero',
    search: "if (item.start === null || item.start === undefined || item.start === '') {",
    replace: 'if (false) {'
  },
  {
    name: 'fractional limit floors to zero (unlimited)',
    search: 'Math.max(1, Math.floor(opts.limit))',
    replace: 'Math.floor(opts.limit)'
  },
  {
    name: 'fractional perChannel floors to zero (unlimited)',
    search: 'Math.max(1, Math.floor(opts.perChannel))',
    replace: 'Math.floor(opts.perChannel)'
  },
  {
    name: 'icons inside rating blocks taken as programme icons',
    search: 'if (!insideRatingBlock(body, open)) {',
    replace: 'if (true) {'
  },
  {
    name: 'sub-title merged into any title, not only sports',
    search: 'if (!title || !subTitle || !GAME_TITLE_PATTERN.test(title)) {',
    replace: 'if (!title || !subTitle) {'
  },
  {
    name: 'merged title drops the sub-title',
    search: "return parts[1] + ': ' + subTitle + (parts[2] || '');",
    replace: "return parts[1] + (parts[2] || '');"
  },
  {
    name: 'sub-title length cap removed',
    search: "if (subTitle.length > 80 || !GAME_SUBTITLE_PATTERN.test(' ' + subTitle + ' ')) {",
    replace: "if (!GAME_SUBTITLE_PATTERN.test(' ' + subTitle + ' ')) {"
  },
  {
    name: 'sub-title duplicated into a title that already has it',
    search: 'if (title.indexOf(subTitle) >= 0) {',
    replace: 'if (false) {'
  },
  {
    name: 'onscreen episode ignored',
    search: "if (numbers[index].system === 'onscreen') {",
    replace: 'if (false) {'
  },
  {
    name: 'xmltv_ns season is not zero-based',
    search: "return 'S' + (season + 1) + (episode < 0 ? '' : ' E' + (episode + 1));",
    replace: "return 'S' + season + (episode < 0 ? '' : ' E' + (episode + 1));"
  },
  {
    name: 'xmltv_ns episode-only is not zero-based',
    search: "return episode < 0 ? '' : 'E' + (episode + 1);",
    replace: "return episode < 0 ? '' : 'E' + episode;"
  },
  {
    name: 'new flag ignored',
    search: 'isNew: NEW_PATTERN.test(body),',
    replace: 'isNew: false,'
  },
  {
    name: 'live flag ignored',
    search: 'isLive: LIVE_PATTERN.test(body),',
    replace: 'isLive: false,'
  },
  {
    name: 'premiere flag ignored',
    search: 'isPremiere: PREMIERE_PATTERN.test(body),',
    replace: 'isPremiere: false,'
  },
  {
    name: 'previously-shown flag ignored',
    search: 'isRepeat: PREVIOUSLY_SHOWN_PATTERN.test(body)',
    replace: 'isRepeat: false'
  },
  {
    name: 'offset not applied to start',
    search: 'start += offsetMs;',
    replace: 'start += 0;'
  },
  {
    name: 'offset not applied to stop',
    search: 'stop += offsetMs;',
    replace: 'stop += 0;'
  },
  {
    name: 'offset options never reach parseProgrammes',
    search: 'offsetMinutes: requestedOffset(opts)',
    replace: 'offsetMinutes: 0'
  },
  {
    name: 'source map keys are not trimmed',
    search: "return '#' + trimText(url);",
    replace: "return '#' + toText(url);"
  },
  {
    name: 'offset label drops hours',
    search: 'if (hours) {',
    replace: 'if (false) {'
  },
  {
    name: 'offset label always positive',
    search: "var sign = minutes > 0 ? '+' : '-';",
    replace: "var sign = '+';"
  },
  {
    name: 'window filter uses unshifted times',
    search: 'if (!overlapsWindow(start, stop, from, to)) {',
    replace: 'if (!overlapsWindow(start - offsetMs, stop - offsetMs, from, to)) {'
  },
  {
    name: 'options.offsets map ignored',
    search: 'if (opts.offsets && typeof opts.offsets === \'object\' && hasOwn(opts.offsets, url)) {',
    replace: 'if (false) {'
  },
  {
    name: 'explicit offsetMinutes falls through to the map',
    search: 'if (opts.offsetMinutes !== undefined && opts.offsetMinutes !== null) {',
    replace: 'if (false) {'
  },
  {
    name: 'clearSourceOffsets is a no-op',
    search: 'function clearSourceOffsets() {\n    sourceOffsets = {};\n  }',
    replace: 'function clearSourceOffsets() {\n    sourceOffsets = sourceOffsets;\n  }'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(loadModule(source));
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed + ' failed, ' +
    base.checks + ' checks');
  if (base.failed !== 0) {
    ok = false;
  }
  var index;
  for (index = 0; index < MUTATIONS.length; index++) {
    var mutation = MUTATIONS[index];
    var occurrences = source.split(mutation.search).length - 1;
    if (occurrences !== 1) {
      console.log('SABOTAGE FAIL: ' + mutation.name +
        ' (mutation target occurs ' + occurrences + ' times)');
      ok = false;
      continue;
    }
    var mutated = source.replace(mutation.search, mutation.replace);
    var result;
    try {
      result = runSuite(loadModule(mutated));
    } catch (error) {
      console.log('SABOTAGE PASS: ' + mutation.name + ' (module throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (!caught) {
      ok = false;
    }
  }
  console.log('');
  console.log('RESULT: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
}

/* --- запуск --------------------------------------------------------------- */
var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(loadModule(source));
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
