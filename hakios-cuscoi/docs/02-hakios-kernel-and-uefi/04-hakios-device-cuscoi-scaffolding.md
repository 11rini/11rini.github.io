# `hakios-device-cuscoi` Scaffolding, Build System & Staged Bring-Up Ladder

This document specifies the host build environment, `hakios-xnu-kernel` build scripts, device repository scaffolding (`tools/hakios-device.py`, `soc.args`, `device.conf`, `CONFIG_HAKIOS_*`), and the exact staged driver bring-up sequence for **Motorola Edge 50 Fusion** (`XT2429-2`, `cuscoi`, `SM7435-AB`) targeting Darwin 27.2 (`24B119`).

---

## 1. Host Toolchain & `hakios-xnu-kernel` Build System

### 1.1 Host Environment & Dependencies
HakiOS builds on Linux (Debian/Ubuntu or WSL 2) or natively on macOS (`make setup-macos`) `[VERIFIED: CODE/DTB]`:

```bash
# 1. Verify Linux host packages (clang, lld, gcc-aarch64-linux-gnu, dtc, python3 >= 3.12, adb, fastboot, qemu-user)
scripts/setup-ubuntu.sh --check

# 2. Fetch and build cross-compilation & Apple tool replacements into xnu-deps/
#    (libdispatch, libpthread, AvailabilityVersions, bootstrap_cmds, unifdef, macOS/iPhoneOS SDKs,
#     plus iig stubs in xnu-deps/iig-impl/)
./xnu-deps/setup.sh
```

| Build Config File | Role & Toolchain Selection | Verification Tag |
| :--- | :--- | :--- |
| `build.config.common` | Shared repository paths (`HAKIOS`), versioning (`VERSION`), and output locations | `[VERIFIED: CODE/DTB]` |
| `build.config.arm64` | Default ARM64 kernel build config; selects `KCONFIG_FRAGMENTS` and generates `kconfig.h` + board tables | `[VERIFIED: CODE/DTB]` |
| `build.config.arm64.llvm` | Uses pure LLVM Mach-O tools (`ld64.lld`, `llvm-ar`) via `TOOLCHAIN=llvm` (`make kernel-check`) without needing `theos` cctools | `[VERIFIED: CODE/DTB]` ([build.config.arm64.llvm](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/build.config.arm64.llvm)) |
| `build.config.loader` | Compiler, target triple, linker, and `PAYLOAD_BASE` for `arch/arm64/boot/build.sh` | `[VERIFIED: CODE/DTB]` |
| `build.config.darwin27` | Darwin 27 (`24B119`) userland & kernel interface settings | `[VERIFIED: CODE/DTB]` |
| `xnu-env.sh` (`main`) | Sets `THEOS`, `XNU_SRC`, `XNUDEPS`, `XNU_SDK_PATH` (`iPhoneOS16.5.xnu.sdk`), `xnu-clang`, `xnu-clang++` | `[VERIFIED: CODE/DTB]` ([xnu-env.sh](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/xnu-env.sh)) |

