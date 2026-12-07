# Native backend on webOS TV 3.0 (LG OLED55E6V): feasibility, toolchain, and verdict

Research note for Potato IPTV. Web research plus local repo inspection. No code was changed,
nothing was built, and nothing was run on the TV or the emulator.

- **Device**: LG OLED55E6V, 2016, webOS TV 3.0, firmware 05.70.45, Chromium 38.0.2125.122 /
  QtWebEngine 5.2.1, armv7 SoC (LG1312, 4x Cortex-A53).
- **App**: packaged ES5 web app (`file://`), XHR only, native `<video>` HLS plus an
  experimentally proven MSE path through hls.js 0.14.17.
- **Question**: can part of the backend move to C/C++/Rust, and how exactly — HTTP without
  browser CORS, HLS preflight and segment work, MP2 to AAC transcode or TS remuxing, and other
  backend duties.
- **Method**: official LG and webOS OSE documentation first; then webOS OSS, the community
  native toolchain, and homebrew source; local repo evidence last. Every claim below carries a
  numbered source from §10. Anything that can only be settled on the TV is marked
  **UNVERIFIED**.

---

## 0. Answer first

| # | Approach | Verdict on this TV | Root | Effort | Comment |
|---|---|---|---|---|---|
| a | Native Luna service shipped inside the IPK | Feasible only rooted, through Homebrew Channel's `elevate-service`; fragile on 3.0 | **Yes** | M–L | The stock install does not adjust a native service's Luna ACL; HBC's elevation step does (S19) |
| b | Sidecar binary spawned at app start by a bundled JS service | Plausible, but **UNVERIFIED** on a stock 3.0 jail; the HBC precedent runs unjailed | No, in principle | M | Best native path if native code is ever needed (S18, S19, S20, S13) |
| c | Rust static helper via C ABI, used as (b) | Feasible to build; no verified Rust component on 3.x | No, in principle | M | `armv7-unknown-linux-gnueabi`, the same soft-float ABI as the webOS NDK (S26, S22) |
| d | WebAssembly in Chromium 38 | **Not feasible** | — | — | WASM shipped in Chrome 57; this engine is Chromium 38 (S4, S29) |
| e | JS Luna service only (no native code) | **Feasible now**, officially supported, no root | No | S–M | Node 0.12, ES5, full core modules; can fetch, rewrite HLS, and possibly serve a localhost relay (S2, S11) |

Effort: S < 1 day, M 2–5 days, L 1–3 weeks, for one developer familiar with the codebase.

**Bottom line.** Do not move the backend to C/C++/Rust now. The two needs that looked native —
CORS-free HTTP and MP2 — are not native needs on this set:

- CORS-free HTTP is a Node problem, and webOS ships a supported Node service runtime with
  low-level networking and no root requirement (S2, S11). A JS Luna service can fetch upstream,
  add headers, rewrite playlists, and optionally serve the result to `<video>` from
  `127.0.0.1`, which puts the stream back on the platform media pipeline.
- MP2 is decoded by the TV's media pipeline, not by Chromium; LG's 3.0 format table lists
  MPEG-1 Layer I/II inside `.ts` (S6), and the codec research already established that MP2
  cannot work through MSE at all (L4). The remaining question is only whether the 3.0 HLS
  demuxer accepts MP2 inside HLS, and that is a device probe, not a transcoder.

If a genuine native need appears later (raw sockets, low-latency NDL, OpenGL, an existing C
codebase), the order is: sidecar (b/c) first, native Luna service (a) only with root, WASM
never. For this app today, the highest-value "backend move" is a JS Luna service, not native
code.

---

## 1. Premises that needed correcting

Three working assumptions in the task do not match the platform evidence.

### 1.1 "armv7 hard-float" is probably the wrong ABI name

The community toolchain that targets LG TVs is built as `arm-webos-linux-gnueabi`, and the
NDK layer that produced it explicitly sets `TARGET_FPU = "softfp"` (S22). That is the soft-float
*ABI* with hardware floating-point instructions, not `gnueabihf`. Rust's matching target is
`armv7-unknown-linux-gnueabi` (Tier 2, ARMv7-A, Linux 3.2+, glibc 2.17+); `gnueabihf` is a
different ABI and is the wrong default for linking against webOS libraries (S26, S22).

**What to do**: before committing to any native build, run `readelf -h` / `readelf -A` on a
binary from the TV's own `/usr/lib` (or `file` on a copied library) and confirm the ABI. If the
3.0 userland really is hard-float, use `gnueabihf`; the evidence available now says it is not.
This is marked **UNVERIFIED for 3.0 specifically** because the NDK layer was validated against
webOS 4.x-era OSE (S22).

### 1.2 MP2 does not automatically imply a transcode

LG's webOS TV 3.0 format table lists MPEG-1 Layer I and Layer II audio as supported in `.ts`,
`.mkv`, `.avi`, `.mpg` and `.vob` (S6). The codec research confirms the important asymmetry:
MP2 is decoded by the platform pipeline and is unreachable from MSE, because Chromium 38 has no
MP2 codec mapping and hls.js 0.14.17 does not transmux it (L4). So the question is not "how do
we decode MP2" but "does the 3.0 HLS demuxer carry MP2 inside HLS". If it does, no native code
is needed at all — the stream just has to reach the native `<video>` path.

### 1.3 CORS-free HTTP does not require a native helper

webOS JS services are explicitly documented as providing "low-level networking, file system
access, and binary data processing" (S2), and they can use the Node core modules of the
platform's Node version (S11). A service is the supported place to do an HTTP fetch that the
page cannot do itself. The page talks to it over Luna, which is not subject to browser CORS.
Native code is not required for this job.

### 1.4 WASM is not a fallback

