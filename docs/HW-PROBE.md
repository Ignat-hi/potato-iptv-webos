# HW probe — HEVC/MP2 inside HLS on the E6V (webOS 3.0, 05.70.45)

Status: procedure and page are ready; **no device results have been recorded yet**. Nothing in this
document is a measurement until the operator runs it on the TV and pastes the JSON back.

This closes the open question from `docs/research/hw-decode-mp2-h264-hevc.md` §6: does the webOS 3.0
platform HLS demuxer carry **HEVC video** and **MP2 audio** inside the same HLS stream? Research says
HEVC and MP2 are native-pipeline codecs (high confidence for decode, medium for HLS), and that MSE
cannot decode either. The probe settles the HLS half. It does not test the emulator: the emulator
decodes in software and cannot characterize the E6V's decoders (§6.4).

Files:

| file | purpose |
|---|---|
| `tools/hw-probe/probe.html` | ES5 page, no external deps: MSE `isTypeSupported` matrix + native `<video>` HLS tests + JSON report |
| `tools/hw-probe/serve.py` | LAN HTTP server with CORS and `Cache-Control: no-store` |
| `tools/hw-probe/check-prefetch.js` | host-side evidence for roadmap §7 (1 vs 4 connections on a public test stream); unrelated to codec results |

`tools/` is excluded from the IPK (`tools/build_ipk.py`), so none of this ships to the TV.

---

## 1. Generate the four samples (PC)

`ffmpeg` 9.1 is at `%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe` (verified present on this
host). The commands are the §6.1 commands from the research note. Run from
`tools/hw-probe` (the server serves that directory, and the page expects `samples/…`):

```powershell
Set-Location tools/hw-probe
New-Item -ItemType Directory -Force samples | Out-Null
Set-Location samples

$FF = "$env:LOCALAPPDATA\Microsoft\WinGet\Links\ffmpeg.exe"
$V = @('-f','lavfi','-i','testsrc2=size=1280x720:rate=25')
$A = @('-f','lavfi','-i','sine=frequency=440:sample_rate=48000')

& $FF @V @A -t 12 -c:v libx264 -profile:v high -pix_fmt yuv420p -g 50 -b:v 3M `
    -c:a aac -b:a 128k -f mpegts h264_aac.ts
& $FF @V @A -t 12 -c:v libx264 -profile:v high -pix_fmt yuv420p -g 50 -b:v 3M `
    -c:a mp2 -b:a 192k -f mpegts h264_mp2.ts
& $FF @V @A -t 12 -c:v libx265 -tag:v hvc1 -pix_fmt yuv420p `
    -x265-params keyint=50:min-keyint=50:no-scenecut=1 -b:v 3M `
    -c:a aac -b:a 128k -f mpegts hevc_aac.ts
& $FF @V @A -t 12 -c:v libx265 -tag:v hvc1 -pix_fmt yuv420p `
    -x265-params keyint=50:min-keyint=50:no-scenecut=1 -b:v 3M `
    -c:a mp2 -b:a 192k -f mpegts hevc_mp2.ts
```

The 440 Hz tone is deliberate: a silent-but-playing result must be distinguishable from a working
one.

Wrap each `.ts` into a plain media playlist — 2-second segments, no `EXT-X-MEDIA`, matching
audio/video durations (all webOS 3.0 requirements from research §1.5):

```powershell
$names = 'h264_aac','h264_mp2','hevc_aac','hevc_mp2'
foreach ($n in $names) {
  & $FF -i "$n.ts" -c copy -f hls -hls_time 2 -hls_list_size 0 `
      -hls_segment_filename "${n}_seg%03d.ts" "$n.m3u8"
}
```

## 2. Serve the directory (PC)

From the repository root:

```powershell
python tools/hw-probe/serve.py --port 8000
```

Find the PC address the TV can reach:

```powershell
Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notlike '127.*' } |
  Select-Object IPAddress, InterfaceAlias
```

If the TV cannot open the page, allow Python through Windows Firewall for the private network. The
server binds `0.0.0.0` and adds `Access-Control-Allow-Origin: *`; Range requests are not supported
(the 12-second TS segments are served whole, which is enough for this probe).

## 3. Run the probe on the TV

Open **`http://<PC-IP>:8000/probe.html`** in the TV's own Web Browser app (not the Orbit app — the
probe is not packaged). Use the remote: arrows move focus, Enter activates a button.