### 1.2 Kernel & Loader Build Scripts
- **Kernel Build (`kernel/build.sh` / `make kernel` / `make kernel-check`)**:
  - Assembles Apple's open-source `xnu-12377.121.6` tree with `kernel/overlay/` and `kernel/patches/`, starting from the clean `BCM2837` ARM64 configuration base (`MASTER.arm64.bcm2837`) plus HakiOS drivers `[VERIFIED: CODE/DTB]`.
  - **Repository Path Rule**: The checkout path **must not contain spaces** (XNU's Makefiles break on spaces) `[VERIFIED: CODE/DTB]`.
  - **`check_all_exports` Exit Code 2 Quirk**: In `xnu-build.sh`, `make` may return exit status `2` at the post-link `check_all_exports` step due to ~217 DriverKit IIG stubbed symbols (`xnu-deps/iig-impl/`). Verify build success by checking that `mach.development.*` exists, is newer than the build timestamp, and the build log contains no `error:` lines `[VERIFIED: CODE/DTB]`.
  - **Verification Gates**: Any kernel edit must pass `make check`, `kernel/verify.sh` (proving Apple release + overlay + patches round-trip cleanly), and `kernel/syntax-check.sh` `[VERIFIED: CODE/DTB]`.
- **Loader Build (`arch/arm64/boot/build.sh` / `make loader`)**:
  - Compiles `loader.efi` and embeds the auto-generated board tables (`build/boards/`), which recognize `cuscoi` via `fb_base` `[VERIFIED: CODE/DTB]`.

### 1.3 Darwin 27.2 (`24B119`) Image Pipeline (`pacstrip`, `fips26.py`, `inj26.sh`, `root26-darwin.sh`)
No Apple IPSW binaries are stored in Git; build all Darwin images locally from your extracted IPSW (`$DARWIN_FW` containing `rootfs/`, `cryptex/{os,app}/`, `dyld/`) `[VERIFIED: CODE/DTB]`:

```bash
export DARWIN_FW="$HOME/darwin_kernel/darwin27"
export OBJ="$PWD/darwin/userland/obj27"

# 1. Strip ARM64e PAC instructions & recompute CodeDirectory page hashes
cc -O2 -o arch/arm64/tools/pacstrip arch/arm64/tools/pacstrip.c -lcrypto
arch/arm64/tools/pacstrip cache "$DARWIN_FW/dyld-strip" \
  "$DARWIN_FW"/dyld/dyld_shared_cache_arm64e{,.[0-9]*}

# 2. Patch corecrypto FIPS HMAC (pass the two hashes from first-boot log: "In variable" & "MAC generated")
python3 darwin/tools/fips26.py "$DARWIN_FW/dyld-strip" <IN_VARIABLE_HASH> <MAC_GENERATED_HASH>

# 3. Build HakiOS injected dylibs (libhakios-backlight, libhakios-poster, libhakios-sb)
BUILD=24B119 bash darwin/userland/inj26.sh

# 4. Build /hakios root image (root26-darwin.apfs, ~14.6 MiB, signed with ldid -Cadhoc)
#    and launchd jobs (jobs26; drops com.apple.libEDR.Notification & ScreenTimeAgent)
bash darwin/userland/root26-darwin.sh

# 5. Build pruned system APFS image (< 4 GiB - 1 fastboot limit, ~4.20 GiB)
LAUNCHDAEMONS="$DARWIN_FW/jobs26" WORK="$DARWIN_FW/image-tree-prune" \
  python3 darwin/tools/mkimage26.py --prune "$DARWIN_FW/system27-prune.apfs"
```

---

## 2. Scaffolding `devices/cuscoi/` (`hakios-device-cuscoi`)

Use `tools/hakios-device.py` (paired with [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) as the `SM7435-AB` reference and `devices/redwood` / [hakios-sm7325](https://github.com/oosexgang/hakios-sm7325) as the structural template) `[VERIFIED: CODE/DTB]`:

```bash
# Pull live merged FDT from rooted XT2429-2 (includes Motorola dtbo panel/board overlays)
adb shell "su -c 'cat /sys/firmware/fdt'" > cuscoi-fdt.dtb

# Scaffold devices/cuscoi/ as a standalone Git repo with its SoC layer
tools/hakios-device.py new cuscoi \
  --soc sm7435 \
  --title "Motorola Edge 50 Fusion" \
  --vendor Motorola \
  --maintainer "you" \
  --fdt cuscoi-fdt.dtb \
  --repo

# Inspect & validate the scaffolded repo
tools/hakios-device.py check cuscoi
tools/defconfig.py --list
```

> **SoC Layer Consistency Rule:** Every device repository carries a `soc/` directory (`soc/soc.conf`, `soc/configs/sm7435.config`). HakiOS tools refuse to build if two checked-out devices with the same `soc` name carry differing `soc/` layers `[VERIFIED: CODE/DTB]`. Keep `sm7435` SoC facts in `soc/` identical to `hakios-sm7435`, and put Motorola board overrides in `configs/cuscoi.config` and `soc.args` `[VERIFIED: CODE/DTB]`.

### 2.1 `device.conf` & `soc/soc.conf` Specification

```ini
# devices/cuscoi/device.conf
device cuscoi
title Motorola Edge 50 Fusion
vendor Motorola
soc sm7435
defconfig cuscoi_defconfig
firmware pull-firmware.sh
maintainer <your-handle> (README.md)

# Validated status lines (ONLY mark "works" after observed on XT2429-2 hardware):
status display missing UEFI GOP bring-up pending
status cpu missing SMP bootcpu=7 pending
status storage missing UFSDxe & native UFS check pending
status gpu missing Adreno 710 untested (currently software gpu=0)
status touch missing touch IC not yet identified from cuscoi fdt.dtb
```

```ini
# devices/cuscoi/soc/soc.conf
soc sm7435
title Qualcomm SM7435-AB ("Snapdragon 7s Gen 2", "parrot")
vendor Qualcomm
cores 8, the biggest is core 7
gpu Adreno 710
maintainer <your-handle>
```

*Note on `Adreno 710`:* `SM7435-AB` integrates **Adreno 710** (whereas `SM7325` `redwood` integrates Adreno 642L) `[VERIFIED: CODE/DTB]`. Verify `soc/soc.conf` and `hakios-sm7435` GPU status before enabling `CONFIG_HAKIOS_ADRENO` `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi-fdt.dtb` GPU/GMU nodes).

### 2.2 `soc.args` Extraction & Verification (`tools/soc-args.py`)
`tools/soc-args.py cuscoi-fdt.dtb` parses Motorola's live FDT and outputs `devices/cuscoi/soc.args`, which the kernel (`soc_override()` in `hakios.mpss.c` / `hakios.ipa.c`) applies at boot without recompiling C defaults `[VERIFIED: CODE/DTB]`:

| `soc.args` Key | Device Tree Source Node | `SM7325` (`redwood`) Default | `SM7435-AB` (`cuscoi`) Action |
| :--- | :--- | :--- | :--- |
| `soc_ipa_base` | `qcom,ipa` `reg` (`ipa-base + 0x40000`) | `0x1e40000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`tools/soc-args.py cuscoi-fdt.dtb`) |
| `soc_gsi_base` | `qcom,ipa` `reg` (`gsi-base`) | `0x1e04000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`tools/soc-args.py cuscoi-fdt.dtb`) |
| `soc_ipcc` | `qcom,ipcc` `reg` | `0x408000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`tools/soc-args.py cuscoi-fdt.dtb`) |
| `soc_aoss` | AOSS QMP mailbox `reg` | `0xc300000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`tools/soc-args.py cuscoi-fdt.dtb`) |
| `soc_rsc` | `qcom,rpmh-rsc` `reg` (`drv-2`) | `0x18220000` `[VERIFIED: CODE/DTB]` | Verify vs `garnet` (`0x17a20000`) `[UNVERIFIED: NEEDS LOCAL DTB]` |
| `soc_apps_smmu` | `apps-smmu` `reg` | `0x15000000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`tools/soc-args.py cuscoi-fdt.dtb`) |
| `soc_smem` | `reserved-memory` target of `qcom,smem` | `0x80900000` `[VERIFIED: CODE/DTB]` | Verify vs `garnet` (`0x80900000`) `[UNVERIFIED: NEEDS LOCAL DTB]` |
| `soc_cmd_db` | `reserved-memory` `cmd_db` | `0x80860000` `[VERIFIED: CODE/DTB]` | Verify vs `garnet` (`0x80860000`) `[UNVERIFIED: NEEDS LOCAL DTB]` |
| `soc_mpss_mem` | `reserved-memory` `mpss` | `0x8b800000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi-fdt.dtb`) |
| `modem_ipa_fw_at` | `reserved-memory` `ipa_gsi` | `0x8b710000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi-fdt.dtb`) |
| `soc_imem` | `qcom,msm-imem` (2 MiB aligned down) | `0x14600000` `[VERIFIED: CODE/DTB]` | Verify vs `garnet` (`0x14600000`) `[UNVERIFIED: NEEDS LOCAL DTB]` |
| `soc_ipa_stream` / `_uc` | `ipa_smmu_ap` / `ipa_smmu_uc` `iommus` | `0x480` / `0x482` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`tools/soc-args.py cuscoi-fdt.dtb`) |
| `soc_pas_mpss` / `_ipa` | `qcom,mss` / `qcom,ipa_fws` `qcom,pas-id` | `0x4` / `0xf` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`tools/soc-args.py cuscoi-fdt.dtb`) |
| `soc_ipa_fw` | `qcom,ipa_fws` `qcom,firmware-name` | `yupik_ipa_fws` `[VERIFIED: CODE/DTB]` | Expect `parrot_ipa_fws` `[UNVERIFIED: NEEDS LOCAL DTB]` |

### 2.3 Kconfig & `CONFIG_HAKIOS_*` Defconfig Fragments
HakiOS uses a Linux-style Kconfig hierarchy (`Kconfig`, `tools/kconfig.py`, `tools/defconfig.py`, `tools/hakios-config.py`, `tools/gen_headers.py`) `[VERIFIED: CODE/DTB]`:

```makefile
# devices/cuscoi/configs/cuscoi_defconfig
#include "common_defconfig"
#include "sm7435.config"
#include "cuscoi.config"
```

```ini
# devices/cuscoi/configs/cuscoi.config (Initial Naked Bring-Up State)
CONFIG_DEVICE="cuscoi"

