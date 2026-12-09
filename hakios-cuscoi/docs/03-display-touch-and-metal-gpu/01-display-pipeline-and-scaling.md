# Display Pipeline, DSI Bring-Up, and iOS 27 Logical Scaling (`cuscoi` / SM7435-AB)

This document specifies the display hardware contract, staged XNU driver bring-up, dynamic refresh-rate management, and iOS 27 logical canvas scaling for the **Motorola Edge 50 Fusion (EU/Poland `XT2429-2`, codename `cuscoi`)** running [HakiOS / Darwin XNU](https://github.com/oosexgang/hakios-xnu-kernel). Hardware topology, memory-map carveouts, and UEFI/loader setup are covered in [Chapter 1: Hardware & SM7435-AB Platform](../01-motorola-cuscoi-and-sm7435/) and [Chapter 2: HakiOS Kernel & UEFI](../02-hakios-kernel-and-uefi/).

---

## 1. `cuscoi` 6.7" 144 Hz pOLED Panel Specification & Multi-Vendor Guardrails

### 1.1 Physical & Platform Baseline

- **Display Geometry & Optics**: `cuscoi` (`XT2429-2`) ships a **6.7-inch (6.67") dual-curved ("Endless Edge") pOLED** panel at **`1080 × 2400` pixels** (`9:20` aspect ratio, ~393–395 PPI), 10-bit color, 1600 nits peak brightness, and up to **144 Hz** refresh rate (distinct from LATAM `cusco` `XT2429-1`, which caps at 120 Hz on SM6450) `[COMMUNITY: REDDIT/XDA]` ([OLED-Info, 2024-04-06](https://www.oled-info.com); [PhoneDB XT2429-2](https://phonedb.net)).
- **Panel Supplier Identity**: Industry reporting attributes the Edge 50 Fusion's 6.7" `1080 × 2400` 144 Hz pOLED to **LG Display (LGD)** `[COMMUNITY: REDDIT/XDA]` ([OLED-Info, 2024-04-06](https://www.oled-info.com)), while Motorola Edge-series Service Pack parts and aftermarket flex markings also document second-source panels (BOE, CSOT, Tianma) across hardware revisions `[COMMUNITY: REDDIT/XDA]` ([Moto Edge 50 Fusion Service Pack listings](https://store.fixmobile.gr)).
- **Non-Transferability from `garnet` (POCO X6 5G)**: Although both `cuscoi` and `garnet` share the Qualcomm `SM7435-AB` (`parrot`) SoC (`[VERIFIED: CODE/DTB]` in [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435)), `garnet` uses a flat **`1220 × 2712` @ 120 Hz Flow AMOLED** (68B colors, Dolby Vision) `[VERIFIED: CODE/DTB]` ([hakios-sm7435 README](https://github.com/JosephMontfort/hakios-sm7435)). **`garnet`'s panel ID, DSC slice geometry, MIPI DSI porch timings, and DCS backlight/HBM tables must never be copied to `cuscoi`.**

### 1.2 SoC MDSS/DSI Blocks vs. Board-Specific Panel Tables

At the `SM7435-AB` (`parrot`) SoC level, Motorola's Linux kernel and display trees expose:

| Subsystem / Register Block | `parrot` (`SM7435-AB`) Value | Verification Status | Source / Required Local Artifact |
| :--- | :--- | :--- | :--- |
| **MDSS MDP Core Base** | `0x0ae00000` (`ae00000.qcom,mdss_mdp`) | `[VERIFIED: CODE/DTB]` | [`parrot` kernel/dmesg](https://github.com/LineageOS/android_kernel_motorola_sm7435-devicetrees) |
| **Display Clock Controller (`dispcc`)** | `0x0af00000` (`dispcc-parrot.ko` / `disp_cc-waipio`) | `[VERIFIED: CODE/DTB]` | [`modules.list.msm.parrot`](https://github.com/MotorolaMobilityLLC/kernel-msm) |
| **`gcc-disp-ahb-cbcr` / `dispcc-mdss-gdscr` / `dispcc-mdss-ahb-cbcr`** | Offsets in `gcc-parrot.c` & `dispcc-parrot.c` | `[UNVERIFIED: NEEDS LOCAL DTB]` | Local `MotorolaMobilityLLC/kernel-msm` `W1UUIS36H.110-51-1-4` ([Issue #897](https://github.com/MotorolaMobilityLLC/kernel-msm/issues/897)) + `fdt.dtb` |
| **DSI0 Controller & PHY Base (`dsi_ctrl0` / `intf1`)** | Standard `0x0ae94000` / `0x0ae96000` range (must confirm exact `INTF` index) | `[UNVERIFIED: NEEDS LOCAL DTB]` | `fdt.dtb` (`/soc/qcom,mdss_dsi_ctrl*` & `qcom,dsi-display-primary`) |
| **Active Panel Node (`msm_drm.dsi_display0`)** | Exact `qcom,mdss_dsi_mot_*_1080x2400_*` node name | `[UNVERIFIED: NEEDS LOCAL DTB]` | Local `/proc/cmdline` (`msm_drm.dsi_display0=...`) + `fdt.dtb` |
| **TE (Tearing Effect) & Panel Reset GPIOs** | TLMM `mdp_vsync_p` mux + `qcom,platform-reset-gpio` | `[UNVERIFIED: NEEDS LOCAL DTB]` | `fdt.dtb` (`pmx_sde_te`, `qcom,platform-te-gpio`) |
| **Panel Power Rails & `WL2866D` LDO** | PM6450/PM7250B VREGs + `WL2866D` auxiliary LDO (`cusco: WL2866d bringup`) | `[VERIFIED: CODE/DTB]` (IC) / `[UNVERIFIED: NEEDS LOCAL DTB]` (rail map) | [`motorola-kernel-modules` `MMI-V1UG35H.75-14`](https://github.com/MotorolaMobilityLLC/motorola-kernel-modules) + `fdt.dtb` |

### 1.3 MIPI DSI Command Tables, Mode Timings (`60/90/120/144 Hz`), Backlight & HBM

Because `LineageOS/android_kernel_motorola_sm7435-devicetrees` and `Moto-SM7435-Devs/android_kernel_motorola_cuscoi` split panel DTSI includes out of the top-level kernel tree and Motorola ships multi-vendor OLED panels across `XT2429-2` SKUs, the exact byte-level panel tables below are `[UNVERIFIED: NEEDS LOCAL DTB]` and must be parsed directly from the target phone's `fdt.dtb` (or `dtbo.img` overlay):

1. **Panel Mode Timings (`60 / 90 / 120 / 144 Hz`)**:
   - Inspect `qcom,mdss-dsi-display-timings` sub-nodes (`timing@0`..`timing@3`) inside `fdt.dtb` for:
     - `qcom,mdss-dsi-panel-width = <1080>`, `qcom,mdss-dsi-panel-height = <2400>` `[UNVERIFIED: NEEDS LOCAL DTB]`.
     - Horizontal/vertical porch values (`h-front-porch`, `h-back-porch`, `h-sync-pulse`, `v-front-porch`, `v-back-porch`, `v-sync-pulse`) and `qcom,mdss-dsi-panel-framerate` (`60`, `90`, `120`, `144`) `[UNVERIFIED: NEEDS LOCAL DTB]`.
     - **Command Mode vs. Video Mode & DSC**: Verify `qcom,mdss-dsi-panel-mode` (`dsi_cmd_mode` vs. `dsi_video_mode`) and `qcom,mdss-dsi-dsc-enable` / `qcom,mdss-compression-mode` (typically VESA DSC 1.1/1.2 3:1 compression on 144 Hz 1080p Motorola pOLED panels, e.g., `dsi-panel-mot-csot-nt37705-667-curve-1080x2400-dsc-cmd-common_v0.dtsi` on `rtwo`) `[VERIFIED: CODE/DTB]` (pattern in [LineageOS Gerrit](https://review.lineageos.org/)) / `[UNVERIFIED: NEEDS LOCAL DTB]` (exact `cuscoi` DSC PPS bytes).
     - `qcom,mdss-dsi-timing-switch-command` inside each timing node: exact MIPI DCS frame-rate register writes (often vendor-page `0xF0` unlock + refresh-rate selector write) required to switch `60 Hz ↔ 90 Hz` without blanking `[UNVERIFIED: NEEDS LOCAL DTB]`.
2. **DCS Init, Sleep-In, and Wake Sequences**:
   - `qcom,mdss-dsi-on-command` (full panel power-on initialization), `qcom,mdss-dsi-off-command` (`0x28` Display Off, `0x10` Enter Sleep Mode + post-delays), and `qcom,mdss-dsi-panel-status-command` (`0x0A` ESD readback) `[UNVERIFIED: NEEDS LOCAL DTB]`.
3. **Backlight / Brightness DCS Registers**:
   - Extract `qcom,mdss-dsi-bl-pmic-control-type = "bl_ctrl_dcs"`, `qcom,mdss-dsi-bl-min-level`, `qcom,mdss-dsi-bl-max-level` (commonly `0..2047` or `0..4095` 11/12-bit MIPI DCS `0x51` `WRDISBV` payload), and byte order (`big-endian` vs `little-endian` 2-byte `0x51` write) from `fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`.
4. **HBM (High Brightness Mode) & Optical Under-Display Fingerprint (UDFPS) Spotlight**:
   - On SM7435 Motorola Android kernels, `LineageOS/android_hardware_motorola` triggers panel HBM via `DRM_IOCTL` `SET_PANEL_FEATURE` on `/dev/dri/card0`, passing feature payload `"2"` to engage FOD-specific HBM distinct from standard outdoor HBM `[VERIFIED: CODE/DTB]` ([LineageOS Gerrit #474261](https://review.lineageos.org/c/LineageOS/android_hardware_motorola/+/474261)), and inserts a **200 ms wake-stabilization delay** before enabling FOD HBM after screen-on `[VERIFIED: CODE/DTB]` ([`sm7435-common` commit](https://github.com/LineageOS/android_device_motorola_sm7435-common)).
   - Under `cuscoi`'s panel node, extract `qcom,mdss-dsi-hbm-on-command`, `qcom,mdss-dsi-hbm-off-command`, and `qcom,mdss-dsi-fod-hbm-on-command` / `off-command` (plus `rtwo`-style brightness-restore-on-HBM-off requirements) directly from `fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`. Because iOS 27 on `cuscoi` has no Touch ID enclave, FOD HBM is **disabled by default** in XNU and only outdoor HBM (`sysctl` / ALS threshold) should be exposed.

---

## 2. Staged XNU Display Bring-Up (Phase 1 vs. Phase 2)

HakiOS enforces strict incremental display bring-up via [`iokit/Kernel/MiniIOMobileFramebuffer.cpp`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) and [`bsd/dev/board/backlight.c`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) `[VERIFIED: CODE/DTB]`.

### 2.1 Phase 1: Static UEFI GOP Framebuffer Handoff (`MiniIOMobileFramebuffer.cpp`)

In Phase 1, XNU touches **zero MDSS/DSI registers** and relies entirely on the display state left active by `cuscoi`'s ABL + Mu-Silicium UEFI (`SILICIUM_UEFI.fd`, see [Chapter 2](../02-hakios-kernel-and-uefi/)) `[VERIFIED: CODE/DTB]` ([HakiOS Porting Guide](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md)):

1. **GOP Framebuffer Discovery**:
   - `xnuloader` queries UEFI GOP at boot, prints `display 1080 x 2400 at <PHYS_ADDR>`, and passes the base address and stride into XNU's boot-args/device-tree `[VERIFIED: CODE/DTB]` ([`Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md)).
   - Record the discovered physical address in `arch/arm64/boot/dts/cuscoi/board.dts` under `loader { fb-base = <0x...>; };` `[UNVERIFIED: NEEDS LOCAL DTB]`.
2. **`MiniIOMobileFramebuffer` Software Composition & Scanout**:
   - `MiniIOMobileFramebuffer.cpp` publishes the `disp0` child node expected by Darwin's `backboardd` / `WindowServer`, backs surfaces via `MiniIOSurface.cpp`, and registers `kFBNotifyVSync` async ports `[VERIFIED: CODE/DTB]` ([GPU & Display Driver Review](https://hackios-web.vercel.app/en/docs/driver-review)).
   - On every swap, `MiniIOMobileFramebuffer` executes multi-threaded CPU bilinear scaling (`fb_threads=N`, default `3` on non-`redwood` boards; `6` on 8-core Metal runs) with optional dirty-row hashing (`fb_diff`) into the UEFI linear framebuffer `[VERIFIED: CODE/DTB]` ([Metal on the Adreno](https://hackios-web.vercel.app/en/docs/reference/metal)).
   - Phase 1 backlight control uses `backlight { type = "soft"; }` (alpha/gamma dimming in software inside `MiniIOMobileFramebuffer`), avoiding MDSS clock/register hangs during early kernel bring-up `[VERIFIED: CODE/DTB]` ([`Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md)).
3. **Phase 1 Architectural Bottlenecks**:
   - Under `fb_queue=1`, `SwapEnd` blocks on the previous frame's CPU copy, coupling GPU render completion and CPU scaling (`3.0–7.3 ms` per frame measured on `annibale`) `[VERIFIED: CODE/DTB]` ([`2026-11-08-architecture-review.md` §4](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md)).
   - `fb_beat` defaults to a software timer decoupled from the physical TE/VSync edge, causing visible tearing (`2–16 frames/5s` missing scan even with `fb_beam=1` software beam-chasing) `[VERIFIED: CODE/DTB]` ([Metal on the Adreno](https://hackios-web.vercel.app/en/docs/reference/metal)).
   - Panel stays powered on continuously at the UEFI-initialized refresh rate (typically `60 Hz` or `120 Hz`); locking the screen blanks pixels in software without dropping panel power `[VERIFIED: CODE/DTB]` ([`2026-11-08-architecture-review.md` §5.1](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md)).

### 2.2 Phase 2: Native MDSS/DSI Driver in XNU & Dynamic `60 Hz ↔ 90 Hz` Switching

Phase 2 replaces timer-paced static GOP scanout with hardware MDSS/DSI control in three incremental milestones:

1. **Step 2A — Hardware Scanline Tracking (`display-scan` & `fb_intf`)**:
   - Populate `cuscoi`'s `soc.dtsi` `clocks { }` block (`gcc-disp-ahb-cbcr`, `dispcc-mdss-gdscr`, `dispcc-mdss-ahb-cbcr`) and `display { }` `intf1` physical register base (`fb_intf=PHYSICAL`) from `fdt.dtb` and `dispcc-parrot.c` `[VERIFIED: CODE/DTB]` ([`Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md)) / `[UNVERIFIED: NEEDS LOCAL DTB]`.
   - Enable `fb_scan=1` and `fb_beam=1` (`fb_measure=1` for verification): `MiniIOMobileFramebuffer` validates that the MDSS `INTF` line counter advances monotonically (`panel scan:` lines in kernel log) and aligns `kFBNotifyVSync` and beam-racing writes behind the active raster line `[VERIFIED: CODE/DTB]` ([`Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md)).
2. **Step 2B — Native MIPI DCS Brightness (`bsd/dev/board/backlight.c`)**:
   - Switch `board.dts` from `type = "soft"` to `type = "dcs"`, configuring the DSI controller address, lane/mode flags, and DCS `0x51` payload width/endianness from `cuscoi`'s panel DTSI `[UNVERIFIED: NEEDS LOCAL DTB]`.
   - Validate in read-only mode first (`backlight=1`), then enable writes (`backlight=2`), confirming `backlight: dcs: DSI controller at …: version 2.x … (on, …)` in the loader log `[VERIFIED: CODE/DTB]` ([`Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md)). If `NOT SENT` appears, verify `dsi_cmd_mode` vs `dsi_video_mode` command-packing and `dispcc` AHB clock enable bits.
3. **Step 2C — Panel Sleep/Wake, HBM Trigger & Dynamic `60 Hz ↔ 90 Hz` Switching**:
   - **Why `60 Hz ↔ 90 Hz` (Not 120/144 Hz) on Adreno 710**:
     - Frame time budgets: `144 Hz` = `6.94 ms`, `120 Hz` = `8.33 ms`, **`90 Hz` = `11.11 ms`**, **`60 Hz` = `16.67 ms`**.
     - Upstream HakiOS benchmarks on `redwood` (Adreno 642L @ 550 MHz with direct `hakios-metal`) achieved 90–104 fps on `1125 × 2436` swipes (`8–14 ms` GPU wait during finger drag) and failed to sustain a steady 120 Hz (`8.33 ms`) `[VERIFIED: CODE/DTB]` ([Metal on the Adreno](https://hackios-web.vercel.app/en/docs/reference/metal)). On `garnet` (`SM7435-AB`, Adreno 710 345–940 MHz, Mesa 25.0.7 OpenGL ES with Metal still experimental), SpringBoard exhibits frame jitters under profiling `[VERIFIED: CODE/DTB]` ([`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435)).
     - Capping peak refresh at **90 Hz (`11.11 ms`)** expands the combined Adreno 710 GPU + `MiniIOMobileFramebuffer` scaling budget by **+2.78 ms (+33.4% over 120 Hz)**—absorbing `~6–8 ms` CoreAnimation Liquid Glass render passes plus `~2–3 ms` CPU scanout copy while keeping gesture animations fluid and significantly reducing OLED DDIC + GPU thermal load.
   - **Dynamic Switching Architecture**:
     - **Userland / CoreAnimation Heartbeat**: Set `fb_hz=90`, `fb_ca_hz=90`, and export `CA_HEARTBEAT_RATE` matching the active rate so iOS apps do not remain clamped at 60 Hz `[VERIFIED: CODE/DTB]` ([`hakios-xnu-kernel` Issue #40](https://github.com/oosexgang/hakios-xnu-kernel/issues/40)).
     - **Kernel DSI Rate Switch**: Implement a board display helper (modeled on `hakios_apollo_display.c` in `hakios-apollo`, `[VERIFIED: CODE/DTB]`) that hooks `MiniIOMobileFramebuffer` power/idle state and `hakios.input.c` touch-active timestamps:
       - **Idle / Reading / Video (`> 1.5 s` after last touch UP & no active scroll)**: Wait for VBlank/TE, write `cuscoi`'s `60 Hz` `qcom,mdss-dsi-timing-switch-command` packet(s) via DSI command FIFO (`DSI_CMD_MODE_MDP_CTRL` / `DMA_CMD_OFFSET`), update `INTF` timing / TE cadence if required, and switch `kFBNotifyVSync` interval to `16.667 ms`.
       - **Touch Down / Active Scroll (`touchscreen` activity)**: Pre-arm `90 Hz` DCS timing switch on next TE boundary (`11.111 ms` period) so touch-to-photon latency drops immediately.
     - **Sleep / Wake (`syssleep=1`)**: Wire `MiniIOMobileFramebuffer` power-state callbacks (`RequestPowerChange`) to send DCS `0x28` + `0x10`, gate `backlight.c` to `0`, and stop `MiniIOMobileFramebuffer` scaling threads before `psci_smp.c` enters WFI; reverse with `0x11` + `0x29` + `120 ms` panel-specific settle delay on PMIC power-key wake `[VERIFIED: CODE/DTB]` (pattern in [`Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) & [`2026-11-08-architecture-review.md` §5.2](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md)) / `[UNVERIFIED: NEEDS LOCAL DTB]` (exact `cuscoi` sleep-out delay).
     - **Outdoor HBM**: Expose a gated `sysctl kern.hakios.hbm` toggle invoking `cuscoi`'s `qcom,mdss-dsi-hbm-on-command` / `off-command` `[UNVERIFIED: NEEDS LOCAL DTB]` only when `backlight` reaches 100% (`> 2047` / `> 4095` depending on panel bit-depth).

---

## 3. iOS 27 Logical Resolution, Canvas Scaling & Curved-Edge Blueprint

### 3.1 Why Native `@3x` (`360 × 800 pt`) & Default `1125 × 2436` Fail on `cuscoi`

- **Oversized Native `@3x` (`360 × 800 pt`)**: Dividing `1080 × 2400` directly by `3` yields `360 × 800 pt`. At 360 pt width on a 6.7" physical canvas, iOS 27 UIKit typography, navigation bars, and SpringBoard icons render ~11.7% wider per point than on a 6.3"/6.7" iPhone, while breaking Apple's fixed status-bar visual provider tables.
- **No Native iPhone Screen Class for `1080 × 2400`**: Reverse-engineering of `UIKitCore`, `SpringBoardHome` (`SBHScreenTypeForCurrentDevice()`), and `MobileGestalt` in `hackios-redmi-k90-annibale` proved that iOS selects status-bar visual providers (`_UIStatusBarVisualProvider_Split*` vs. `DynamicSplit`) and `UIScreen._exclusionArea` strictly from hard-coded `fbwidth` / `fbheight` / `fbpitch` (`ArtworkDeviceSubType`) lookup tables `[VERIFIED: CODE/DTB]` ([`2026-11-02-status-bar-layout.md` §2–§3](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-02-status-bar-layout.md)). Supplying an unrecognized `1080 × 2400` geometry causes `MobileGestalt` to return `none` or fall back to `LegacyPhone` / default notch `Split1125`.
- **Kernel Default (`1125 × 2436`, `375 × 812 pt`)**: `MiniIOMobileFramebuffer.cpp`'s defaults (`kFBDefaultWidth = 1125`, `kFBDefaultHeight = 2436`, screen class 15) force an iPhone X **top-attached notch** (`x=83, y=0, 209 × 30 pt`, `Split1125`) `[VERIFIED: CODE/DTB]` ([`2026-11-02-status-bar-layout.md` §1 & §7.1](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-02-status-bar-layout.md)), which leaves `cuscoi`'s centered punch-hole exposed inside the status-bar cutout gap and uses legacy notch layout rather than Dynamic Island.

### 3.2 Logical Canvas Comparison (`fbwidth` / `fbheight` / `fbpitch` / `fbscale`)

| Candidate Profile | Canvas Px (`fbwidth × fbheight`) | Logical Points (`@3x`) | Aspect Ratio (vs. `0.4500` `cuscoi`) | Scale onto `1080 × 2400` | UIKit Cutout / Status Bar Class | Trade-Off & Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Native `@3x` (Avoid)** | `1080 × 2400` | `360 × 800 pt` | `0.4500` (exact) | `1.000×` (no scale) | Unmatched (`LegacyPhone` / broken) | Oversized UI; no `SBHScreenType` Dynamic Island match `[VERIFIED: CODE/DTB]`. |
| **iPhone 16 Pro / 17 Exact Class (`screen class 25/26`)** | `1206 × 2622` (`fbpitch=460`) | `402 × 874 pt` | `0.4600` (+2.2% width) | `X: 0.8955×`, `Y: 0.9153×` (full) or `0.8955×` + 27 px top/bottom letterbox | `DynamicSplit` (`x=138.3, y=14, 125 × 36.7 pt`) | **Primary Reliable Baseline**: 100% `MobileGestalt` `ArtworkDeviceSubType=2622` parity `[VERIFIED: CODE/DTB]`; crispest UI density. |
| **`20:9` Aspect-Matched `393 pt` (`screen class 21/22` width)** | `1179 × 2622` | `393 × 874 pt` | `0.4497` (−0.07% delta) | `X: 0.9160×`, `Y: 0.9153×` (isotropic) | `DynamicSplitMedium` (`<= 393 pt` threshold at `0x18ae5ff18`) | **Best Geometric Fit**: Zero circle-to-oval distortion; `~4.6%` fewer GPU pixels than `1206 × 2622`; verify `MobileGestalt` accepts `fbheight=2622` with `fbwidth=1179` (`ArtworkDeviceSubType` mismatch risk noted in `annibale` §6.1 `[VERIFIED: CODE/DTB]`). |
| **`20:9` Aspect-Matched `402 pt`** | `1206 × 2682` | `402 × 894 pt` | `0.4497` (−0.07% delta) | `X: 0.8955×`, `Y: 0.8949×` (isotropic) | `DynamicSplit` (if height accepted) | Isotropic `402 pt` layout; requires `MobileGestalt` / `SBHScreenType` override because `2682` is non-Apple `[VERIFIED: CODE/DTB]` (same mismatch rule as §6.1). |
| **Performance `@2x` Fallback** | `786 × 1748` or `804 × 1748` (`fbscale=2`) | `393 × 874` or `402 × 874 pt` | `0.4497` / `0.4600` | `~1.37×` upscale | Matches `fbsubtype` class | Cuts GPU shader pixel load by ~55% for bring-up/thermal testing at the cost of softer text `[VERIFIED: CODE/DTB]` ([Metal on the Adreno](https://hackios-web.vercel.app/en/docs/reference/metal)). |

**Configuration Overrides**:
- **Primary Boot-Args (`cuscoi.config` / `metal.args`)**: Start with `fbwidth=1206 fbheight=2622 fbpitch=460` (`402 × 874 pt`, `screen class 25/26`) to guarantee `MobileGestalt` and iOS 27 `SystemAperture` initialization without fallback `[VERIFIED: CODE/DTB]` ([`2026-11-02-status-bar-layout.md` §6](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-02-status-bar-layout.md)). Once `MobileGestalt` property injection is verified on the `24B119` userland, test `fbwidth=1179 fbheight=2622 fbscale=3 fbsubtype=2556` (`393 × 874 pt`) to eliminate the 2.2% aspect squeeze without letterboxing.
- **Note on `MiniIOMobileFramebuffer` Stride & Bounds**: Ensure any custom `fbwidth` / `fbheight` satisfies `MiniIOMobileFramebuffer::surfaceHolds()` 64-bit bounds checks (`offset + (rows - 1) * stride + columns * 4 <= allocSize`) `[VERIFIED: CODE/DTB]` ([GPU & Display Driver Review, G2 FIXED](https://hackios-web.vercel.app/en/docs/driver-review)).

### 3.3 Dynamic Island Safe-Area Alignment over `cuscoi`'s Centered Punch-Hole

- **Punch-Hole Geometry**: `cuscoi` places a single centered circular camera cutout along the top bezel `[COMMUNITY: REDDIT/XDA]` ([PhoneDB](https://phonedb.net)); exact pixel diameter and top-bezel offset in `1080 × 2400` space are `[UNVERIFIED: NEEDS LOCAL DTB]` (measure via Android `WindowInsets` / `DisplayCutout` or caliper on `cuscoi`).
- **Dynamic Island Alignment**:
  - In `402 × 874 pt` (`screen class 25/26`), UIKit places the Dynamic Island exclusion rectangle at `x = 138.3 pt`, `y = 14 pt`, `width = 125 pt`, `height = 36.7 pt` (bottom edge `50.7 pt`), with top safe area `62 pt` and bottom safe area `34 pt` `[VERIFIED: CODE/DTB]` ([`2026-11-02-status-bar-layout.md` §4 & §6](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-02-status-bar-layout.md)).
  - Scaled to `1080 × 2400` (`0.8955×` X, `0.9153×` Y), the Dynamic Island black pill spans physical `x ≈ 371..708 px` (`~337 px` wide) and `y ≈ 38..139 px` (`~101 px` tall). Any standard centered Motorola ~45–60 px punch-hole sits **fully occluded** inside the Dynamic Island pill, preventing camera occlusion of status icons or interactive controls.
  - **Status Bar Edge Spacing**: By default, `DynamicSplit` constrains left/right icon groups with `edgeInsets = (0, 17, 0, 18)` and `cutoutEdgeInset = 8 pt`, pushing time (`x = 73.7 pt`) and battery (`x = 327.7 pt`) noticeably inward `[VERIFIED: CODE/DTB]` ([`2026-11-02-status-bar-layout.md` §4](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-02-status-bar-layout.md)). On `cuscoi`'s curved top corners, apply the `statusbar26.m` AutoLayout constraint adjustment (`cutoutLayoutGuide` spacing `∓8 pt → ∓24..32 pt`), shifting time outward toward `~61.7 pt` and battery/Wi-Fi toward `~339.7 pt` while keeping text safely clear of the curved glass edges `[VERIFIED: CODE/DTB]` ([`2026-11-02-status-bar-layout.md` §6](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-02-status-bar-layout.md)).

### 3.4 Curved-Edge Gesture & Touch-Rejection Considerations

- **Physical Curvature Effects**: `cuscoi`'s "Endless Edge" 3D curved glass wraps the outer ~12–20 physical pixels along the left and right margins `[COMMUNITY: REDDIT/XDA]` ([Motorola Edge 50 Fusion specs](https://www.notebookcheck.pl)). Motorola Edge owners frequently report either palm-rejection eating intentional edge taps (e.g., `P` / `Backspace` on keyboard) or unintended palm contact canceling swipe gestures when used without a case `[COMMUNITY: REDDIT/XDA]` ([Reddit `r/motorola`, 2026-01-28](https://www.reddit.com/r/motorola/)).
- **iOS 27 Gesture Interaction**:
  - iOS relies heavily on `UIScreenEdgePanGestureRecognizer` along the leftmost `~16–20 pt` (`~44–54 px` at `0.90×` scale) for navigation back-swipes, plus bottom `34 pt` home-indicator swipes.
  - **Display Inset Option**: If text or narrow hit-targets on the outer `~10–14 px` drop-off cause visual distortion, `MiniIOMobileFramebuffer.cpp` can apply a symmetric horizontal viewport inset (e.g., `1056 × 2400` active inside `1080 × 2400` with 12 px black side borders); however, full-width `1080 × 2400` should be tested first to preserve edge-to-edge visuals.
  - **Touch-Side Coordination**: Keep edge-palm suppression in the kernel touch driver (see [Touchscreen Bring-Up & HID](./02-touchscreen-bringup-and-hid.md)) tuned strictly to the outer `~10–14 px` curved roll-off or major-axis palm area threshold (`W > palm_thresh`), ensuring intentional inward back-swipes crossing `x = 15..55 px` always reach `backboardd`.

---

## Sources

- [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) — Common XNU Darwin 26/27 kernel port, `MiniIOMobileFramebuffer.cpp`, `MiniIOSurface.cpp`, `backlight.c` (`[VERIFIED: CODE/DTB]`)
- [hakios-xnu-kernel/Documentation/porting.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md) — Staged UEFI GOP handoff, `display-scan`, `backlight=1/2`, `fb_intf` (`[VERIFIED: CODE/DTB]`)
- [hakios-xnu-kernel/Documentation/drivers.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) — Driver portability matrix and `MiniIOMobileFramebuffer` / `backlight.c` contracts (`[VERIFIED: CODE/DTB]`)
- [hakios-xnu-kernel Issue #40](https://github.com/oosexgang/hakios-xnu-kernel/issues/40) — `CA_HEARTBEAT_RATE` requirement for >60 Hz apps (`[VERIFIED: CODE/DTB]`)
- [HakiOS: Metal on the Adreno](https://hackios-web.vercel.app/en/docs/reference/metal) & [Boot-arguments](https://hackios-web.vercel.app/en/docs/boot-args) — `fbwidth`, `fbheight`, `fbscale`, `fbsubtype`, `fb_hz`, `fb_beam`, `fb_threads`, and Adreno 642L frame pacing benchmarks (`[VERIFIED: CODE/DTB]`)
- [HakiOS: GPU and Display Driver Review](https://hackios-web.vercel.app/en/docs/driver-review) — `MiniIOMobileFramebuffer::surfaceHolds()` and `vsync()` audit (`[VERIFIED: CODE/DTB]`)
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`parrot`) Adreno 710 / `garnet` panel differentiation (`[VERIFIED: CODE/DTB]`)
- [iola1999/hackios-redmi-k90-annibale: `2026-11-02-status-bar-layout.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-02-status-bar-layout.md) — `MobileGestalt`, `SBHScreenTypeForCurrentDevice()`, `DynamicSplit`, and `fbwidth=1206 fbheight=2622 fbpitch=460` (`[VERIFIED: CODE/DTB]`)
- [iola1999/hackios-redmi-k90-annibale: `2026-11-08-architecture-review.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md) — `MiniIOMobileFramebuffer` CPU copy/queue overhead and DPU/VSync path (`[VERIFIED: CODE/DTB]`)
- [MotorolaMobilityLLC/kernel-msm Issue #897](https://github.com/MotorolaMobilityLLC/kernel-msm/issues/897) & [MotorolaMobilityLLC/motorola-kernel-modules](https://github.com/MotorolaMobilityLLC/motorola-kernel-modules) — `cuscoi` `RETEU` `W1UUIS36H.110-51-1-4` and `cusco: WL2866d bringup` (`[VERIFIED: CODE/DTB]`)
- [LineageOS/android_device_motorola_sm7435-common](https://github.com/LineageOS/android_device_motorola_sm7435-common), [LineageOS/android_kernel_motorola_sm7435-devicetrees](https://github.com/LineageOS/android_kernel_motorola_sm7435-devicetrees), and [LineageOS Gerrit #474261 (`udfps: Switch to IOCTL for HBM`)](https://review.lineageos.org/c/LineageOS/android_hardware_motorola/+/474261) — Motorola SM7435 HBM IOCTL and 200 ms FOD wake delay (`[VERIFIED: CODE/DTB]`)
- [OLED-Info: Motorola Edge 50 Series](https://www.oled-info.com) (2024-04-06) — LGD 6.7" `1080 × 2400` 144 Hz AMOLED attribution (`[COMMUNITY: REDDIT/XDA]`)
- [Reddit `r/motorola`](https://www.reddit.com/r/motorola/) (2026-01-28) — Curved-edge touch rejection and palm-interference user reports (`[COMMUNITY: REDDIT/XDA]`)