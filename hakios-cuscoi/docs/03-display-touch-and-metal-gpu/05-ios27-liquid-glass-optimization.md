# iOS 27 Liquid Glass Bottlenecks & 90 Hz Optimization Playbook (`cuscoi`)

This document analyzes why iOS 26/27's **Liquid Glass** compositing pipeline saturates the **SM7435-AB (`cuscoi`)** memory subsystem and Adreno 710 pixel fillrate at 120/144 Hz, and defines an actionable kernel + userland optimization playbook to lock frame pacing inside a **90 Hz (`11.11 ms`)** budget. Metal backend mechanics are detailed in [Metal vs. Freedreno vs. `metal2vulkan`](./04-metal-vs-freedreno-vs-metal2vulkan.md), and display rate switching in [Display Pipeline & Scaling](./01-display-pipeline-and-scaling.md).

---

## 1. Hardware Bottleneck Analysis: Liquid Glass on `SM7435-AB`

### 1.1 Why `25.6 GB/s` LPDDR5 & Adreno 710 Saturate Under Liquid Glass

iOS 27 (`24B119`) replaces flat frosted panels with multi-pass **Liquid Glass** (`CABackdropLayer` + `CASDF` rounded-rect geometry + refractive/specular shaders + `luma_boost` adaptive luminance sampling) `[VERIFIED: CODE/DTB]` ([`hakios-xnu-kernel/Documentation/darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md); [`hackios-redmi-k90-annibale/2026-11-08-architecture-review.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md)). Note that CoreAnimation's software renderer (`gpu=0`) does not draw Liquid Glass, `CASDF` shapes, or the large lock-screen clock at all `[VERIFIED: CODE/DTB]` ([`hakios-xnu-kernel` README](https://github.com/oosexgang/hakios-xnu-kernel)).

On `cuscoi`, three platform constraints collide with Liquid Glass's GPU pass budget:

1. **Narrow Memory Bus (`25.6 GB/s`) + `sysmem` Composition**:
   - `SM7435-AB` is restricted to a **dual-channel 16-bit (32-bit total) LPDDR5 @ 3200 MHz** interface (`25.6 GB/s` peak theoretical bandwidth `[VERIFIED: CODE/DTB]`, half of 64-bit Snapdragon 7+ Gen 2 / 8-series SoCs).
   - Both `hakios-metal` (direct `sysmem` render) and Turnip `TU_DEBUG=sysmem` (stability baseline on `A710` `[VERIFIED: CODE/DTB]`) read and write intermediate render targets directly in DRAM rather than on-chip GMEM.
   - Each Liquid Glass surface (`Control Center`, Notification Center, dock, tab bars, App Switcher cards) captures underlying `IOSurface` layers into a `CABackdropLayer` texture, runs multi-pass compute/Gaussian downsampling (`scale` `0.25–0.5`), executes `framebuffer fetch` (`txf_ms_fb`) + composite blending (`darkenSourceOver`, `sourceAtop`, `plusL`), and reads/writes a second `RGBA16Float` / `sRGB` attachment `[VERIFIED: CODE/DTB]` ([`2026-11-08-architecture-review.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md); [`Glasmio/docs/native-materials.md`](https://github.com/glasmio/Glasmio)).
2. **Cross-Process Animated Wallpaper Re-Composition (`PosterBoard`)**:
   - `PosterBoard` (`components/wallpaper/libhakios-poster`) renders multi-layer full-screen scenes (such as `Mercury`) in a separate process `[VERIFIED: CODE/DTB]` ([`darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md); [`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)).
   - Upstream HakiOS telemetry established that rasterizing the wallpaper window (`wallpaper_cache=1`) does **not** prevent `WindowServer` from re-compositing those full-screen layers on every frame—dragging Home-button animations down to **`28 fps`** (vs. **`50 fps`** uncached and **`92 fps`** when frozen) `[VERIFIED: CODE/DTB]` ([`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)).
