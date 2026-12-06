/*
 * js/search.js — Orbit IPTV: поиск по каналам и программам.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 *
 * API (window.OrbitSearch):
 *
 *   normalize(text) -> string
 *       Нижний регистр, ё→е, пунктуация и лишние пробелы схлопываются в один
 *       пробел, кириллица транслитерируется в латиницу:
 *       а a, б b, в v, г g, д d, е/ё e, ж zh, з z, и i, й y, к k, л l, м m,
 *       н n, о o, п p, р r, с s, т t, у u, ф f, х h, ц c, ч ch, ш sh, щ sch,
 *       ъ/ь отбрасываются, ы y, э e, ю yu, я ya; і/ї i, є e, ґ g, ў u.
 *       Латиница с диакритикой складывается к базовой букве (ü→u, ß→ss,
 *       Š→s, Ł→l, ș→s, ð→d, þ→th). Вход сначала приводится к NFC, если
 *       String#normalize доступен (Chromium 38: да); затем комбинируемые
 *       диакритические знаки (U+0300–U+036F и другие Mark-блоки)
 *       игнорируются, поэтому NFD и NFC дают одну и ту же строку. Буквы
 *       других письменностей (греческая, армянская, грузинская, иврит,
 *       арабица, деванагари, тайская, CJK, хангыль) сохраняются как буквы
 *       слова, а не превращаются в границы.
 *       Поэтому 'НТВ', 'ntv' и 'nтв' дают одну строку 'ntv'.
 *
 *   tokens(query) -> string[]
 *       Нормализованные слова запроса, без повторов; пустой запрос → [].
 *
 *   matchRanges(text, query) -> [{ start, end }]
 *       Позиции для подсветки в ИСХОДНОЙ строке text, end не включается:
 *       без учёта регистра, ё и е равны; каждое вхождение каждого слова,
 *       включая перекрывающиеся; перекрытия слиты в один диапазон.
 *       Позиции всегда лежат внутри исходной строки (end <= text.length),
 *       в том числе для İ (U+0130), раскрывающейся при lower-case.
 *       Транслит здесь не применяется — только прямые совпадения, поэтому
 *       matchRanges('НТВ', 'ntv') === [] (канал при этом находится: сравнение
 *       идёт по normalize).
 *
 *   searchChannels(channels, query, options)
 *       -> [{ channel, score, field, ranges }]
 *       Поля и веса: name 3, group 2, epg.title 1. Слово найдено, если его
 *       нормализованная форма входит в нормализованное поле (подстрока).
 *       Нужны ВСЕ слова запроса (AND); слова могут быть в разных полях.
 *       score = сумма по полям (вес × число разных слов, найденных в поле).
 *       field — самое приоритетное поле, где нашлось хотя бы одно слово
 *       ('name' | 'group' | 'epg'); ranges — позиции в тексте этого поля.
 *       Сортировка: score по убыванию, при равенстве — исходный порядок.
 *       options: limit (по умолчанию 50; принимается limit >= 1, дробь
 *       усекается: 1.5 → 1, а 0.5 — как отсутствующий), includeGroup (true),
 *       includeEpg (true).
 *       Пустой запрос → []. Ничего не бросает.
 *
 *   prepareChannels(channels) -> prepared
 *       Заранее нормализует name/group/epg.title каждого канала. Индекс
 *       неизменяем: после загрузки плейлиста или обновления EPG его нужно
 *       построить заново. Для списков в тысячи каналов app.js должен звать
 *       prepareChannels один раз и searchPrepared на каждый ввод.
 *
 *   searchPrepared(prepared, query, options) -> [{ channel, score, field, ranges }]
 *       Те же результаты, что searchChannels для того же списка на момент
 *       prepareChannels, но без повторной нормализации полей.
 *
 *   searchProgrammes(programmes, channels, query, options)
 *       -> [{ programme, channel, score, ranges }]
 *       Поля и веса: title 3, desc 1, AND по обоим. channel — объект из
 *       channels, у которого id, tvgId, epgId или epg.channelId совпал с
 *       programme.channel без регистра; иначе null. ranges — позиции в
 *       programme.title (совпадение только в desc подсветки в заголовке
 *       не даёт).
 *       options: limit (как у searchChannels), from, to — окно в epoch ms
 *       (или Date): остаются программы, пересекающиеся с [from, to);
 *       программа нулевой длины (stop = start) попадает в окно, если
 *       start >= from. Программа без валидного start при заданном окне
 *       отбрасывается.
 *
 * Проверки: node tests/search.test.js ./js/search.js
 * Саботаж:  node tests/search.test.js ./js/search.js --self-test
 */
