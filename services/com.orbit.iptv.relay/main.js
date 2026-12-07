/*
 * Orbit IPTV relay service -- webOS entry point.
 *
 * ES5 only (Node 0.12.2 on webOS TV 3.x). Package metadata:
 * package.json points here; services.json registers
 * luna://com.orbit.iptv.relay on the Luna bus.
 */
/* eslint-env node */
'use strict';

var Service;
var core;

try {
  Service = require('webos-service');
} catch (loadErr) {
  try {
    console.log('[orbit-relay] webos-service is unavailable: ' +
      String(loadErr.message || loadErr));
  } catch (logErr) {
    /* no console in this environment */
  }
  process.exit(1);
}

core = require('./lib/core');

var service = new Service('com.orbit.iptv.relay');
core.attach(service);

/*
 * A relay must not die silently on a stray exception (a malformed upstream
 * header, for example). Log and keep serving; the app can call relay.stop.
 */
process.on('uncaughtException', function (err) {
  var text = err && err.stack ? err.stack : String(err);
  try {
    console.log('[orbit-relay] uncaught exception: ' + text);
  } catch (logErr) {
    /* nothing left to do */
  }
});
