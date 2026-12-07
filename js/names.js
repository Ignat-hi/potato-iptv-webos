/*
 * js/names.js — Orbit IPTV: channel display-name cleaner.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 *
 * Ported from ohmybahgosh/TiviBro app/js/names.js
 * (main @ 0e82414977acaef020df826748797ff6543e67e4, 16,325 bytes).
 *
 * MIT License
 *
 * Copyright (c) 2026 OhMyBahGosh
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * Modifications for Orbit IPTV: Store/I18n coupling removed (the caller owns the
 * configuration), the ES6 Map memo replaced with a bounded plain object, the
 * u-flag emoji regex replaced with an ES5 surrogate-pair alternation, group
 * cleaning and the idle-channel predicates dropped, a public API added and the
 * self-test corpus embedded. compile()/clean() behaviour is otherwise the
 * upstream behaviour on the whole fixture corpus.
 *
 * API (window.OrbitNames):
 *
 *   clean(name, opts) -> string
 *       One-shot clean with the default rules plus opts. The last used
 *       configuration is cached, so repeated calls with the same opts are
 *       cheap; call compile() once for a long-lived cleaner.
 *
 *   compile(rules, opts) -> function (name) -> string
 *       Builds a reusable cleaner. rules may be a rule-toggle map
 *       ({ country: true, tags: false, ... }) or a full config
 *       ({ enabled, rules, prefixes, suffixes }); opts is merged over it.
 *       Missing rule ids keep their defaults. A step that would leave an empty
 *       or numeric-only name is undone (see "Safety").
 *
 *   defaultRules -> { country: true, tags: true, quality: true, symbols: true,
 *                     feeds: false, brackets: false, services: false,
 *                     countryEnd: false, idle: false }
 *       A copy of the default rule switches. It is data; mutating it does not
 *       change clean() or compile().
 *
 *   makeConfig() -> { enabled: true, rules: <copy of defaultRules>,
 *                     prefixes: [], suffixes: [] }
 *       A fresh, complete configuration object for settings storage.
 *
 *   ruleList -> [{ id, label, on, examples }, ...]
 *       Rule metadata in display order, for a settings page.
 *
 * Configuration object:
 *
 *   enabled   boolean, default true. false returns the input unchanged (no
 *             trim either), like upstream cleanerFor().
 *   rules     { id: boolean }. null/undefined ids keep their default.
 *   prefixes  user prefixes, matched literally and case-insensitively at the
 *             start of a name. Array of strings, or one comma-separated string
 *             ("MY |,XX "). Entries empty after trimming are ignored; longer
 *             entries are tried first.
 *   suffixes  the same at the end of a name.
 *
 * Safety: a step whose result has no "real" character left (only whitespace,
 * digits, separators or brackets) is not applied, and a final result without a
 * real character falls back to the trimmed input. A channel is never cleaned
 * into a blank or into "1080".
 *
 * Behaviour notes (inherited from upstream):
 *   - country/tag prefixes need a separator or brackets, so "USA Network" and
 *     "UK Gold" survive;
 *   - quality tags need whitespace or a separator in front, so "WHD" and
 *     "TSN4" survive;
 *   - feeds, bracketed tags, free-service prefixes, country suffixes and idle
 *     notes are off by default;
 *   - user prefixes/suffixes are literal: regex metacharacters ("A+B", "C++",
 *     "(x)*") are matched as text, never compiled;
 *   - untouched names are only trimmed; changed names are also tidied.
 *
 * Self-test: node js/names.js --self-test
 *   Prints a FAIL line per broken check and exits 1 when anything fails.
 */