3. **144 Hz / 120 Hz Budget Overflow + CPU Scanout Copy**:
   - At `144 Hz` (`6.94 ms`) or `120 Hz` (`8.33 ms`), `~6–10 ms` of Adreno Liquid Glass passes plus `~2–3 ms` of `MiniIOMobileFramebuffer` multi-threaded CPU scaling (`fb_threads=6`) exceeds a single refresh interval, causing continuous VSync misses and `8–14 ms` GPU fence stalls during finger drags (`[VERIFIED: CODE/DTB]` on Adreno 642L in [`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)). Community ports across Xiaomi 15, Pixel 9 Pro XL, and Galaxy S9+/S10 (`r/hackios`, Oct–Dec 2026 `[COMMUNITY: REDDIT/XDA]`) confirm Liquid Glass blur shaders are the primary source of UI frame drops and thermal throttling.

### 1.2 Why **90 Hz (`11.11 ms`)** Is the Optimal Operating Target for `cuscoi`

| Refresh Target | Frame Budget | Estimated `hakios-metal` + `fb_threads=6` Margin on `cuscoi` | Assessment |
| :--- | :--- | :--- | :--- |
| **144 Hz** | `6.94 ms` | Negative (`−2 to −5 ms` deficit) | Guaranteed continuous frame drops & rapid LPDDR5/GPU thermal saturation. |
| **120 Hz** | `8.33 ms` | Tight/Negative (`−1 to +1 ms`, misses during finger drag) | Even Adreno 642L failed steady 120 Hz (`4–6% > 16.7 ms` at full res `[VERIFIED: CODE/DTB]`). |
| **90 Hz (Target)** | **`11.11 ms`** | **Positive (`+2.78 ms` over 120 Hz; ~80–90 fps headroom)** | Absorbs `~6–8 ms` GPU render + `~2–3 ms` scanout; matches `fb_hz=90` / `CA_HEARTBEAT_RATE=90`. |
| **60 Hz (Idle)** | `16.67 ms` | Deep margin (`> 6 ms`) | Ideal idle/reading/video state via dynamic DCS timing switch. |

---

## 2. Actionable Kernel + Userland Optimization Playbook

### 2.1 `QuartzCore` `default.metallib` & `luma_boost` Pass Pruning

1. **Synthesize Merged `default.metallib` (`tools/ca-metallib.py`)**:
   - Base iOS userlands ship `QuartzCore`'s **451 specialized uber-shader variants** in `default.pipelinelib` with no `default.metallib` `[VERIFIED: CODE/DTB]` ([`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)). Build `ca-share` with `CA_QC_METALLIB=/path/to/default.metallib tools/ca-metallib.py ~/ca-share` and pass `ca_metallib=...` so `HakiosMetalCA.m` uses `hm_ca_nearest()` (matching `sampling`, `blend`, `varyings`, fewest input diffs) instead of compiling unknown variants into stalls or failing back to a single fixed shader.
