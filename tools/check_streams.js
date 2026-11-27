#!/usr/bin/env node
/**
 * tools/check_streams.js — живая проверка всех потоков из js/channels.js.
 *
 * Зачем: нативный загрузчик HLS на webOS 3.0 может отказаться от манифеста,
 * и тогда телевизор показывает «СИГНАЛ ПОТЕРЯН» с MEDIA_ERR_SRC_NOT_SUPPORTED
 * (rs=0, ns=3 — то есть не загрузился сам плейлист). Проверяем по сети то,
 * чего не видно в коде:
 *   - отдаётся ли манифест с Content-Encoding: gzip (нативный загрузчик его
 *     не распаковывает — такой адрес для TV негоден);
 *   - есть ли #EXTM3U, это master или media, сколько сегментов;
 *   - есть ли Access-Control-Allow-Origin (у рабочих демо-потоков он есть,
 *     у CDN НТВ его нет — это подозреваемый №1).
 *
 * Запуск:  node tools/check_streams.js
 * Код выхода 1, если найден непригодный адрес.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const CHANNELS = path.join(ROOT, 'js', 'channels.js');
const TIMEOUT = 20000;
const UA = 'Mozilla/5.0 (Web0S; Linux/SmartTV)';

function readChannels() {
  const text = fs.readFileSync(CHANNELS, 'utf8');
  const blocks = text.split('\n  {\n').slice(1);
  const channels = [];
  for (const block of blocks) {
    const id = /id:\s*'([^']+)'/.exec(block);
    if (!id) { continue; }
    const name = /name:\s*'([^']+)'/.exec(block);
    const urls = [];
    const re = /'(https?:\/\/[^']+)'/g;
    let hit = re.exec(block);
    while (hit) {
      urls.push(hit[1]);
      hit = re.exec(block);
    }
    channels.push({ id: id[1], name: name ? name[1] : id[1], urls });
  }
  return channels;
}

function get(url) {
  return new Promise((resolve) => {
    const req = https.get(url, {
      headers: { 'User-Agent': UA, 'Accept-Encoding': 'identity', Connection: 'close' },
      timeout: TIMEOUT,
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => { chunks.push(chunk); });
      res.on('end', () => {
        let body = Buffer.concat(chunks);
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        if (enc === 'gzip' || (body[0] === 0x1f && body[1] === 0x8b)) {
          try { body = zlib.gunzipSync(body); } catch { body = Buffer.alloc(0); }
        }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          gzip: enc === 'gzip' || (body[0] === 0x1f && body[1] === 0x8b),
          text: body.toString('utf8').replace(/^\uFEFF/, ''),
        });
      });
    });
    req.on('timeout', () => { req.destroy(new Error('таймаут')); });
    req.on('error', (err) => { resolve({ error: `${err.name}: ${err.message}` }); });
  });
}

function describe(res) {
  if (res.error) { return { ok: false, note: res.error }; }
  if (res.status !== 200) { return { ok: false, note: `HTTP ${res.status}` }; }
  if (!res.text.startsWith('#EXTM3U')) {
    return { ok: false, note: `не HLS (enc=${res.headers['content-encoding'] || '-'})` };
  }
  if (res.gzip) {
    return { ok: false, note: 'Content-Encoding: gzip — нативный загрузчик TV не распакует' };
  }
  const lines = res.text.split('\n').map((l) => l.trim());
  const isMaster = res.text.indexOf('#EXT-X-STREAM-INF') >= 0;
  const segs = lines.filter((l) => l && l.charAt(0) !== '#');
  const durs = lines.filter((l) => l.indexOf('#EXTINF') === 0)
    .map((l) => parseFloat(l.split(':')[1]));
  const total = durs.reduce((sum, d) => sum + (isNaN(d) ? 0 : d), 0);
  const notes = [
    isMaster ? 'master' : 'media',
    `элементов ${segs.length}`,
  ];
  if (!isMaster) { notes.push(`окно ${Math.round(total)} с`); }
  notes.push(`CORS ${res.headers['access-control-allow-origin'] || 'НЕТ'}`);
  if (res.text.indexOf('#EXT-X-MEDIA:TYPE=SUBTITLES') >= 0) {
    notes.push('группа SUBTITLES (webOS 3.0 на ней висит)');
  }
  return { ok: true, note: notes.join(', '), master: isMaster, first: segs[0] || '' };
}

/** Второй уровень: master -> вариант. Здесь и ловится gzip у tracks-v*. */
async function chainNote(url, verdict) {
  if (!verdict.master || !verdict.first) { return ''; }
  const child = new URL(verdict.first, url).toString();
  const res = await get(child);
  if (res.error) { return `вариант ${verdict.first}: ${res.error}`; }
  const kind = res.text.indexOf('#EXT-X-STREAM-INF') >= 0 ? 'master' : 'media';
  const enc = res.gzip ? 'gzip' : 'без сжатия';
  return `вариант ${verdict.first}: ${res.status}, ${kind}, ${enc}`;
}

function isPlaceholder(url) {
  return url.indexOf('...') >= 0 || /\/\/[^/]*\.\//.test(url);
}

async function main() {
  const channels = readChannels();
  if (!channels.length) {
    console.error('не удалось разобрать js/channels.js');
    return 2;
  }

  let total = 0;
  let bad = 0;
  let warns = 0;

  for (const ch of channels) {
    console.log(`\n${ch.id} — ${ch.name}`);
    const seen = new Set();
    for (const url of ch.urls) {
      if (seen.has(url)) { continue; }
      seen.add(url);

      if (isPlaceholder(url)) {
        console.log(`  шаблон в примере, пропущен  ${url}`);
        continue;
      }
      if (/\.(mp4|m4v)(\?|$)/i.test(url)) {
        console.log(`  mp4-фолбэк (не HLS), пропущен  ${url}`);
        continue;
      }

      total += 1;
      const res = await get(url);
      const verdict = describe(res);
      if (!verdict.ok) { bad += 1; }
      console.log(`  ${verdict.ok ? 'OK  ' : 'ПЛОХ'} ${url}`);
      console.log(`       ${verdict.note}`);
      const extra = await chainNote(url, verdict);
      if (extra) {
        console.log(`       ${extra}`);
        if (extra.indexOf('gzip') >= 0) {
          /* gzip на уровне варианта — не приговор (его видит только
             встроенный загрузчик), но и не чисто: пишем отдельно */
          warns += 1;
        }
      }
    }
  }

  console.log(`\nитого: ${total} адресов, непригодных для телевизора: ${bad}`);
  if (warns) { console.log(`предупреждений (gzip внутри цепочки): ${warns}`); }
  return bad ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }, (err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exitCode = 2;
});