WebAssembly shipped in Chrome 57 (S29). webOS TV 3.x runs Chromium 38 (S4). There is no WASM
runtime in this engine and no way to add one from a packaged app. asm.js is the only theoretical fallback in this engine, and it is not worth building an MP2
decoder or an HTTP stack in it.

---

## 2. What the platform actually provides on 3.0

### 2.1 App model

LG documents two web app types: basic (packaged) and hosted (S1). This app is a basic packaged
web app: `appinfo.json` declares `"type": "web"` and `"main": "index.html"` (L6). Packaged web
apps run from the `file://` scheme; LG notes that cookies are not supported for packaged apps,
unlike hosted HTTP/HTTPS apps (S4). The engine is Chromium 38 with the user-agent
`QtWebEngine/5.2.1 Chrome/38.0.2125.122` (S4).

The practical consequences are already known to this project: ES5 only, no `fetch`, no
`Promise`, XHR only, and an opaque origin for anything that looks like CORS.

### 2.2 JS services: the supported backend runtime

A JS service is a Node.js program that runs in the background on behalf of one or more apps
(S2). On webOS TV 3.x it runs **Node.js 0.12.2**, and LG explicitly warns that ES6 syntax
(`const`, `let`, arrow functions, destructuring) is unavailable (S2). It may use the Node core
modules of that version and JavaScript-only third-party modules; **C/C++ addons are forbidden**
(S2, S11).

The important capabilities for this project:

- low-level networking, filesystem access, and binary processing (S2);
- a Luna endpoint that the web app calls through `PalmServiceBridge` (the repo already has
  `js/luna.js` for this);
- no root and no special install route: a JS service is packaged with its app and installed by
  Developer Mode or Homebrew Channel.

The constraints:

- **Idle exit**: `webos-service` has a 5-second idle timer; a service stays alive only while it
  has a subscription or an unanswered request (S10). A long-lived relay must hold an
  ActivityManager activity or a subscription (S10).
- **Jail**: JS services run in a permissions-restricted environment, cannot read files created
  by other apps, and should store data in `/media/internal` (S3).
- **Not a daemon**: LG advises that services should not run for minutes because of memory cost,
  and forbids synchronous Node APIs (S3).
- **Packaging**: JS services cannot be packaged alone; the service name must begin with the app
  ID, and `ares-package APP_DIR SERVICE_DIR` packages both (S3).
- **Metadata**: `package.json` points at the main JS file; `services.json` registers the name on
  the Luna bus (S3, S8). For a JS service, `services.json` does not need `engine` (S8).

### 2.3 Native apps are real, but they are a different app

Native apps are not part of LG's TV web SDK; they are a homebrew/community practice. The
webOS Homebrew native guide describes when native is justified: UDP or raw TCP, low-latency
audio/video through `libndl-directmedia`, OpenGL ES, tight loops or memory control, or an
existing C/C++ codebase (S15). Moonlight is the canonical example: native, SDL2 + NDL, and its
compatibility wiki records support back to webOS 3.x (S27). Native IPKs install through
the same Developer Mode / Homebrew Channel path as web apps (S14, S17).

A native app would replace the entire UI. That is not a backend move and is not what this
project needs.

### 2.4 Native services: supported in principle, broken by permissions on 3.x

A downloadable native service is packaged exactly like a JS service but declares
`"engine": "native"` and `"executable": "<binary>"` in `services.json` (S8). The official OSE
tutorial builds one in C with CMake, linking `gthread-2.0`, `glib-2.0`, `pbnjson_c`,
`luna-service2` and `PmLogLib`, and tests it with `luna-send` (S12). On OSE, `appinstalld`
generates the LS2 configuration files from the app's `requiredPermissions` at install time
(S9).

On webOS TV 3.x this is where it gets ugly. The stock install does not adjust the service's
Luna ACL, and Homebrew Channel ships `elevate-service` precisely to do that job: it patches
`services.d/*.service`,
`roles.d/*.json`, `client-permissions.d`, `api-permissions.d` and `manifests.d` under either
the legacy `/var/palm/ls2` tree or the modern `/var/luna-service2` tree, then runs
`ls-control scan-services` (S19). It also rewrites a native service's `Exec=` from
`/usr/bin/jailer ... <binary>` to the binary path (S19), which means the elevated service runs
outside the jail, with the service manager's privileges.

That is powerful and it is exactly why it needs root.

### 2.5 The jail is mount-based, not a syscall sandbox in the usual sense

The jailer builds a private root under `/var/palm/jail`; nothing is inherited, and the config
names every directory and device node the app gets (S13). The app runs as a non-root user with
a fixed group set (`video`, `audio`, `luna`, `compositor`, `crashd`, `se`), `/media/developer`
is mounted writable as `HOME`, `/media/internal` is read-only, and `/bin`, `/lib`, `/usr/lib`
and similar system trees are mounted read-only (S13). A sample Developer Mode `jail_app.conf`
confirms the same model: explicit mounts, `/media/developer` read-write, `/media/internal`
read-only, no wildcard filesystem access, and no `exec`-denial directive in the config (S32).
The config is signed and downloaded per SDK version rather than baked into the firmware (S31).

This matters for approach (b): a child process spawned by a jailed JS service inherits that
mount namespace. A binary that lives inside the mounted app directory is visible and should be
executable, and networking is present (the jail mounts `/sys/class/net` and the service runtime
is documented to have low-level networking) (S13, S32, S2). What is **not** verified is whether
the jail's policy permits `execve` at all, and whether a JS service may bind a listening socket
on 3.0. No document says it forbids either; no document demonstrates either on a stock 3.0
service. HBC's `child_process` use is not proof, because HBC runs with `thirdparty_jail=off`
via its own `run-js-service` (S20).

### 2.6 Luna is the app-to-service boundary

