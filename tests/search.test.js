/*
 * tests/search.test.js — проверка js/search.js без зависимостей.
 * Запуск:  node tests/search.test.js ./js/search.js
 * Саботаж: node tests/search.test.js ./js/search.js --self-test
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
var MODULE_PATH = './js/search.js';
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
  return sandbox.window.OrbitSearch;
}

/* Тот же модуль в контексте без String#normalize: проверяет запасной
   ручной путь, который остаётся для движков без NFC. */
function loadModuleWithoutNormalize(source) {
  var sandbox = { window: {}, console: console };
  vm.createContext(sandbox);
  vm.runInContext('delete String.prototype.normalize;', sandbox,
    { filename: 'no-normalize.js' });
  vm.runInContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitSearch;
}

/* ---------------------------------------------------------------------------
 * Фикстуры. Каналы повторяют модель js/app.js: id, name, group, epg.title.
 * Программы — модель js/epg.js: channel, start, stop (epoch ms), title, desc.
 * ------------------------------------------------------------------------ */
function at(hour, minute) {
  return Date.UTC(2026, 10, 29, hour, minute || 0, 0);
}

var CHANNELS = [
  { id: 'ntv', name: 'НТВ', group: 'Общественные', epg: { title: 'Утренние новости' } },
  { id: 'ntv-hd', name: 'НТВ HD', group: 'Общественные', epg: { title: 'Новости' } },
  { id: 'rbc', name: 'РБК', group: 'Новости', epg: { title: 'Рынки' } },
  { id: 'tnt', name: 'ТНТ', group: 'Развлечения', epg: null },
  { id: 'sts', name: 'СТС', group: 'Развлечения', epg: { title: 'Сериал' } },
  { id: 'match', name: 'Матч ТВ', group: 'Спорт', epg: { title: 'Футбол' } },
  { id: 'eurosport', name: 'Eurosport', group: 'Спорт', epg: { title: 'Теннис' } },
  { id: 'broken', name: '', group: '', epg: 'junk' },
  { id: 'ntv-latin', name: 'NTV', group: '', epg: {} },
  { id: 'all', name: 'Новости 24', group: 'Новости', epg: { title: 'Новости' } }
];

var PROGRAMMES = [
  { channel: 'ntv', start: at(6), stop: at(7), title: 'Утренние новости', desc: 'Погода' },
  { channel: 'ntv', start: at(7), stop: at(8), title: 'Дневник', desc: 'Новости дня' },
  { channel: 'rbc', start: at(8), stop: at(9), title: 'Рынки', desc: 'Финансы' },
  { channel: 'tnt', start: at(9), stop: at(10), title: 'Комедия', desc: '' },
  { channel: 'unknown', start: at(6), stop: at(7), title: 'Новости', desc: '' },
  { channel: 'ntv', start: at(10), stop: at(11), title: 'Ночь', desc: 'Спорт' },
  { channel: 'sts', start: at(9), stop: at(9), title: 'Новости live', desc: '' },
  { channel: 'ntv', start: at(11), title: 'Новости', desc: 'Новости' },
  { channel: 'ntv-latin', start: at(12), stop: at(13), title: 'NTV News', desc: '' }
];

function channelIds(results) {
  var out = [];
  var index;
  for (index = 0; index < results.length; index++) {
    out.push(results[index].channel.id);
  }
  return out;
}

function channelScores(results) {
  var out = [];
  var index;
  for (index = 0; index < results.length; index++) {
    out.push(results[index].score);
  }
  return out;
}

function channelFields(results) {
  var out = [];
  var index;
  for (index = 0; index < results.length; index++) {
    out.push(results[index].field);
  }
  return out;
}

function programmeScores(results) {
  var out = [];
  var index;
  for (index = 0; index < results.length; index++) {
    out.push(results[index].score);
  }
  return out;
}

function sameProgrammes(results, expected) {
  if (!results || results.length !== expected.length) {
    return false;
  }
  var index;
  for (index = 0; index < results.length; index++) {
    if (results[index].programme !== expected[index]) {
      return false;
    }
  }
  return true;
}

/* Безопасный доступ к результату: упавший счётчик не должен превращать
   проверку в TypeError и обрывать весь набор. */
function resultAt(results, index) {
  if (results && results[index]) {
    return results[index];
  }
  return { channel: null, programme: null, score: null, field: null, ranges: null };
}

function idAt(results, index) {
  var result = resultAt(results, index);
  return result.channel ? result.channel.id : null;
}

/* ---------------------------------------------------------------------------
 * Набор проверок. Возвращает счётчики; печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */
function runSuite(search, sourceText) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var api = ['normalize', 'tokens', 'matchRanges', 'searchChannels',
    'prepareChannels', 'searchPrepared', 'searchProgrammes'];
  var index;
  for (index = 0; index < api.length; index++) {
    check(search && typeof search[api[index]] === 'function',
      'API ' + api[index] + ' exists',
      'typeof = ' + typeof (search && search[api[index]]));
  }
  if (!search || typeof search.normalize !== 'function') {
    return summary();
  }

  /* --- 1. normalize ------------------------------------------------------ */
  same('normalize lowercases Cyrillic', search.normalize('НТВ'), 'ntv');
  same('normalize ё -> е', search.normalize('Ёлка'), 'elka');
  same('normalize strips punctuation and extra spaces',
    search.normalize('  НТВ,   HD!  '), 'ntv hd');
  same('normalize hyphen separates words', search.normalize('РБК-ТВ'), 'rbk tv');
  same('normalize keeps digits', search.normalize('Канал 5'), 'kanal 5');
  same('normalize mixed alphabet', search.normalize('nтв'), 'ntv');
  same('normalize full Cyrillic translit map',
    search.normalize('ЧШЩЖЮЯХЦЫЭЪЬ'), 'chshschzhyuyahcye');
  same('normalize folds Latin diacritics', search.normalize('Müller'), 'muller');
  same('normalize empty values -> empty string',
    [search.normalize(null), search.normalize(undefined), search.normalize('')],
    ['', '', '']);
  same('normalize number -> digits', search.normalize(42), '42');
  var normalizeJunkOk = true;
  try {
    search.normalize({});
    search.normalize([]);
    search.normalize(function () {});
  } catch (normalizeError) {
    normalizeJunkOk = false;
  }
  truthy('normalize never throws on junk', normalizeJunkOk);

  /* --- 1b. нормализация: диакритики и другие письменности ---------------- */
  same('normalize folds ß to ss', search.normalize('Straße'), 'strasse');
  same('normalize folds Latin Extended-A Š', search.normalize('Škoda'), 'skoda');
  same('normalize folds Latin Extended-A Ł/ź', search.normalize('Łódź'), 'lodz');
  same('normalize folds Latin Extended-B ș', search.normalize('Știri'), 'stiri');
  same('normalize folds Latin Extended-B ǹ/ȩ', search.normalize('ǹȩ'), 'ne');
  same('normalize folds Latin-1 ð/þ', search.normalize('Þórð'), 'thord');
  same('normalize folds Vietnamese diacritics', search.normalize('Hà Nội'), 'ha noi');
  same('normalize ignores combining marks (NFD)',
    search.normalize('Müller'), 'muller');
  truthy('normalize NFD equals NFC',
    search.normalize('Müller') === search.normalize('Müller'),
    'NFD and NFC forms differ');
  same('normalize pre-maps İ (U+0130)', search.normalize('İstanbul'), 'istanbul');
  same('normalize NFD й equals NFC й',
    [search.normalize('й'), search.normalize('й')], ['y', 'y']);
  /* канонический порядок: седиль (ccc 202) перед бревисом (ccc 230)
     не мешает композиции И+breve -> Й; без NFC-предпрохода вторая
     запись распалась бы в «и» и дала 'i' вместо 'y' */
  same('normalize composes marks before folding',
    [search.normalize('Й̧'), search.normalize('Й̧')], ['y', 'y']);
  same('normalize keeps Greek letters', search.normalize('ΕΡΤ'), 'ερτ');
  truthy('normalize folds Greek final sigma',
    search.normalize('ΟΔΟΣ') === search.normalize('οδος'),
    'final sigma not folded');
  same('normalize keeps CJK', search.normalize('中央电视'), '中央电视');
  same('normalize keeps Hebrew', search.normalize('ערוץ'), 'ערוץ');
  same('normalize keeps Arabic', search.normalize('العربية'), 'العربية');
  same('normalize keeps Hangul', search.normalize('한국'), '한국');

  /* --- 2. tokens --------------------------------------------------------- */
  same('tokens splits and normalizes', search.tokens('НТВ, HD'), ['ntv', 'hd']);
  same('tokens lowercases and dedupes', search.tokens('нтв НТВ ntv'), ['ntv']);
  same('tokens punctuation only -> empty', search.tokens('  ,.!? '), []);
  same('tokens transliterates', search.tokens('Ёлка'), ['elka']);
  same('tokens mixed alphabet', search.tokens('nтв'), ['ntv']);
  same('tokens junk -> empty', [search.tokens(null), search.tokens(undefined)], [[], []]);

  /* --- 3. matchRanges ---------------------------------------------------- */
  same('ranges simple', search.matchRanges('НТВ HD', 'нтв'),
    [{ start: 0, end: 3 }]);
  same('ranges case-insensitive', search.matchRanges('NTV HD', 'NtV'),
    [{ start: 0, end: 3 }]);
  same('ranges several occurrences', search.matchRanges('НТВ и НТВ', 'нтв'),
    [{ start: 0, end: 3 }, { start: 6, end: 9 }]);
  same('ranges overlapping merge', search.matchRanges('ааа', 'аа'),
    [{ start: 0, end: 3 }]);
  same('ranges overlapping chain merge', search.matchRanges('abab', 'ab ba'),
    [{ start: 0, end: 4 }]);
  same('ranges multiple tokens', search.matchRanges('НТВ HD', 'нтв hd'),
    [{ start: 0, end: 3 }, { start: 4, end: 6 }]);
  same('ranges ё equals е', search.matchRanges('Ёлка', 'елка'),
    [{ start: 0, end: 4 }]);
  same('ranges translit gives no direct match', search.matchRanges('НТВ', 'ntv'), []);
  same('ranges duplicate token once', search.matchRanges('НТВ', 'нтв нтв'),
    [{ start: 0, end: 3 }]);
  same('ranges punctuation inside text', search.matchRanges('НТВ-HD', 'hd'),
    [{ start: 4, end: 6 }]);
  same('ranges empty query -> empty', search.matchRanges('НТВ', ''), []);
  same('ranges junk -> empty',
    [search.matchRanges(null, 'x'), search.matchRanges('x', null),
      search.matchRanges('abc', 'zzz')],
    [[], [], []]);
  same('ranges non-string text uses String()', search.matchRanges(12345, '23'),
    [{ start: 1, end: 3 }]);

  /* --- 3b. границы и нелатинские письменности --------------------------- */
  same('ranges adjacent tokens stay separate', search.matchRanges('ab', 'a b'),
    [{ start: 0, end: 1 }, { start: 1, end: 2 }]);
  same('ranges treat dot literally, not as regex', search.matchRanges('axb', 'a.b'),
    [{ start: 0, end: 1 }, { start: 2, end: 3 }]);
  same('ranges punctuation-only query -> empty', search.matchRanges('[HD]', '['), []);
  same('ranges duplicate folded tokens once', search.matchRanges('Ёлка', 'елка ёлка'),
    [{ start: 0, end: 4 }]);
  same('ranges NFD text maps back to original positions',
    search.matchRanges('Müller', 'Müller'), [{ start: 0, end: 7 }]);
  same('ranges İ stays inside the original string',
    search.matchRanges('İstanbul', 'İstanbul'), [{ start: 0, end: 8 }]);
  same('ranges Greek exact', search.matchRanges('ΕΡΤ', 'ΕΡΤ'),
    [{ start: 0, end: 3 }]);
  same('ranges CJK exact', search.matchRanges('中央电视', '中央电视'),
    [{ start: 0, end: 4 }]);
  var istanbulRanges = search.matchRanges('İstanbul', 'İstanbul');
  var rangeBoundsOk = istanbulRanges.length > 0;
  var rangeIndex;
  for (rangeIndex = 0; rangeIndex < istanbulRanges.length; rangeIndex++) {
    if (istanbulRanges[rangeIndex].start < 0 ||
        istanbulRanges[rangeIndex].end > 'İstanbul'.length ||
        istanbulRanges[rangeIndex].start >= istanbulRanges[rangeIndex].end) {
      rangeBoundsOk = false;
    }
  }
  truthy('ranges never exceed the original string', rangeBoundsOk,
    JSON.stringify(istanbulRanges));

  /* --- 4. searchChannels ------------------------------------------------ */
  var byNtv = search.searchChannels(CHANNELS, 'нтв');
  same('channels: Cyrillic query finds Cyrillic and Latin',
    channelIds(byNtv), ['ntv', 'ntv-hd', 'ntv-latin']);
  same('channels: equal scores keep input order',
    channelScores(byNtv), [3, 3, 3]);
  same('channels: field is name', channelFields(byNtv), ['name', 'name', 'name']);
  same('channels: ranges in the original name', resultAt(byNtv, 0).ranges,
    [{ start: 0, end: 3 }]);
  same('channels: translit match has no Cyrillic highlight',
    resultAt(byNtv, 2).ranges, []);

  var byLatin = search.searchChannels(CHANNELS, 'ntv');
  same('channels: Latin query finds НТВ through translit',
    channelIds(byLatin), ['ntv', 'ntv-hd', 'ntv-latin']);
  same('channels: translit match has no highlight on Cyrillic name',
    resultAt(byLatin, 0).ranges, []);
  same('channels: exact Latin name is highlighted', resultAt(byLatin, 2).ranges,
    [{ start: 0, end: 3 }]);

  same('channels: mixed alphabet query',
    channelIds(search.searchChannels(CHANNELS, 'nтв')),
    ['ntv', 'ntv-hd', 'ntv-latin']);

  var byNtvHd = search.searchChannels(CHANNELS, 'НТВ HD');
  same('channels: all tokens required (AND)', channelIds(byNtvHd), ['ntv-hd']);
  same('channels: AND score sums token hits', resultAt(byNtvHd, 0).score, 6);
  same('channels: AND ranges for both tokens', resultAt(byNtvHd, 0).ranges,
    [{ start: 0, end: 3 }, { start: 4, end: 6 }]);

  var byNews = search.searchChannels(CHANNELS, 'новости');
  same('channels: weights name > group > epg', channelIds(byNews),
    ['all', 'rbc', 'ntv', 'ntv-hd']);
  same('channels: weighted scores', channelScores(byNews), [6, 2, 1, 1]);
  same('channels: reported fields', channelFields(byNews),
    ['name', 'group', 'epg', 'epg']);
  same('channels: ranges follow reported field (name)', resultAt(byNews, 0).ranges,
    [{ start: 0, end: 7 }]);
  same('channels: ranges follow reported field (group)', resultAt(byNews, 1).ranges,
    [{ start: 0, end: 7 }]);
  same('channels: ranges follow reported field (epg)', resultAt(byNews, 2).ranges,
    [{ start: 9, end: 16 }]);

  var bySport = search.searchChannels(CHANNELS, 'спорт');
  same('channels: name weight beats group', channelIds(bySport),
    ['eurosport', 'match']);
  same('channels: score counts every matching field',
    channelScores(bySport), [5, 2]);
  same('channels: group ranges are on group text', resultAt(bySport, 1).ranges,
    [{ start: 0, end: 5 }]);
  same('channels: translit match without direct range',
    resultAt(bySport, 0).ranges, []);

  same('channels: includeGroup=false',
    channelIds(search.searchChannels(CHANNELS, 'спорт', { includeGroup: false })),
    ['eurosport']);
  var bySportNameOnly = search.searchChannels(CHANNELS, 'спорт', { includeGroup: false });
  same('channels: includeGroup=false score', resultAt(bySportNameOnly, 0).score, 3);
  same('channels: includeEpg=false drops epg-only match',
    search.searchChannels(CHANNELS, 'рынки', { includeEpg: false }).length, 0);
  same('channels: includeEpg=true keeps epg-only match',
    channelIds(search.searchChannels(CHANNELS, 'рынки')), ['rbc']);
  same('channels: includeEpg=false keeps name+group match',
    channelIds(search.searchChannels(CHANNELS, 'новости', { includeEpg: false })),
    ['all', 'rbc']);

  same('channels: whole word query', channelIds(search.searchChannels(CHANNELS, 'hd')),
    ['ntv-hd']);
  var byTv = search.searchChannels(CHANNELS, 'тв');
  same('channels: substring matching', channelIds(byTv),
    ['ntv', 'ntv-hd', 'match', 'ntv-latin']);
  same('channels: substring match adds group weight', channelScores(byTv),
    [5, 5, 3, 3]);
  same('channels: substring ranges off the name start', resultAt(byTv, 2).ranges,
    [{ start: 5, end: 7 }]);

  same('channels: limit',
    channelIds(search.searchChannels(CHANNELS, 'нтв', { limit: 2 })),
    ['ntv', 'ntv-hd']);
  same('channels: rank before limit',
    channelIds(search.searchChannels(CHANNELS, 'новости', { limit: 2 })),
    ['all', 'rbc']);

  var many = [];
  for (index = 1; index <= 60; index++) {
    many.push({ id: 'c' + index, name: 'Тест ' + index, group: '' });
  }
  var defaultLimited = search.searchChannels(many, 'тест');
  same('channels: default limit is 50', defaultLimited.length, 50);
  same('channels: default limit keeps input order',
    [idAt(defaultLimited, 0), idAt(defaultLimited, 49)], ['c1', 'c50']);
  same('channels: limit 0 falls back to default',
    search.searchChannels(many, 'тест', { limit: 0 }).length, 50);
  same('channels: fractional limit below 1 falls back to default',
    search.searchChannels(CHANNELS, 'нтв', { limit: 0.5 }).length, 3);
  same('channels: fractional limit is floored',
    search.searchChannels(CHANNELS, 'нтв', { limit: 1.5 }).length, 1);

  /* совпадение за пределами первых limit записей не должно теряться */
  var far = [];
  for (index = 1; index <= 60; index++) {
    far.push({ id: 'far' + index, name: 'Канал ' + index, group: '' });
  }
  far[55].name = 'Новости 24';
  same('channels: match beyond the first entries is found',
    channelIds(search.searchChannels(far, 'новости', { limit: 2 })), ['far56']);

  /* --- 4b. письменности и диакритики в поиске --------------------------- */
  same('channels: Latin Extended-A query finds name',
    channelIds(search.searchChannels([{ id: 'skoda', name: 'Škoda' }], 'skoda')),
    ['skoda']);
  same('channels: NFD name found by NFC query',
    channelIds(search.searchChannels([{ id: 'muller', name: 'Müller' }], 'Müller')),
    ['muller']);
  same('channels: Greek exact name search',
    channelIds(search.searchChannels([{ id: 'ert', name: 'ΕΡΤ' }], 'ΕΡΤ')), ['ert']);
  same('channels: CJK exact name search',
    channelIds(search.searchChannels([{ id: 'cctv', name: '中央电视' }], '中央电视')),
    ['cctv']);
  same('channels: Hebrew exact name search',
    channelIds(search.searchChannels([{ id: 'heb', name: 'ערוץ 1' }], 'ערוץ')), ['heb']);
  same('channels: Arabic exact name search',
    channelIds(search.searchChannels([{ id: 'ara', name: 'العربية' }], 'العربية')),
    ['ara']);
  same('channels: Armenian exact name search',
    channelIds(search.searchChannels([{ id: 'arm', name: 'Առաջին' }], 'Առաջին')),
    ['arm']);
  same('channels: Georgian exact name search',
    channelIds(search.searchChannels([{ id: 'geo', name: 'პირველი' }], 'პირველი')),
    ['geo']);
  var byIstanbul = search.searchChannels([{ id: 'ist', name: 'İstanbul' }], 'İstanbul');
  same('channels: İ name found', channelIds(byIstanbul), ['ist']);
  same('channels: İ ranges stay inside the name', resultAt(byIstanbul, 0).ranges,
    [{ start: 0, end: 8 }]);

  same('channels: AND failure -> empty',
    search.searchChannels(CHANNELS, 'нтв футбол').length, 0);
  same('channels: duplicate query tokens do not double score',
    channelScores(search.searchChannels(CHANNELS, 'нтв нтв')), [3, 3, 3]);

  var emptyQueries = ['', '   ', ',.!?', null, undefined];
  var emptyQueriesOk = true;
  for (index = 0; index < emptyQueries.length; index++) {
    if (search.searchChannels(CHANNELS, emptyQueries[index]).length !== 0) {
      emptyQueriesOk = false;
    }
  }
  truthy('channels: empty query -> []', emptyQueriesOk);

  var junkLists = [null, undefined, 'string', 42, {}];
  var junkListsOk = true;
  try {
    for (index = 0; index < junkLists.length; index++) {
      if (search.searchChannels(junkLists[index], 'нтв').length !== 0) {
        junkListsOk = false;
      }
    }
    if (search.searchChannels([null, undefined, 42, 'x', {}], 'x').length !== 0) {
      junkListsOk = false;
    }
  } catch (junkError) {
    junkListsOk = false;
  }
  truthy('channels: junk input never throws', junkListsOk);

  same('channels: non-object epg value is ignored',
    search.searchChannels(CHANNELS, 'junk').length, 0);
  check(resultAt(search.searchChannels(CHANNELS, 'нтв'), 0).channel === CHANNELS[0],
    'channels: result keeps object identity', 'not the same object');

  var junkOptions = [null, undefined, 'x', 42];
  var junkOptionsOk = true;
  for (index = 0; index < junkOptions.length; index++) {
    if (search.searchChannels(CHANNELS, 'нтв', junkOptions[index]).length !== 3) {
      junkOptionsOk = false;
    }
  }
  truthy('channels: junk options fall back to defaults', junkOptionsOk);

  /* --- 4c. подготовленный индекс ---------------------------------------- */
  var prepared = search.prepareChannels(CHANNELS);
  truthy('prepared: index has one entry per channel',
    prepared && prepared.entries && prepared.entries.length === CHANNELS.length);
  var preparedNtv = search.searchPrepared(prepared, 'нтв');
  same('prepared: same ids as searchChannels',
    channelIds(preparedNtv), channelIds(byNtv));
  same('prepared: same scores', channelScores(preparedNtv), channelScores(byNtv));
  same('prepared: same fields', channelFields(preparedNtv), channelFields(byNtv));
  same('prepared: same ranges',
    resultAt(preparedNtv, 0).ranges, resultAt(byNtv, 0).ranges);
  same('prepared: includeGroup=false',
    channelIds(search.searchPrepared(prepared, 'спорт', { includeGroup: false })),
    ['eurosport']);
  same('prepared: includeEpg=false drops epg-only match',
    search.searchPrepared(prepared, 'рынки', { includeEpg: false }).length, 0);
  same('prepared: limit applies after ranking',
    channelIds(search.searchPrepared(prepared, 'новости', { limit: 2 })),
    ['all', 'rbc']);
  same('prepared: empty query -> []', search.searchPrepared(prepared, '').length, 0);
  same('prepared: junk index -> []',
    [search.searchPrepared(null, 'нтв').length,
      search.searchPrepared({}, 'нтв').length], [0, 0]);
  same('prepared: junk query -> []',
    search.searchPrepared(prepared, null).length, 0);
  check(resultAt(search.searchPrepared(prepared, 'нтв'), 0).channel === CHANNELS[0],
    'prepared: result keeps object identity', 'not the same object');
  var junkPrepared = search.prepareChannels([null, 42, 'x', { id: 'ok', name: 'НТВ' }]);
  same('prepared: junk channels are skipped',
    channelIds(search.searchPrepared(junkPrepared, 'нтв')), ['ok']);
  truthy('prepared: null list -> empty index',
    search.prepareChannels(null).entries.length === 0);

  /* --- 5. searchProgrammes ---------------------------------------------- */
  var progNews = search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости');
  truthy('programmes: title weight beats desc, input order on ties',
    sameProgrammes(progNews,
      [PROGRAMMES[7], PROGRAMMES[0], PROGRAMMES[4], PROGRAMMES[6], PROGRAMMES[1]]));
  same('programmes: scores', programmeScores(progNews), [4, 3, 3, 3, 1]);
  check(resultAt(progNews, 0).channel === CHANNELS[0],
    'programmes: channel resolved by id', 'wrong channel object');
  same('programmes: unknown channel id -> null', resultAt(progNews, 2).channel, null);
  check(resultAt(progNews, 3).channel === CHANNELS[4],
    'programmes: channel object attached to programme', 'wrong channel object');
  check(resultAt(progNews, 0).programme === PROGRAMMES[7],
    'programmes: programme keeps object identity', 'not the same object');
  same('programmes: ranges in title', resultAt(progNews, 0).ranges,
    [{ start: 0, end: 7 }]);
  same('programmes: title ranges offset', resultAt(progNews, 1).ranges,
    [{ start: 9, end: 16 }]);
  same('programmes: desc-only match has no title ranges',
    resultAt(progNews, 4).ranges, []);
  same('programmes: result has no field property',
    typeof resultAt(progNews, 0).field, 'undefined');

  var progAnd = search.searchProgrammes(PROGRAMMES, CHANNELS, 'дневник новости');
  same('programmes: AND across title and desc', progAnd.length, 1);
  check(progAnd.length === 1 && progAnd[0].programme === PROGRAMMES[1] &&
    progAnd[0].score === 4,
    'programmes: AND score sums title and desc', 'wrong match or score');

  var windowed = search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости',
    { from: at(6, 30), to: at(7, 30) });
  truthy('programmes: window keeps overlapping programmes',
    sameProgrammes(windowed, [PROGRAMMES[0], PROGRAMMES[4], PROGRAMMES[1]]));

  var dateWindowed = search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости',
    { from: new Date(at(6, 30)), to: new Date(at(7, 30)) });
  truthy('programmes: Date window equals numeric window',
    sameProgrammes(dateWindowed, [PROGRAMMES[0], PROGRAMMES[4], PROGRAMMES[1]]));

  var toBoundary = search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости',
    { to: at(7) });
  truthy('programmes: window to is exclusive',
    sameProgrammes(toBoundary, [PROGRAMMES[0], PROGRAMMES[4]]));

  var fromBoundary = search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости',
    { from: at(9) });
  truthy('programmes: window from keeps zero-length at boundary',
    sameProgrammes(fromBoundary, [PROGRAMMES[7], PROGRAMMES[6]]));
  same('programmes: window from scores', programmeScores(fromBoundary), [4, 3]);

  var invalidTime = [{ channel: 'ntv', start: 'bad', stop: 'bad',
    title: 'Новости без времени', desc: '' }];
  same('programmes: invalid start dropped by window',
    search.searchProgrammes(invalidTime, CHANNELS, 'новости', { from: at(0) }).length, 0);

  var noTime = [{ channel: 'ntv', title: 'Новости без времени', desc: '' }];
  same('programmes: no start kept without window',
    search.searchProgrammes(noTime, CHANNELS, 'новости').length, 1);
  same('programmes: no start dropped with window',
    search.searchProgrammes(noTime, CHANNELS, 'новости', { from: at(0) }).length, 0);

  truthy('programmes: limit',
    sameProgrammes(search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости',
      { limit: 2 }), [PROGRAMMES[7], PROGRAMMES[0]]));
  same('programmes: fractional limit below 1 falls back to default',
    search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости', { limit: 0.5 }).length, 5);
  same('programmes: fractional limit is floored',
    search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости', { limit: 1.5 }).length, 1);

  var upperChannel = search.searchProgrammes(
    [{ channel: ' NTV ', title: 'Новости', desc: '' }], CHANNELS, 'новости');
  check(resultAt(upperChannel, 0).channel === CHANNELS[0],
    'programmes: channel id lookup is trimmed and case-insensitive',
    'wrong channel object');

  var tvgChannels = [{ id: 'x1', tvgId: 'epg-ntv', name: 'НТВ' }];
  var byTvg = search.searchProgrammes(
    [{ channel: 'EPG-NTV', title: 'Новости', desc: '' }], tvgChannels, 'новости');
  check(resultAt(byTvg, 0).channel === tvgChannels[0],
    'programmes: channel lookup falls back to tvgId', 'wrong channel object');

  var epgIdChannels = [{ id: 'x2', epgId: 'xml-ntv', name: 'НТВ' }];
  var byEpgId = search.searchProgrammes(
    [{ channel: 'XML-NTV', title: 'Новости', desc: '' }], epgIdChannels, 'новости');
  check(resultAt(byEpgId, 0).channel === epgIdChannels[0],
    'programmes: channel lookup falls back to epgId', 'wrong channel object');

  var nestedEpgChannels = [{ id: 'x3', epg: { channelId: 'xml-2' }, name: 'НТВ' }];
  var byNestedEpg = search.searchProgrammes(
    [{ channel: 'xml-2', title: 'Новости', desc: '' }], nestedEpgChannels, 'новости');
  check(resultAt(byNestedEpg, 0).channel === nestedEpgChannels[0],
    'programmes: channel lookup falls back to epg.channelId', 'wrong channel object');

  var protoChannels = [{ id: '__proto__', name: 'Ключ' }];
  var byProto = search.searchProgrammes(
    [{ channel: '__proto__', title: 'Новости', desc: '' }], protoChannels, 'новости');
  check(byProto.length === 1 && byProto[0].channel === protoChannels[0],
    'programmes: prototype-key id still resolves', 'channel dropped from index');

  same('programmes: missing channels -> null attachment',
    resultAt(search.searchProgrammes(PROGRAMMES, null, 'новости'), 0).channel, null);

  var progEmptyQueries = ['', '   ', '.,!', null];
  var progEmptyOk = true;
  for (index = 0; index < progEmptyQueries.length; index++) {
    if (search.searchProgrammes(PROGRAMMES, CHANNELS, progEmptyQueries[index]).length !== 0) {
      progEmptyOk = false;
    }
  }
  truthy('programmes: empty query -> []', progEmptyOk);

  var progJunkOk = true;
  try {
    if (search.searchProgrammes(null, CHANNELS, 'новости').length !== 0) {
      progJunkOk = false;
    }
    if (search.searchProgrammes('nope', CHANNELS, 'новости').length !== 0) {
      progJunkOk = false;
    }
    if (search.searchProgrammes([null, undefined, 42, 'x', {}], CHANNELS,
      'новости').length !== 0) {
      progJunkOk = false;
    }
  } catch (progJunkError) {
    progJunkOk = false;
  }
  truthy('programmes: junk input never throws', progJunkOk);

  same('programmes: junk options fall back to defaults',
    search.searchProgrammes(PROGRAMMES, CHANNELS, 'новости', 'x').length, 5);

  /* --- 6. запасной путь без String#normalize ---------------------------- */
  if (sourceText) {
    var fallbackSearch = loadModuleWithoutNormalize(sourceText);
    same('fallback: NFD marks ignored without String#normalize',
      fallbackSearch.normalize('Müller'), 'muller');
    same('fallback: Extended-A still folds without String#normalize',
      fallbackSearch.normalize('Škoda'), 'skoda');
    same('fallback: NFD channel found by NFC query without String#normalize',
      channelIds(fallbackSearch.searchChannels(
        [{ id: 'm', name: 'Müller' }], 'Müller')), ['m']);
    same('fallback: İ ranges stay inside the string without String#normalize',
      fallbackSearch.matchRanges('İstanbul', 'İstanbul'), [{ start: 0, end: 8 }]);
  }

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
    name: 'normalize keeps the original case',
    search: 'character = lowerChar(text.charAt(index));',
    replace: 'character = text.charAt(index);'
  },
  {
    name: 'Cyrillic в transliterates to x',
    search: "'в': 'v',",
    replace: "'в': 'x',"
  },
  {
    name: 'ё transliterates to o',
    search: "'ё': 'e',",
    replace: "'ё': 'o',"
  },
  {
    name: 'Latin-1 ð folds to x',
    search: "'ð': 'd',",
    replace: "'ð': 'x',"
  },
  {
    name: 'Latin Extended-A š folds to x',
    search: "'š': 's',",
    replace: "'š': 'x',"
  },
  {
    name: 'Latin Extended-B ș folds to x',
    search: "'ș': 's',",
    replace: "'ș': 'x',"
  },
  {
    name: 'Vietnamese ộ folds to x',
    search: "addFoldRange(CHAR_MAP, 0x1ECD, 2, 12, 'o');",
    replace: "addFoldRange(CHAR_MAP, 0x1ECD, 2, 12, 'x');"
  },
  {
    name: 'Latin Extended-B ȩ folds to x',
    search: "'ȩ': 'e',",
    replace: "'ȩ': 'x',"
  },
  {
    name: 'NFC pre-pass disabled',
    search: "if (typeof text.normalize !== 'function') {",
    replace: 'if (true) {'
  },
  {
    name: 'combining marks kept in normalize',
    search: '        if (isCombiningMark(code)) {\n' +
      '          continue;\n' +
      '        }\n' +
      '        character = lowerChar(text.charAt(index));',
    replace: '        character = lowerChar(text.charAt(index));'
  },
  {
    name: 'combining marks kept in range folding',
    search: '      if (isCombiningMark(text.charCodeAt(index))) {\n' +
      '        continue;\n' +
      '      }\n' +
      '      piece = foldPiece(text.charAt(index));',
    replace: '      piece = foldPiece(text.charAt(index));'
  },
  {
    name: 'İ is not pre-mapped',
    search: "if (character === 'İ') {",
    replace: 'if (false) {'
  },
  {
    name: 'Greek letters are boundaries',
    search: '      (code >= 0x0370 && code <= 0x03FF && code !== 0x0374 && code !== 0x0375 &&\n' +
      '        code !== 0x037E && code !== 0x0384 && code !== 0x0385 && code !== 0x0387) ||',
    replace: '      (false) ||'
  },
  {
    name: 'Armenian letters are boundaries',
    search: '      (code >= 0x0531 && code <= 0x0587) ||',
    replace: '      (false) ||'
  },
  {
    name: 'Hebrew letters are boundaries',
    search: '      (code >= 0x05D0 && code <= 0x05EA) ||',
    replace: '      (false) ||'
  },
  {
    name: 'Georgian letters are boundaries',
    search: '      (code >= 0x10A0 && code <= 0x10FA) ||',
    replace: '      (false) ||'
  },
  {
    name: 'Arabic letters are boundaries',
    search: '      (code >= 0x0621 && code <= 0x063F) ||',
    replace: '      (false) ||'
  },
  {
    name: 'CJK letters are boundaries',
    search: '      (code >= 0x4E00 && code <= 0x9FFF) ||',
    replace: '      (false) ||'
  },
  {
    name: 'name weight lowered to group weight',
    search: 'var NAME_WEIGHT = 3;',
    replace: 'var NAME_WEIGHT = 2;'
  },
  {
    name: 'desc weight raised to title weight',
    search: 'var DESC_WEIGHT = 1;',
    replace: 'var DESC_WEIGHT = 2;'
  },
  {
    name: 'includeGroup ignored',
    search: "buildField('group', group, GROUP_WEIGHT, 'includeGroup')",
    replace: "buildField('group', group, GROUP_WEIGHT, '')"
  },
  {
    name: 'includeEpg ignored',
    search: "buildField('epg', epg, EPG_WEIGHT, 'includeEpg')",
    replace: "buildField('epg', epg, EPG_WEIGHT, '')"
  },
  {
    name: 'AND relaxed to OR',
    search: 'matched: foundCount === queryTokens.length,',
    replace: 'matched: foundCount >= 0,'
  },
  {
    name: 'limit ignored',
    search: 'if (results.length >= limit) {',
    replace: 'if (false) {'
  },
  {
    name: 'fractional limit accepted',
    search: 'options.limit >= 1) {',
    replace: 'options.limit > 0) {'
  },
  {
    name: 'empty query accepted by the search engine',
    search: 'if (queryTokens.length === 0) {',
    replace: 'if (false) {'
  },
  {
    name: 'scan stops before the first entries only',
    search: '    var info;\n    for (index = 0; index < list.length; index++) {',
    replace: '    var info;\n    for (index = 0; index < 50; index++) {'
  },
  {
    name: 'ranges haystack not case-folded',
    search: 'var lower = lowerChar(character);',
    replace: 'var lower = character;'
  },
  {
    name: 'overlapping occurrences skipped',
    search: 'from = position + 1;',
    replace: 'from = position + token.length;'
  },
  {
    name: 'overlapping ranges not merged',
    search: 'if (merged.length && current.start < merged[merged.length - 1].end) {',
    replace: 'if (false) {'
  },
  {
    name: 'adjacent ranges merged as overlapping',
    search: 'if (merged.length && current.start < merged[merged.length - 1].end) {',
    replace: 'if (merged.length && current.start <= merged[merged.length - 1].end) {'
  },
  {
    name: 'window end inclusive',
    search: 'if (to !== null && start >= to) {',
    replace: 'if (to !== null && start > to) {'
  },
  {
    name: 'Date window ignored',
    search: 'if (value && typeof value.getTime === \'function\') {',
    replace: 'if (false) {'
  },
  {
    name: 'zero-length programme at window start dropped',
    search: 'if (end === start && start >= from) {',
    replace: 'if (false) {'
  },
  {
    name: 'prototype-key ids dropped from index',
    search: 'var map = Object.create(null);',
    replace: 'var map = {};'
  },
  {
    name: 'prepared index stores no normalized fields',
    search: 'info: describeChannel(channel),',
    replace: 'info: { fields: [], texts: {} },'
  },
  {
    name: 'duplicate query tokens kept',
    search: 'if (!hasOwn(seen, part)) {',
    replace: 'if (true) {'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(loadModule(source), source);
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
      result = runSuite(loadModule(mutated), mutated);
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
  var result = runSuite(loadModule(source), source);
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