2. **Suppress `luma_boost` Pass (`metal_luma_boost=0`, default)**:
   - Upstream HakiOS profiling measured `luma_boost` consuming **83% of timed GPU passes** when QuartzCore uses a newer CoreAnimation `default.metallib` `[VERIFIED: CODE/DTB]` ([HakiOS Changelog](https://hackios-web.vercel.app/en/docs/changelog)). Keep `metal_luma_boost` **disabled** (default in `HakiosMetalCA.m`) on `cuscoi`.
3. **Keep Persistent `/var/db/hakios-metal-cache` (`ufs=2 ufs_write=1 var_store=1`)**:
   - Runtime `AIR → NIR → ir3` pipeline compilation happens synchronously on `backboardd`'s commit path on first launch (`Control Center` / `App Switcher` stutter `[VERIFIED: CODE/DTB]` in [`2026-11-08-architecture-review.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md)). Persist `/private/var` on the `darwin` partition (`var_store=1`) and pre-seed `/var/db/hakios-metal-cache` with `tools/metal-cache-seed.sh` so zero shaders compile during live gestures `[VERIFIED: CODE/DTB]` ([`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)).
4. **Enable Background Command Encoding (`metal_defer=1`)**:
   - Pass `metal_defer=1` in `devices/cuscoi/metal.args` to offload WindowServer Metal command buffer encoding to `hakios-metal`'s worker thread, cutting main render-thread per-draw CPU overhead from **`~40 µs` to `~5 µs`** `[VERIFIED: CODE/DTB]` ([`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)).

### 2.2 `CABackdropLayer` Blur Downsampling & Tweak Hooks

Native iOS 26/27 `CABackdropLayer` materials already reduce capture resolution based on view size—measured at `scale = 0.5` on 50-pt controls, `~0.33` on 150-pt SwiftUI panels, and `0.25` on 200-pt UIKit panels (`[VERIFIED: CODE/DTB]` in [`Glasmio/docs/native-materials.md`](https://github.com/glasmio/Glasmio))—while still running expensive full-resolution refraction and multi-pass blur chains on smaller controls and Control Center / Dock sheets.

Under HakiOS's tweak/injection layer (`components/tweaks/` / rootful Substrate/ElleKit injection in `backboardd` and `SpringBoard`):

1. **Force `1/4` (`0.25`) to `1/8` (`0.125`) `CABackdropLayer` Capture Scale**:
   - Hook `-[CABackdropLayer setScale:]` (and `init` / `didChangeValueForKey:`) in `SpringBoard` / `backboardd` / `ControlCenterUI` to clamp `backdropLayer.scale <= 0.25` (or `0.125` on full-screen App Switcher / Control Center / Notification Center backdrops).
   - **Bandwidth Math**: Dropping a `1206 × 2622` backdrop capture from `scale = 0.5` (`603 × 1311`, `~3.16 MB/pass` RGBA8) to `scale = 0.25` (`301 × 655`, `~0.79 MB/pass`) or `0.125` (`150 × 327`, `~0.20 MB/pass`) cuts `CABackdropLayer` blur pixel fillrate and LPDDR5 bandwidth by **4× to 16×** with virtually identical Gaussian-blurred appearance.
2. **Clamp Blur Radius & Disable Multi-Layer Refraction/Dispersion When Needed**:
   - In `CAFilter` (`gaussianBlur` / `variableBlur`), cap `inputRadius` on `SpringBoard` dock/folder backdrops and set `inputNormalizeEdges = YES` to prevent edge pixelization at `0.125–0.25` scale (`[VERIFIED: CODE/DTB]` in `VariableBlur` implementations).
   - **Userland Accessibility Tiers (`ui_lite` & `Reduce Motion`)**:
     - `r/ios` / `r/apple` users (`2025-09-19`, `2025-09-30` `[COMMUNITY: REDDIT/XDA]`) verified that enabling **Reduce Motion** (`Settings > Accessibility > Motion > Reduce Motion`) strips Liquid Glass specular/refraction distortions back to lightweight frosted blur while preserving transparency.
     - For worst-case thermal or bring-up scenarios, HakiOS provides boot-arg **`ui_lite=1`** to toggle **Reduce Transparency + Reduce Motion** in `SpringBoard` (`ui_lite=0` restores defaults) `[VERIFIED: CODE/DTB]` ([`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)), replacing multi-pass `CABackdropLayer` blurs with single-pass solid/tinted fills.

### 2.3 Wallpaper Flattening & Freezing (`wallpaper_freeze=1`)

- **Do NOT Use `wallpaper_cache=1` Alone**: On HakiOS benchmarks, `wallpaper_cache=1` (WindowServer rasterizing the wallpaper window) scored **`28 fps`** on Home-button transitions—worse than leaving it off (`50 fps`) `[VERIFIED: CODE/DTB]` ([`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)).
- **Enable `wallpaper_freeze=1` (`components/wallpaper/`)**:
  - At first Home screen entry, `wallpaper_freeze=1` briefly hides the icon window, snapshots the already-composited `IOSurface` (`sysctl kern.hakios.fb_surface`) into a single opaque `UIImageView`/`CALayer` inside the wallpaper window, and hides all underlying `PosterBoard` layers `[VERIFIED: CODE/DTB]` ([`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)).
  - **Measured Gain**: Boosted Home-button animation rate from **`50 fps` → `92 fps`** (+84%) on Adreno 642L `[VERIFIED: CODE/DTB]`.
  - **Note on `redwood` iOS 27 Bug**: HakiOS's changelog notes that on one later iOS 27 `redwood` build `wallpaper_freeze=1`'s snapshot came out solid-colored and was temporarily disabled (`[VERIFIED: CODE/DTB]`, [HakiOS Changelog](https://hackios-web.vercel.app/en/docs/changelog)). On `cuscoi`, verify `kern.hakios.fb_surface` captures the rendered wallpaper cleanly (or use a static single-image wallpaper in `PosterBoard` / `SpringBoard` hook during transitions rather than `Mercury`, which renders black on non-Apple product types `[VERIFIED: CODE/DTB]`).

### 2.4 Internal Framebuffer Scaling (`85–90%` / `fbscale`) & Idle `90 Hz → 60 Hz` Drop

1. **85–90% Pixel-Load Reduction (`1179 × 2622` vs. `900 × 2000` / `fbscale=2`)**:
   - Note the `r/jailbreak` historical Upscale pitfall (`2016-08-05` `[COMMUNITY: REDDIT/XDA]`): overriding `com.apple.iokit.IOMobileGraphicsFamily.plist` or `DisplayZoom` inside iOS must stay aligned with `MiniIOMobileFramebuffer`'s kernel canvas (`fbwidth` / `fbheight`), or WindowServer executes redundant software downsampling.
   - Instead, control internal render resolution cleanly at the HakiOS framebuffer boundary (`MiniIOMobileFramebuffer.cpp`):
     - **Quality Preset (`100%` `393 × 874 pt` @3x)**: `fbwidth=1179 fbheight=2622 fbscale=3` (`3.09 Mpx`) or `fbwidth=1206 fbheight=2622 fbpitch=460` (`3.16 Mpx`).
     - **85–90% Linear Scale Preset (~`75–81%` fragment pixel count)**: Set `fbwidth=1080 fbheight=2400` with `DisplayZoom` / `MobileGestalt` `ScreenZoom` override if `SBHScreenType` permits, or drop to **HakiOS Performance `@2x`** (`fbwidth=786 fbheight=1748 fbscale=2` or `fbwidth=804 fbheight=1748 fbscale=2`, ~1.37–1.40 Mpx = **55% fewer pixels** than `@3x`), which lifted Adreno 642L bench averages from `~90 fps` to **`109.6 fps`** (`1.3% > 16.7 ms` `[VERIFIED: CODE/DTB]`, [`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)).
2. **Idle `90 Hz → 60 Hz` Cadence Drop & CPU Core Affinity**:
   - Pair `fb_hz=90 fb_ca_hz=90 CA_HEARTBEAT_RATE=90` with the kernel DSI `60 Hz ↔ 90 Hz` idle drop (triggered `1.5 s` after last `hakios.input.c` touch UP; see [Display Pipeline & Scaling](./01-display-pipeline-and-scaling.md)), giving Liquid Glass blur animations the full `11.11 ms` budget during interaction while shedding display/GPU power at rest.
   - Set `bootcpu=7 cpus=8 cpufreq=1 fb_threads=6` in `devices/cuscoi/metal.args` (`[VERIFIED: CODE/DTB]`, [`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)) so `MiniIOMobileFramebuffer`'s scanout scaling threads and `HakiosMetal` worker thread run on `SM7435-AB`'s `4× Cortex-A78 @ 2.4 GHz` big cores without contending with `backboardd`'s render thread.

---

## Sources

- [oosexgang/hakios-xnu-kernel (`docs/reference/metal.md`)](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) — `wallpaper_freeze=1/2` (`92` vs. `50` vs. `28 fps`), `wallpaper_cache=1`, `ui_lite=1/0`, `metal_defer=1`, `metal_luma_boost=1`, `fbscale=2`, `ca-metallib.py`, `hm_ca_nearest()`, `metal-run.sh` (`[VERIFIED: CODE/DTB]`)
- [oosexgang/hakios-xnu-kernel (`Documentation/darwin26-boot.md` & `README.md`)](https://github.com/oosexgang/hakios-xnu-kernel) — Software renderer Liquid Glass/CASDF omission (`gpu=0`) and `PosterBoard` `Mercury` wallpaper (`[VERIFIED: CODE/DTB]`)
- [HakiOS Changelog](https://hackios-web.vercel.app/en/docs/changelog) — `luma_boost` (`83%` of timed passes) and `wallpaper_freeze=1` iOS 27 solid-color regression note (`[VERIFIED: CODE/DTB]`)
- [iola1999/hackios-redmi-k90-annibale (`2026-11-08-architecture-review.md`)](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md) — `CABackdropLayer` compute downsampling, `framebuffer fetch` (`txf_ms_fb`), `RGBA16Float` dual attachments, and cold shader compile stalls (`[VERIFIED: CODE/DTB]`)
- [`Glasmio/docs/native-materials.md`](https://github.com/glasmio/Glasmio) — Native `CABackdropLayer` capture scales (`0.5`, `1/3`, `0.25`) by control size (`[VERIFIED: CODE/DTB]`)
- [Reddit `r/hackios` (2026-10-29, 2026-11-07, 2026-11-26, 2026-12-04)](https://www.reddit.com/r/hackios/) — Community Liquid Glass shader/blur performance bottlenecks on non-Apple GPUs (`[COMMUNITY: REDDIT/XDA]`)
- [Reddit `r/ios` / `r/apple` (2025-09-19, 2025-09-30)](https://www.reddit.com/r/ios/) — `Reduce Motion` vs. `Reduce Transparency` impact on iOS 26/27 Liquid Glass (`[COMMUNITY: REDDIT/XDA]`)
- [Reddit `r/jailbreak` (2016-08-05)](https://www.reddit.com/r/jailbreak/) — `IOMobileGraphicsFamily.plist` / `Upscale` software downsample performance impact (`[COMMUNITY: REDDIT/XDA]`)