# JS Luna service delivery (`native-svc` lane)

Status: the service, its manifests and the additive packager change are implemented and
tested on the host. Nothing in this lane was executed on a TV, on the webOS emulator, or in
a real `webos-service` process. Section 6 states exactly which claims are verified and which
remain device probes.

Files:

```
services/com.orbit.iptv.relay/
  package.json          service metadata (name == directory, main == main.js)
  services.json         Luna registration (id == name, services[] == name)
  main.js               entry point: webos-service + core.attach
  lib/core.js           Luna command layer, subscriptions, ActivityManager keep-alive
  lib/upstream.js       HTTP client: redirects, gzip/deflate, byte caps, probe
  lib/hls.js            base64url, UTF-8/BOM-safe playlist URI rewriting
  lib/relay.js          loopback HTTP relay, sessions, playlist rewrite, streaming

tests/service.test.js           mock Luna bus + upstream server, 146 checks + 13 mutants
tests/test_service_bundle.py    manifest + ES5 guard, 6 sabotage cases
tools/build_ipk.py              additive: packages usr/palm/services/<name>/ (0644, bin/ 0755)
tools/native/orbit-helper.c     freestanding ARMv7 build evidence
tools/native/orbit-helper.rs    no_std Rust counterpart (build evidence)
tools/native/build/             produced ELF32 ARM binaries (evidence, not packaged)
```

`js/app.js`, `index.html`, `appinfo.json` and the existing `dist/` artifact were not touched.

---

## 1. What is packaged

The IPK keeps the verified app layout and adds the service beside it:

```
usr/palm/applications/com.orbit.iptv/...          app files, mode 0644
usr/palm/packages/com.orbit.iptv/packageinfo.json
usr/palm/services/com.orbit.iptv.relay/main.js    service files, mode 0644
usr/palm/services/com.orbit.iptv.relay/package.json
usr/palm/services/com.orbit.iptv.relay/services.json
usr/palm/services/com.orbit.iptv.relay/lib/*.js
```

Directories are 0755. `bin/` and `libexec/` inside a service would be 0755 so a future
native binary keeps its executable bit; current service files are all `.js`/`.json`.

`tools/build_ipk.py` changes are additive:

- `services/` is excluded from the app-directory walk, so app bytes and modes are unchanged;
- `walk_service_files(app_id)` discovers one directory per service and enforces the format
  before packaging: the name starts with `app_id + "."`, `package.json` and `services.json`
  exist, `package.name` and `services.json.id` equal the directory, `package.main` exists,
  every `services[].name` starts with the app ID, no symlinks / hidden files / non-ASCII;
- `build_data_members` adds `usr/palm/services` and the service trees to `data.tar.gz`;
- `--list` prints app files followed by `services/<name>/<rel>` lines.

Build observed in a temp directory (never `dist/`):

```
$ python -I tools/build_ipk.py --out <temp>
файлов в приложении : 103 + packageinfo.json (+ 21 каталогов)
сервисов        : 1 (7 файлов)
каталоги        : ./usr/palm/applications/com.orbit.iptv/, ./usr/palm/packages/com.orbit.iptv/packageinfo.json
                  ./usr/palm/services/<service-name>/
...
$ python -I tools/build_ipk.py --list | grep '^services/'
services/com.orbit.iptv.relay/main.js
services/com.orbit.iptv.relay/package.json
services/com.orbit.iptv.relay/services.json
services/com.orbit.iptv.relay/lib/core.js
services/com.orbit.iptv.relay/lib/hls.js
services/com.orbit.iptv.relay/lib/relay.js
services/com.orbit.iptv.relay/lib/upstream.js
```

`tests/test_ipk.py` now validates service composition, service content and tar modes in
addition to the original checks: 26 checks, 0 failed, and its self-test kills the
"service file missing / stale / wrong mode" mutants. The original `dist/` artifact is
byte-identical to the recorded one:

```
9a0a2258a988d32686340dec1a8ce24c957966dbdd215dad2ad89e237eb74db5 *dist/com.orbit.iptv_0.2.0_all.ipk
```

---

## 2. Manifest contract

`services/com.orbit.iptv.relay/package.json`:

```json
{
  "name": "com.orbit.iptv.relay",
  "version": "0.1.0",
  "description": "Orbit IPTV HTTP fetch and loopback relay service",
  "main": "main.js"
}
```

`services/com.orbit.iptv.relay/services.json`:

```json
{
  "id": "com.orbit.iptv.relay",
  "description": "Orbit IPTV HTTP fetch and loopback relay service",
  "services": [
    {
      "name": "com.orbit.iptv.relay",
      "description": "Fetches upstream HTTP without browser CORS and relays HLS on 127.0.0.1"
    }
  ]
}
```

This is a JS service: no `"engine": "native"`, no `"executable"`. The name begins with the
app ID `com.orbit.iptv`, as LG requires for a service packaged with an app (research S3, S8).
`appinfo.json` needs no change and no `requiredPermissions`: the service runs inside the
app's jail and inherits its network access; only a native service would need the
rooted/elevated registration path (research §4.5).

`tests/test_service_bundle.py` enforces this contract and the ES5 syntax of every service
`.js` file after stripping comments and string literals (no `const`/`let`/arrow/class/
template literals/spread/async/await/Promise/Object.assign/Map/Set). Its self-test mutates
a copy six ways (package name, manifest id, missing service entry, native engine, missing
`main`, real arrow function) and requires a failure each time: 6/6 pass.

---

## 3. Luna API

Service URI: `luna://com.orbit.iptv.relay/<command>`. The app calls it through the existing
`js/luna.js` bridge (`OrbitLuna.request` / `OrbitLuna.subscribe`), which wraps the legacy
`PalmServiceBridge` this TV already uses (research S10/S26; `js/luna.js`).

Error shape follows the repo's Luna convention. Input validation answers
`{ returnValue: false, errorCode: -1, errorText: "..." }`. Transport failures for
`fetch`/`probe` answer `returnValue: true, ok: false, errorText: "..."`, because the service
itself succeeded in reporting the upstream failure.

### `ping`

No parameters. Reply:

```json
{ "returnValue": true, "service": "com.orbit.iptv.relay", "version": "0.1.0", "time": 0 }
```

### `fetch`

Parameters: `url` (required, http/https), `method` (default `GET`), `headers` (object of
string values; caller values override defaults), `body` (string), `maxBytes` (default
1 MiB), `timeoutMs` (default 15000), `text` (boolean; include decoded text even for a
non-text content type).

Reply:

```json
{
  "returnValue": true, "ok": true,
  "status": 200, "statusText": "OK",
  "headers": { "content-type": "..." },
  "finalUrl": "https://...",
  "wireBytes": 0, "bytes": 0, "truncated": false,
  "body": "<base64 of the decoded body>",
  "text": "<decoded UTF-8, present when textual and <= 512 KiB>"
}
```

Redirects 301/302/303/307/308 are followed (max 5); gzip/deflate are decoded; the body is
capped at `maxBytes` and flagged `truncated` instead of exhausting memory. A decode failure
keeps the raw bytes and adds `decodeError`.

### `probe`

Parameters: `url` (required), `headers`, `timeoutMs` (default 15000). HEAD first; on any
network error or status >= 400 retries GET with `Range: bytes=0-1023` and reads only
headers. Reply:

```json
{
  "returnValue": true, "ok": true, "reachable": true,
  "status": 200, "statusText": "OK",
  "contentType": "...", "contentLength": "123",
  "finalUrl": "https://...", "method": "HEAD",
  "attempts": [{ "method": "HEAD", "status": 200 }]
}
```

### `relay.start`

Parameters:

- `url` (optional): if present, the reply includes `relayUrl` for exactly this target;
- `headers` (optional object), `userAgent` (optional string), `referrer` (optional string):
  the session's upstream request headers;
- `host` (optional; only `127.0.0.1`, `localhost`, `::1` accepted; default `127.0.0.1`);
- `port` (optional; default 0 = ephemeral);
- `token` (optional; 8–64 chars of `[A-Za-z0-9_-]`; generated with `crypto.randomBytes`
  when absent). A token already in use is rejected.

Reply:

```json
{
  "returnValue": true, "ok": true, "running": true,
  "host": "127.0.0.1", "port": 41234, "token": "…",
  "base": "http://127.0.0.1:41234",
  "relayUrl": "http://127.0.0.1:41234/s/…/u/…", "target": "https://…",
  "subscription": true, "subscribers": 1
}
```

Every call adds a session while the server keeps running. The session token is the only
capability; there is no API to list or fetch another session's headers.

If the caller used `subscribe: true` (as `OrbitLuna.subscribe` does), the subscription stays
open and counts toward keep-alive. Cancelling it fires `cancel` on the service emitter and
drops it from the count.

### `relay.stop`

Parameters: `token` (optional). With `token`, closes that session; when it was the last one
the server closes too. Without `token`, stops the server and drops every session. Reply:

```json
{ "returnValue": true, "ok": true, "stopped": true }
```

An unknown token is an error (`returnValue: false`).

### `relay.status`

No parameters. Reply:

```json
{
  "returnValue": true, "ok": true,
  "running": true, "host": "127.0.0.1", "port": 41234,
  "uptimeMs": 0, "requests": 0, "bytesOut": 0,
  "sessions": [{ "token": "…", "createdAt": 0, "requests": 0, "bytesOut": 0 }],
  "subscribers": 1
}
```

Session headers (UA/Referer/cookies) are never returned.

### `relay.wrap`

Parameters: `url` (required, http/https), `token` (optional when exactly one session
exists). Reply:

```json
{ "returnValue": true, "ok": true, "token": "…", "target": "https://…", "relayUrl": "http://127.0.0.1:…/s/…/u/…" }
```

---

## 4. Relay semantics and limits

Routes on the loopback server:

- `GET|HEAD /ping` → `{ ok, service, port, uptimeMs }`;
- `GET|HEAD /s/<token>/u/<base64url(absolute URL)>` → proxied upstream.

Behaviour:

- The server binds only `127.0.0.1`; a non-loopback `host` is rejected.
- Tokens must match `^[A-Za-z0-9_-]{8,64}$`; unknown sessions answer 404, malformed targets
  400, other methods 405.
- Upstream requests carry the session's UA/Referer/headers plus the client's `Range`,
  `If-None-Match`, `If-Modified-Since`; `Accept-Encoding: identity` is forced so segment
  bytes pass through unchanged.
- Playlists are detected by content type or `.m3u8`/`.m3u` extension and rewritten: every
  non-comment line and every `URI="..."` attribute (`EXT-X-KEY`, `EXT-X-MAP`,
  `EXT-X-MEDIA`, `EXT-X-SESSION-KEY`, …) is resolved against the playlist's final URL and
  wrapped as `/s/<token>/u/<b64url>`. BOM and CRLF are handled. Playlists over 2 MiB or
  undecodable playlists answer 502.
- Segments, keys and init maps are streamed byte-for-byte with only
  `content-type`, `content-length`, `content-range`, `accept-ranges`, `last-modified`,
  `etag`, `cache-control`, `expires` forwarded, plus `Access-Control-Allow-Origin: *`.
- An idle timer stops the relay after 30 minutes without a request, so a service left
  behind cannot listen forever. `relay.stop` also destroys keep-alive sockets.
- While the relay runs, the core creates an ActivityManager activity and sets
  `activityManager.idleTimeout = 120` seconds; the activity is completed when the relay
  stops. This is the documented way around the 5-second idle exit (research S10).

CORS note: the app is a `file://` page, so hls.js XHR to `http://127.0.0.1` is a
cross-origin request with a `null` origin. The relay answers `Access-Control-Allow-Origin: *`
precisely for that case. A native `<video src>` does not need CORS at all. Neither path was
exercised on the TV.

---

## 5. Install path

The resulting IPK is a normal Developer Mode / Homebrew Channel package. For a JS service no
elevation step is involved (that is the native-service problem, research §4.5); the service
files land under `usr/palm/services/` and the platform registers the name from
`services.json`.

This lane did **not** install the package. `ares-install --device <tv> <ipk>` in Developer
Mode, or the HBC install service, remains the first device step. The existing `dist/`
artifact is unchanged; the service appears only in IPKs built from this tree.

CI gap: `.github/workflows/ci.yml` runs the module suites and `tests/test_ipk.py`, but it
does not yet run the two new suites. Add to the "Модульные наборы" step:

```yaml
node tests/service.test.js --self-test
python -I tests/test_service_bundle.py --self-test
```

---

## 6. Verified vs unverified

Verified on this host (Windows 11, Node 22, Python 3.13):

| Check | Command | Result |
|---|---|---|
| Service behaviour (HTTP client, redirects, gzip, caps, probe, relay, playlists, headers, security, subscriptions, activity, stop) | `node tests/service.test.js` | 146 checks, 0 failed |
| Sabotage: 13 single-line mutations (redirect handling, header merge, byte cap, decode, playlist rewrite, token check, loopback check, session lifecycle, subscription tracking, activity release, …) | `node tests/service.test.js --self-test` | 13/13 mutants killed |
| Manifest + ES5 contract, 6 mutations | `python -I tests/test_service_bundle.py --self-test` | all SELF-TEST PASS |
| IPK layout, ar members, modes, service composition/content, plus self-test mutants | `python -I tests/test_ipk.py <temp-ipk> --self-test` | 26 checks, 0 failed; every SELF-TEST PASS |
| Original artifact untouched | `sha256sum dist/com.orbit.iptv_0.2.0_all.ipk` | `9a0a2258…eb74db5` |
| Lint of the new code | `python -I tools/lint.py` | The lane's files pass all four linters; the full gate's remaining red is outside this lane (see §10) |

Not verified anywhere — no emulator run, no TV run:

- that a `webos-service` process on firmware 05.70.45 exposes the assumed API surface
  (`service.register` emitter with `cancel`, `message.isSubscription`, `message.uniqueToken`,
  `activityManager.create/complete`); the mock follows the documented API (research S10),
  but the device is the authority;
- that a stock 3.0 jail lets a JS service bind `127.0.0.1` (research U3, gate G2);
- that the installed IPK registers `com.orbit.iptv.relay` on the bus at all;
- that hls.js may XHR from the `file://` app to loopback, and that the native pipeline
  accepts the rewritten playlists (the codec question is separate, research U4/U5);
- memory/CPU cost of the relay on the TV SoC;
- behaviour on pause longer than 30 minutes: the relay stops itself, and playback would
  need `relay.start` again.

The emulator column is empty because this lane never drove the emulator. The research
document already notes the emulator cannot settle native or codec questions
(research §3.6); the items above are TV probes.

---

## 7. Integration steps for `app.js` (for the lead)

Do not wire this blindly; the existing `playCurrent`/`resolveUrl`/`loadUrl` flow and the
MSE/native routing stay in charge. The service only replaces the URL the player receives.

1. Feature-detect the bridge: `OrbitLuna.available` is already a live property. If false,
   keep the current direct-URL path unchanged.
2. Start one relay session per playback attempt and stop the previous one first. The
   service has no "reuse this token" operation; a new `relay.start` must use a new token
   (or omit `token` and accept the generated one).
3. Use `OrbitLuna.subscribe` for `relay.start`, not `request`: the open subscription is a
   second keep-alive besides the ActivityManager activity, and its `cancel()` reaches the
   service as a `cancel` event.
4. Pass the channel's provider headers. `userAgent` and `referrer` are first-class fields
   (the channel model already has them); anything else goes in `headers`. Without them the
   relay uses `OrbitIPTV/0.2 (+webOS)` and no Referer.
5. Hand `reply.relayUrl` to the existing loader exactly where the direct stream URL would
   go. hls.js and the native `<video>` both work with it; the relay rewrites every child
   URI, so relative segments and keys resolve on loopback.
6. On channel change, stop, or app exit: `handle.cancel()` and
   `relay.stop { token }`. Do not call `relay.stop` without a token while another channel
   could still be playing.
7. On any relay failure, fall back to the current direct URL path (log the `errorText`).
   A missing service must not break playback.

Sketch (ES5, to adapt to the real function names):

