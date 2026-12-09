# Touchscreen Bring-Up, Protocol Decoding & HakiOS HID Wiring (`cuscoi`)

This document defines the touchscreen controller identification, bus/GPIO/power topology, firmware initialization, packet decoding, and `IOHIDEventService` / `backboardd` coordinate scaling required to bring up multi-touch input on the **Motorola Edge 50 Fusion (EU/Poland `XT2429-2`, codename `cuscoi`)** under [HakiOS / Darwin XNU](https://github.com/oosexgang/hakios-xnu-kernel). Display canvas geometry and `fbwidth` / `fbheight` scaling parameters are specified in [Display Pipeline & Scaling](./01-display-pipeline-and-scaling.md).

---

## 1. Touchscreen IC Architecture: `cuscoi` vs. `garnet` (`FT3683G`)

Although `cuscoi` and the POCO X6 5G (`garnet`, [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435)) share the `SM7435-AB` (`parrot`) SoC, **their touchscreen hardware cannot be assumed identical**:

| Parameter | POCO X6 5G (`garnet`, `hakios-sm7435`) | Motorola Edge 50 Fusion (`cuscoi`, `XT2429-2`) | Verification Status |
| :--- | :--- | :--- | :--- |
| **Touch Controller IC** | **FocalTech `FT3683G`** (TianMa panel) | **Goodix Berlin series** (`goodix_berlin_mmi` / `goodix_brl_mmi.ko`: `GT9916` / `GT9615` / `GT9897`) vs. second-source FocalTech/Novatek/STMicro | `garnet`: `[VERIFIED: CODE/DTB]` ([`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435)); `cuscoi`: `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **Evidence in Motorola Trees** | Single-vendor `garnet.config` modular FocalTech driver | `MotorolaMobilityLLC/motorola-kernel-modules` (`MMI-V1UG35H.75-14`) carries `goodix_berlin_mmi` (including `GT9615` `touch_mmi` class & `cusco: WL2866d bringup`), `focaltech_touch_v3`, `nova_0flash_mmi`, `stmicro_mmi`; `cuscoi` Android 15 FRP/boot logs reference `goodix` | `[VERIFIED: CODE/DTB]` ([Gerrit #430206](https://review.lineageos.org/q/430206)); `[COMMUNITY: REDDIT/XDA]` ([Martview-Forum, 2026-03-27](https://www.martview-forum.com)) |
| **Host Bus & Address** | **QUP1 SE3 SPI** (`0x00a8c000`) | Expected **QUPv3 SPI** (`goodix_berlin_spi`, 32-bit reg + `0xF0`/`0xF1` framing) or **I2C** (`0x5D`/`0x14`) depending on board revision | `garnet`: `[VERIFIED: CODE/DTB]`; `cuscoi`: `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **Firmware Storage Model** | **Flashless / PRAM upload** on every boot (TianMa PRAM binary) | **Goodix Berlin (`GT9916`/`GT9615`)**: internal flash (boots autonomously; optional SPI firmware update) **OR** **FocalTech/Novatek**: flashless PRAM upload | `garnet`: `[VERIFIED: CODE/DTB]`; `cuscoi`: `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **Wire Protocol** | FocalTech Protocol Version 2 (**PV2**) | Goodix Berlin **4-byte register + checksummed touch frame** (`0x10014` FW info, `0x10070` IC info) or PV2 if FocalTech | `garnet`: `[VERIFIED: CODE/DTB]`; `cuscoi`: `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **HakiOS Kernel Driver** | Modular FocalTech (`PV2` + PRAM) in `hakios-sm7435` | Upstream `bsd/dev/board/goodix.c` (`CONFIG_HAKIOS_GOODIX`, `touch-goodix`) supports **Goodix GT9916 or FocalTech FT3680 on SPI**; `GT9615` register offsets or I2C wiring require board-specific extension in `devices/cuscoi/drivers/input/` | `[VERIFIED: CODE/DTB]` ([`Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md)) |

> **Critical Porting Rule**: Before writing or enabling any touch driver in `configs/cuscoi.config`, inspect `fdt.dtb` from the target `XT2429-2` unit (`[UNVERIFIED: NEEDS LOCAL DTB]`) to confirm the exact `compatible` string (`goodix,gt9916`, `goodix,gt9615`, `focaltech,fts`, etc.) and whether it sits under a `&qupv3_se*_spi` or `&qupv3_se*_i2c` bus node. Notice from Motorola `hiphi` LineageOS bring-up that `goodix_berlin_mmi` can silently mis-select SPI vs. I2C if Kbuild/bus definitions mismatch the DTB (`[COMMUNITY: REDDIT/XDA]`, [XDA Forums, 2026-10-02](https://xdaforums.com/t/rom-unofficial-lineageos-23-android-16-for-the-motorola-edge-30-pro-motorola-edge-2022-motorola-edge-x30-hiphi-hiphic-hiphid.4784104/)).

---

## 2. QUPv3 Bus Base, TLMM GPIOs & SPMI/RPMh Power Rails

### 2.1 Verified `SM7435-AB` (`parrot`) SoC Bases

From `hakios-sm7435` (`soc.args`) and `parrot` device-tree layouts, the parent controller physical addresses on `SM7435-AB` are fixed across all `parrot` devices `[VERIFIED: CODE/DTB]` ([`hakios-sm7435/soc.args`](https://github.com/JosephMontfort/hakios-sm7435/blob/main/soc.args)):

- **TLMM GPIO Base (`soc_tlmm`)**: `0x0f100000` `[VERIFIED: CODE/DTB]`
- **SPMI PMIC Arbiter v7 (`soc_spmi`)**: `0x0c400000` (PM6450 / PM7250B) `[VERIFIED: CODE/DTB]`
- **RPMh RSC DRV2 (`soc_rsc`)**: `0x17a20000` `[VERIFIED: CODE/DTB]`
- **RPMh `cmd_db` / `qcom,smem` / `msm-imem`**: `0x80860000` / `0x80900000` / `0x14600000` `[VERIFIED: CODE/DTB]`

### 2.2 Board-Specific `cuscoi` Touch Bindings (Required from `fdt.dtb`)

On `garnet`, FocalTech `FT3683G` attaches to **QUP1 SE3 SPI (`0x00a8c000`)**, with `touch_vddio` (`1.8 V`) driven by **PMIC GPIO3** and `AVDD` (`3.224 V`) via RPMh `ldoe9` `[VERIFIED: CODE/DTB]` ([`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435)). For `cuscoi`, all board-level pin/bus/regulator parameters below must be verified from the device's `fdt.dtb` (`[UNVERIFIED: NEEDS LOCAL DTB]`):

| Property in `board.dts` `touch { }` | Expected `cuscoi` DT Node / Source | Verification Status |
| :--- | :--- | :--- |
| **QUP Serial Engine Base & Clock** | `&qupv3_se*_spi` or `&qupv3_se*_i2c` (`reg = <0x00a8...>` / `0x0088...`, `gcc` SE clock, `spi-max-frequency`) | `[UNVERIFIED: NEEDS LOCAL DTB]` (`fdt.dtb`) |
| **Touch Reset GPIO (`reset-gpios`)** | TLMM pin under `&tlmm` (active-low reset pulse) | `[UNVERIFIED: NEEDS LOCAL DTB]` (`fdt.dtb`) |
| **Touch Interrupt GPIO (`irq-gpio`)** | TLMM pin + GICv3 SPI IRQ (`interrupt-parent = <&tlmm>`, falling-edge or low-level) | `[UNVERIFIED: NEEDS LOCAL DTB]` (`fdt.dtb`) |
| **`VDDIO` (`1.8 V`) Supply** | PM6450/PM7250B LDO or GPIO-controlled regulator (`vddio-supply`) | `[UNVERIFIED: NEEDS LOCAL DTB]` (`fdt.dtb`) |
| **`AVDD` (`~3.0–3.3 V`) Supply** | RPMh LDO (via `cmd-db` vote) **or** `WL2866D` I2C LDO channel (`avdd-supply`, cf. `cusco: WL2866d bringup` `[VERIFIED: CODE/DTB]`) | `[UNVERIFIED: NEEDS LOCAL DTB]` (`fdt.dtb`) |
| **SPI Pinmux (`pinctrl-0/1`)** | QUP SE MISO / MOSI / SCLK / CS0 TLMM functions (active vs. sleep pull states) | `[UNVERIFIED: NEEDS LOCAL DTB]` (`fdt.dtb`) |

> **UEFI Power-On State Pitfall**: Because `cuscoi`'s ABL/UEFI may leave touch rails powered down or hold `RESET` asserted when no UEFI touch driver loads, XNU's touch probe must explicitly vote `VDDIO` (1.8 V) on first, wait `≥ 1 ms`, enable `AVDD` (3.0–3.3 V), wait `≥ 10 ms`, and execute the reset sequence (`RESET` low `≥ 10 ms` → `RESET` high → wait `≥ 50–100 ms` for Goodix/FocalTech boot) before issuing the first SPI/I2C read `[VERIFIED: CODE/DTB]` (standard Goodix Berlin power-on sequence in Linux `goodix_berlin_core.c`).

---

## 3. Firmware / PRAM Upload Sequence & Multi-Touch Packet Decoding

Depending on the IC confirmed in `cuscoi`'s `fdt.dtb`, XNU implements one of two concrete protocol stacks:

### 3.1 Path A: Goodix Berlin Family (`GT9916` / `GT9615` via `hakios.goodix.c`)

`bsd/dev/board/goodix.c` (`CONFIG_HAKIOS_GOODIX`, feature `touch-goodix`) is HakiOS's native Goodix `GT9916` SPI driver `[VERIFIED: CODE/DTB]` ([`Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md)).

1. **QUP GENI SPI Wire Framing** (`[VERIFIED: CODE/DTB]` in Linux [`goodix_berlin_spi.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/input/touchscreen/goodix_berlin_spi.c)):
   - **Write transaction**: `[0xF0, addr[31:24], addr[23:16], addr[15:8], addr[7:0], data[0..N-1]]` (`GOODIX_BERLIN_SPI_WRITE_FLAG = 0xF0`, 4-byte address).
   - **Read transaction**: `[0xF1, addr[31:24], addr[23:16], addr[15:8], addr[7:0], dummy[0..D-1]]`, followed by `val_size` read bytes (`GOODIX_BERLIN_SPI_READ_FLAG = 0xF1`; **3 dummy bytes** for Berlin-D/`GT9916`, **4 dummy bytes** for Berlin-A/`GT9897` — verify dummy count for `GT9615` in `MotorolaMobilityLLC/motorola-kernel-modules` `[UNVERIFIED: NEEDS LOCAL DTB]`).
   - Run initial probe with `touchscreen=-1` (read-only mode) and conservative `touch_spi_hz` (e.g., `1–5 MHz`, matching upstream Goodix `spi-max-frequency = <5000000>` `[VERIFIED: CODE/DTB]`).
2. **Firmware Initialization & Identity Verification** (`[VERIFIED: CODE/DTB]` in [`goodix_berlin_core.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/input/touchscreen/goodix_berlin_core.c)):
   - Read `0x10014` (`GOODIX_BERLIN_FW_VERSION_INFO_ADDR`): parses `rom_pid[6]`, `rom_vid[3]`, `patch_pid[8]`, `patch_vid[4]`, `sensor_id`, and `le16 checksum`.
   - Read `0x10070` (`GOODIX_BERLIN_IC_INFO_ADDR`, up to 1024 bytes): extracts `ic_die_id`, `ic_version_id`, `config_id`, `touch_data_addr`, `cmd_addr`, `max_x`, `max_y`, and `checksum`.
   - **Flash vs. Flashless**: On flash-backed Goodix Berlin ICs (`GT9916`), valid firmware and config already reside in on-chip flash and execute immediately after `RESET` de-assertion without host upload. If `cuscoi` carries a flashless SKU or blank flash, or requires `goodix_firmware_*.bin` / `goodix_cfg_group_*.bin` extracted from `/vendor/firmware/` (`[UNVERIFIED: NEEDS LOCAL DTB]`), upload via Goodix's SRAM bootloader protocol (`0x10000` boot option register) before entering normal touch scan mode.
   - Ensure default touch state is set to **finger mode** (avoiding glove/stylus mis-classification, per Motorola commit `input: goodix_berlin: set default touch state to finger mode` `[VERIFIED: CODE/DTB]`).
3. **Multi-Touch Coordinate & Pressure Packet Decoding**:
   - On IRQ or poll tick (`touch_poll_us`, default `8000 µs` = 125 Hz; recommended `4000 µs` = 250 Hz matching `tools/metal-run.sh` `[VERIFIED: CODE/DTB]`):
     - Read header + touch slots from `touch_data_addr` (`8 + 8 * MAX_TOUCH` bytes for Berlin-D, up to 10 simultaneous fingers `[COMMUNITY: REDDIT/XDA]`).
     - Validate header event flag (`0x80` = touch event; ignore/handle `0x40` gesture or ESD status flags) and verify 16-bit/8-bit frame checksum before accepting coordinates.
     - Extract per-slot fields: `track_id` (`0..9`), `x` (16-bit LE), `y` (16-bit LE), `w` / `pressure` (`touch_major` / contact area).
     - Write `0x00` back to `touch_data_addr` (`touch_ack`) to clear the interrupt latch.
   - **Single-Frame Drop Mitigation**: As observed in `hackios-redmi-k90-annibale` (`[VERIFIED: CODE/DTB]`, [`2026-11-08-architecture-review.md` §9](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md)), fixed-timer polling can drop single-frame finger-up/down transitions during fast cross-page icon drags. Implement adaptive polling in `hakios.goodix.c`: poll continuously on every active loop/IRQ while `active_fingers > 0`, dropping back to `16 ms` (`16000 µs`) idle polling when `active_fingers == 0`.

### 3.2 Path B: FocalTech SPI Fallback (`FT3680` / `FT3683G` Pattern, if Present in `cuscoi` DTB)

If `cuscoi`'s `fdt.dtb` reveals a second-source FocalTech controller (`focaltech,fts`):
- **PRAM Upload Sequence**: Because `FT3683G`-class ICs are SRAM/PRAM-based (`[VERIFIED: CODE/DTB]` in [`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435)), the driver pulls the device's FocalTech firmware blob from `fw-touch/` (never committed to Git, per [`COMPLIANCE.md`](https://github.com/oosexgang/hakios-xnu-kernel)), pulses `RESET`, sends ROM boot handshake (`0x55`, `0xAA`), verifies Chip ID, bursts the PRAM image in chunks over QUP SPI, verifies CRC/ECC, and resets into application mode (`0x07`) `[VERIFIED: CODE/DTB]`.
- **PV2 Packet Decoding**: Reads FocalTech Protocol Version 2 (`PV2`) SPI frames (`point_num` + per-slot `event_flag` [`0=DOWN`, `1=UP`, `2=CONTACT`], `touch_id`, 12-bit/16-bit `x`/`y`, `weight`/pressure, and `area`).

---

## 4. Wiring into HakiOS's `IOHIDEventService` / `backboardd` Input Stack

### 4.1 Kernel-to-Userland Event Pipeline

HakiOS decouples hardware touch drivers from Darwin's private HID stack via a single character-device queue (`[VERIFIED: CODE/DTB]` in [`Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) and [`Documentation/drivers-config.md`](https://hackios-web.vercel.app/en/docs/drivers-config)):

~~~text
[Touch IC (Goodix/FocalTech)]
        │  QUPv3 SPI / IRQ + adaptive poll (touch_poll_us)
        ▼
[XNU Board Driver: bsd/dev/board/goodix.c (or devices/cuscoi/drivers/input/...)]
        │  Checksum, palm/edge rejection, touch_flip, physical→canvas scaling
        │  Detects 5-finger hold → triggers loader_return_to_loader()
        ▼
[bsd/dev/board/input.c → /dev/hakios-touch]   (also fed by buttons.c PMIC keys)
        │  Single-reader exclusive queue (root/backboardd)
        ▼
[Userland: hakios-hid (inside backboardd)]
        │  Translates queue records into IOHIDEvent digitizer/button collections
        ▼
[IOHIDEventService / backboardd Hit-Testing → SpringBoard / UIKit UIEvent]
~~~

**Operational Constraints Verified in HakiOS**:
1. **Exclusive Reader Lock on `/dev/hakios-touch`**: Only `backboardd` (`hakios-hid`) may hold `/dev/hakios-touch` open for reading during normal UI execution `[VERIFIED: CODE/DTB]` ([`phone-test.ru.md`](https://github.com/oosexgang/hakios-xnu-kernel)). Running any external diagnostic reader leaves `backboardd` blocked logging `hakios: input: ... waiting for the other reader`.
2. **Node Permissions**: Upstream driver review (`P3`) flagged `/dev/hakios-touch` defaulting to `0666 root:wheel`; restrict to `0660` (or entitlement check) in production builds so unprivileged apps cannot forge `DOWN/MOVE/UP` or hardware button events `[VERIFIED: CODE/DTB]` ([Security-policy driver review](https://hackios-web.vercel.app/en/docs/driver-review)).
3. **5-Finger Exit Guard**: `hakios.input.c` monitors real-driver simultaneous touches (`5 fingers`) to safely abort the XNU session and return to `xnuloader` `[VERIFIED: CODE/DTB]` ([Security-policy driver review](https://hackios-web.vercel.app/en/docs/driver-review)).

### 4.2 Coordinate Rotation, Curved-Edge Filtering & Logical Scaling Math

When `cuscoi` runs iOS 27 at the **`393 × 874 pt`** (`fbwidth=1179, fbheight=2622, fbscale=3`) or **`402 × 874 pt`** (`fbwidth=1206, fbheight=2622, fbpitch=460, fbscale=3`) logical canvas over the physical `1080 × 2400` digitizer, physical touch coordinates `(X_raw, Y_raw)` must be transformed into the logical canvas coordinates expected by `backboardd` (`[0 .. fbwidth - 1] × [0 .. fbheight - 1]` or logical points `× fbscale`):

1. **Axis Orientation & Rotation (`touch_flip`)**:
   - Verify whether `cuscoi`'s panel/digitizer origin `(0, 0)` is top-left in portrait. If X or Y is mirrored (or swapped in landscape-mounted panels), set `touch_flip` bitmask in `configs/cuscoi.config` before coordinate scaling `[VERIFIED: CODE/DTB]` ([Boot-arguments](https://hackios-web.vercel.app/en/docs/boot-args)).
   - Determine physical digitizer coordinate range `(MAX_X_RAW, MAX_Y_RAW)` from Goodix `0x10070` `ic_info` (`1080 × 2400`, or upsampled `4×` = `4320 × 9600` if Goodix firmware reports high-precision coordinates `[UNVERIFIED: NEEDS LOCAL DTB]`).
2. **Curved-Edge Palm/Grip Rejection**:
   - Drop or suppress reports whose touch-major/pressure `W` exceeds palm threshold (`W > PALM_W_THRESH`) or whose initial `DOWN` contact lands strictly inside the outer `~10–14 px` curved glass wrap (`X_raw < 12` or `X_raw > MAX_X_RAW - 12`), while **preserving** `MOVE` trajectories and initial `DOWN` events in `14..55 px` so iOS `UIScreenEdgePanGestureRecognizer` back-swipes remain 100% reliable.
3. **Exact Physical-to-Logical Coordinate Mapping**:
   - **Case 1 — Isotropic `393 × 874 pt` (`1179 × 2622` full-screen stretch, recommended when `MobileGestalt` permits)**:
     ~~~c
     // Integer fixed-point scaling (zero FPU use in kernel IRQ/thread context)
     uint32_t x_canvas = (uint32_t)(((uint64_t)x_raw * fb_width)  / max_x_raw); // * 1179 / 1080
     uint32_t y_canvas = (uint32_t)(((uint64_t)y_raw * fb_height) / max_y_raw); // * 2622 / 2400
     ~~~
     Because `1179 / 1080 = 1.0917` and `2622 / 2400 = 1.0925` (aspect delta `< 0.08%`), touch points align sub-pixel-accurately with every UIKit button without letterboxing.
   - **Case 2 — Exact Apple `402 × 874 pt` (`1206 × 2622`, `screen class 25/26`)**:
     - If **full-screen stretched**: `x_canvas = (x_raw * 1206) / max_x_raw`, `y_canvas = (y_raw * 2622) / max_y_raw`.
     - If **letterboxed 1:1 aspect ratio** (`27 px` top & bottom black bars on `1080 × 2400` → active `1080 × 2346` display area): subtract `y_offset = 27` (scaled to `max_y_raw` units), clamp `[0 .. active_h]`, and scale `y_canvas = (y_clamped * 2622) / active_h` so touch coordinates never drift vertically across the lower keyboard or home indicator.
4. **Latency Verification (`touch_lat=1`)**:
   - Boot with `touch_lat=1` to enable end-to-end timestamp tracing across `hakios.goodix.c` → `hakios.input.c` → `MiniIOMobileFramebuffer.cpp` → `HakiosMetalCA.m` (`tl:` lines) `[VERIFIED: CODE/DTB]` ([Boot-arguments](https://hackios-web.vercel.app/en/docs/boot-args)), verifying sub-`10 ms` touch-to-composition latency at 90 Hz.

---

## Sources

- [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) — Common XNU kernel, `drivers/input/hakios.input.c`, `drivers/input/hakios.goodix.c`, `drivers/input/hakios.fts.c` (`[VERIFIED: CODE/DTB]`)
- [hakios-xnu-kernel/Documentation/drivers.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) — `goodix.c` (`GT9916` / `FT3680`), `fts.c` (`FT3658U`), `input.c` (`/dev/hakios-touch`), `hakios-hid` (`[VERIFIED: CODE/DTB]`)
- [HakiOS: Drivers in the Configuration](https://hackios-web.vercel.app/en/docs/drivers-config) & [Boot-arguments](https://hackios-web.vercel.app/en/docs/boot-args) — `CONFIG_HAKIOS_GOODIX`, `touchscreen`, `touch_flip`, `touch_poll_us`, `touch_rate`, `touch_spi_hz`, `touch_lat` (`[VERIFIED: CODE/DTB]`)
- [HakiOS: Driver Review (Security-Policy Stand-Ins)](https://hackios-web.vercel.app/en/docs/driver-review) — `/dev/hakios-touch` `0666` permissions and 5-finger exit mechanics (`[VERIFIED: CODE/DTB]`)
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) & [`soc.args`](https://github.com/JosephMontfort/hakios-sm7435/blob/main/soc.args) — `garnet` FocalTech `FT3683G` (`QUP1 SE3 SPI 0x00a8c000`, `PV2`, PRAM, PM6450/PM7250B rails) and `SM7435-AB` SoC bases (`[VERIFIED: CODE/DTB]`)
- [MotorolaMobilityLLC/motorola-kernel-modules](https://github.com/MotorolaMobilityLLC/motorola-kernel-modules) & [LineageOS Gerrit #430206 (`MMI-V1UG35H.75-14`)](https://review.lineageos.org/q/430206) — `goodix_berlin_mmi` (`GT9615` / Berlin finger mode), `focaltech_touch_v3`, and `cusco: WL2866d bringup` (`[VERIFIED: CODE/DTB]`)
- [Moto-SM7435-Devs/android_kernel_motorola_sm7435-modules](https://github.com/Moto-SM7435-Devs) & [LineageOS/android_kernel_motorola_sm7435-modules](https://github.com/LineageOS/android_kernel_motorola_sm7435-modules) — Modular Motorola `parrot` touch drivers (`[VERIFIED: CODE/DTB]`)
- Linux Mainline [`goodix_berlin_core.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/input/touchscreen/goodix_berlin_core.c) & [`goodix_berlin_spi.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/input/touchscreen/goodix_berlin_spi.c) — `0xF0`/`0xF1` SPI framing, dummy lengths, and `0x10000`/`0x10014`/`0x10070` register map (`[VERIFIED: CODE/DTB]`)
- [iola1999/hackios-redmi-k90-annibale: `2026-11-08-architecture-review.md`](https://github.com/iola1999/hackios-redmi-k90-annibale/blob/main/docs/analysis/2026-11-08-architecture-review.md) — Goodix single-frame drop mitigation (`[VERIFIED: CODE/DTB]`)
- [XDA Forums: `hiphi` LineageOS 23/24 (`goodix_brl_mmi` SPI vs. platform config pitfall, 2026-10-02)](https://xdaforums.com/t/rom-unofficial-lineageos-23-android-16-for-the-motorola-edge-30-pro-motorola-edge-2022-motorola-edge-x30-hiphi-hiphic-hiphid.4784104/) (`[COMMUNITY: REDDIT/XDA]`)
- [dipa-studio/ios-sweet `NOTES.md`](https://github.com/dipa-studio/ios-sweet/blob/main/NOTES.md) — Reference `IOHIDEventService` / `backboardd` HID comparison (`[VERIFIED: CODE/DTB]`)