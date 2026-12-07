/*
 * tests/hlsprobe.test.js — проверка js/hlsprobe.js без зависимостей.
 * Запуск:  node tests/hlsprobe.test.js ./js/hlsprobe.js
 * Саботаж: node tests/hlsprobe.test.js ./js/hlsprobe.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 *
 * Набор проверок живёт в самом модуле (OrbitHlsProbe.__selfTest), чтобы
 * `node js/hlsprobe.js --self-test` работал без тестового файла. Этот файл
 * загружает модуль в vm и прогоняет набор по мутированным копиям исходника.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/hlsprobe.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_PATH = ARGS[argIndex];
    break;
  }
}
MODULE_PATH = path.resolve(MODULE_PATH);

/* Модуль — IIFE с window-глобалом; module.exports получает __selfTest.
   console оставлен, чтобы падение самого набора было видно. */
function loadModule(source) {
  var sandbox = {
    window: {},
    console: console,
    module: { exports: {} }
  };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  if (sandbox.module.exports && typeof sandbox.module.exports.__selfTest === 'function') {
    return sandbox.module.exports;
  }
  return sandbox.window.OrbitHlsProbe;
}

function runSuite(api) {
  if (!api || typeof api.__selfTest !== 'function') {
    return {
      passed: 0,
      failed: 1,
      checks: 1,
      failures: ['module or __selfTest is missing']
    };
  }
  return api.__selfTest({ quiet: true });
}