The web app calls a service by Luna URI, e.g. `luna://com.orbit.iptv.relay/start`; the service
registers a name that must start with the app ID (S3, S8). On 3.0 the app-side bridge is the
legacy `PalmServiceBridge`, which `js/luna.js` already wraps. The modern `webOSTV.js` library
is documented for current platforms; since the existing bridge already works on this TV, there
is no reason to replace it for a relay PoC.

Luna payloads are JSON. That makes Luna good for control messages (URLs, headers, status,
playlist text) and bad for media segments (base64 inflation, message size, latency). A relay
that carries segments should serve them over HTTP on loopback, not over Luna.

---

## 3. Toolchain

### 3.1 LG's TV SDK is web-only

The TV developer portal documents web app development and the ares CLI; native tooling is not
part of the TV SDK. Native development is served by the webOS OSE NDK and by the community
toolchain. This is why every native path here is "unofficial but real", not "supported".

### 3.2 The community NDK

The maintained entry point is `webosbrew/native-toolchain`, which republishes the OpenLGTV
`buildroot-nc4` SDK (S21). Prebuilt downloads exist for:

- Linux x86_64 and Linux arm64;
- macOS x86_64 and macOS arm64.

There is no Windows-native build. On this Windows 11 machine the practical route is WSL2 (or a
Linux VM); the toolchain is a tarball plus `relocate-sdk.sh`, and CMake consumes
`share/buildroot/toolchainfile.cmake` (S21).

The triple is `arm-webos-linux-gnueabi` (S21). The older `meta-lg-webos-ndk` layer is
deprecated as of 2023-07-03 and points at the same replacement; its README is still the clearest
statement of the ABI: `TARGET_SYS = arm-webos-linux-gnueabi`, `TARGET_FPU = softfp`, ARMv7-A +
VFP + NEON (S22).

### 3.3 Building and starting a native service

The OSE downloadable-native-service recipe is the reference (S12):

```
com.orbit.iptv.helper/
  src/main.c
  CMakeLists.txt
  services.json
```

`services.json`:

```json
{
  "id": "com.orbit.iptv.helper",
  "description": "Orbit helper",
  "engine": "native",
  "executable": "orbit-helper",
  "services": [{ "name": "com.orbit.iptv.helper" }]
}
```

`main.c` includes `<luna-service2/lunaservice.h>`, registers a category with
`LSRegisterCategory`, and attaches the main loop with `LSGmainAttach` (S12). CMake links
`gthread-2.0`, `glib-2.0`, `pbnjson_c`, `luna-service2` and `PmLogLib`, and installs the binary
next to `services.json` (S12). Build with the toolchain file from §3.2; package with
`ares-package APP SERVICE_DIR`; install with `ares-install`; test with
`luna-send -f -n 1 luna://com.orbit.iptv.helper/echo '{"input":"Hello"}'` (S12).

On 3.0, add the HBC elevation step from §2.4 before expecting a reply (S19).

### 3.4 Rust

Rust's official target page:

- `armv7-unknown-linux-gnueabi` — Tier 2, ARMv7-A, Linux 3.2+, glibc 2.17+;
- `armv7-unknown-linux-gnueabihf` — Tier 2 with host tools, hard-float ABI;
- both can be cross-compiled from any host (S26).

For webOS libraries, `gnueabi` is the match (S22, S21). For a pure helper that links only
libc, the same target is still the safe choice; do not mix `gnueabihf` objects with webOS
`gnueabi` libraries.

Rust can reach `libluna-service2` either through a small C shim (the OSE C code, compiled into
the Rust binary) or through bindgen against the sysroot. For a sidecar that only speaks HTTP on
loopback, neither is needed: std's `TcpListener`/`TcpStream` plus a minimal HTTP parser is
enough, and it avoids an FFI surface entirely.

Size and CPU are estimates, not measurements: a std-only Rust helper is plausibly a few hundred
KB to a couple of MB; adding TLS and an HTTP stack grows it. Audio-only transcoding on four
Cortex-A53 cores at 1.0 GHz is plausibly cheap; video transcoding is not. These are **not
benchmarked** and are marked **UNVERIFIED**.

### 3.5 Existing Rust-on-webOS-TV evidence

- **Punktfunk** is a native game-streaming client written in Rust, published in the homebrew
  repository — but it requires webOS 5 or newer (S15, S28).
- **Moonlight** is native C/SDL2 and supports 3.x; it proves native binaries run on this
  generation, not that Rust does (S15, S27).
- **PlxNative** was recorded in earlier research as a Rust app on webOS 3.4.3 built for
  `armv7-unknown-linux-gnueabi`, but its repository URL did not resolve when re-checked on
  2026-12-07, so that evidence is **UNVERIFIED** and is not relied on here.

Net: Rust is buildable for this target and there is no platform obstacle in the language
itself, but there is **no verified Rust native service or helper on webOS 3.x**. A PoC would be
the first of its kind on this firmware, which is a risk factor, not a blocker.

### 3.6 The emulator cannot answer the native or codec questions

The TV emulator is x86; it cannot run an armv7 binary. It also decodes media in software and
has historically not supported HLS on 3.x/4.0 (L4). A pass there proves nothing about the E6V's
HLS demuxer, its decoders, or the jail on the real firmware. Only the TV settles those.

---

## 4. Packaging and execution reality

### 4.1 IPK layout

An IPK is an `ar` archive of `debian-binary`, `control.tar.gz` and `data.tar.gz` (L2). A web
app lives at:

```
usr/palm/applications/<appid>/...
usr/palm/packages/<appid>/packageinfo.json
```

A service ships beside it:

```
usr/palm/services/<service-name>/...
```

This is the path Homebrew and Developer Mode both use for services (S14), and it is what
`ares-package APP SERVICE_DIR` produces (S3, S12). The app directory is
`/media/developer/apps/usr/palm/applications/<appid>` on the TV, and services sit under
`usr/palm/services/` instead of `usr/palm/applications/` (S14).