# Leave ALL board-specific hardware drivers disabled until audited against cuscoi-fdt.dtb:
# CONFIG_HAKIOS_GOODIX is not set
# CONFIG_HAKIOS_ADRENO is not set
# CONFIG_HAKIOS_WIFI is not set
# CONFIG_HAKIOS_HAPTIC is not set
# CONFIG_HAKIOS_CAMERA is not set
# CONFIG_HAKIOS_MODEM is not set
```

- **Validating Kconfig**: Run `make kconfig` (`tools/kconfig.py check` + `list`) and `make headers` (`tools/gen_headers.py`). `make config` rejects mismatched symbol dependencies (e.g., an argument requiring a disabled driver or firmware missing in the open profile) `[VERIFIED: CODE/DTB]`.
- **Device-Private Drivers**: Any Motorola-specific IC driver (e.g., if `cuscoi` uses a non-Goodix touch IC or different haptic/audio codec) goes into `devices/cuscoi/drivers/<subsystem>/conf` as `CONFIG_HAKIOS_<NAME>`, which `xnu/sync-drivers.sh` injects into XNU's `conf/files` as `optional` without polluting `common` `[VERIFIED: CODE/DTB]`.

---

## 3. Staged Bring-Up Ladder (Naked Zero-Driver Boot → `launchd` → Full Hardware)

Follow this strict dependency order; never enable a downstream subsystem until the prior tier passes `tools/logcheck.py` `[VERIFIED: CODE/DTB]`:

| Phase | Enabled `CONFIG_HAKIOS_*` & Features | Boot Arguments & Validation Target | `cuscoi` (`XT2429-2`) Specifics & Risks |
| :--- | :--- | :--- | :--- |
| **Phase 0: Naked Boot (`phone_first`)** | Only QEMU/core base + `MiniIOMobileFramebuffer` GOP (`features = <>;`) | `cpus=1 gpu=0 launchd_unsecure_cache=1` <br/>**Pass:** `board: cuscoi ...: no features listed`, `MiniIOMobileFramebuffer: display ...`, `launchd` → `SpringBoard` (software rendered), clean return to `xnuloader` `[VERIFIED: CODE/DTB]`. | Proves `MemoryMapLib.c`, `fb_base`, `soc.args`, and APFS/AMFI before any Qualcomm MMIO driver runs. |
| **Phase 1: SMP & SoC Telemetry** | `CONFIG_HAKIOS_CPUFREQ`, `CONFIG_HAKIOS_THERMAL`, `CONFIG_HAKIOS_SOCINFO`, `ddr-rpmh` | `cpus=8 bootcpu=7` → `thermal=1` → `cpufreq=1` → `ddr=1`/`2` → `thermal=2` <br/>**Pass:** `cpufreq: group N ...: NNNN MHz`, plausible `thermal: hottest sensor NN.N C` `[VERIFIED: CODE/DTB]`. | Hang at Core 1 indicates `psci` (`SMC`) or `core_shift=8` / `small_cores=0x0f` mismatch `[VERIFIED: CODE/DTB]`. |
| **Phase 2: Display Scan, Backlight & Input** | `CONFIG_HAKIOS_BUTTONS`, `display-scan`, `backlight`, Touch driver (`CONFIG_HAKIOS_GOODIX` or device-specific) | `fb_scan=1`, `backlight=1` → `backlight=2`, `touchscreen=-1` → `touchscreen=1` <br/>**Pass:** `panel scan:` ~16.7 ms (or 6.9/8.3 ms at 120/144 Hz `[UNVERIFIED: NEEDS LOCAL DTB]`), `backlight: dcs: ...`, interactive touch in `SpringBoard` `[VERIFIED: CODE/DTB]`. | Must extract `gcc_disp_ahb_clk`, `disp_cc_mdss_gdscr`, `disp_cc_mdss_ahb_clk` from Motorola `SM7435` kernel source, and probe `cuscoi` touch IC from `cuscoi-fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **Phase 3: UFS Storage Verification** | `CONFIG_HAKIOS_UFS` | `phone_ufs_check` (`0 NOT THE SAME, 0 failed reads`) → `phone_ufs_bench` → `phone_perf` `[VERIFIED: CODE/DTB]`. | **Read-only until verified.** Write proxy (`ufs_write=1`) requires an explicitly carved `darwin` partition on LUN 4 `[VERIFIED: CODE/DTB]`. |
| **Phase 4: GPU (`Adreno`) & Metal** | `CONFIG_HAKIOS_ADRENO` + `fw-gpu/` (pulled via `pull-firmware.sh`) | `phone_metal` (`metal=1`) → `gpu_private=1` <br/>**Pass:** `GPU ok (A PICTURE DRAWN BY THE GPU IS ON THE PANEL)` `[VERIFIED: CODE/DTB]`. | **High Risk:** `cuscoi` has **Adreno 710** (`a710`), whereas `hakios-xnu-kernel` `common` targets Adreno 642/642L/643 `[VERIFIED: CODE/DTB]`. Check `hakios-sm7435` for Adreno 710 support or keep `gpu=0` until ported `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **Phase 5: Audio DSP & Battery** | `CONFIG_HAKIOS_ADSP`, `BATTERY`, `SPEAKER`, `SOUND`, `MIC` + `fw-adsp/` | **Pass:** Battery % matches Android ±2%; `sound=4` plays without `THE AUDIO DSP SAYS IT HAS GIVEN UP` `[VERIFIED: CODE/DTB]`. | Requires `cuscoi` ADSP reserved-memory & PMIC/fuel-gauge nodes from `cuscoi-fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **Phase 6: Wi-Fi & QMI** | `CONFIG_HAKIOS_WIFI`, `QMI` + `fw-wifi/` | **Pass:** `lx: the network is joined ...` with `0 dropped for coming unciphered` `[VERIFIED: CODE/DTB]`. | Verify `cuscoi` Wi-Fi chip (`WCN6750` vs `WCN6856`/variant) in `cuscoi-fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **Phase 7: Peripherals & Modem** | `HAPTIC`, `CAMERA`, `TORCH`, `MODEM`, `BT` (`fw-bt/`) | `bt=1` → `bt=2` (`phone_bt`), `rampatch`/`nvm` in `board.dts` `[VERIFIED: CODE/DTB]`. | Pull `/vendor/bt_firmware/image/` & `/vendor/firmware*` locally; never commit vendor blobs `[VERIFIED: CODE/DTB]`. |

---

## 4. Publishing `hakios-device-cuscoi` Upstream

Once `cuscoi` boots cleanly and `device.conf` accurately records `works` / `partial` / `missing` status lines `[VERIFIED: CODE/DTB]`:
1. Generate updated docs and run all static & publishability checks:
   ```bash
   python3 tools/docs-gen.py
   tools/hakios-device.py check cuscoi
   tools/check-publishable.sh   # Fails if any Apple or vendor binary is tracked
   make check
   ```
2. If scaffolded inside `devices/cuscoi/`, split into a standalone repository and lock its commit SHA in `devices/manifest.conf` `[VERIFIED: CODE/DTB]`:
   ```bash
   tools/hakios-device.py split cuscoi ../hakios-device-cuscoi
   tools/hakios-device.py lock cuscoi
   ```

---

## Sources

- [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) — `Makefile`, `Kconfig`, `build.config.*`, and `tools/` `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `docs/porting/index.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/porting/index.md) — `tools/hakios-device.py new`, `configs/<name>.config`, and 7-tier driver bring-up order `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `docs/porting/repositories.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/porting/repositories.md) — `device.conf`, `soc/soc.conf`, `devices/manifest.conf`, and `split`/`lock`/`check` commands `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md) & [`phone-test.ru.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/phone-test.ru.md) — `dispcc`/`gcc` clock offsets, `phone_first`–`phone_bt`, and `tools/logcheck.py` `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `Documentation/darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md) — `pacstrip`, `fips26.py`, `inj26.sh`, `root26-darwin.sh`, and `mkimage26.py --prune` `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `xnu-env.sh`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/xnu-env.sh), [`xnu-build.sh`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/xnu-build.sh), & [`build.config.arm64.llvm`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/build.config.arm64.llvm) — Cross toolchain, `ld64.lld`, and `check_all_exports` handling `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-sm7325](https://github.com/oosexgang/hakios-sm7325) — `soc.args` schema, `tools/soc-args.py` table, and `pull-firmware.sh` pattern `[VERIFIED: CODE/DTB]`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`garnet`) SoC baseline `[VERIFIED: CODE/DTB]`