(function (root) {
  'use strict';

  var NAME_WEIGHT = 3;
  var GROUP_WEIGHT = 2;
  var EPG_WEIGHT = 1;
  var TITLE_WEIGHT = 3;
  var DESC_WEIGHT = 1;
  var DEFAULT_LIMIT = 50;

  /* Один канонический алфавит для сравнения: кириллица -> латиница,
     латинские диакритики -> базовая буква. Обратное направление работает
     потому, что обе стороны сравнения проходят через одну и ту же функцию. */
  var CHAR_MAP = {
    /* кириллица -> латиница */
    'а': 'a', 'б': 'b', 'в': 'v', 'г': 'g', 'д': 'd', 'е': 'e', 'ё': 'e',
    'ж': 'zh', 'з': 'z', 'и': 'i', 'й': 'y', 'к': 'k', 'л': 'l', 'м': 'm',
    'н': 'n', 'о': 'o', 'п': 'p', 'р': 'r', 'с': 's', 'т': 't', 'у': 'u',
    'ф': 'f', 'х': 'h', 'ц': 'c', 'ч': 'ch', 'ш': 'sh', 'щ': 'sch',
    'ъ': '', 'ы': 'y', 'ь': '', 'э': 'e', 'ю': 'yu', 'я': 'ya',
    'і': 'i', 'ї': 'i', 'є': 'e', 'ґ': 'g', 'ў': 'u',
    /* кириллица сверх русского набора: сербская, македонская, украинская */
    'ђ': 'dj', 'ѓ': 'gj', 'ѕ': 'dz', 'ј': 'j', 'љ': 'lj', 'њ': 'nj',
    'ћ': 'c', 'ќ': 'kj', 'џ': 'dz', 'ѐ': 'e', 'ѝ': 'i',
    /* латиница Latin-1 (кроме знаков × и ÷) */
    'à': 'a', 'á': 'a', 'â': 'a', 'ã': 'a', 'ä': 'a', 'å': 'a', 'æ': 'ae',
    'ç': 'c', 'è': 'e', 'é': 'e', 'ê': 'e', 'ë': 'e',
    'ì': 'i', 'í': 'i', 'î': 'i', 'ï': 'i', 'ð': 'd', 'ñ': 'n',
    'ò': 'o', 'ó': 'o', 'ô': 'o', 'õ': 'o', 'ö': 'o', 'ø': 'o',
    'ù': 'u', 'ú': 'u', 'û': 'u', 'ü': 'u',
    'ý': 'y', 'þ': 'th', 'ÿ': 'y', 'ß': 'ss', 'œ': 'oe',
    /* латиница Latin Extended-A */
    'ā': 'a', 'ă': 'a', 'ą': 'a', 'ć': 'c', 'ĉ': 'c', 'ċ': 'c', 'č': 'c',
    'ď': 'd', 'đ': 'd', 'ē': 'e', 'ĕ': 'e', 'ė': 'e', 'ę': 'e', 'ě': 'e',
    'ĝ': 'g', 'ğ': 'g', 'ġ': 'g', 'ģ': 'g', 'ĥ': 'h', 'ħ': 'h',
    'ĩ': 'i', 'ī': 'i', 'ĭ': 'i', 'į': 'i', 'ı': 'i', 'ĳ': 'ij', 'ĵ': 'j',
    'ķ': 'k', 'ĸ': 'k',
    'ĺ': 'l', 'ļ': 'l', 'ľ': 'l', 'ŀ': 'l', 'ł': 'l',
    'ń': 'n', 'ņ': 'n', 'ň': 'n', 'ŉ': 'n', 'ŋ': 'n',
    'ō': 'o', 'ŏ': 'o', 'ő': 'o',
    'ŕ': 'r', 'ŗ': 'r', 'ř': 'r',
    'ś': 's', 'ŝ': 's', 'ş': 's', 'š': 's', 'ſ': 's',
    'ţ': 't', 'ť': 't', 'ŧ': 't',
    'ũ': 'u', 'ū': 'u', 'ŭ': 'u', 'ů': 'u', 'ű': 'u', 'ų': 'u',
    'ŵ': 'w', 'ŷ': 'y',
    'ź': 'z', 'ż': 'z', 'ž': 'z',
    /* латиница Latin Extended-B (выборочно: диакритики, встречающиеся в именах) */
    'ƀ': 'b', 'ƃ': 'b', 'ƈ': 'c', 'ƌ': 'd', 'ƒ': 'f',
    'ƚ': 'l', 'ƞ': 'n', 'ƭ': 't', 'ƿ': 'w',
    'ǆ': 'dz', 'ǉ': 'lj', 'ǌ': 'nj', 'ǳ': 'dz',
    'ǰ': 'j', 'ǵ': 'g', 'ǧ': 'g', 'ǥ': 'g', 'ǩ': 'k', 'ǫ': 'o', 'ǭ': 'o',
    'ǯ': 'dz', 'ǎ': 'a', 'ǐ': 'i', 'ǒ': 'o', 'ǔ': 'u', 'ǹ': 'n',
    'ǖ': 'u', 'ǘ': 'u', 'ǚ': 'u', 'ǜ': 'u',
    'ǟ': 'a', 'ǡ': 'a', 'ǣ': 'ae', 'ǻ': 'a', 'ǽ': 'ae', 'ǿ': 'o',
    'ȁ': 'a', 'ȃ': 'a', 'ȅ': 'e', 'ȇ': 'e', 'ȉ': 'i', 'ȋ': 'i',
    'ȍ': 'o', 'ȏ': 'o', 'ȑ': 'r', 'ȓ': 'r', 'ȕ': 'u', 'ȗ': 'u',
    'ȝ': 'y', 'ȟ': 'h', 'ȣ': 'ou', 'ȥ': 'z', 'ȧ': 'a', 'ȩ': 'e',
    'ȫ': 'o', 'ȭ': 'o', 'ȯ': 'o', 'ȱ': 'o', 'ȴ': 'l', 'ȵ': 'n', 'ȶ': 't',
    'ș': 's', 'ț': 't', 'ȳ': 'y', 'ȷ': 'j', 'ȼ': 'c', 'ɇ': 'e', 'ɉ': 'j',
    'ɍ': 'r', 'ɏ': 'y',
    /* греческий: тоносы, диалитика и конечная сигма */
    'ά': 'α', 'έ': 'ε', 'ή': 'η', 'ί': 'ι', 'ό': 'ο', 'ύ': 'υ', 'ώ': 'ω',
    'ϊ': 'ι', 'ϋ': 'υ', 'ΐ': 'ι', 'ΰ': 'υ', 'ς': 'σ'
  };

  /* Вьетнамская латиница (Latin Extended Additional, 1EA0–1EF9) строится
     диапазонами: буквы идут парами «заглавная, строчная», нижнему регистру
     нужны только нечётные коды. */
  function addFoldRange(map, from, step, count, value) {
    var index;
    for (index = 0; index < count; index++) {
      map[String.fromCharCode(from + index * step)] = value;
    }
  }

  addFoldRange(CHAR_MAP, 0x1EA1, 2, 12, 'a');
  addFoldRange(CHAR_MAP, 0x1EB9, 2, 8, 'e');
  addFoldRange(CHAR_MAP, 0x1EC9, 2, 2, 'i');
  addFoldRange(CHAR_MAP, 0x1ECD, 2, 12, 'o');
  addFoldRange(CHAR_MAP, 0x1EE5, 2, 7, 'u');
  addFoldRange(CHAR_MAP, 0x1EF3, 2, 4, 'y');

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function toText(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value);
  }

  function isTrimSpace(code) {
    return code === 32 || code === 9 || code === 10 || code === 13 ||
      code === 0x00A0 || code === 0xFEFF;
  }

  function trimText(value) {
    var text = toText(value);
    var start = 0;
    var end = text.length;
    while (start < end && isTrimSpace(text.charCodeAt(start))) {
      start++;
    }
    while (end > start && isTrimSpace(text.charCodeAt(end - 1))) {
      end--;
    }
    return text.slice(start, end);
  }

  function isList(value) {
    return !!value && typeof value === 'object' && typeof value.length === 'number';
  }

  /* -------------------------------------------------------------------------
   * 0. Классы символов
   * ---------------------------------------------------------------------- */

  /* Комбинируемые знаки (Mn/Mc-диакритика) не несут буквы: NFD-строка
     'Müller' должна читаться как 'Müller'. */
  function isCombiningMark(code) {
    return (code >= 0x0300 && code <= 0x036F) ||
      (code >= 0x0483 && code <= 0x0489) ||
      (code >= 0x0610 && code <= 0x061A) ||
      (code >= 0x064B && code <= 0x065F) ||
      code === 0x0670 ||
      (code >= 0x06D6 && code <= 0x06DC) ||
      (code >= 0x06DF && code <= 0x06E4) ||
      (code >= 0x06E7 && code <= 0x06E8) ||
      (code >= 0x06EA && code <= 0x06ED) ||
      (code >= 0x1AB0 && code <= 0x1AFF) ||
      (code >= 0x1DC0 && code <= 0x1DFF) ||
      (code >= 0x20D0 && code <= 0x20FF) ||
      (code >= 0xFE00 && code <= 0xFE0F) ||
      (code >= 0xFE20 && code <= 0xFE2F);
  }

  /* Буквы и цифры, которые остаются в слове. Пунктуация, пробелы и символы
     сюда не входят и служат границей слова. Кириллица, греческий, иврит,
     арабица, деванагари, тайский, CJK и хангыль сохраняются как есть —
     латинского транслита для них нет. */
  function isWordCode(code) {
    return (code >= 48 && code <= 57) ||
      (code >= 97 && code <= 122) ||
      (code >= 0x00C0 && code <= 0x00FF && code !== 0x00D7 && code !== 0x00F7) ||
      (code >= 0x0100 && code <= 0x024F) ||
      (code >= 0x0370 && code <= 0x03FF && code !== 0x0374 && code !== 0x0375 &&
        code !== 0x037E && code !== 0x0384 && code !== 0x0385 && code !== 0x0387) ||
      (code >= 0x0400 && code <= 0x052F) ||
      (code >= 0x0531 && code <= 0x0587) ||
      (code >= 0x05D0 && code <= 0x05EA) ||
      (code >= 0x05F0 && code <= 0x05F2) ||
      (code >= 0x0621 && code <= 0x063F) ||
      (code >= 0x0640 && code <= 0x064A) ||
      (code >= 0x0660 && code <= 0x0669) ||
      (code >= 0x066E && code <= 0x066F) ||
      (code >= 0x0671 && code <= 0x06D3) ||
      code === 0x06D5 ||
      (code >= 0x06EE && code <= 0x06EF) ||
      (code >= 0x06F0 && code <= 0x06F9) ||
      (code >= 0x06FA && code <= 0x06FC) ||
      code === 0x06FF ||
      (code >= 0x0900 && code <= 0x097F && code !== 0x0964 && code !== 0x0965 &&
        code !== 0x0970) ||
      (code >= 0x0E00 && code <= 0x0E7F && code !== 0x0E4F &&
        code !== 0x0E5A && code !== 0x0E5B) ||
      (code >= 0x10A0 && code <= 0x10FA) ||
      (code >= 0x10FC && code <= 0x10FF) ||
      (code >= 0x1100 && code <= 0x11FF) ||
      (code >= 0x1E00 && code <= 0x1EFF) ||
      (code >= 0x1F00 && code <= 0x1FFF &&
        code !== 0x1FBD && !(code >= 0x1FBF && code <= 0x1FC1) &&
        !(code >= 0x1FCD && code <= 0x1FCF) &&
        !(code >= 0x1FDD && code <= 0x1FDF) &&
        !(code >= 0x1FED && code <= 0x1FEF) &&
        !(code >= 0x1FFD && code <= 0x1FFE)) ||
      (code >= 0x2E80 && code <= 0x2EFF) ||
      (code >= 0x2F00 && code <= 0x2FDF) ||
      (code >= 0x3041 && code <= 0x309F) ||
      (code >= 0x30A1 && code <= 0x30FA) ||
      (code >= 0x30FC && code <= 0x30FF) ||
      (code >= 0x31F0 && code <= 0x31FF) ||
      (code >= 0x3400 && code <= 0x4DBF) ||
      (code >= 0x4E00 && code <= 0x9FFF) ||
      (code >= 0xA960 && code <= 0xA97F) ||
      (code >= 0xAC00 && code <= 0xD7AF) ||
      (code >= 0xF900 && code <= 0xFAFF);
  }

  /* -------------------------------------------------------------------------
   * 1. Нормализация и токены
   * ---------------------------------------------------------------------- */

  /* NFC-предпроход: канонически эквивалентные записи (NFD и NFC) сводятся
     к одной форме. В Chromium 38 String#normalize есть (Chrome 34+); если
     его нет, остаётся ручная свёртка с игнорированием Mark-блоков. */
  function composeText(value) {
    var text = toText(value);
    if (typeof text.normalize !== 'function') {
      return text;
    }
    try {
      return text.normalize('NFC');
    } catch (error) {
      return text;
    }
  }

  /* Понижение регистра одного символа. İ (U+0130) в Unicode раскрывается
     в 'i' + U+0307; нам нужна позиция 1:1, поэтому заменяем её заранее. */
  function lowerChar(character) {
    if (character === 'İ') {
      return 'i';
    }
    return character.toLowerCase();
  }

  function normalize(value) {
    var result = '';
    try {
      var text = composeText(value);
      var index;
      var code;
      var character;
      for (index = 0; index < text.length; index++) {
        code = text.charCodeAt(index);
        if (isCombiningMark(code)) {
          continue;
        }
        character = lowerChar(text.charAt(index));
        if (character.length !== 1) {
          /* других раскрытий в lower-case нет; подстраховка */
          character = character.charAt(0);
        }
        /* NFD: «и» + breve — это «й», а не «и» */
        if (character === 'и' && text.charCodeAt(index + 1) === 0x0306) {
          result += 'y';
          index = index + 1;
          continue;
        }
        if (hasOwn(CHAR_MAP, character)) {
          result += CHAR_MAP[character];
          continue;
        }
        if (isWordCode(character.charCodeAt(0))) {
          result += character;
          continue;
        }
        /* пунктуация, пробелы, символы — граница слова */
        if (result && result.charAt(result.length - 1) !== ' ') {
          result += ' ';
        }
      }
      while (result && result.charAt(result.length - 1) === ' ') {
        result = result.slice(0, -1);
      }
    } catch (error) {
      return '';
    }
    return result;
  }

  function tokens(query) {
    var out = [];
    try {
      var normalized = normalize(query);
      if (!normalized) {
        return out;
      }
      var parts = normalized.split(' ');
      var seen = {};
      var index;
      var part;
      for (index = 0; index < parts.length; index++) {
        part = parts[index];
        if (!part) {
          continue;
        }
        if (!hasOwn(seen, part)) {
          seen[part] = true;
          out.push(part);
        }
      }
    } catch (error) {
      return [];
    }
    return out;
  }

  /* -------------------------------------------------------------------------
   * 2. Подсветка: только прямые совпадения в исходной строке
   * ---------------------------------------------------------------------- */

  /* Свёртка для подсветки: регистр и ё/е, без транслита. Возвращает строку
     и карту «позиция в свёрнутой строке -> позиция в исходной», чтобы
     диапазоны никогда не выходили за длину исходного текста. */
  function foldPiece(character) {
    var lower = lowerChar(character);
    return lower === 'ё' ? 'е' : lower;
  }

  function foldForRanges(text) {
    var folded = '';
    var positions = [];
    var index;
    var piece;
    var pieceIndex;
    for (index = 0; index < text.length; index++) {
      if (isCombiningMark(text.charCodeAt(index))) {
        continue;
      }
      piece = foldPiece(text.charAt(index));
      for (pieceIndex = 0; pieceIndex < piece.length; pieceIndex++) {
        folded += piece.charAt(pieceIndex);
        positions.push(index);
      }
    }
    return { text: folded, positions: positions };
  }

  function rangeTokens(text) {
    var out = [];
    var current = '';
    var index;
    for (index = 0; index < text.length; index++) {
      if (isWordCode(text.charCodeAt(index))) {
        current += text.charAt(index);
      } else if (current) {
        out.push(current);
        current = '';
      }
    }
    if (current) {
      out.push(current);
    }
    return out;
  }

  function mergeRanges(ranges) {
    var merged = [];
    var index;
    var current;
    for (index = 0; index < ranges.length; index++) {
      current = ranges[index];
      if (merged.length && current.start < merged[merged.length - 1].end) {
        if (current.end > merged[merged.length - 1].end) {
          merged[merged.length - 1].end = current.end;
        }
      } else {
        merged.push({ start: current.start, end: current.end });
      }
    }
    return merged;
  }

  function matchRanges(text, query) {
    var ranges = [];
    try {
      var original = toText(text);
      var folded = foldForRanges(original);
      var haystack = folded.text;
      var positions = folded.positions;
      var queryText = foldForRanges(toText(query)).text;
      if (!haystack || !queryText) {
        return ranges;
      }
      var rawTokens = rangeTokens(queryText);
      var seen = {};
      var tokenIndex;
      var token;
      var from;
      var position;
      var start;
      var end;
      for (tokenIndex = 0; tokenIndex < rawTokens.length; tokenIndex++) {
        token = rawTokens[tokenIndex];
        if (!token || hasOwn(seen, token)) {
          continue;
        }
        seen[token] = true;
        from = 0;
        while (from <= haystack.length - token.length) {
          position = haystack.indexOf(token, from);
          if (position < 0) {
            break;
          }
          start = positions[position];
          end = positions[position + token.length - 1] + 1;
          ranges.push({ start: start, end: end });
          /* +1, а не +length: иначе перекрывающиеся вхождения теряются */
          from = position + 1;
        }
      }
      ranges.sort(function (left, right) {
        if (left.start !== right.start) {
          return left.start - right.start;
        }
        return left.end - right.end;
      });
      return mergeRanges(ranges);
    } catch (error) {
      return [];
    }
  }

  /* -------------------------------------------------------------------------
   * 3. Оценка полей
   * ---------------------------------------------------------------------- */

  /* Поле описания. normalized считается один раз: в обычном поиске — при
     describe, в подготовленном индексе — при prepareChannels. */
  function buildField(name, text, weight, option) {
    return {
      name: name,
      text: text,
      normalized: normalize(text),
      weight: weight,
      option: option || ''
    };
  }

  function evaluateFields(fields, queryTokens, settings) {
    var foundCount = 0;
    var total = 0;
    var bestField = '';
    var bestWeight = 0;
    var found = [];
    var index;
    var tokenIndex;
    var field;
    var normalized;
    var hits;
    for (index = 0; index < queryTokens.length; index++) {
      found.push(false);
    }
    for (index = 0; index < fields.length; index++) {
      field = fields[index];
      if (!field) {
        continue;
      }
      if (field.option && settings && settings[field.option] === false) {
        continue;
      }
      normalized = field.normalized || '';
      hits = 0;
      for (tokenIndex = 0; tokenIndex < queryTokens.length; tokenIndex++) {
        if (normalized && normalized.indexOf(queryTokens[tokenIndex]) >= 0) {
          hits = hits + 1;
          found[tokenIndex] = true;
        }
      }
      if (hits > 0) {
        total = total + hits * field.weight;
        if (field.weight > bestWeight) {
          bestWeight = field.weight;
          bestField = field.name;
        }
      }
    }
    for (index = 0; index < found.length; index++) {
      if (found[index]) {
        foundCount = foundCount + 1;
      }
    }
    return {
      matched: foundCount === queryTokens.length,
      score: total,
      field: bestField
    };
  }

  /* -------------------------------------------------------------------------
   * 4. Общий движок поиска
   * ---------------------------------------------------------------------- */

  function limitOf(options) {
    if (options && typeof options === 'object' &&
        typeof options.limit === 'number' && isFinite(options.limit) &&
        options.limit >= 1) {
      return Math.floor(options.limit);
    }
    return DEFAULT_LIMIT;
  }

  function fieldText(info, name) {
    if (info.texts && hasOwn(info.texts, name)) {
      return info.texts[name];
    }
    return '';
  }

  /* Собирает записи один раз: item + нормализованное описание + исходный
     порядок. Для programmes описание может отбросить запись (окно времени). */
  function collectEntries(items, describe) {
    var entries = [];
    var list = isList(items) ? items : [];
    var index;
    var item;
    var info;
    for (index = 0; index < list.length; index++) {
      item = list[index];
      if (!item || typeof item !== 'object') {
        continue;
      }
      info = describe(item);
      if (!info) {
        continue;
      }
      entries.push({ item: item, info: info, order: index });
    }
    return entries;
  }

  function searchEntries(entries, query, queryTokens, options, pack) {
    var results = [];
    var ranked = [];
    var index;
    var entry;
    var evaluation;
    var text;
    var fieldName;
    var limit;
    if (queryTokens.length === 0) {
      return results;
    }
    limit = limitOf(options);
    for (index = 0; index < entries.length; index++) {
      entry = entries[index];
      evaluation = evaluateFields(entry.info.fields, queryTokens, options);
      if (!evaluation.matched) {
        continue;
      }
      ranked.push({
        entry: entry,
        field: evaluation.field,
        score: evaluation.score
      });
    }
    /* order в компараторе: сортировка V8 в Chromium 38 нестабильна,
       а при равном score нужен исходный порядок */
    ranked.sort(function (left, right) {
      if (right.score !== left.score) {
        return right.score - left.score;
      }
      return left.entry.order - right.entry.order;
    });
    for (index = 0; index < ranked.length; index++) {
      if (results.length >= limit) {
        break;
      }
      entry = ranked[index].entry;
      fieldName = (entry.info.rangesField !== undefined) ?
        entry.info.rangesField : ranked[index].field;
      text = fieldText(entry.info, fieldName);
      results.push(pack(entry.item, {
        score: ranked[index].score,
        field: ranked[index].field,
        ranges: matchRanges(text, query),
        extra: entry.info.extra
      }));
    }
    return results;
  }

  /* -------------------------------------------------------------------------
   * 5. Каналы
   * ---------------------------------------------------------------------- */

  function readOptions(options) {
    var source = (options && typeof options === 'object') ? options : {};
    return {
      limit: source.limit,
      includeGroup: source.includeGroup !== false,
      includeEpg: source.includeEpg !== false
    };
  }

  function describeChannel(channel) {
    var name = toText(channel.name);
    var group = toText(channel.group);
    var epg = (channel.epg && typeof channel.epg === 'object') ?
      toText(channel.epg.title) : '';
    return {
      fields: [
        buildField('name', name, NAME_WEIGHT, ''),
        buildField('group', group, GROUP_WEIGHT, 'includeGroup'),
        buildField('epg', epg, EPG_WEIGHT, 'includeEpg')
      ],
      texts: { name: name, group: group, epg: epg }
    };
  }

  function packChannel(channel, meta) {
    return {
      channel: channel,
      score: meta.score,
      field: meta.field,
      ranges: meta.ranges
    };
  }

  function searchChannels(channels, query, options) {
    var results = [];
    try {
      var queryTokens = tokens(query);
      if (!queryTokens.length) {
        return results;
      }
      var settings = readOptions(options);
      var entries = collectEntries(channels, describeChannel);
      results = searchEntries(entries, query, queryTokens, settings, packChannel);
    } catch (error) {
      return [];
    }
    return results;
  }

  function prepareChannels(channels) {
    var prepared = { entries: [] };
    try {
      var list = isList(channels) ? channels : [];
      var index;
      var channel;
      for (index = 0; index < list.length; index++) {
        channel = list[index];
        if (!channel || typeof channel !== 'object') {
          continue;
        }
        prepared.entries.push({
          item: channel,
          info: describeChannel(channel),
          order: index
        });
      }
    } catch (error) {
      return { entries: [] };
    }
    return prepared;
  }

  function searchPrepared(prepared, query, options) {
    var results = [];
    try {
      if (!prepared || !isList(prepared.entries)) {
        return results;
      }
      results = searchEntries(prepared.entries, query, tokens(query),
        readOptions(options), packChannel);
    } catch (error) {
      return [];
    }
    return results;
  }

  /* -------------------------------------------------------------------------
   * 6. Программы
   * ---------------------------------------------------------------------- */

  function toEpoch(value) {
    if (typeof value === 'number' && isFinite(value)) {
      return value;
    }
    if (value && typeof value.getTime === 'function') {
      var time = value.getTime();
      if (typeof time === 'number' && isFinite(time)) {
        return time;
      }
    }
    return null;
  }

  function overlapsWindow(start, stop, from, to) {
    if (start === null) {
      return false;
    }
    var end = (stop === null || stop < start) ? start : stop;
    if (to !== null && start >= to) {
      return false;
    }
    if (from !== null) {
      if (end > from) {
        return true;
      }
      if (end === start && start >= from) {
        return true;
      }
      return false;
    }
    return true;
  }

  function addIndexKey(map, value, channel) {
    var key = trimText(value).toLowerCase();
    if (key && !hasOwn(map, key)) {
      map[key] = channel;
    }
  }

  function buildChannelIndex(channels) {
    /* Object.create(null): id вида '__proto__' не должен оседать в
       прототипе и теряться */
    var map = Object.create(null);
    var list = isList(channels) ? channels : [];
    var index;
    var channel;
    for (index = 0; index < list.length; index++) {
      channel = list[index];
      if (!channel || typeof channel !== 'object') {
        continue;
      }
      addIndexKey(map, channel.id, channel);
      addIndexKey(map, channel.tvgId, channel);
      addIndexKey(map, channel.epgId, channel);
      if (channel.epg && typeof channel.epg === 'object') {
        addIndexKey(map, channel.epg.channelId, channel);
      }
    }
    return map;
  }

  function lookupChannel(map, value) {
    var key = trimText(value).toLowerCase();
    return (key && hasOwn(map, key)) ? map[key] : null;
  }

  function describeProgramme(programme, from, to, channelMap) {
    var start = toEpoch(programme.start);
    var stop = toEpoch(programme.stop);
    if (from !== null || to !== null) {
      if (!overlapsWindow(start, stop, from, to)) {
        return null;
      }
    }
    var title = toText(programme.title);
    var desc = toText(programme.desc);
    return {
      fields: [
        buildField('title', title, TITLE_WEIGHT, ''),
        buildField('desc', desc, DESC_WEIGHT, '')
      ],
      texts: { title: title, desc: desc },
      rangesField: 'title',
      extra: lookupChannel(channelMap, programme.channel)
    };
  }

  function packProgramme(programme, meta) {
    return {
      programme: programme,
      channel: meta.extra || null,
      score: meta.score,
      ranges: meta.ranges
    };
  }

  function searchProgrammes(programmes, channels, query, options) {
    var results = [];
    try {
      var settings = (options && typeof options === 'object') ? options : {};
      var from = toEpoch(settings.from);
      var to = toEpoch(settings.to);
      var queryTokens = tokens(query);
      var channelMap = buildChannelIndex(channels);
      var entries = collectEntries(programmes, function (programme) {
        return describeProgramme(programme, from, to, channelMap);
      });
      results = searchEntries(entries, query, queryTokens, settings, packProgramme);
    } catch (error) {
      return [];
    }
    return results;
  }

  root.OrbitSearch = {
    normalize: normalize,
    tokens: tokens,
    matchRanges: matchRanges,
    searchChannels: searchChannels,
    prepareChannels: prepareChannels,
    searchPrepared: searchPrepared,
    searchProgrammes: searchProgrammes
  };
}(typeof window !== 'undefined' ? window : this));