### 4.2 The executable bit — a concrete gap in this repo

This project does not use `ares-package`; `tools/build_ipk.py` builds the three members itself
(L2). It hardcodes **mode `0o644` for every file** in `data.tar.gz` and `0o755` only for
directories (L2, lines 284–296). A native binary packaged by this script would therefore lose
its executable bit.

Any native PoC must extend the packager to:

1. add the `usr/palm/services/<service-name>/` root, and
2. write `0o755` for the binary (and `0o644` for JSON/JS assets), and
3. keep the existing `Installed-Size` calculation consistent.

This is a small change, but it is a real prerequisite, not a detail.

### 4.3 Install routes, signing, and root

- **Developer Mode**: install with `ares-install` over SSH (`prisoner@<tv>:9922`); no LG
  partner signing required. Developer Mode is time-limited and is disabled after ten reboots
  without a network or when the session expires; when it ends, the apps installed through it
  are uninstalled (S7). Native apps install the same way (S14, S27).
- **Homebrew Channel**: installs to the same `/media/developer/apps/...` path and uses the
  `org.webosbrew.hbchannel.service` install service with an `ipkUrl` and `ipkHash` (S17).
  HBC's install and elevation services run with root privileges.
- **Content Store**: the normal `com.webos.appInstallService/install` path runs `pkgverifier`
  and rejects an unsigned package. This project has already observed that (L1), and the
  Homebrew route exists precisely to bypass it (S17).

Root on this exact set at firmware 05.70.45 is available through the MVPD exploit: the
rootmy.tv device database lists the OLEDE6V (m16, webOS 3.0–3.4) with latest known rootable
version **05.70.45**, method MVPD (S24). MVPD autoroot covers webOS 1–3.4.2, which includes
this 3.0 firmware, and installs Homebrew Channel (S25). RootMy.TV itself was patched at 05.70.30 (S23), so it is not an option
at 05.70.45.

### 4.4 Writable paths and the 3.0 quirk

The jail gives the app `/media/developer` as writable `HOME` and `/media/internal` as
read-only (S13). On webOS 3, a freshly installed app gets an **unwritable app directory** until
the TV is rebooted; `/tmp` is writable and cleared on boot, and `/var/lib/webosbrew` is
writable and persistent but belongs to the rooted/Homebrew world (S14).

A helper must not assume it can write next to itself. Use `/tmp` for caches and logs, and
`/media/internal` only through the service APIs that own that data. This is also why a
downloaded file is not directly usable by the web app: downloading is a service job, but the
downloaded file is not accessible from the page (S2).

### 4.5 Native-service registration on 3.0

On OSE, `appinstalld` generates the LS2 role/permission files for a downloadable service (S9).
On TV 3.x, HBC's elevation step is the known way to make an installed service callable: it
patches the files that exist, adds missing client/API permission files where the parent
directory exists, and rescans (S19). Two consequences:

- if `appinstalld` on 3.0 does not create the service files at all, `elevate-service` has
  nothing to patch, and the native-service route needs more than HBC currently does;
- the elevated native service is launched outside the jail, with the service manager's
  privileges (S19). That is a large
  blast radius for an IPTV helper, and it is the main reason not to choose (a) unless a
  system-wide daemon is genuinely required.

This specific point — service-file creation on TV 3.0 — is **UNVERIFIED**. The safest reading
is: native services on 3.0 are a research project, not a packaging tweak.

### 4.6 What survives firmware 05.70.45

- Root via MVPD: available at this firmware (S24, S25); RootMy.TV is not (S23).
- Developer Mode installs: survive reboots while Developer Mode is active; uninstalled when it
  ends (S7).
- Homebrew Channel installs and elevated services: persist across reboots, but an app update or
  reinstall can overwrite the patched service files, so elevation may need to be re-run (S19).
- 05.70.45 is the latest firmware listed as rootable for this model in the rootmy.tv
  database; a later firmware, if one exists, is not listed as rootable (S24). That makes the
  3.0 behavior stable for this unit, not future-proof.

---

## 5. What a native backend would actually do here

### 5.1 HTTP fetching without browser CORS

Today the page is `file://` (S4). Its origin is opaque, so a cross-origin XHR needs the server
to answer `Access-Control-Allow-Origin` (S30). Many IPTV providers do not, and some require
custom headers that the page cannot set on a media element. That is the real problem — not
"HTTP is unavailable".

Three ways to solve it, in increasing cost:

1. **JS Luna service fetch (e).** The service uses Node's `http`/`https`, sets any headers,
   follows redirects, and returns the playlist text or segment bytes to the page over Luna.
   Works for playlists and small responses; base64 over Luna is wasteful for segments.
2. **JS Luna service localhost relay (e+).** The service runs an HTTP server on `127.0.0.1`,
   fetches upstream with the right headers, and serves the client. The page points `<video>`
   at `http://127.0.0.1:<port>/...`. Media elements are not CORS-constrained unless
   `crossorigin` is set, so playback avoids CORS entirely; control still goes over Luna.
3. **Native sidecar relay (b/c).** Same design, but the server is a compiled binary. Only worth
   it if the Node service cannot bind/listen under the 3.0 jail, or if Node 0.12 cannot handle
   the throughput.

The localhost relay is also the answer for playback stalls: the repo already recorded that a
local server relay for NTV fetched the playlist and segments and the media element played them
to `readyState 4`, while the element's own fetch to `cdn.ntv.ru` failed (L3). That test used a
server outside the TV; the open question is whether the same server can run **on** the TV.

### 5.2 HLS preflight and segment work

