# Rendering Paths Compared: Freedreno GLES vs. `hakios-metal` vs. `metal2vulkan` (`cuscoi`)

This document compares the three GPU rendering architectures available in [HakiOS / Darwin XNU](https://github.com/oosexgang/hakios-xnu-kernel), analyzes documented frame-pacing benchmarks, details `HakiosMetal.bundle` and `ca-metallib.py` userland plumbing, and defines the staged graphics bring-up roadmap for the **Motorola Edge 50 Fusion (`cuscoi`, Adreno 710 `0x07010000`)**. Hardware GPU initialization and Adreno 710 register/firmware details are covered in [Adreno 710 & `HakiosGPU` Bring-Up](./03-adreno-710-and-hakiosgpu-bringup.md).

---

## 1. Architectural Comparison of the Three HakiOS Rendering Paths

All three paths terminate at the exact same kernel user client—`HakiosGPUUserClient` inside [`drivers/gpu/hakios.gpu.cpp`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) (`msm` DRM ioctl numbers plus custom requests `0x7e` for `IOSurface` ID import and `0x7d` for caller-page `userptr` wiring) `[VERIFIED: CODE/DTB]`—but diverge sharply in userland translation layers and shader compilation:

| Dimension | 1. Freedreno Mesa 25.0.7 OpenGL ES (`GL=1`) | 2. Native `hakios-metal` (`hakios-metal/`) | 3. `metal2vulkan` + Turnip (`UniXNU` stack) |
| :--- | :--- | :--- | :--- |
| **Userland Stack** | CoreAnimation EAGL → Mesa Gallium `freedreno` (`libhakios-gl.dylib`) → `HakiosGPU` | `Metal.framework` → `HakiosMetalCA.m` (`HakiosMetal.bundle`) → `hakios-metal` (C++ PM4 emitter) → `HakiosGPU` | `Metal.framework` → `HakiosMetalCA.m` → `AdrenoMetal` frontend (`243d63c`) → `metal2vulkan` (`624bab3`) → Mesa 25.0.7 Turnip (`libvulkan_freedreno.dylib`) → `hakios-drm` → `HakiosGPU` |
| **Shader Pipeline** | GLSL → NIR → `ir3` (Mesa) | **AIR** (`.metallib`) → **NIR** (`libhakiosair`) → **`ir3`** (Mesa, in-process) | **AIR** → `metal2vulkan` → **SPIR-V** → NIR → **`ir3`** (Turnip, in-process) |
| **Command Generation** | Gallium `fd6`/`fd7` state tracker → PM4 | Direct PM4 Type-4 / Type-7 packets (`pm4.hpp`, `a6xx.hpp` / `a7xx.hpp`) | Metal encoder → Vulkan `VkCommandBuffer` → Turnip `tu_*` → PM4 |
| **Render Target / Memory Mode** | GMEM / sysmem via Gallium `fd6`/`fd7` | **Sysmem direct render** (`render.hpp`); `IOSurface` via `0x7e` (`Texture::wrapSurface`) | **Tiled image + extra compute merge pass** (`VK_NV_linear_color_attachment` unused); `0x7e` + `0x7d` (`VK_EXT_external_memory_host`) |
| **Adreno 710 (`0x07010000`) Status** | **Works** on `garnet` (`hakios-sm7435`), renders SpringBoard/apps with occasional UI jitters | **In Development** (`a7xx.hpp` experimental in `hakios-sm7435`; upstream `hakios-metal` rejects non-`0x06030500` until ported) | **Requires `a710-720.py` + `gen1` quirks** on Mesa Turnip (`TU_DEBUG=sysmem` recommended) |
| **Build & Licensing** | `GL=1` (Mesa MIT/LGPL) | `METAL_PLUGIN=ca` + `MESA=1` (MIT; inside `hakios-xnu-kernel`) | `METAL_PLUGIN=ca TURNIP=1 M2V=1`; **GPL-2.0-or-later OR LGPL-3.0-or-later** static link obligation (excluded from `prebuilt/`) |
| **Boot Arguments** | `gpu=1` (default when `metal=1` is omitted) | `gpu=1 metal=1 ca_metallib=...` (`metal_defer=1`) | `gpu=1 metal=1 metal_m2v=1 ca_metallib=...` (`tu_debug=sysmem`) |

### 1.1 Why `metal2vulkan` + Turnip Incurs Tiled-Image Compute Merge Overhead

Upstream HakiOS source analysis (`docs/reference/metal.md` `[VERIFIED: CODE/DTB]`) identifies two architectural costs inside `metal2vulkan` + Turnip that make it roughly half the speed of native `hakios-metal`:

1. **Unused `VK_NV_linear_color_attachment` & Forced Compute Merge Pass**:
   - Turnip on Darwin (`tools/mesa/turnip-darwin.patch`) exports `VK_NV_linear_color_attachment` because Turnip's linear image tiling already supports every optimal-tiling feature `[VERIFIED: CODE/DTB]`.
   - However, QuartzCore's compositor render pass contains a **second non-linear attachment**, and `VK_NV_linear_color_attachment` requires *every* color attachment in a render pass to be linear `[VERIFIED: CODE/DTB]`.
   - Consequently, `metal2vulkan` falls back to rendering each frame into a **tiled intermediate image and launching an extra compute shader pass to merge/blit it back** to the linear `IOSurface` drawable `[VERIFIED: CODE/DTB]`, doubling memory traffic—a severe penalty on `cuscoi`'s 32-bit `25.6 GB/s` LPDDR5 bus.
2. **Multi-Layer Translation & `userptr` Sync Overhead**:
   - Every Metal draw traverses Objective-C (`HakiosMetalCA.m`) → Rust (`AdrenoMetal` + `metal2vulkan` runtime via `ash`) → Turnip C++ (`tu_cmd_buffer`) → `hakios-drm` timeline syncobj shims → `HakiosGPUUserClient`, whereas `hakios-metal` lowers Metal passes directly to PM4 descriptors in C++ `[VERIFIED: CODE/DTB]`.
   - Additionally, `metal2vulkan` + Turnip imports arbitrary page-aligned CPU pointers via `VK_EXT_external_memory_host` mapped to `HakiosGPU` request `0x7d` (`struct hakios_user_memory`), which wires pages via `IOMemoryDescriptor` and flushes CPU caches by physical address on every submission `[VERIFIED: CODE/DTB]`.
3. **Heavy Toolchain & SDK Requirements (`metal2vulkan`)**:
   - `tools/mk-m2v.sh` pins `UniXNU/AdrenoMetal` (`243d63c`) and `steelbrain/metal2vulkan` (`624bab3` + 30 patches + `tools/m2v/adrenometal-ios16.patch`) `[VERIFIED: CODE/DTB]`.
   - Building requires: `tools/mk-mesa.sh` / `tools/mk-turnip.sh` (`libvulkan_freedreno.dylib`), `glslangValidator` (`glslang-tools`), `rustup` + `cargo` (Rust **`1.98`** + `aarch64-apple-ios` target), `llvm-as` (LLVM **`21`**), `clang`, and the **Theos iPhoneOS `16.5` SDK** (`frontend.o`, `libadreno_metal_bridge.a`) `[VERIFIED: CODE/DTB]`.

---

## 2. Documented HakiOS Benchmarks: `hakios-metal` vs. `metal2vulkan`

Upstream HakiOS (`tools/metal-run.sh` + `tools/frames.py`) measured both Metal paths on real hardware (POCO X5 Pro 5G, **Adreno 642L @ 550 MHz**, `1080 × 2400 @ 120 Hz` panel, 3–4 November 2026 `[VERIFIED: CODE/DTB]`).

> **Platform Caveat for `cuscoi`**: These numbers are `[VERIFIED: CODE/DTB]` on Adreno 642L (`SM7325`); **no identical `tools/metal-run.sh` numbers exist yet for Adreno 710 (`SM7435-AB`)** (`[UNVERIFIED: NEEDS LOCAL DTB]` / runtime measurement). On `cuscoi`, Adreno 710 clocks higher (up to `940 MHz`, `481.3 GFLOPS`), while our target display cadence is capped at **90 Hz (`11.11 ms` budget)** rather than 120 Hz (`8.33 ms`).

| Benchmark / Metric (`RC_JOBS=rc.jobs.bench`, 180 s) | `hakios-metal` (Full `1125 × 2436`) | `hakios-metal` (`fbscale=2`, `750 × 1624`) | `metal2vulkan` + Turnip (Full `1125 × 2436`) |
| :--- | :--- | :--- | :--- |
| **Page Swipe (Home)** | **100 – 104 fps** (`185/205` post-lift frames @ `8.3 ms`; `75–80 fps` while finger drags) | **107 – 118 fps** (~100 fps under real fingers) | **50 – 57 fps** |
| **Settings List Scroll** | **~90 fps** | **118 – 120 fps** | **41 fps** |
| **App Open** | **~90 fps** | ~110 fps (bench aggregate: **109.6 fps**) | *Not recorded* |
| **Home Button (`wallpaper_freeze=1`)** | **92 fps** (`50 fps` w/o freeze; `28 fps` w/ `wallpaper_cache=1`) | **95 – 111 fps** | **41 – 57 fps** (`78 fps` w/ `wallpaper_freeze=2` hiding wallpaper; `28 fps` w/ `wallpaper_cache=1`) |
| **Slow Frames (`> 16.7 ms`)** | **4 – 6%** | **1.3%** | *Not recorded* |
| **Measured GPU Time / Frame** | **~10 ms** at Home screen (`6–13 ms` full-screen pass) | Sub-8.3 ms on most non-drag frames | **14 – 21 ms** |

**Key Measurement Takeaways**:
- **Wallpaper Layer Cost**: Even on `hakios-metal`, an active multi-layer animated wallpaper drops Home-button animations from `92 fps` to `50 fps` (`wallpaper_cache=1` drops it further to `28 fps` because rasterized window backing still re-composes cross-process layers `[VERIFIED: CODE/DTB]`). `wallpaper_freeze=1` captures `kern.hakios.fb_surface` into one opaque view.
- **Deferred Command Recording (`metal_defer=1`)**: Recording QuartzCore command buffers on `hakios-metal`'s background worker thread reduces render-thread per-draw CPU cost from **~40 µs to ~5 µs** `[VERIFIED: CODE/DTB]`.
- **Why `luma_boost` Is Skipped by Default**: When using a supplied newer CoreAnimation library (`ca_metallib`), `luma_boost` accounted for **83% of timed GPU passes** and is suppressed unless `metal_luma_boost=1` is passed `[VERIFIED: CODE/DTB]`.

---

## 3. `HakiosMetal.bundle` Plumbing, Boot-Args & Tooling

### 3.1 `IOAcceleratorES` Discovery & `HakiosMetal.bundle` Architecture

1. **Kernel Property Gate (`MiniIOMobileFramebuffer.cpp`)**:
   - Without `metal=N`, `IOAcceleratorES` publishes no Metal plugin keys and `WindowServer` stays cleanly on Mesa Freedreno OpenGL ES `[VERIFIED: CODE/DTB]` ([Metal Plan](https://hackios-web.vercel.app/en/docs/reference/metal-plan)).
   - With `metal=N`, `MiniIOMobileFramebuffer.cpp` injects `MetalPluginName = HakiosMetal` and `MetalPluginClassName = HakiosMetalDevice` onto `IOAcceleratorES` `[VERIFIED: CODE/DTB]`.
2. **Bundle Packaging & Visibility (`userland/src/HakiosMetal*.m`)**:
   - Built into `/redwood/lib/HakiosMetal.bundle` (with `HakiosMetal.plist`) and symlinked to `/System/Library/Extensions/HakiosMetal.bundle` (`userland/build.sh`) `[VERIFIED: CODE/DTB]`.
   - `HakiosMetalDevice` subclasses Apple's private `_MTLDevice` and explicitly declares conformance to `MTLDevice` and `MTLDeviceSPI`, answering `CIMetalDeviceGetLimits` (`dedicatedMemorySize`, `sharedMemorySize`, `isLowPower`, `supportsFeatureSet:`) so `CoreImage` / `iconservicesagent` do not throw `[VERIFIED: CODE/DTB]`.
   - `HakiosMetal.m` provides minimal device/buffer/library/compute/blit bring-up; `HakiosMetalCA.m` (`METAL_PLUGIN=ca`) adds the full render/texture/sampler/MRT/framebuffer-fetch/function-constant pipeline required by `QuartzCore` `[VERIFIED: CODE/DTB]`.
   - Process gating uses both `kern.bootargs` (`metal=1|2|3`) and `/redwood/lib/HakiosMetal.clients` `[VERIFIED: CODE/DTB]`.

### 3.2 Boot-Arguments Reference (`metal.args`)

| Boot-Argument | Scope | Purpose |
| :--- | :--- | :--- |
| `metal=1` / `2` / `3` | Kernel, Bundle | `1`: `metal_test` (or `backboardd` with `METAL_PLUGIN=ca`); `2`: all except WindowServer; `3` (`metal_all=1`): every process `[VERIFIED: CODE/DTB]` |
| `metal_m2v=1` | `HakiosMetalCA` | Switches Metal device backend from `hakios-metal` to `metal2vulkan` + Turnip (requires `M2V=1`) `[VERIFIED: CODE/DTB]` |
| `metal_defer=1` | `hakios-metal` | Offloads command buffer recording to a dedicated worker thread (`~40 µs → ~5 µs` per draw) `[VERIFIED: CODE/DTB]` |
| `ca_metallib=PATH` | `inject.c` | Supplies QuartzCore's synthesized `default.metallib` generated by `tools/ca-metallib.py` `[VERIFIED: CODE/DTB]` |
| `tu_debug=FLAGS` | Turnip | Passes `TU_DEBUG` (`sysmem`, `gmem`, `perf`, `nolrz`) when `metal_m2v=1` `[VERIFIED: CODE/DTB]` |
| `m2v_utrace=1` | `metal2vulkan` | Logs top-30 Turnip GPU pass trace events every 5 s `[VERIFIED: CODE/DTB]` |
| `metal_fps=1\|passes\|mainpass\|draws` | `HakiosMetalCA` | Prints 5 s frame/pass telemetry, slow-pass attachment dumps, and per-draw sysmem timings `[VERIFIED: CODE/DTB]` |
| `metal_luma_boost=1` | `HakiosMetalCA` | Re-enables `luma_boost` shader pass (disabled by default to save ~83% pass time) `[VERIFIED: CODE/DTB]` |
| `gpu_recover=1` | `HakiosGPU` | **Mandatory for bring-up**: resets hung GPU submissions via timeout (~0.1–2.1 s) and increments `FAULTS` (`GET_PARAM 9`) `[VERIFIED: CODE/DTB]` |

### 3.3 Build, Shader Synthesis & Profiling Tools

- **`tools/ca-metallib.py`**: QuartzCore on the base Darwin restore image ships `default.pipelinelib` containing **451 specialized uber-shader variants** but no `default.metallib` `[VERIFIED: CODE/DTB]`. `CA_QC_METALLIB=/path/to/default.metallib tools/ca-metallib.py ~/ca-share` merges QuartzCore's variants with a supplied newer CoreAnimation library into `~/ca-share` (`EXTRA_SHARE=~/ca-share` at build). At runtime, `hm_ca_nearest()` in `HakiosMetalCA.m` (or `native_bridge_metal_variant_hook` for `metal2vulkan`) matches pipelines by label (`sampling`, `blend`, `varyings`, fewest input diffs) `[VERIFIED: CODE/DTB]`.
- **`tools/metal-run.sh`**: One-command 180 s automated test harness reading per-device defaults from `devices/cuscoi/metal.args` (`DEVICE_ARGS=`, `MORE=`) `[VERIFIED: CODE/DTB]`. Enables `gpu=1 metal=1 metal_fps=1 touch_lat=1 touchscreen=1 gpu_recover=1 anim_max=1 bootcpu=7 cpus=8 cpufreq=1 fb_threads=6 touch_poll_us=4000 wallpaper_freeze=1 metal_defer=1` plus `ufs=2 ufs_write=1 var_store=1` so compiled shaders persist across boots in `/var/db/hakios-metal-cache` (or pre-seeded via `tools/metal-cache-seed.sh`) `[VERIFIED: CODE/DTB]`.
- **`tools/frames.py`**: Parses `tl:` timestamp lines emitted by `touch_lat=1` (`tools/frames.py logs/<run>.log`), reporting effective gesture FPS and frame-step percentiles (`> 8.3 ms`, `> 16.7 ms`, `> 33 ms`) `[VERIFIED: CODE/DTB]`.

---

## 4. Staged GPU Bring-Up Roadmap for `cuscoi` (`Adreno 710`)

Execute GPU bring-up on `cuscoi` in strictly isolated single-variable stages:

1. **Stage 0 — `fw-gpu/` Extraction & `HakiosGPU` GMU Bring-Up**:
   - Extract `cuscoi`'s `SQE`, `GMU`, and `ZAP` binaries (`[UNVERIFIED: NEEDS LOCAL DTB]`), populate `soc.args` / `board.dts` `kgsl-3d0` registers, and verify/port the GMU uncollapse loop patch (`VA 0x115f8` on `garnet` `[VERIFIED: CODE/DTB]`).
   - Boot `gpu=1 gpu_recover=1` (no `metal=1`) and confirm clean GMU HFI/OOB init and 8 OPP DCVS transitions (`345–940 MHz`).
2. **Stage 1 — Freedreno Mesa 25.0.7 OpenGL ES Baseline (`GL=1`)**:
   - Build with `GL=1` (`libhakios-gl.dylib`), validate `gl_test` pixel-exact readback on `FD710` (`0x07010000`), and boot SpringBoard over OpenGL ES (matching `garnet`'s working `hakios-sm7435` milestone `[VERIFIED: CODE/DTB]`).
3. **Stage 2 — Turnip `A710` Bring-Up & `metal2vulkan` Sanity Check**:
   - Cross-compile Mesa 25.0.7 Turnip with `Vauzi-17/710` `a710-720.py` (`chip_id=0x07010000`, `num_ccu=3`, `tile_align_w=64`, `tile_align_h=32`, `fd710_raw_magic_regs`) + `Droid-Deck` `apply_a7xx_gen1_quirks.py` (`early preamble` and `scalar predicates` off) `[VERIFIED: CODE/DTB]`.
   - Boot `TURNIP=1 RC_JOBS=rc.jobs.vktest gpu=1` (`vk_test.c`) and `TURNIP=1 M2V=1 RC_JOBS=rc.jobs.m2vtest gpu=1` (`m2v_test.m`) with `tu_debug=sysmem` to independently validate `0x7d`/`0x7e` memory wiring, fences, and `1080 × 2400` / `1206 × 2622` buffer clears before touching WindowServer.
4. **Stage 3 — Native `hakios-metal` `a7xx.hpp` Port (Target Production Path)**:
   - Complete `a7xx.hpp` Gen 7 PM4 packet/register parity in `hakios-metal/` (merging `hakios-sm7435`'s `a7xx.hpp` work, `fd710_raw_magic_regs`, and `ir3` `a7xx_gen1` quirks), plus `0x07010000` chip-ID acceptance.
   - Pass all `hakios-metal-probe` stages (`--bisect`, `gpu_recover=1`), checking `9i`/`9m` for `BGRA` vs. `RGBA` channel polarity.
   - Switch WindowServer to native Metal (`METAL_PLUGIN=ca`, `ca_metallib=...`, `metal=1`, `metal_defer=1`, `fb_hz=90`, `fbwidth=1206 fbheight=2622 fbpitch=460`), seed `/var/db/hakios-metal-cache`, and run `tools/metal-run.sh` + `tools/frames.py` to verify sustained `90 fps` (`< 11.11 ms`) frame pacing on `cuscoi`.

---

## Sources

- [oosexgang/hakios-xnu-kernel (`docs/reference/metal.md`)](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) — `hakios-metal` vs. `metal2vulkan` architecture, `VK_NV_linear_color_attachment` / compute-merge analysis, `HakiosGPU` `0x7d`/`0x7e` requests, boot-args, `ca-metallib.py`, `metal-run.sh`, `frames.py`, and POCO X5 Pro 5G benchmarks (`[VERIFIED: CODE/DTB]`)
- [HakiOS: Metal Plan (`metal-plan`)](https://hackios-web.vercel.app/en/docs/reference/metal-plan) & [Metal Guide](https://hackios-web.vercel.app/en/docs/metal) — `IOAcceleratorES`, `HakiosMetal.bundle`, `HakiosMetalDevice`, `metal=1/2/3`, `HakiosMetal.clients`, `CIMetalDeviceGetLimits` (`[VERIFIED: CODE/DTB]`)
- [HakiOS Changelog](https://hackios-web.vercel.app/en/docs/changelog) — `metal_defer=1` (`~40 µs → ~5 µs`), `luma_boost` (`83%` of timed passes), `/var/db/hakios-metal-cache`, `hm_ca_nearest()`, and `2026-11-05` chip-ID gate (`[VERIFIED: CODE/DTB]`)
- [oosexgang/hakios-metal](https://github.com/oosexgang/hakios-metal) — `pm4.hpp`, `a6xx.hpp`, `render.hpp`, `hakios-metal-probe`, `tools/sweep.cpp` (`[VERIFIED: CODE/DTB]`)
- [steelbrain/metal2vulkan](https://github.com/steelbrain/metal2vulkan) — `metal2vulkan`, `metal2vulkan-runtime`, `metal2vulkan-air`, Rust `1.98` / LLVM `21` requirements, `GPL-2.0-or-later OR LGPL-3.0-or-later` licensing (`[VERIFIED: CODE/DTB]`)
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` Freedreno Mesa 25.0.7 OpenGL ES baseline and experimental `a7xx.hpp` (`[VERIFIED: CODE/DTB]`)
- [Vauzi-17/710](https://github.com/Vauzi-17/710) & [The412Banner/Banners-Turnip](https://github.com/The412Banner/Banners-Turnip) — `a710-720.py`, `apply_a7xx_gen1_quirks.py`, and `TU_DEBUG=sysmem` (`[VERIFIED: CODE/DTB]`)