```js
var relayHandle = null;
var relayToken = null;

function stopRelay() {
  if (relayHandle) {
    relayHandle.cancel();
    relayHandle = null;
  }
  if (relayToken) {
    OrbitLuna.request('luna://com.orbit.iptv.relay/relay.stop',
      { token: relayToken },
      function () {},
      function () {});
    relayToken = null;
  }
}

function relayUrlFor(channel, streamUrl, onReady, onFailed) {
  stopRelay();
  if (!OrbitLuna.available) {
    onFailed('no luna bridge');
    return;
  }
  relayHandle = OrbitLuna.subscribe(
    'luna://com.orbit.iptv.relay/relay.start',
    {
      url: streamUrl,
      userAgent: channel.userAgent || '',
      referrer: channel.referrer || '',
      headers: channel.headers || {}
    },
    function (reply) {
      if (!reply || !reply.relayUrl) {
        onFailed('relay reply without relayUrl');
        return;
      }
      relayToken = reply.token;
      onReady(reply.relayUrl);
    },
    function (err) {
      onFailed(err && err.errorText ? err.errorText : 'relay start failed');
    }
  );
}
```

Then, in the existing playback path: try the relay, and on failure or bridge absence call
the current direct-URL code. `stopRelay()` belongs where playback is torn down (channel
change, app close) and before the next `relayUrlFor`.

The service stays alive while the subscription is open or the activity exists. If the app
is killed without `relay.stop`, the 30-minute idle timer closes the relay; the activity is
released when the relay stops.

---

## 8. C and Rust build record

Question: can a minimal armv7 helper be cross-compiled from this Windows host? Yes for
both C and Rust, to a static ELF; nothing was executed and nothing is packaged.

### C (clang 23.1.1 + ld.lld, already installed)

```
E:/!projects/clang/bin/clang.exe --target=armv7-unknown-linux-gnueabi \
  -nostdlib -static -ffreestanding -fno-builtin \
  -march=armv7-a -mfloat-abi=softfp -mfpu=vfpv3-d16 -marm -Os \
  -fuse-ld=lld -Wl,-e,_start \
  -o tools/native/build/orbit-helper tools/native/orbit-helper.c
```

Exit 0; 1156 bytes. `llvm-readelf -h`: `ELF32`, little endian, `Type: EXEC`,
`Machine: ARM`, entry `0x2010c`, flags `0x5000200` (EABI5, soft-float). `llvm-readelf -A`:
`CPU_arch: ARM v7`, `CPU_arch_profile: Application`, `THUMB_ISA_use: Thumb-2`,
`FP_arch: VFPv3-D16`, `ABI_enum_size: Int32`. No `INTERP` segment: static. `llvm-objdump -d`
shows the two raw syscalls in `_start`: `mov r7, #4; svc #0` (write) and
`mov r7, #1; svc #0` (exit). The source is freestanding (`_start`, no libc, Linux ARM EABI).

### Rust (rustc 1.98.1 MSVC)

The installed toolchain has no armv7 standard library: `--print target-libdir` points at
`…/lib/rustlib/armv7-unknown-linux-gnueabi/lib`, which does not exist, and the first build
failed exactly as expected:

```
error[E0463]: can't find crate for `core`
  = note: the `armv7-unknown-linux-gnueabi` target may not be installed
```

There is no rustup on this host, so `rustup target add` was not available. The official
component was fetched instead (27,218,116 bytes) into a temp directory:

```
https://static.rust-lang.org/dist/rust-std-1.98.1-armv7-unknown-linux-gnueabi.tar.xz
```

Its `lib/rustlib/armv7-unknown-linux-gnueabi/lib` was copied into a minimal `--sysroot`, and
the no_std binary built with clang as linker:

```
"…/rustc.exe" --sysroot <temp>/sysroot --target armv7-unknown-linux-gnueabi \
  -O -C panic=abort -C linker=E:/!projects/clang/bin/clang.exe \
  -C link-arg=--target=armv7-unknown-linux-gnueabi \
  -C link-arg=-nostdlib -C link-arg=-static -C link-arg=-no-pie \
  -C link-arg=-Wl,-e,_start --edition 2021 \
  -o tools/native/build/orbit-helper-rs tools/native/orbit-helper.rs
```

Exit 0 (rustc warns that its own `-pie` and the added `-no-pie` are unused for this link;
harmless). 1124 bytes. Header and attributes match the C helper: `ELF32` LSB `EXEC` `ARM`,
entry `0x2010c`, flags `0x5000200`, ARM v7 / VFPv3-D16, no `INTERP`, and the same two
`svc #0` instructions in `_start`.