(function (root) {
  'use strict';

  var VERSION = '1.0.0';

  /* Separators between a prefix and the name, including decorative ones
     ("UK◈ Sky Store", "FR ▶ TF1"). */
  var SEP = '[|:\\-–—•»▎┃◈◆◇►▶➤✦❖¦⫸]';
  /* Country, region and language codes. The rules need a separator or brackets
     after them, so names like "USA Network" or "UK Gold" survive. Codes that
     are also common words or channel names on their own (ID, SO, ME, AM, IS)
     are left out. */
  var COUNTRY = ['USA', 'US', 'UK', 'GB', 'CA', 'CAN', 'AU', 'AUS', 'NZ', 'IE', 'IRL', 'DE', 'GER', 'FR', 'ES', 'ESP', 'IT', 'ITA',
    'NL', 'PT', 'BR', 'MX', 'LAT', 'LATINO', 'LATAM', 'IN', 'IND', 'PK', 'AR', 'ARAB', 'TR', 'PL', 'SE', 'NO', 'DK', 'FI', 'BE', 'CH',
    'AT', 'GR', 'RO', 'HU', 'CZ', 'SK', 'HR', 'RS', 'BG', 'EXYU', 'EX-YU', 'AFR', 'AFRICA', 'ASIA', 'CARIB', 'PH', 'EN', 'ENG', 'NA', 'INT', 'NORDIC',
    /* Americas and the Caribbean */
    'CAR', 'ARG', 'CO', 'COL', 'CL', 'CHL', 'PE', 'PER', 'VE', 'VEN', 'EC', 'ECU', 'UY', 'URU', 'PY', 'PAR', 'BO', 'BOL', 'GT', 'GTM', 'HN', 'HND',
    'SV', 'SLV', 'NI', 'NIC', 'CR', 'CRI', 'PA', 'PAN', 'DO', 'DOM', 'RD', 'PR', 'PRI', 'CU', 'CUB', 'JM', 'JAM', 'TT', 'HT', 'HAITI', 'HIS', 'HISP',
    'CA-FR', 'CA-EN', 'FR-CA', 'QC', 'US-ES', 'US-EN', 'MEX', 'BRA', 'POR', 'ITA', 'POL', 'FRA', 'DEU', 'NED', 'SWE', 'NOR', 'DEN', 'FIN', 'BEL', 'SUI', 'AUT',
    /* Europe */
    'ALB', 'AL', 'MK', 'MKD', 'SI', 'SLO', 'BA', 'BIH', 'MNE', 'SRB', 'CRO', 'BUL', 'ROM', 'HUN', 'CZE', 'SVK', 'GRE', 'CY', 'CYP', 'MT', 'LU', 'LT', 'LTU', 'LV', 'LVA',
    'EE', 'EST', 'ICE', 'RU', 'RUS', 'UA', 'UKR', 'BY', 'BLR', 'MD', 'GE', 'GEO', 'ARM', 'AZ', 'AZE', 'KZ', 'BALKAN', 'BALKANS', 'SCAN', 'BENELUX', 'EU', 'EUR', 'WAL', 'SCO', 'IRE',
    /* Asia, the Middle East and Africa */
    'AFG', 'AF', 'BD', 'BAN', 'LK', 'SRI', 'NP', 'NEP', 'PAK', 'MY', 'MAL', 'SG', 'SGP', 'INDO', 'TH', 'THA', 'VN', 'VIE', 'KR', 'KOR', 'JP', 'JPN', 'CN', 'CHN', 'HK', 'TW',
    'PHI', 'IL', 'ISR', 'IR', 'IRN', 'IRAN', 'IQ', 'IRQ', 'KU', 'KURD', 'SA', 'KSA', 'AE', 'UAE', 'QA', 'QAT', 'KW', 'KWT', 'BH', 'OM', 'YE', 'EG', 'EGY', 'MA', 'MAR',
    'DZ', 'ALG', 'TN', 'TUN', 'LY', 'LB', 'LBN', 'JO', 'JOR', 'SY', 'SYR', 'PS', 'ZA', 'RSA', 'NG', 'NGA', 'KE', 'KEN', 'GH', 'GHA', 'UG', 'TZ', 'ZW', 'CM', 'SN', 'CI',
    'PERSIAN', 'FARSI', 'KURDISH', 'TURK', 'HINDI', 'TAMIL', 'TELUGU', 'PUNJABI', 'BANGLA', 'URDU', 'ARABIC', 'SOUTH ASIA', 'MENA', 'CARIBBEAN', 'LATIN'];
  var TAGS = ['VIP', 'PPV', '24/7', '24-7', 'RAW', 'LIVE', 'NEW', 'PRIME', 'PREMIUM', 'SPORTS?', '4K', 'UHD', 'FHD', 'HD', 'SD', 'HEVC',
    'LOCALS?', 'NEWS', 'KIDS', 'MOVIES?', 'DOCS?', 'DOCUMENTARY', 'MUSIC', 'ENT', 'ENTERTAINMENT', 'GENERAL', 'RELIGIOUS',
    'DEP', 'DEPORTES', 'CINE', 'CINEMA', 'NOTICIAS', 'INFANTIL', 'NIÑOS', 'MUSICA', 'SERIES', 'NOVELAS', 'ADULTS?', 'XXX', '18\\+', 'RADIO',
    'BACKUP', 'BKP', 'TEST', 'EVENTS?', 'REPLAY', 'HQ', 'GOLD', 'SILVER', 'PLATINUM', 'MAX', 'FHD/HD', 'HD/FHD'];
  /* Free streaming services that providers put in front of their channels
     ("Pluto US | ...", "TUBI | ..."). */
  var SERVICES = ['PLUTO(?: ?TV)?(?: [A-Z]{2})?', 'TUBI', 'PLEX(?: ?TV)?', 'SAMSUNG(?: ?TV)?(?: ?PLUS)?', 'SAMSUNG TV\\+', 'ROKU(?: ?CHANNEL)?', 'XUMO(?: ?PLAY)?', 'STIRR',
    'DISTRO(?: ?TV)?', 'LOCAL ?NOW', 'LG(?: ?CHANNELS)?', 'VIZIO(?: ?WATCHFREE\\+?)?', 'WATCHFREE\\+?', 'SLING(?: FREE(?:STREAM)?)?', 'FREEVEE', 'REDBOX', 'CRACKLE', 'VIX',
    'HAYSTACK', 'RAKUTEN(?: ?TV)?', 'RUNTIME', 'TCL(?: ?CHANNEL)?', 'FILMRISE', 'GLEWED(?: ?TV)?', 'FAST', 'FUBO', 'PHILO', 'FRNDLY(?: ?TV)?', 'AMAGI', 'WURL'];
  /* Notes some providers keep at the end of a name while a channel has
     nothing on. */
  var IDLE = 'off[\\s-]?air|offline|no events? (?:scheduled|today|live)|no event|no live events?|event (?:ended|over|finished)|not live|no stream|stream offline|currently offline|nothing (?:on|scheduled)';
  /* Country codes and names at the end ("CANAL 4 PAN", "BEIN SPORTS 5 (USA)",
     "TN HD (Argentina)"). */
  var COUNTRY_WORDS = ['ARGENTINA', 'BRAZIL', 'BRASIL', 'MEXICO', 'MÉXICO', 'COLOMBIA', 'CHILE', 'PERU', 'PERÚ', 'ECUADOR', 'VENEZUELA', 'URUGUAY', 'PARAGUAY', 'BOLIVIA',
    'ESPAÑA', 'SPAIN', 'PORTUGAL', 'FRANCE', 'ITALIA', 'ITALY', 'GERMANY', 'POLAND', 'GREECE', 'TURKEY', 'INDIA', 'PAKISTAN', 'CANADA', 'LATINO AMERICA', 'LATINOAMERICA', 'LATAM',
    'LATIN', 'LATINO', 'ESPAÑOL', 'ENGLISH', 'FRENCH', 'SPANISH', 'ARABIC', 'HINDI'];
  var QUALITY = ['8K', '4K', 'UHD', 'FHD', 'QHD', 'HD', 'SD', 'HQ', 'LQ', 'HEVC', 'H\\.?265', 'H\\.?264', 'HDR10\\+?', 'HDR',
    '2160P?', '1080P?', '1080I', '720P?', '576P?', '480P?', '50 ?FPS', '60 ?FPS', '25 ?FPS', '30 ?FPS', 'RAW', 'BACKUP', 'BKP', 'ALT', 'MULTI', 'MULTI-?AUDIO',
    'VIP', 'PPV', 'ᴴᴰ', 'ᶠᴴᴰ', 'ᵁᴴᴰ', 'ˢᴰ', '⁴ᴷ'];
  var FEEDS = ['EAST', 'WEST', 'PACIFIC', 'CENTRAL', 'MOUNTAIN', 'ATLANTIC', 'E', 'W', 'ET', 'PT', 'CT', 'MT'];

  var RULE_LIST = [
    { id: 'country', label: 'Country and region prefixes', on: true,
      examples: [['USA | ESPN', 'ESPN'], ['|UK| BBC One', 'BBC One'], ['CA: TSN 1', 'TSN 1']] },
    { id: 'tags', label: 'Category and package prefixes', on: true,
      examples: [['VIP | AMC', 'AMC'], ['24/7 - Friends', 'Friends'], ['SPORTS: TNT', 'TNT']] },
    { id: 'quality', label: 'Quality and format tags at the end', on: true,
      examples: [['CNN FHD', 'CNN'], ['Nat Geo (1080p)', 'Nat Geo'], ['AMC | RAW', 'AMC']] },
    { id: 'symbols', label: 'Decorative symbols', on: true,
      examples: [['Fox News ᴴᴰ', 'Fox News'], ['TNT ★', 'TNT'], ['HBO ◉', 'HBO']] },
    { id: 'feeds', label: 'Time zone feeds', on: false,
      examples: [['HBO (East)', 'HBO'], ['Starz West', 'Starz']],
      note: 'Off by default: East and West feeds end up with the same name.' },
    { id: 'brackets', label: 'Any short bracketed tag at the ends', on: false,
      examples: [['[EN] Sky News', 'Sky News'], ['AMC (Backup)', 'AMC']],
      note: 'Off by default: can remove useful text like (Sports).' },
    { id: 'services', label: 'Free streaming service prefixes', on: false,
      examples: [['Pluto US | CNN Headlines', 'CNN Headlines'], ['TUBI | ION', 'ION'], ['Samsung TV Plus: Bob Ross', 'Bob Ross']],
      note: 'Off by default: a Pluto or Tubi copy then looks like the real channel.' },
    { id: 'countryEnd', label: 'Country codes and names at the end', on: false,
      examples: [['CANAL 4 PAN', 'CANAL 4'], ['BEIN SPORTS 5 (USA)', 'BEIN SPORTS 5'], ['TN (Argentina)', 'TN']],
      note: 'Off by default: channels from different countries can end up with the same name.' },
    { id: 'idle', label: 'Status notes at the end', on: false,
      examples: [['FloHockey 39 - Off Air', 'FloHockey 39'], ['PPV 07 | OFFLINE', 'PPV 07'], ['BigTen 76 | No Event Scheduled', 'BigTen 76']],
      note: 'Off by default: the note tells you nothing is on.' }
  ];

  var RULE_IDS = [];
  var DEFAULT_RULES = {};
  (function () {
    var i;
    for (i = 0; i < RULE_LIST.length; i++) {
      RULE_IDS.push(RULE_LIST[i].id);
      DEFAULT_RULES[RULE_LIST[i].id] = RULE_LIST[i].on;
    }
  }());

  /* Superscripts (ᴴᴰ), TM/R/C, arrows, circled letters, shapes, sport and
     weather symbols, dingbats, decorative bars, emoji and the joiners between
     them. The astral planes are spelled as ES5 surrogate pairs: U+1F000-1F3FF
     (D83C), U+1F400-1F7FF (D83D) and U+1F800-1FAFF (D83E DC00-DEFF).
     VS16, ZWJ and the keycap combiner are their own alternatives, not class
     members: a character class cannot combine them, and ESLint's
     no-misleading-character-class rejects them there. */
  var SYMBOL_RE = /(?:[ʰ-˿ᴬ-ᵪᶛ-ᶿ⁰-₟™®©←-⇿⌀-⏿Ⓐ-⓿■-◿☀-➿⤀-⥿⨀-⯿〰]|️|‍|⃣|[\uD83C\uD83D][\uDC00-\uDFFF]|\uD83E[\uDC00-\uDEFF])+/;
  /* "EL NUEVE SD *" and "** CNN". */
  var STAR_RE = /\s\*+\s*$|^\s*\*+\s/g;

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object';
  }

  /* Non-strings are hardened instead of throwing: a finite number becomes its
     text, everything else becomes ''. The TV only ever passes strings. */
  function toText(name) {
    if (name === null || name === undefined) { return ''; }
    if (typeof name === 'string') { return name; }
    if (typeof name === 'number') { return isFinite(name) ? String(name) : ''; }
    return '';
  }

  function toList(value) {
    var out = [];
    var i;
    if (value === null || value === undefined) { return out; }
    if (typeof value === 'string') { return value.split(','); }
    if (typeof value.length === 'number') {
      for (i = 0; i < value.length; i++) {
        if (value[i] !== null && value[i] !== undefined) { out.push(String(value[i])); }
      }
    }
    return out;
  }

  function copyRules() {
    var out = {};
    var i;
    for (i = 0; i < RULE_IDS.length; i++) { out[RULE_IDS[i]] = DEFAULT_RULES[RULE_IDS[i]]; }
    return out;
  }

  function makeConfig() {
    return { enabled: true, rules: copyRules(), prefixes: [], suffixes: [] };
  }

  /* Accepts a full config ({enabled, rules, prefixes, suffixes}) or a bare
     rule-toggle map ({country: true, ...}); merges into cfg. */
  function applyConfig(cfg, source) {
    var key;
    var rules;
    var i;
    if (!isObject(source)) { return cfg; }
    if (source.enabled !== null && source.enabled !== undefined) {
      cfg.enabled = !!source.enabled;
    }
    if (isObject(source.rules)) {
      rules = source.rules;
      for (i = 0; i < RULE_IDS.length; i++) {
        key = RULE_IDS[i];
        if (hasOwn(rules, key) && rules[key] !== null && rules[key] !== undefined) {
          cfg.rules[key] = !!rules[key];
        }
      }
    } else {
      for (i = 0; i < RULE_IDS.length; i++) {
        key = RULE_IDS[i];
        if (hasOwn(source, key) && source[key] !== null && source[key] !== undefined) {
          cfg.rules[key] = !!source[key];
        }
      }
    }
    if (source.prefixes !== null && source.prefixes !== undefined) {
      cfg.prefixes = toList(source.prefixes);
    }
    if (source.suffixes !== null && source.suffixes !== undefined) {
      cfg.suffixes = toList(source.suffixes);
    }
    return cfg;
  }

  function buildConfig(rules, opts) {
    var cfg = makeConfig();
    applyConfig(cfg, rules);
    applyConfig(cfg, opts);
    return cfg;
  }

  function signature(cfg) {
    var parts = [cfg.enabled ? '1' : '0'];
    var i;
    for (i = 0; i < RULE_IDS.length; i++) {
      parts.push(cfg.rules[RULE_IDS[i]] ? '1' : '0');
    }
    parts.push(cfg.prefixes.join('\u0001'));
    parts.push(cfg.suffixes.join('\u0001'));
    return parts.join('\u0002');
  }

  function alt(list) {
    return list.slice().sort(function (a, b) { return b.length - a.length; }).join('|');
  }

  /* Literal user lists: trim the edge that faces the name, lowercase, drop
     empty entries, longest first. */
  function userList(values, stripLeading) {
    var out = [];
    var s;
    var i;
    for (i = 0; i < values.length; i++) {
      s = String(values[i]);
      s = stripLeading ? s.replace(/^\s+/, '') : s.replace(/\s+$/, '');
      s = s.toLowerCase();
      if (s.trim().length) { out.push(s); }
    }
    out.sort(function (a, b) { return b.length - a.length; });
    return out;
  }

  function buildCleaner(cfg) {
    var pre = [];
    var suf = [];
    var any = [];
    var r = cfg.rules;
    var ends;

    if (!cfg.enabled) {
      return function (name) { return toText(name); };
    }

    if (r.country) {
      /* Needs a separator or brackets, so "USA Network" and "UK Gold"
         survive. */
      pre.push(new RegExp('^\\s*[\\[(|]\\s*(?:' + alt(COUNTRY) + ')\\s*[\\])|]\\s*' + SEP + '?\\s*', 'i'));
      pre.push(new RegExp('^\\s*(?:' + alt(COUNTRY) + ')\\s*' + SEP + '+\\s*', 'i'));
    }
    if (r.tags) {
      pre.push(new RegExp('^\\s*[\\[(|]\\s*(?:' + alt(TAGS) + ')\\s*[\\])|]\\s*' + SEP + '?\\s*', 'i'));
      pre.push(new RegExp('^\\s*(?:' + alt(TAGS) + ')\\s*' + SEP + '+\\s*', 'i'));
    }
    if (r.quality) {
      /* Needs a space or separator in front, so "WHD" and "TSN4" are
         untouched. A dot, star or smiley after the tag ("EL TRECE HD.",
         "EL NUEVE HD*", "EL TRECE HD :)") goes with it. */
      suf.push(new RegExp('(?:\\s+|\\s*' + SEP + '\\s*)[\\[(]?\\s*(?:' + alt(QUALITY) + ')\\s*[\\])]?\\s*(?:[.*]+|:\\))?\\s*$', 'i'));
      suf.push(new RegExp('\\s*[\\[(]\\s*(?:' + alt(QUALITY) + ')\\s*[\\])]\\s*$', 'i'));
    }
    if (r.feeds) {
      suf.push(new RegExp('\\s*[\\[(]\\s*(?:' + alt(FEEDS) + ')\\s*[\\])]\\s*$', 'i'));
      suf.push(new RegExp('\\s+(?:' + alt(FEEDS.filter(function (f) { return f.length > 2; })) + ')\\s*$', 'i'));
    }
    if (r.services) {
      pre.push(new RegExp('^\\s*[\\[(]?\\s*(?:' + SERVICES.join('|') + ')\\s*[\\])]?\\s*' + SEP + '+\\s*', 'i'));
    }
    if (r.countryEnd) {
      ends = COUNTRY.filter(function (c) { return c.length >= 2 && !/[^A-Z]/.test(c); });
      suf.push(new RegExp('\\s*[\\[(]\\s*(?:' + alt(COUNTRY_WORDS.concat(ends)) + ')\\s*[\\])]\\s*$', 'i'));
      suf.push(new RegExp('(?:\\s+|\\s*' + SEP + '\\s*)(?:' + alt(COUNTRY_WORDS.concat(ends.filter(function (c) { return c.length === 3; }))) + ')\\s*$'));
    }
    if (r.idle) {
      suf.push(new RegExp('(?:\\s*' + SEP + '\\s*|\\s+)[\\[(]?\\s*(?:' + IDLE + ')\\s*[\\])]?\\s*[.!]?\\s*$', 'i'));
    }
    if (r.brackets) {
      pre.push(/^\s*[[(][^\])]{1,24}[\])]\s*/);
      suf.push(/\s*[[(][^\])]{1,24}[\])]\s*$/);
    }
    if (r.symbols) {
      any.push(SYMBOL_RE);
      any.push(STAR_RE);
    }

    var upre = userList(cfg.prefixes, true);
    var usuf = userList(cfg.suffixes, false);

    /* Safety: at least one real character (not whitespace, digit, separator or
       bracket) must remain. */
    function ok(s) {
      return /[^\s\d|:\-–—•»()[\]]/.test(s);
    }

    function tidy(s) {
      s = s.replace(/\s{2,}/g, ' ');
      return s.replace(/^[\s|:\-–—•»/]+|[\s|:\-–—•»/]+$/g, '');
    }

    /* A removed symbol leaves a space, except right before punctuation
       ("2026™: Pitch" -> "2026: Pitch"). */
    function gap(m, off, str) {
      return /^[:,;.!?)\]]/.test(str.charAt(off + m.length)) ? '' : ' ';
    }

    var memo = {};
    var memoCount = 0;

    return function clean(name) {
      var text = toText(name);
      var key;
      var s;
      var prev;
      var next;
      var low;
      var t;
      var i;
      var guard = 0;
      if (!text) { return ''; }
      key = '=' + text;
      if (hasOwn(memo, key)) { return memo[key]; }
      s = text;
      do {
        prev = s;
        guard++;
        /* The user lists first: they are the most specific. */
        for (i = 0; i < upre.length; i++) {
          if (s.toLowerCase().indexOf(upre[i]) === 0) {
            next = s.slice(upre[i].length);
            if (ok(next)) { s = next; }
          }
        }
        for (i = 0; i < usuf.length; i++) {
          t = usuf[i];
          low = s.toLowerCase();
          if (low.length > t.length && low.slice(-t.length) === t) {
            next = s.slice(0, s.length - t.length);
            if (ok(next)) { s = next; }
          }
        }
        for (i = 0; i < pre.length; i++) {
          next = s.replace(pre[i], '');
          if (next !== s && ok(next)) { s = next; }
        }
        for (i = 0; i < suf.length; i++) {
          next = s.replace(suf[i], '');
          if (next !== s && ok(next)) { s = next; }
        }
        for (i = 0; i < any.length; i++) {
          next = s.replace(any[i], gap);
          if (next !== s) {
            next = tidy(next);
            if (ok(next)) { s = next; }
          }
        }
      } while (s !== prev && guard < 8);
      /* Only tidy names a rule actually changed; untouched names keep every
         character except the outer whitespace. */
      s = (s === text) ? text.trim() : tidy(s);
      if (!ok(s)) { s = text.trim(); }
      memo[key] = s;
      memoCount++;
      if (memoCount > 2000) { memo = {}; memoCount = 0; }
      return s;
    };
  }

  /* clean() keeps the cleaner for the last configuration, so a list of
     thousands of channels with one settings object compiles the rules once. */
  var lastSignature = '';
  var lastCleaner = null;

  function cleanerFor(opts) {
    var cfg = buildConfig(null, opts);
    var sig = signature(cfg);
    if (lastCleaner && sig === lastSignature) { return lastCleaner; }
    lastCleaner = buildCleaner(cfg);
    lastSignature = sig;
    return lastCleaner;
  }

  function clean(name, opts) {
    return cleanerFor(opts)(name);
  }

  function compile(rules, opts) {
    return buildCleaner(buildConfig(rules, opts));
  }

  function ruleListCopy() {
    var out = [];
    var item;
    var i;
    for (i = 0; i < RULE_LIST.length; i++) {
      item = RULE_LIST[i];
      out.push({
        id: item.id,
        label: item.label,
        on: item.on,
        examples: item.examples.slice(),
        note: item.note || ''
      });
    }
    return out;
  }

  var api = {
    version: VERSION,
    clean: clean,
    compile: compile,
    defaultRules: copyRules(),
    makeConfig: makeConfig,
    ruleList: ruleListCopy()
  };

  root.OrbitNames = api;
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (isSelfTestMain()) { runSelfTest(api); }

  /* Node-only: run the embedded corpus when this file is the main script.
     A browser has no module/require/process and never enters here. */
  function isSelfTestMain() {
    var i;
    if (typeof module === 'undefined' || !module.exports) { return false; }
    if (typeof require !== 'function' || require.main !== module) { return false; }
    if (typeof process === 'undefined' || !process.argv) { return false; }
    for (i = 0; i < process.argv.length; i++) {
      if (process.argv[i] === '--self-test') { return true; }
    }
    return false;
  }

  function runSelfTest(namesApi) {
    var checks = 0;
    var failed = 0;
    var i;
    var opts;
    var got;
    var again;
    var cleaner;
    var cleaner2;
    var config;
    var ruleIds;

    function same(label, actual, want) {
      checks++;
      if (actual !== want) {
        failed++;
        console.log('FAIL ' + label + ': got ' + JSON.stringify(actual) + ', want ' + JSON.stringify(want));
      }
    }

    var OFF = {
      country: false, tags: false, quality: false, symbols: false, feeds: false,
      brackets: false, services: false, countryEnd: false, idle: false
    };
    function only(id) {
      var rules = {};
      var key;
      for (key in OFF) {
        if (hasOwn(OFF, key)) { rules[key] = OFF[key]; }
      }
      rules[id] = true;
      return { rules: rules };
    }

    var FEEDS = { rules: { feeds: true } };
    var BRACKETS = { rules: { brackets: true } };
    var SERVICES = { rules: { services: true } };
    var COUNTRY_END = { rules: { countryEnd: true } };
    var IDLE = { rules: { idle: true } };

    /* [input, expected] or [input, expected, opts] */
    var FIXTURES = [
      /* Country and region prefixes */
      ['USA | ESPN', 'ESPN'],
      ['|UK| BBC One', 'BBC One'],
      ['CA: TSN 1', 'TSN 1'],
      ['[US] Fox News', 'Fox News'],
      ['FR ▶ TF1', 'TF1'],
      ['UK◈ Sky Store', 'Sky Store'],
      ['UK▎Sky Store', 'Sky Store'],
      ['US- CNN', 'CNN'],
      ['CA-FR: TSN', 'TSN'],
      ['USA Network', 'USA Network'],
      ['UK Gold', 'UK Gold'],
      ['DE: Das Erste HD', 'Das Erste'],
      ['AU | ABC News', 'ABC News'],
      ['EN: BBC One HD', 'BBC One'],
      ['|UA| Україна 24', 'Україна 24'],
      ['RU | Первый канал HD', 'Первый канал'],

      /* Category and package prefixes */
      ['VIP | AMC', 'AMC'],
      ['24/7 - Friends', 'Friends'],
      ['24-7: Friends', 'Friends'],
      ['[24/7] Friends', 'Friends'],
      ['SPORTS: TNT', 'TNT'],
      ['4K: Sky Sports', 'Sky Sports'],
      ['[VIP] HBO', 'HBO'],
      ['PPV | UFC 300', 'UFC 300'],
      ['HD | CNN', 'CNN'],
      ['VIP Lounge', 'VIP Lounge'],
      ['NIÑOS: Disney', 'Disney'],

      /* Quality and format suffixes */
      ['CNN FHD', 'CNN'],
      ['Nat Geo (1080p)', 'Nat Geo'],
      ['AMC | RAW', 'AMC'],
      ['ESPN HD', 'ESPN'],
      ['Discovery 1080p', 'Discovery'],
      ['HBO 4K', 'HBO'],
      ['TNT HEVC', 'TNT'],
      ['Fox 720p', 'Fox'],
      ['CNN [FHD]', 'CNN'],
      ['AMC [HD]', 'AMC'],
      ['WHD', 'WHD'],
      ['TSN4', 'TSN4'],
      ['EL TRECE HD.', 'EL TRECE'],
      ['EL TRECE HD :)', 'EL TRECE'],
      ['CNN HD*', 'CNN'],
      ['CNN UHD', 'CNN'],
      ['FHD', 'FHD'],
      ['Первый канал (1080p)', 'Первый канал'],

      /* Decorative symbols */
      ['Fox News ᴴᴰ', 'Fox News'],
      ['TNT ★', 'TNT'],
      ['HBO ◉', 'HBO'],
      ['2026™: Pitch', '2026: Pitch'],
      ['TNT ✨', 'TNT'],
      ['CNN 🔴', 'CNN'],
      ['CNN 🎥', 'CNN'],
      ['CNN 🤖', 'CNN'],
      ['TNT 🤖', 'TNT'],
      ['TNT 🇺🇸', 'TNT'],
      ['TNT ➡', 'TNT'],
      ['BBC One ®', 'BBC One'],
      ['Fox News ʰʰ', 'Fox News'],
      ['USA | ESPN ⭐', 'ESPN'],
      ['CNN ™ News', 'CNN News'],
      ['CNN ★ News', 'CNN News'],
      ['TNT | ★', 'TNT'],
      ['** CNN', 'CNN'],

      /* Combined passes */
      ['|UK| SKY CINEMA HD', 'SKY CINEMA'],
      ['USA | ESPN FHD', 'ESPN'],
      ['VIP | Discovery 1080p', 'Discovery'],
      ['VIP | USA | ESPN', 'ESPN'],
      ['Первый канал  ★', 'Первый канал'],
      ['Україна 24 ᴴᴰ', 'Україна 24'],
      ['24/7 - CNN 🤖', 'CNN'],

      /* Off-by-default rules, enabled by the caller */
      ['HBO (East)', 'HBO', FEEDS],
      ['HBO (E)', 'HBO', FEEDS],
      ['Starz West', 'Starz', FEEDS],
      ['HBO (East)', 'HBO (East)'],
      ['[A] Sky News', 'Sky News', BRACKETS],
      ['AMC (Extra)', 'AMC', BRACKETS],
      ['[A] Sky News', '[A] Sky News'],
      ['AMC (Extra)', 'AMC (Extra)'],
      ['Pluto US | CNN Headlines', 'CNN Headlines', SERVICES],
      ['TUBI | ION', 'ION', SERVICES],
      ['Samsung TV Plus: Bob Ross', 'Bob Ross', SERVICES],
      ['Pluto US | CNN Headlines', 'Pluto US | CNN Headlines'],
      ['CANAL 4 PAN', 'CANAL 4', COUNTRY_END],
      ['BEIN SPORTS 5 (USA)', 'BEIN SPORTS 5', COUNTRY_END],
      ['TN (Argentina)', 'TN', COUNTRY_END],
      ['CANAL 4 PAN', 'CANAL 4 PAN'],
      ['FloHockey 39 - Off Air', 'FloHockey 39', IDLE],
      ['PPV 07 | OFFLINE', 'PPV 07', IDLE],
      ['BigTen 76 | No Event Scheduled', 'BigTen 76', IDLE],
      ['FloHockey 39 - Off Air', 'FloHockey 39 - Off Air'],
      ['PPV 07 | OFFLINE', 'PPV 07 | OFFLINE'],

      /* Each switch works on its own and off on its own */
      ['USA | ESPN', 'ESPN', only('country')],
      ['USA | ESPN', 'USA | ESPN', { rules: { country: false } }],
      ['VIP | AMC', 'VIP | AMC', { rules: { tags: false } }],
      ['TNT ★', 'TNT ★', { rules: { symbols: false } }],
      ['Nat Geo (1080p)', 'Nat Geo (1080p)', { rules: { quality: false } }],
      ['CNN HD', 'CNN HD', { rules: { quality: false } }],
      ['CNN HD', 'CNN HD', { rules: OFF }],

      /* Safety: never blank, never numeric-only */
      ['USA |', 'USA |'],
      ['|UK| 123', '|UK| 123'],
      ['123 456', '123 456'],
      ['   ', ''],
      ['', ''],
      ['ABC 1080', 'ABC 1080', { rules: OFF, prefixes: ['ABC '] }],
      ['1080 1080', '1080 1080', { rules: OFF, prefixes: ['1080 '] }],
      ['CNN 1', 'CNN', { rules: OFF, suffixes: [' 1'] }],
      ['1 1', '1 1', { rules: OFF, suffixes: [' 1'] }],

      /* User prefixes and suffixes: literal, case-insensitive, longest first */
      ['ZZZ | CNN', 'CNN', { prefixes: ['ZZZ |'] }],
      ['ZZZ | CNN', 'CNN', { prefixes: ['zzz |'] }],
      ['A+B CNN', 'CNN', { prefixes: ['A+B '] }],
      ['AAB CNN', 'AAB CNN', { prefixes: ['A+B '] }],
      ['(x) CNN', 'CNN', { prefixes: ['(x) '] }],
      ['C++ News', 'News', { prefixes: ['C++ '] }],
      ['[MYTAG] CNN', 'CNN', { prefixes: ['[MYTAG] '] }],
      ['CNN [MYTAG]', 'CNN', { suffixes: [' [MYTAG]'] }],
      ['CNN [MYTAG]', 'CNN', { suffixes: [' [mytag]'] }],
      ['CNN ZZ', 'CNN', { suffixes: [' zz'] }],
      ['CNN (x)*', 'CNN', { suffixes: [' (x)*'] }],
      ['CNN.', 'CNN', { suffixes: ['.'] }],
      ['CNN $', 'CNN', { suffixes: [' $'] }],
      ['ZZZ | USA | ESPN', 'ESPN', { prefixes: ['ZZZ |'] }],
      ['XX CNN', 'CNN', { prefixes: ['  ', 'XX '] }],
      ['CNN XX', 'CNN', { suffixes: ['  ', ' XX'] }],

      /* Cyrillic and other non-ASCII names */
      ['|RU| Первый канал', 'Первый канал'],
      ['RU: Первый канал', 'Первый канал'],
      ['Первый канал HD', 'Первый канал'],
      ['Первый канал ᴴᴰ', 'Первый канал'],
      ['Первый ★', 'Первый'],
      ['Россия 1 FHD', 'Россия 1'],
      ['НТВ (1080p)', 'НТВ'],
      ['Україна 24 HD', 'Україна 24']
    ];

    for (i = 0; i < FIXTURES.length; i++) {
      opts = FIXTURES[i][2];
      cleaner = namesApi.compile(opts || {});
      got = cleaner(FIXTURES[i][0]);
      same('fixture #' + i + ' ' + JSON.stringify(FIXTURES[i][0]), got, FIXTURES[i][1]);
      again = cleaner(got);
      same('idempotent #' + i + ' ' + JSON.stringify(got), again, got);
    }

    /* Defaults are data, and a caller mutating its copy changes nothing. */
    ruleIds = ['country', 'tags', 'quality', 'symbols', 'feeds', 'brackets', 'services', 'countryEnd', 'idle'];
    same('default rule count', ruleIds.length, 9);
    for (i = 0; i < ruleIds.length; i++) {
      same('defaultRules.' + ruleIds[i], namesApi.defaultRules[ruleIds[i]], i < 4);
      same('ruleList.on.' + ruleIds[i], namesApi.ruleList[i].on, i < 4);
      same('ruleList.id.' + ruleIds[i], namesApi.ruleList[i].id, ruleIds[i]);
      same('ruleList.examples.' + ruleIds[i], namesApi.ruleList[i].examples.length >= 2, true);
    }

    config = namesApi.makeConfig();
    same('makeConfig.enabled', config.enabled, true);
    same('makeConfig.prefixes', config.prefixes.length, 0);
    same('makeConfig.suffixes', config.suffixes.length, 0);
    config.rules.country = false;
    same('makeConfig is a copy', namesApi.defaultRules.country, true);
    same('defaultRules is a copy', (function () {
      var copy = namesApi.defaultRules;
      copy.country = false;
      return namesApi.clean('USA | ESPN');
    }()), 'ESPN');
    namesApi.defaultRules.country = true;

    /* Compile once, reuse; independent cleaners do not share state. */
    cleaner = namesApi.compile({ prefixes: ['ZZZ |'] });
    same('compiled prefix 1', cleaner('ZZZ | CNN'), 'CNN');
    same('compiled prefix 2', cleaner('ZZZ | ESPN'), 'ESPN');
    same('compiled prefix leaves default rules', cleaner('CNN FHD'), 'CNN');
    cleaner2 = namesApi.compile({});
    same('independent cleaner', cleaner2('ZZZ | CNN'), 'ZZZ | CNN');

    /* The one-shot cache switches between configurations correctly. */
    same('clean default', namesApi.clean('CNN FHD'), 'CNN');
    same('clean quality off', namesApi.clean('CNN FHD', { rules: { quality: false } }), 'CNN FHD');
    same('clean default again', namesApi.clean('CNN FHD'), 'CNN');

    /* Bare toggle map and full config both work as the first argument. */
    same('compile bare toggles', namesApi.compile({ quality: false })('CNN HD'), 'CNN HD');
    config = namesApi.makeConfig();
    config.rules.symbols = false;
    config.prefixes = ['ZZZ |'];
    same('clean full config', namesApi.clean('ZZZ | TNT ★', config), 'TNT ★');

    /* Comma-separated string lists are accepted as well. */
    same('string prefixes', namesApi.clean('ZZZ | CNN', { prefixes: 'ZZZ |,XX ' }), 'CNN');
    same('string suffixes', namesApi.clean('CNN XX', { suffixes: ' XX, YY' }), 'CNN');

    /* enabled:false is an identity function, including whitespace. */
    same('disabled compile', namesApi.compile({ enabled: false })('  USA | ESPN  '), '  USA | ESPN  ');
    same('disabled clean', namesApi.clean('  USA | ESPN  ', { enabled: false }), '  USA | ESPN  ');

    /* Literal metacharacters through the public one-shot path. */
    same('literal A+B', namesApi.clean('A+B CNN', { prefixes: ['A+B '] }), 'CNN');
    same('literal C++', namesApi.clean('C++ News', { prefixes: ['C++ '] }), 'News');
    same('literal (x)*', namesApi.clean('CNN (x)*', { suffixes: [' (x)*'] }), 'CNN');

    /* Untouched names are only trimmed. */
    same('untouched name', namesApi.clean('Discovery Channel'), 'Discovery Channel');
    same('short untouched name', namesApi.clean('CNN'), 'CNN');
    same('outer whitespace trimmed', namesApi.clean('  CNN  '), 'CNN');

    /* Junk input never throws. */
    same('null input', namesApi.clean(null), '');
    same('undefined input', namesApi.clean(undefined), '');
    same('empty input', namesApi.clean(''), '');
    same('number input', namesApi.clean(123), '123');
    same('NaN input', namesApi.clean(NaN), '');
    same('object input', namesApi.clean({}), '');

    console.log('names self-test: ' + checks + ' checks, ' + failed + ' failed');
    if (typeof process !== 'undefined' && process.exit) {
      process.exit(failed ? 1 : 0);
    }
  }
}(typeof window !== 'undefined' ? window : this));