hls.js 0.14.17 already does TS demux and fMP4 remux in JavaScript, and it is proven on this TV
for H.264 + AAC (L4, L5). There is no native work to do there for that codec pair. For HEVC and
MP2, MSE is impossible (L4), so the only useful "HLS work" is to make the **native** path
succeed:

- fetch the master playlist with the provider's headers;
- pick the right variant and rewrite it to a plain media playlist;
- rewrite segment URLs through the relay;
- avoid `EXT-X-MEDIA`, which is unsupported before webOS 3.5 (S5, L4);
- keep audio and video segment durations equal (S5).

All of that is text processing and HTTP, which a JS service can do. A native helper adds
nothing unless the service runtime is blocked.

### 5.3 MP2, AAC, remuxing, transcode

Facts from the codec research (L4) and LG's tables (S5, S6):

- MP2-in-TS is a supported **platform** format on 3.0; MP2 through MSE is impossible.
- HEVC is a supported platform codec; HEVC through MSE is impossible.
- H.264 + AAC works through both, and MSE is the proven fallback for native fetch stalls.
- The open question is MP2-in-HLS (and HEVC-in-HLS) on the 3.0 demuxer; the codec lane has a
  15-minute device probe for it (L4 §6).

Therefore:

- **If the probe passes**: no transcode, no remux, no native code. Route MP2/HEVC channels to
  native `<video>` (through the relay if headers are needed) and keep MSE for H.264 + AAC.
- **If MP2-in-HLS fails**: options are, in order, server-side transcode (not this project's
  code), an on-device remux/transcode helper (`-c:v copy -c:a aac`), or dropping MP2 channels.
  On-device transcoding is the most expensive option and the least likely to be worth it.
- **Video transcode on this SoC**: do not. Four A53 cores at 1.0 GHz can plausibly handle
  audio-only work; real-time 1080p video transcoding is out of reach. This is an estimate, not
  a benchmark (**UNVERIFIED**).

A remux helper would still be a real project: FFmpeg (or a minimal TS demuxer plus AAC encoder),
HLS segmentation, local HTTP serving, buffer management, and CPU/memory measurements on a
1.5 GB device. FFmpeg is one of the libraries tracked per webOS release, so check what 3.0
actually ships before linking against it, or bundle a known build (S16). That is an L, not an M.

### 5.4 Other backend duties

These are all JS-service-shaped, not native-shaped:

- EPG and playlist refresh with custom headers, caching, retries, backoff;
- XMLTV gunzip and parsing (Node has `zlib`);
- DNS/TLS quirks, IPv4/IPv6 fallback, redirect chains;
- dead-channel memory and health checks (already in `js/deadlist.js`);
- logging and diagnostics;
- keeping a screen saver / wake lock alive via Luna.

None of them needs C, C++ or Rust, and all of them inherit the Node 0.12/ES5 constraints.

---

## 6. Verdict matrix in detail

### (a) Bundled native Luna service in the IPK

- **Feasible now?** Only on a rooted TV with Homebrew Channel's `elevate-service`. On stock
  Developer Mode, the service is installed but not callable on pre-4.x (S15, S19).
- **Root**: required (S19, S17).
- **Effort**: M–L. The C service itself is small (S12); the work is the toolchain, packaging,
  service-file creation, elevation, ACL debugging, and lifecycle.
- **Risks**: service files may not exist to patch on 3.0 (UNVERIFIED); elevated service runs as
  root outside the jail (S19); no official support; firmware-specific; app updates can
  overwrite the patched files; debugging requires root SSH.
- **When it would be right**: a system-wide, always-on daemon that other apps also use, on a TV
  the operator is willing to root and maintain.
- **For this project**: no. The only always-on need is a relay, and the relay is per-app.

Minimal PoC: the OSE echo service (S12) + `elevate-service` + `luna-send`. Success signal:
`luna-send -n 1 luna://com.orbit.iptv.helper/echo '{"input":"hi"}'` returns
`{"returnValue":true,...}`. If that fails after elevation, stop; the 3.0 service registration
is the blocker and no amount of application code fixes it.

### (b) Sidecar binary spawned at app start

- **Feasible now?** Plausible, **UNVERIFIED**. HBC proves `child_process.exec`/`spawn` works in
  a webOS JS service (S18), but HBC runs with the third-party jail disabled via its own
  `run-js-service` (S20). A stock app service has not been demonstrated to spawn a binary from
  the app directory.
- **Root**: no, in principle. If the jail blocks `execve`, root + HBC becomes necessary.
- **Effort**: M. A static binary, a JS service wrapper, spawn/restart logic, a loopback
  protocol, and cleanup on app exit.
- **Risks**: jail `execve` policy (UNVERIFIED); app directory unwritable until reboot (S14);
  orphan processes; the JS service's 5-second idle exit (S10); the binary's ABI (gnueabi);
  no debugger on stock firmware; spawning from the app directory may be blocked even if `/tmp`
  execution works.
- **Why it is still the best native path**: it needs no Luna ACL changes, no root, and no
  system-wide service. It is a private implementation detail of one app.

Minimal PoC: a JS service with `child_process.spawn(path, args, {detached:true})`, logging to
`/tmp/orbit-helper.log`; success is the log line plus a `GET /ping` on loopback. If `spawn`
returns `EACCES`/`EPERM`, the jail is the blocker.

### (c) Rust static helper via C ABI

- **Feasible now?** Same as (b). Buildable with `armv7-unknown-linux-gnueabi` (S26) and the
  community NDK (S21); no verified Rust helper on 3.x (S15, S28).
- **Root**: same as (b).
- **Effort**: M. Rust adds cross-compilation and a slightly larger binary; it removes memory
  safety bugs from the helper.
- **Risks**: ABI mismatch if `gnueabihf` is used (S22, S26); no Rust-on-3.x precedent; static
  linking against webOS libs needs the sysroot; the FFI to `libluna-service2` is unnecessary
  for a sidecar and should be avoided.