1. **Section 0** records the environment automatically (UA, `MediaSource`, `canPlayType`).
2. **Section 1 — MSE matrix.** Press *Прогнать матрицу*. The page shows each `isTypeSupported`
   result next to the research hypothesis (`true, false, false, false, false, false`, §3). A `true`
   on any HEVC/MP2 row is a notable finding; record it, do not "correct" it.
3. **Section 2 — native HLS.** Turn the TV volume up. Press *Играть* on
   **`HEVC + MP2 — решающий`** first (the §6.2 decisive probe). This is a user gesture, so the page
   unmutes (`muted = false`, `volume = 1`).
   - Wait at least 12 seconds. The page samples every 500 ms for 20 s and shows `readyState`,
     `videoWidth x videoHeight`, `currentTime` advance, `webkitDecodedFrameCount`, and
     `webkitAudioDecodedByteCount`.
   - If you hear the 440 Hz tone, press **Тон: да**; otherwise **Тон: нет**. This is the only
     reliable MP2 check — the decoder counters may stay at `n/a`.
4. **Only if the decisive stream fails**, split the failure (§6.2 step 2): play `HEVC + AAC`, then
   `H.264 + MP2`, then the `H.264 + AAC` control.
5. **Section 3 — report.** Press *Собрать отчёт*, then *Копировать*. If clipboard copy is blocked,
   select the textarea manually, or photograph the screen. Paste the JSON into the lane report.

Do not edit the JSON by hand except to add context (TV model/firmware, PC IP, wired/Wi-Fi).

## 4. How to read the result

From research §6.2. Use the **measured** row, not the hypothesis.

| Observation | Conclusion |
|---|---|
| `hevc_mp2` plays, tone heard | HEVC video and MP2 audio both work inside HLS on 05.70.45. The RU MP2 roster entries can be admitted as native-only. |
| `hevc_aac` works, `h264_mp2` fails | MP2 inside HLS is the blocker, not HEVC. Keep MP2 out of the roster or transcode audio server-side. |
| `h264_mp2` works, `hevc_aac` fails | The 3.0 HLS demuxer will not carry HEVC; HEVC stays limited to non-HLS containers on this firmware. |
| both fail while `h264_aac` works | The 3.0 HLS demuxer is restricted to H.264+AAC; nothing can be relaxed. |
| the control `h264_aac` also fails | The stand is broken (server/firewall/CORS/URL). Fix the stand before drawing codec conclusions. |

Signals that count as video passing: `readyState >= 2`, `videoWidth > 0`, `currentTime` advanced by
at least ~1.5 s, and `webkitDecodedFrameCount` grew. `readyState 4` with a frozen first frame is a
**fail** — record it as such (research §6.3). Audio passing requires the operator to have heard the
tone; `webkitAudioDecodedByteCount` is supporting evidence only.

## 5. What this probe does not answer

- The emulator's results say nothing about the E6V's hardware or its HLS demuxer (§6.4).
- It does not test 2160p HEVC (the §6.3 optional step 3); no 4K MP2 channel is currently a
  candidate.
- It does not test the native pipeline inside the Orbit app; it tests the TV's Web Browser against
  the same platform media stack. If the browser path passes but the app path fails, the difference
  is in the app's `<video>` setup, not in the codec tables.
- The MSE matrix is a Chromium codec-map check; it is not a decode test.

## 6. Host-side prefetch evidence (roadmap §7, separate)

`check-prefetch.js` downloads the same public test segments with one and with four connections and
prints the measured maximum in flight. It uses only `test-streams.mux.dev` (public test stream), not
production channels:

```powershell
node tools/hw-probe/check-prefetch.js
```

Measured on this host on 2026-12-07 (8 segments, 2,631,624 bytes):

```
one connection:   elapsed=2.63s max_in_flight=1 rate=0.95 MiB/s
four connections: elapsed=0.87s max_in_flight=4 rate=2.88 MiB/s
speedup: 3.02x
EVIDENCE max_in_flight=4 limit=4
```

This is network evidence for the 4-connection idea; the module's own concurrency limit and cache
bound are covered by `tests/prefetch.test.js` (baseline + sabotage mutants).