/* ---------------------------------------------------------------------------
 * Саботаж: каждая мутация — одна точечная правка исходника. Если после неё
 * набор остался зелёным, значит проверки не проверяют это место.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'quoted commas split attributes into extra pairs',
    search: "    var value = '\"[^\"]*\"|[^,]*';",
    replace: "    var value = '[^,]*';"
  },
  {
    name: 'AVERAGE-BANDWIDTH is ignored in ranking',
    search: '    return variant.averageBandwidth || variant.bandwidth || 0;',
    replace: '    return variant.bandwidth || 0;'
  },
  {
    name: 'variants are ranked lowest rate first',
    search: '      var diff = variantRate(b) - variantRate(a);\n' +
      '      if (diff) {\n' +
      '        return diff;\n' +
      '      }',
    replace: '      var diff = variantRate(a) - variantRate(b);\n' +
      '      if (diff) {\n' +
      '        return diff;\n' +
      '      }'
  },
  {
    name: 'EXT-X-MAP in a master is accepted',
    search: '  function masterReason(manifest) {\n' +
      '    if (manifest.map) {\n' +
      "      return 'ext-x-map';\n" +
      '    }',
    replace: '  function masterReason(manifest) {\n' +
      '    if (false) {\n' +
      "      return 'ext-x-map';\n" +
      '    }'
  },
  {
    name: 'VERSION > 3 in a master is accepted',
    search: "    if (manifest.version > MAX_VERSION) {\n" +
      "      return 'version';\n" +
      '    }\n' +
      "    return '';\n" +
      '  }',
    replace: '    if (false) {\n' +
      "      return 'version';\n" +
      '    }\n' +
      "    return '';\n" +
      '  }'
  },
  {
    name: 'a non-HLS body is not rejected as not-hls',
    search: '    if (!manifest.hls) {\n' +
      "      return 'not-hls';\n" +
      '    }',
    replace: '    if (false) {\n' +
      "      return 'not-hls';\n" +
      '    }'
  },
  {
    name: 'EXT-X-MAP in a media playlist is accepted',
    search: '    if (manifest.map) {\n' +
      "      return 'ext-x-map';\n" +
      '    }\n' +
      '    if (manifest.hasM4s) {\n' +
      "      return 'm4s';\n" +
      '    }\n' +
      '    if (manifest.version > MAX_VERSION) {\n' +
      "      return 'version';\n" +
      '    }\n' +
      '    if (!manifest.extinfCount && !manifest.segmentCount) {',
    replace: '    if (false) {\n' +
      "      return 'ext-x-map';\n" +
      '    }\n' +
      '    if (manifest.hasM4s) {\n' +
      "      return 'm4s';\n" +
      '    }\n' +
      '    if (manifest.version > MAX_VERSION) {\n' +
      "      return 'version';\n" +
      '    }\n' +
      '    if (!manifest.extinfCount && !manifest.segmentCount) {'
  },
  {
    name: '.m4s segments in a media playlist are accepted',
    search: '    if (manifest.map) {\n' +
      "      return 'ext-x-map';\n" +
      '    }\n' +
      '    if (manifest.hasM4s) {\n' +
      "      return 'm4s';\n" +
      '    }\n' +
      '    if (manifest.version > MAX_VERSION) {\n' +
      "      return 'version';\n" +
      '    }\n' +
      '    if (!manifest.extinfCount && !manifest.segmentCount) {',
    replace: '    if (manifest.map) {\n' +
      "      return 'ext-x-map';\n" +
      '    }\n' +
      '    if (false) {\n' +
      "      return 'm4s';\n" +
      '    }\n' +
      '    if (manifest.version > MAX_VERSION) {\n' +
      "      return 'version';\n" +
      '    }\n' +
      '    if (!manifest.extinfCount && !manifest.segmentCount) {'
  },
  {
    name: 'VERSION > 3 in a media playlist is accepted',
    search: '    if (manifest.map) {\n' +
      "      return 'ext-x-map';\n" +
      '    }\n' +
      '    if (manifest.hasM4s) {\n' +
      "      return 'm4s';\n" +
      '    }\n' +
      '    if (manifest.version > MAX_VERSION) {\n' +
      "      return 'version';\n" +
      '    }\n' +
      '    if (!manifest.extinfCount && !manifest.segmentCount) {',
    replace: '    if (manifest.map) {\n' +
      "      return 'ext-x-map';\n" +
      '    }\n' +
      '    if (manifest.hasM4s) {\n' +
      "      return 'm4s';\n" +
      '    }\n' +
      '    if (false) {\n' +
      "      return 'version';\n" +
      '    }\n' +
      '    if (!manifest.extinfCount && !manifest.segmentCount) {'
  },
  {
    name: 'a variant with AUDIO="group" is not rejected',
    search: '    } else if (variant.audio) {\n' +
      '      variant.rejected = true;\n' +
      "      variant.reason = 'ext-x-media';\n" +
      '    } else if (M4S_PATTERN.test(variant.url)) {',
    replace: '    } else if (false) {\n' +
      '      variant.rejected = true;\n' +
      "      variant.reason = 'ext-x-media';\n" +
      '    } else if (M4S_PATTERN.test(variant.url)) {'
  },
  {
    name: 'a variant URI ending in .m4s is not rejected',
    search: '    } else if (M4S_PATTERN.test(variant.url)) {\n' +
      '      variant.rejected = true;\n' +
      "      variant.reason = 'm4s';\n" +
      '    }',
    replace: '    } else if (false) {\n' +
      '      variant.rejected = true;\n' +
      "      variant.reason = 'm4s';\n" +
      '    }'
  },
  {
    name: 'relative playlist URIs are not resolved',
    search: '    combined = dir + relative;\n' +
      '    return origin + normalizePath(combined) + pieces.suffix;',
    replace: '    combined = dir + relative;\n' +
      '    return text;'
  },
  {
    name: 'audio-only variants are treated as video tiers',
    search: '    return !!variant && (variant.height > 0 || !!variant.videoCodec);',
    replace: '    return false;'
  },
  {
    name: 'tiers are not deduplicated by rate',
    search: '      if (duplicate) {\n' +
      '        continue;\n' +
      '      }',
    replace: '      if (false) {\n' +
      '        continue;\n' +
      '      }'
  },
  {
    name: 'tiers are sorted highest rate first',
    search: '    tiers.sort(function (a, b) {\n' +
      '      return a.rate - b.rate;\n' +
      '    });',
    replace: '    tiers.sort(function (a, b) {\n' +
      '      return b.rate - a.rate;\n' +
      '    });'
  },
  {
    name: 'a 720p variant is badged 1080p',
    search: '    if (value >= 1080) {\n' +
      "      return { label: '1080p', tier: 'fhd' };\n" +
      '    }',
    replace: '    if (value >= 720) {\n' +
      "      return { label: '1080p', tier: 'fhd' };\n" +
      '    }'
  },
  {
    name: 'an unknown height gets an SD badge',
    search: '    if (value <= 0) {\n' +
      '      return null;\n' +
      '    }',
    replace: '    if (value <= 0) {\n' +
      "      return { label: 'SD', tier: 'sd' };\n" +
      '    }'
  },
  {
    name: "tierIndex('lowest') does not return 0",
    search: "    if (kind === 'lowest') {\n" +
      '      return 0;\n' +
      '    }',
    replace: "    if (kind === 'lowest') {\n" +
      '      return -1;\n' +
      '    }'
  },
  {
    name: 'an exact BANDWIDTH tier match is ignored',
    search: '    if (exact >= 0) {\n' +
      '      return exact;\n' +
      '    }',
    replace: '    if (false) {\n' +
      '      return exact;\n' +
      '    }'
  },
  {
    name: 'the resolved media URL is never cached',
    search: '    memoryCache[key] = copyResult(result);',
    replace: '    memoryCache[key] = null;'
  },
  {
    name: 'the cache is never read',
    search: '      cached = readCache(cacheKey, settings);\n' +
      '      if (cached) {',
    replace: '      cached = readCache(cacheKey, settings);\n' +
      '      if (false) {'
  },
  {
    name: 'invalidate() leaves the cached entry',
    search: '    if (hasOwn(memoryCache, text)) {\n' +
      '      delete memoryCache[text];\n' +
      '    }',
    replace: '    if (hasOwn(memoryCache, text)) {\n' +
      '      text = text;\n' +
      '    }'
  },
  {
    name: 'rejected variants enter the ranking',
    search: '      if (variants[index] && !variants[index].rejected) {',
    replace: '      if (variants[index]) {'
  },
  {
    name: 'a rejected probe still reports ok',
    search: '    result.ok = !!result.url;',
    replace: '    result.ok = true;'
  },
  {
    name: 'EXT-X-VERSION is ignored while parsing',
    search: '        manifest.version = toInt(line.slice(colon + 1), 0);',
    replace: '        manifest.version = 0;'
  },
  {
    name: 'the codec registry is read with video/audio swapped',
    search: "      if (entry.kind === 'video' && !videoCodec) {\n" +
      '        videoCodec = token;\n' +
      "      } else if (entry.kind === 'audio' && !audioCodec) {\n" +
      '        audioCodec = token;\n' +
      '      }',
    replace: "      if (entry.kind === 'audio' && !videoCodec) {\n" +
      '        videoCodec = token;\n' +
      "      } else if (entry.kind === 'video' && !audioCodec) {\n" +
      '        audioCodec = token;\n' +
      '      }'
  },
  {
    name: 'AVERAGE-BANDWIDTH is dropped while parsing',
    search: "    var averageBandwidth = toInt(attributeValue(attributes, 'AVERAGE-BANDWIDTH'), 0);",
    replace: '    var averageBandwidth = 0;'
  },
  {
    name: 'a manifest with #EXT-X-STREAM-INF is not a master',
    search: '    if (manifest.hasStreamInf) {\n' +
      "      manifest.kind = 'master';\n" +
      '    } else if (manifest.hasExtinf || manifest.hasTarget) {',
    replace: '    if (false) {\n' +
      "      manifest.kind = 'master';\n" +
      '    } else if (manifest.hasExtinf || manifest.hasTarget) {'
  },
  {
    name: '.m4s segment lines are not detected',
    search: '          manifest.segmentCount++;\n' +
      '          if (M4S_PATTERN.test(line)) {\n' +
      '            manifest.hasM4s = true;\n' +
      '          }',
    replace: '          manifest.segmentCount++;\n' +
      '          if (false) {\n' +
      '            manifest.hasM4s = true;\n' +
      '          }'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(loadModule(source));
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed + ' failed, ' +
    base.checks + ' checks');
  var index;
  if (base.failed !== 0) {
    ok = false;
    for (index = 0; index < base.failures.length; index++) {
      console.log('  ' + base.failures[index]);
    }
  }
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

var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(loadModule(source));
  console.log('checks: ' + result.checks + ', passed: ' + result.passed +
    ', failed: ' + result.failed);
  var failureIndex;
  for (failureIndex = 0; failureIndex < result.failures.length; failureIndex++) {
    console.log('FAIL ' + result.failures[failureIndex]);
  }
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