- **Verdict**: the preferred language for (b) if a helper is written, not a separate approach.

### (d) WASM in Chromium 38

- **Feasible now?** No. Chrome 57 is the first WASM release (S29); this is Chromium 38 (S4).
- **Root/effort**: none; not applicable.
- **Verdict**: closed. asm.js is not a serious alternative for this workload.

### (e) JS Luna service only

- **Feasible now?** Yes. Officially supported, no root, packaged with the app, Node 0.12.2,
  full core modules, low-level networking (S2, S3, S11).
- **Root**: no.
- **Effort**: S–M. The service and packaging are small; the hard parts are lifecycle (5-second
  idle, keep-alive), the relay design, and error handling on Node 0.12.
- **Risks**: ES5 only; no C/C++ addons (S2, S11); jail filesystem rules (S3); service memory
  and lifetime guidance (S3, S10); **binding a localhost port on 3.0 is UNVERIFIED**; Luna is
  unsuitable for large binary payloads; the app's custom `build_ipk.py` must learn the
  `usr/palm/services/` path (L2).
- **Verdict**: the first thing to build. It solves the CORS/header problem and can put the
  native pipeline back in play without a single line of native code.

---

## 7. PoC sketches

### 7.1 PoC A — JS Luna service with a localhost relay (recommended first)

**Files**

```
relay/
  package.json
  services.json
  main.js
```

`package.json`:

```json
{ "name": "com.orbit.iptv.relay", "main": "main.js" }
```

`services.json`:

```json
{
  "id": "com.orbit.iptv.relay",
  "description": "Orbit HTTP relay",
  "services": [{ "name": "com.orbit.iptv.relay" }]
}
```

`main.js` (sketch, ES5):

```js
var Service = require('webos-service');
var http = require('http');
var service = new Service('com.orbit.iptv.relay');

service.register('ping', function (m) { m.respond({ returnValue: true }); });

service.register('start', function (m) {
  var upstream = m.payload.url;
  var server = http.createServer(function (req, res) {
    // fetch upstream with the provider headers, rewrite playlist URLs,
    // stream segments back with Access-Control-Allow-Origin: *
  });
  server.listen(0, '127.0.0.1', function () {
    m.respond({ returnValue: true, port: server.address().port });
  });
});
```

The web app calls `start` over the existing `js/luna.js` bridge, gets the port, and sets
`video.src = 'http://127.0.0.1:' + port + '/index.m3u8'`. A subscription or an ActivityManager
activity keeps the service alive (S10).

**Build**: `ares-package <app-dir> relay`, or extend `tools/build_ipk.py` with the
`usr/palm/services/com.orbit.iptv.relay/` root (L2).

**Install**: `ares-install --device tv <ipk>` in Developer Mode, or HBC (S7, S17).

**Observable success**

1. `luna-send -n 1 luna://com.orbit.iptv.relay/ping '{}'` returns `{"returnValue":true}`.
2. From the TV shell, `curl -s http://127.0.0.1:<port>/index.m3u8` returns the rewritten
   playlist.
3. The NTV test channel plays through the relay with `readyState 4`.
4. An MP2 test sample from the codec lane is audible through the relay (L4 §6).

If step 1 passes but step 2 fails with `EACCES`/`EADDRINUSE`, the jail or the port policy is
the blocker — move to PoC C.

### 7.2 PoC B — native Luna service (only after a root decision)

Use the OSE echo service unchanged (S12), then:

1. package it with `ares-package APP SERVICE_DIR`;
2. install it;
3. run HBC `elevate-service` for the service name (S19);
4. `luna-send -n 1 luna://com.orbit.iptv.helper/echo '{"input":"hi"}'`.

**Success**: the echo reply. **Failure mode**: no reply after elevation — stop; the 3.0
service registration is the blocker.

This PoC is deliberately not an HTTP relay. Its only purpose is to answer the platform
question "can a native service be called at all on 05.70.45". Do not build the relay on top of
it until it passes.

### 7.3 PoC C — sidecar (C or Rust)

**C**: build a static `orbit-relay` with the webOS toolchain (S21), spawn it from the JS
service, serve `GET /ping` on loopback. **Rust**: same with
`cargo build --target armv7-unknown-linux-gnueabi --release` (S26).

**Files**: the JS service from PoC A, plus a `bin/orbit-relay` inside the app directory, plus
spawn/restart logic:

```js
var cp = require('child_process');
var child = cp.spawn(appDir + '/bin/orbit-relay', ['--port', '0'], {
  detached: true, stdio: ['ignore', 'ignore', 'ignore']
});
child.unref();
```

Write the chosen port to `/tmp/orbit-relay.port` or print it on stdout (but stdio must be
captured if you do). Use `/tmp` for state, never the app directory (S14).

**Success**: `ps` shows the process; `curl http://127.0.0.1:<port>/ping` returns `ok`; the
video plays through it. **Failure**: `spawn` returns `EACCES`/`EPERM`, or the process dies
immediately — the jail blocks execution, and only root + HBC helps.

### 7.4 PoC D — on-device remux/transcode (last resort)

Only if the codec probe shows MP2-in-HLS fails **and** server-side transcode is not possible.

- Input: the upstream HLS variant.
- Output: a local HLS playlist with `-c:v copy -c:a aac -f hls`, 2-second segments, matching
  audio/video durations.
- Serve it through the PoC A relay; keep the native `<video>` path.
- Measure: CPU (`top`), memory, startup latency, and audio/video sync on the TV.

This is an L: static FFmpeg for armv7 gnueabi (or a hand-rolled TS demuxer + AAC encoder),
process supervision, disk/tmp budget, and failure recovery. Do not start it until PoC A and
the codec probe have both been resolved.

---

## 8. Recommendation for this project