What this does and does not prove:

- proves the host can emit a static ARMv7 EABI5 soft-float executable with the ABI the
  community webOS NDK targets (`arm-webos-linux-gnueabi`, `TARGET_FPU=softfp`,
  research §1.1/§3.2);
- does not prove the TV userland ABI on 3.0 (research U1) or that the jail permits `execve`
  (U2) — both are device probes;
- does not prove the binaries run: they were never executed (the host is x86_64, and the
  emulator/TV were not used);
- the webosbrew `native-toolchain` itself was not installed: it is distributed for
  Linux/macOS hosts, and clang already targets the triple directly. The Rust path needed
  only the official `rust-std` component, downloaded into a temp sysroot; nothing was
  installed system-wide.

Both binaries sit in `tools/native/build/` as evidence. `tools/` is outside the IPK, so
neither is shipped, and `tools/build_ipk.py` would only mark a packaged binary 0755 if one
were placed in a service's `bin/`.

---

## 9. Reproduce

```bash
node tests/service.test.js
node tests/service.test.js --self-test
python -I tests/test_service_bundle.py --self-test
python -I tools/build_ipk.py --out <new-temp-dir>
python -I tests/test_ipk.py <new-temp-dir>/com.orbit.iptv_0.2.0_all.ipk --self-test
python -I tools/lint.py
```

C helper:

```bash
mkdir -p tools/native/build
E:/!projects/clang/bin/clang.exe --target=armv7-unknown-linux-gnueabi \
  -nostdlib -static -ffreestanding -fno-builtin -march=armv7-a \
  -mfloat-abi=softfp -mfpu=vfpv3-d16 -marm -Os -fuse-ld=lld -Wl,-e,_start \
  -o tools/native/build/orbit-helper tools/native/orbit-helper.c
E:/!projects/clang/bin/llvm-readelf.exe -h -A tools/native/build/orbit-helper
```

Rust helper: fetch `rust-std-1.98.1-armv7-unknown-linux-gnueabi.tar.xz`, copy its
`lib/rustlib/armv7-unknown-linux-gnueabi/lib` into `<sysroot>/lib/rustlib/…`, then run the
`rustc` command in §8.

---

## 10. Open items for the lead

1. Wire the two new test suites into CI (exact lines in §5).
2. Wire `relayUrlFor`/`stopRelay` into `app.js` (§7) behind `OrbitLuna.available`.
3. Device probe order (matches research gates G2/G3):
   - install the temp-built IPK in Developer Mode;
   - `luna-send -n 1 luna://com.orbit.iptv.relay/ping '{}'` from the TV shell;
   - `relay.start` with a real channel, then `curl http://127.0.0.1:<port>/ping` and a
     rewritten playlist from the TV shell;
   - play through the native pipeline and through hls.js; observe `readyState`.
4. If `relay.start` fails with `EACCES`/`EADDRINUSE`, the jail blocks the listen (U3) and
   the fallback is the sidecar/native path in the research document, not more relay code.
5. Full-gate status at handoff: `services/**`, `tests/service.test.js`,
   `tests/test_service_bundle.py`, `tools/build_ipk.py` and `tools/native/**` pass
   ESLint/JSHint/Ruff/Pylint; `services/**/*.js` has a scoped Node override in
   `.eslintrc.json` and stays inside the gate. The only remaining red is outside this lane
   and in files their owners were editing concurrently: `js/app.js` (`isMseChannel` unused)
   and `tools/channels/import_channels.py` (Ruff F821/F524). This lane must not edit
   `js/app.js` per its brief.

---

## 11. Sources

Packaging, registration and runtime facts are cited from the research document
`docs/research/webos-native-backend.md`: S2 (JS service basics), S3 (JS service usage and
naming), S8 (`services.json`), S10 (idle exit and ActivityManager), S14 (`usr/palm/services`
install path), S19 (native elevation), S22 (softfp ABI), S26 (Rust target), plus its U1–U3
register. Runtime API details not covered there were verified against the mock harness in
`tests/service.test.js`, not against a device.
