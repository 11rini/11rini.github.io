# Graphics, Metal, Touch & Display Debugging Playbook (`cuscoi`)

This document is the fault-isolation and recovery reference for display, touchscreen, `HakiosGPU` (`Adreno 710`), `HakiosMetalCA`, and `metal2vulkan` bring-up on the **Motorola Edge 50 Fusion (`XT2429-2`, codename `cuscoi`, `SM7435-AB`)**.

---

## 1. Master Symptom → Root Cause → Fix Matrix

| Symptom | Root Cause | Exact File / Register / Boot-Arg Fix | Verification & Evidence |
| :--- | :--- | :--- | :--- |
| **1. GPU probe hangs forever at boot (`Timeout waiting for GMU OOB set` / `GMU watchdog expired`)** | GMU Cortex-M3 spins in its `GX`/`ARC` power-uncollapse polling loop because UEFI/HakiOS lacks Linux's `rpmh-regulator` / `clk-gpucc` vote state `[VERIFIED: CODE/DTB]`. | Disassemble `cuscoi`'s extracted `fw-gpu/` GMU binary around **`VA 0x115f8`** (`garnet` uncollapse loop offset `[VERIFIED: CODE/DTB]`), verify the conditional poll branch (`BNE`/`CBZ` on `GX` status `[UNVERIFIED: NEEDS LOCAL DTB]`), patch to fall through, and always boot with **`gpu_recover=1`** so GPU timeouts reset in `0.1–2.1 s` and increment `FAULTS` (`GET_PARAM 9`) `[VERIFIED: CODE/DTB]`. | [`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435); [`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) |
| **2. Corrupted black tiles, flickering triangles, or CCU write page faults in 3D/compositor** | Adreno 710 (`0x07010000`, `a7xx_gen1`) GMEM tile binning/CCU mismatch or wrong `tile_align` / `early preamble` compiler hazard `[VERIFIED: CODE/DTB]` / `[COMMUNITY: REDDIT/XDA]`. | On Turnip (`metal_m2v=1`), pass **`tu_debug=sysmem`** (`TU_DEBUG=sysmem`) and ensure `a710-720.py` (`num_ccu=3`, `tile_align_w=64`, `tile_align_h=32`) + `apply_a7xx_gen1_quirks.py` (`early preamble` & `scalar predicates` disabled) are compiled in `[VERIFIED: CODE/DTB]`. On `hakios-metal`, verify `a7xx.hpp` `fd710_raw_magic_regs` and run `render.hpp` in `sysmem` mode before attempting GMEM binning. | [`Vauzi-17/710`](https://github.com/Vauzi-17/710); [`Banners-Turnip`](https://github.com/The412Banner/Banners-Turnip); [`r/winlator`](https://www.reddit.com/r/winlator/) |
| **3. `backboardd` / `WindowServer` crashes with Metal, renders grey shapes, or shows black Control Center / opaque Weather widgets** | (a) `QuartzCore` lacks `default.metallib` (has only 451 `default.pipelinelib` variants); (b) `HakiosMetalCA.m` missing `hm_ca_nearest()` or `targetDeviceInfo`; (c) `hakios-metal` rejects unknown chip ID (`0x07010000`) and silently falls back to GLES `[VERIFIED: CODE/DTB]`; (d) `ir3` / `fb_fetch` / `MTLLoadActionDontCare` attachment mismatch (`[VERIFIED: CODE/DTB]`). | 1. Generate `~/ca-share` via **`CA_QC_METALLIB=/path/to/default.metallib tools/ca-metallib.py ~/ca-share`**, rebuild with `EXTRA_SHARE=~/ca-share`, and pass **`ca_metallib=...`**.<br>2. Verify `hakios_metal_open()` accepts `0x07010000` (check kernel log for `refused` lines) and enable `METAL_PLUGIN=ca`.<br>3. For `metal2vulkan`, verify `tools/m2v/adrenometal-ios16.patch` (`native_bridge_metal_variant_hook`) and `targetDeviceInfo` are linked.<br>4. Run `metal_fps=passes` and test disabling `MTLLoadActionDontCare` / `colormask=0` skip optimizations if only `Control Center` / search bars are black. | [`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md); [Changelog](https://hackios-web.vercel.app/en/docs/changelog); [`2026-11-08-architecture-review.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md) |
| **4. All WebKit pages / tiles render completely black (UI chrome visible) or `IOSurface` format refusals** | `artwork-display-gamut` is set to Apple's `P3` (`HasExtendedColorDisplay`), causing `WebKit` / `QuartzCore` to allocate 10-bit `w30r` / `b3a8` / `BGR10A2` surfaces that `MiniIOSurface.cpp` / `MiniIOMobileFramebuffer` (8-bit `BGRA8`) refuses `[VERIFIED: CODE/DTB]`. | Set **`artwork-display-gamut = sRGB`** in `cuscoi`'s device-tree / `xnuloader` identity properties (`identity.h` / `board.dts`) so `MobileGestalt` advertises `sRGB` and `WebKit` allocates 8-bit `BGRA8` tiles `[VERIFIED: CODE/DTB]`. If testing 10-bit `BGR10A2` (`format 94`), verify `MiniIOSurface.cpp` and `HakiosMetalCA` format tables match `PIPE_FORMAT_B10G10R10A2_UNORM`. | [`Trogdor-ipadOS/AGENTS.md`](https://github.com/search?q=Trogdor-ipadOS+artwork-display-gamut); [UniXNU `apollo`](https://unixnu.com); [`2026-11-12-system-contracts.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-12-system-contracts.md) |
| **5. `wallpaper_freeze=1` turns home wallpaper into one solid color** | Known iOS 27 (`24B119`) regression where `kern.hakios.fb_surface` snapshot reads back uncomposited / single-color pixels `[VERIFIED: CODE/DTB]`, or `Mercury` shader renders black on non-Apple product types `[VERIFIED: CODE/DTB]`. | Temporarily boot with **`wallpaper_freeze=0`** (`MORE="wallpaper_freeze=0"` or omit from `metal.args`) while debugging `kern.hakios.fb_surface` pixel capture (`BGRA` FourCC / stride) and switch SpringBoard default wallpaper away from `Mercury` `[VERIFIED: CODE/DTB]`. | [Changelog](https://hackios-web.vercel.app/en/docs/changelog); [`darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md) |
| **6. Touch taps miss targets, axes are mirrored/swapped, or touch stops responding after scaling to `393 × 874 pt` (`1179 × 2622`)** | (a) `touch_flip` axis flags wrong for `cuscoi` digitizer; (b) `hakios.goodix.c` / `input.c` scales against physical `1080 × 2400` instead of `fbwidth × fbheight`; (c) another process holds `/dev/hakios-touch` open; (d) `backboardd` / `input26` ad-hoc re-sign stripped entitlements `[VERIFIED: CODE/DTB]`. | 1. Verify `MAX_X_RAW` / `MAX_Y_RAW` from Goodix `0x10070` `ic_info` (`[UNVERIFIED: NEEDS LOCAL DTB]`) and set `touch_flip` in `configs/cuscoi.config`.<br>2. Scale `(x_raw, y_raw)` proportionally to `(fbwidth, fbheight)` (`1179 × 2622` or `1206 × 2622`, subtracting `y_offset` if letterboxed).<br>3. Ensure no diagnostic script holds `/dev/hakios-touch` (`hakios: input: ... waiting for the other reader`).<br>4. Verify userland touch helper binaries retain Mach-O entitlements after `build.sh`. | [`Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md); [`Boot-arguments`](https://hackios-web.vercel.app/en/docs/boot-args); [`2026-11-12` todo](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-12-architecture-review.md) |
| **7. Horizontal tearing bands across scrolling UI** | `fb_beam=0`, OR `fb_intf=` is unset/wrong for `SM7435-AB` (`MiniIOMobileFramebuffer` defaults to `sc7280` `INTF` address and falls back to software timer beat) `[VERIFIED: CODE/DTB]`. | Extract `cuscoi`'s exact MDSS `INTF` physical address from `fdt.dtb` (`[UNVERIFIED: NEEDS LOCAL DTB]`), set **`fb_intf=<PHYS_ADDR> fb_scan=1 fb_beam=1 fb_measure=1`**, and confirm monotonic `panel scan:` increments in kernel logs `[VERIFIED: CODE/DTB]`. | [`Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md); [`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) |
| **8. Panel stays blank/black after `syssleep=1` sleep → wake, or `backlight=2` prints `NOT SENT`** | (a) DSI wake sequence missing DCS `0x11` (Sleep Out) + panel-specific `>= 120 ms` settle delay + `0x29` (Display On), or `dispcc` AHB/GDSC clocks disabled across WFI; (b) `backlight.c` `dcs` flag mismatch (`cmd_mode` vs `video_mode` or wrong DSI controller base) `[VERIFIED: CODE/DTB]` / `[UNVERIFIED: NEEDS LOCAL DTB]`. | 1. Verify `cuscoi` `fdt.dtb` `qcom,mdss-dsi-on-command` / `off-command` delays and `WL2866D` / PMIC rail sequencing (`[UNVERIFIED: NEEDS LOCAL DTB]`).<br>2. Test `backlight=1` (read-only) before `backlight=2`; verify `dispcc-mdss-ahb-cbcr` / `gcc-disp-ahb-cbcr` clock bits and `0x51` DCS byte width/endianness in `board.dts`. | [`Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md); [`2026-11-08-architecture-review.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md) |
| **9. Wrong R/B color channels (blue faces, orange/red icons inverted)** | `A710` `RB_MRT` / `SP_FS_OUTPUT` `BGRA` vs. `RGBA` swizzle mismatch (reproduced in `Vauzi-17/710` #26 `[VERIFIED: CODE/DTB]`) or `MiniIOSurface` FourCC mismatch. | Run **`hakios-metal-probe`** stage `9i`/`9m` (`gpu_recover=1`) and `m2v_test.m` (`1080 × 2400` pixel-by-pixel clear check `[VERIFIED: CODE/DTB]`); verify `B8G8R8A8_UNORM` swizzle in `a7xx.hpp` / Turnip `tu_formats.cc` against UEFIGOP pixel format. | [`Vauzi-17/710` #26](https://github.com/Vauzi-17/710); [`metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) |

---

## 2. Step-by-Step Hardware Isolation Sequence

When debugging a blank or broken graphics boot on `cuscoi`, isolate subsystems strictly one layer at a time (never enable `metal=1` and `fb_beam=1` simultaneously on an unverified board):

~~~text
1. Static GOP + Soft Backlight (Zero MDSS/GPU):
   gpu=0 backlight=0 fb_scan=0 fb_beam=0 artwork-display-gamut=sRGB
   → Confirms xnuloader GOP base, fbwidth/fbheight scaling, and sRGB surface output.

2. Hardware Scanline + Native DCS Backlight:
   gpu=0 fb_intf=<PHYS> fb_scan=1 fb_measure=1 fb_beam=1 backlight=1 (then 2)
   → Confirms dispcc clocks, INTF scanline counter, tear-free beam-racing, and 0x51 brightness.

3. Touch Isolation (Before WindowServer Metal):
   touchscreen=-1 (probe/read ID only) → touchscreen=1 touch_lat=1 touch_poll_us=4000
   → Confirms QUPv3 SPI/I2C, VDDIO/AVDD/RESET sequencing, Goodix/FocalTech ID, and coordinates.

4. HakiosGPU + Mesa Freedreno GLES Baseline:
   gpu=1 gpu_recover=1 (GL=1 image, no metal=1)
   → Confirms SQE/GMU/ZAP load, VA 0x115f8 uncollapse patch, 8 DCVS clocks, and gl_test pass.

5. Turnip / metal2vulkan Sanity Tests (Non-WindowServer):
   TURNIP=1 RC_JOBS=rc.jobs.vktest gpu=1 gpu_recover=1 tu_debug=sysmem
   TURNIP=1 M2V=1 RC_JOBS=rc.jobs.m2vtest gpu=1 gpu_recover=1 tu_debug=sysmem
   → Validates 0x7d/0x7e IOSurface & userptr wiring and A710 sysmem rendering word-by-word.

6. Native hakios-metal WindowServer + Telemetry:
   gpu=1 gpu_recover=1 metal=1 metal_defer=1 metal_fps=passes ca_metallib=... fb_hz=90
   → Check tools/frames.py on serial log, inspect refused calls / FAULTS, tune CABackdropLayer.
~~~

---

## Sources

- [oosexgang/hakios-xnu-kernel (`docs/reference/metal.md`)](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) — `gpu_recover=1`, `metal_fps=passes/mainpass/draws`, `ca-metallib.py`, `hm_ca_nearest()`, `vk_test.c`, `m2v_test.m` (`[VERIFIED: CODE/DTB]`)
- [oosexgang/hakios-xnu-kernel (`Documentation/porting.md` & `Documentation/drivers.md`)](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md) — `fb_intf=`, `fb_scan=1`, `backlight=1/2`, `/dev/hakios-touch` lock (`[VERIFIED: CODE/DTB]`)
- [HakiOS Changelog](https://hackios-web.vercel.app/en/docs/changelog) — `hakios_metal_open()` chip-ID refusal and `wallpaper_freeze=1` solid-color note (`[VERIFIED: CODE/DTB]`)
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `GMU` `VA 0x115f8` uncollapse patch (`[VERIFIED: CODE/DTB]`)
- [Vauzi-17/710](https://github.com/Vauzi-17/710) & [The412Banner/Banners-Turnip](https://github.com/The412Banner/Banners-Turnip) — `TU_DEBUG=sysmem`, `a710-720.py`, `apply_a7xx_gen1_quirks.py`, R/B swap fix (`[VERIFIED: CODE/DTB]`)
- [iola1999/hackios-redmi-k90-annibale (`2026-11-08-architecture-review.md` & `2026-11-12-system-contracts.md`)](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md) — `MTLLoadActionDontCare`, `w30r`/`b3a8` `BGR10A2` format mapping, and `input26-service` entitlement re-sign trap (`[VERIFIED: CODE/DTB]`)
- [`Trogdor-ipadOS/AGENTS.md`](https://github.com/search?q=Trogdor-ipadOS+artwork-display-gamut) & [UniXNU `apollo`](https://unixnu.com) — `artwork-display-gamut = sRGB` fix for black WebKit/surface output (`[VERIFIED: CODE/DTB]`)