1. **Stay a web app. Do not add C/C++/Rust now.** None of the native triggers in the webOS
   Homebrew guide applies: this app needs HTTP and HLS, not UDP/raw TCP, not NDL low-latency
   rendering, not OpenGL, not an existing C codebase (S15).
2. **Finish the codec probe first** (L4 §6). It decides whether MP2/HEVC channels can use the
   native pipeline. Until it passes, do not design around a transcoder.
3. **Build the JS Luna service relay (PoC A) behind a flag.** It is the real backend move:
   it removes browser CORS and header limits, rewrites playlists, and lets the native media
   pipeline play MP2/HEVC without MSE. It needs no root and no native toolchain.
4. **If the relay cannot listen on 3.0**, build the Rust sidecar (PoC C) before the native
   service (PoC B). The sidecar is per-app and does not require root in principle; the native
   service requires root and runs outside the jail.
5. **If MP2-in-HLS fails even through the relay**, prefer server-side transcode. On-device
   remux/transcode (PoC D) is justified only for channels that cannot be fixed upstream, and
   should be measured before it is shipped.
6. **Never route MP2 or HEVC to MSE**, and never upgrade hls.js on this TV (L4). The existing
   `engine` routing is the right mechanism.
7. **Native service (a) is a rooted-only, system-wide option.** Choose it only if a future
   feature needs a daemon shared by multiple apps and the operator accepts root maintenance.

Decision gates, in order:

| Gate | Test | If pass | If fail |
|---|---|---|---|
| G1 | Codec probe: MP2/HEVC in HLS on native `<video>` (L4) | No transcode; route native-only channels | PoC D or drop those channels |
| G2 | JS service `http.createServer().listen()` on 127.0.0.1 | Build PoC A relay | PoC C sidecar |
| G3 | Stock JS service `child_process.spawn()` of an app-dir binary | Sidecar without root | Native service with root, or no native code |
| G4 | Native service callable after HBC elevation | Native service is an option | Native service is closed on this firmware |

G2 and G3 are cheap to test and settle the whole native question. Do them before writing any
C or Rust.

---

## 9. Unverified register

| # | Claim | Why it is unverified | What settles it |
|---|---|---|---|
| U1 | The 3.0 userland ABI is `gnueabi`/softfp | NDK evidence is from the 4.x era (S22) | `readelf` on a TV library |
| U2 | A stock JS service may `execve` a binary from the app directory | HBC runs unjailed (S20); no stock test found | PoC C on the TV |
| U3 | A stock JS service may bind a loopback port on 3.0 | Node supports it; jail policy undocumented | PoC A on the TV |
| U4 | MP2 inside HLS is accepted by the 3.0 demuxer | Format table covers `.ts`, not HLS (S6) | Codec probe (L4) |
| U5 | HEVC inside HLS is accepted by the 3.0 demuxer | Same | Codec probe (L4) |
| U6 | `appinstalld` on 3.0 creates native-service files for a downloadable service | OSE does (S9); TV 3.0 behavior not documented | PoC B inspection of `/var/luna-service2*` |
| U7 | A native service survives elevation and reboot | HBC patches files, but app updates can overwrite them (S19) | Reboot + reinstall test |
| U8 | On-device audio transcode is cheap enough | No benchmark on A53 | Measure in PoC D |
| U9 | Rust helper size/CPU on this SoC | No measurement | Build and measure |
| U10 | Moonlight's 3.x support on this exact firmware | Wiki table, not this TV | Install and launch |

---

## 10. Sources

### Official LG / webOS

- **S1** — LG webOS TV, *Web App Types*:
  https://webostv.developer.lge.com/develop/getting-started/web-app-types
- **S2** — LG webOS TV, *JavaScript Service Basics* (Node 0.12.2, ES6 warning, low-level
  networking, no C/C++ addons, services do not stay running):
  https://webostv.developer.lge.com/develop/guides/js-service-basics
- **S3** — LG webOS TV, *JS Service Usage* (jail, `/media/internal`, naming, packaging,
  no long-running services, no sync APIs):
  https://webostv.developer.lge.com/develop/guides/js-service-usage
- **S4** — LG webOS TV, *Web API and Web Engine* (Chromium 38 on 3.x, `file://` packaged apps,
  no cookies on packaged apps, user-agent string):
  https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine
- **S5** — LG webOS TV, *Streaming Protocol and DRM* (HLS supported, HLS v3 on 3.0,
  `EXT-X-MEDIA` unsupported before 3.5, MSE Editor's Draft 10 Dec 2013 on 3.x):
  https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm
- **S6** — LG webOS TV 3.0, *Video and Audio Format* (MPEG-1 Layer I/II in `.ts`, HEVC,
  UHD audio whitelist):
  https://webostv.developer.lge.com/develop/specifications/video-audio-30
- **S7** — LG webOS TV, *Developer Mode App* (install over SSH as `prisoner`, expiry,
  uninstall on expiry):
  https://webostv.developer.lge.com/develop/getting-started/developer-mode-app
- **S8** — webOS OSE, *services.json* (`engine`, `executable`, naming):
  https://www.webosose.org/docs/guides/development/configuration-files/services-json/
- **S9** — webOS OSE, *Security Guide* (ACG, trust levels, LS2 config files, `appinstalld`
  generates them for downloadable services, `ls-control scan-services`):
  https://www.webosose.org/docs/guides/development/configuration-files/security-guide/
- **S10** — webOS OSE, *FAQ on JS Services* (5-second idle timer, subscription/activity
  keep-alive):
  https://www.webosose.org/docs/guides/development/js-services/js-service-faq/
- **S11** — webOS OSE, *Using Node.js Modules* (all core modules of the platform Node version;
  no C/C++ addons):
  https://www.webosose.org/docs/guides/development/js-services/using-node-js-modules/
- **S12** — webOS OSE, *Developing Downloadable Native Services* (C service, CMake libraries,
  `ares-package`, `luna-send` test):
  https://www.webosose.org/docs/tutorials/native-services/developing-downloadable-native-services/

### webOS Homebrew / community toolchain

- **S13** — webOS Homebrew, *Vocabulary* (jailer mounts, non-root user, groups,
  `/media/developer` writable as HOME, `/media/internal` read-only):
  https://www.webosbrew.org/develop/guides/vocabulary/
- **S14** — webOS Homebrew, *Filesystem* (app and service paths, unwritable app directory on
  3.x until reboot, `/tmp`, `/var/lib/webosbrew`, db8):
  https://www.webosbrew.org/develop/guides/filesystem/
- **S15** — webOS Homebrew, *Native App Development* (when native is justified, Moonlight,
  Punktfunk is Rust but needs webOS 5+, otherwise a web app is less work):
  https://www.webosbrew.org/develop/guides/native/
- **S16** — webOS Homebrew, *Library Version* (per-release system libraries, FFmpeg tracked,
  release codenames):
  https://www.webosbrew.org/develop/guides/library-version/
- **S17** — webOS Homebrew Channel, README (root exec service, install service, startup
  hooks, elevation):
  https://github.com/webosbrew/webos-homebrew-channel
- **S18** — HBC `services/service.ts` (`child_process.exec`/`spawn`/`fork` inside a webOS JS
  service):
  https://raw.githubusercontent.com/webosbrew/webos-homebrew-channel/main/services/service.ts
- **S19** — HBC `services/elevate-service.ts` (patches legacy and 3.x LS2 service/role/
  permission files, rewrites native `Exec=`, `ls-control scan-services`):
  https://raw.githubusercontent.com/webosbrew/webos-homebrew-channel/main/services/elevate-service.ts
- **S20** — HBC `services/run-js-service` (disables `thirdparty_jail` and the devmode check):
  https://raw.githubusercontent.com/webosbrew/webos-homebrew-channel/main/services/run-js-service
- **S21** — webOS Homebrew, *Unofficial Native Toolchain* (Linux/macOS downloads,
  `arm-webos-linux-gnueabi`, CMake toolchain file):
  https://github.com/webosbrew/native-toolchain
- **S22** — `meta-lg-webos-ndk`, README (deprecated 2023-07-03; `TARGET_SYS`
  `arm-webos-linux-gnueabi`; `TARGET_FPU` softfp; ARMv7-A + VFP + NEON):
  https://github.com/webosbrew/meta-lg-webos-ndk
- **S23** — webOS Homebrew, *Rooting* (RootMy.TV patched at 05.70.30; MVPD for 1–3.4.2):
  https://www.webosbrew.org/rooting/
- **S24** — rootmy.tv device database, OLED55E6V entry (m16, webOS 3.0–3.4, latest rootable
  05.70.45, MVPD):
  https://cani.rootmy.tv/
- **S25** — `webosbrew/mvpd-autoroot`, README (Developer Mode + SSH, roots 1–3.4.2, installs
  Homebrew Channel):
  https://github.com/webosbrew/mvpd-autoroot

### Rust / standards

- **S26** — The rustc book, *`armv7-unknown-linux-gnueabi` and
  `armv7-unknown-linux-gnueabihf`* (Tier 2, ARMv7-A, Linux 3.2+, glibc 2.17+,
  cross-compilable):
  https://doc.rust-lang.org/rustc/platform-support/armv7-unknown-linux-gnueabi.html
- **S27** — Moonlight webOS compatibility wiki (webOS 3.x support; fetched earlier in this
  research):
  https://github.com/moonlight-stream/moonlight-webos/wiki/Compatibility
- **S28** — Punktfunk webOS (Rust native client; webOS 5+), linked from S15:
  https://github.com/dyptan-io/punktfunk-webos
- **S29** — Can I use, *WebAssembly* (Chrome 57 first):
  https://caniuse.com/wasm
- **S30** — MDN, *Cross-Origin Resource Sharing (CORS)* (`Access-Control-Allow-Origin`):
  https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS
- **S31** — `throwaway96/install-jail-conf` (Developer Mode `jail_app.conf` is downloaded
  per SDK version and signed):
  https://github.com/throwaway96/install-jail-conf
- **S32** — sample `jail_app.conf` (explicit mounts, groups, `/media/developer` rw,
  `/media/internal` ro; Developer Mode configuration):
  https://raw.githubusercontent.com/Phongvngg1/install-jail-conf/main/jail_app.conf

### Local evidence

- **L1** — `README.md`: build and IPK layout, unsigned store install rejected, HBC and
  `appInstallService/dev/install` routes, known checksums.
- **L2** — `tools/build_ipk.py`: `ar` + `control.tar.gz` + `data.tar.gz`, app path and
  `packageinfo.json`, **all files hardcoded to mode `0o644`** (lines 284–296), `Installed-Size`
  in bytes.
- **L3** — `js/channels.js` (lines 58–70): the NTV byte-relay test — a local server fetched the
  playlist and segments and the media element played them to `readyState 4`, while the
  element's own fetch to `cdn.ntv.ru` failed; the in-app workaround is MSE.
- **L4** — `docs/research/hw-decode-mp2-h264-hevc.md`: MP2/HEVC are native-pipeline only; MSE
  cannot decode either; the 3.0 HLS demuxer acceptance is the open question and has a probe
  plan.
- **L5** — `js/mseplayer.js`: hls.js 0.14.17, MSE codec string
  `video/mp4; codecs="avc1.42E01E, mp4a.40.2"`, device-test comment.
- **L6** — `appinfo.json`: `"type": "web"`, `"main": "index.html"`, app ID `com.orbit.iptv`.
