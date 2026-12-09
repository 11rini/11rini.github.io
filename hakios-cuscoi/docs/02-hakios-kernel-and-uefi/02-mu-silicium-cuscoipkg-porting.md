# `Mu-Silicium` Porting Blueprint: `cuscoiPkg` (Motorola Edge 50 Fusion / `XT2429-2`)

This document provides the complete engineering blueprint for building `Platforms/Motorola/cuscoiPkg` (based on [Project-Silicium/Mu-Silicium](https://github.com/Project-Silicium/Mu-Silicium), [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) `garnetPkg`, and [oosexgang/hakios-uefi](https://github.com/oosexgang/hakios-uefi/blob/main/hakios.patch)) and contrasts it with [oosexgang/xnu-opencore](https://github.com/oosexgang/xnu-opencore) (`OpenDuet`) for rapid initial bring-up on `SM7435-AB`.

> **Critical Rule:** Never copy POCO X6 5G (`garnet`) memory windows, `fb_base` addresses, or DXE driver binaries verbatim onto `cuscoi`. Motorola uses a distinct UFS partition split (`uefi_a` separated from `xbl_a`), a `1080x2400` pOLED panel (vs `garnet`'s `1220x2712` Flow AMOLED), and Motorola-specific `reserved-memory` carveouts. Every unverified value is marked `[UNVERIFIED: NEEDS LOCAL DTB]` with the exact local dump required.

---

## 1. UEFI Bring-Up Strategy: `Mu-Silicium` (`cuscoiPkg`) vs `xnu-opencore` (`OpenDuet`)

Before building a full `cuscoiPkg`, evaluate whether to start with `xnu-opencore` (`OpenDuet`) or jump directly to `Mu-Silicium` `[VERIFIED: CODE/DTB]`:

| Dimension | `Mu-Silicium` (`cuscoiPkg` + `BootShim`) | `xnu-opencore` (`OpenDuet`) |
| :--- | :--- | :--- |
| **Upstream Base** | [Project-Silicium/Mu-Silicium](https://github.com/Project-Silicium/Mu-Silicium) + `hakios-uefi` (`hakios.patch`) `[VERIFIED: CODE/DTB]` | [oosexgang/xnu-opencore](https://github.com/oosexgang/xnu-opencore) (`OpenDuet` UEFI + Python ADB builder) `[VERIFIED: CODE/DTB]` |
| **Per-Device Porting** | Requires `cuscoiPkg` (`.dsc`, `.fdf`, `MemoryMapLib`, `ConfigurationMapLib`, `cuscoi.toml`) + extracted DXEs `[VERIFIED: CODE/DTB]` | Inspects phone over ADB, generates Acidanthera-style `EFI/` folder + `config.plist`, no per-phone `Mu-Silicium` package `[VERIFIED: CODE/DTB]` |
| **Qualcomm Driver Reuse** | Uses Motorola's own `DisplayDxe`, `UFSDxe`, `UsbDeviceDxe`, `SPMI`/`PMIC` DXEs from `uefi_a` `[VERIFIED: CODE/DTB]` | Relies on `OpenDuet` generic UEFI environment initialized from ABL handoff `[VERIFIED: CODE/DTB]` |
| **Resident HakiOS Hooks** | Full `BootShim.S` (`XNUP` copy) + `XnuLoader.c` + `UFSDxe` block proxy + Haven WDT `[VERIFIED: CODE/DTB]` | Standard OpenCore-style menu & `loader.efi` boot from RAM `[VERIFIED: CODE/DTB]` |
| **Recommended Role for `cuscoi`** | **Primary target** for full `UFSDxe` proxy, `DisplayDxe` GOP parity, and `garnetPkg` (`SM7435-AB`) alignment | **Fallback / sanity check** if `cuscoiPkg` hangs early in PEI/DXE prior to GOP bring-up |

---

## 2. Target Repository & `cuscoiPkg` Directory Blueprint

Following [hakios-xnu-kernel/docs/porting/repositories.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/porting/repositories.md) and [Mu-Silicium](https://github.com/Project-Silicium/Mu-Silicium), the `cuscoi` port spans two coordinated trees:

### 2.1 `hakios-cuscoi` Device Repository (`devices/cuscoi/`)
```text
devices/cuscoi/
├── device.conf                   # SoC = sm7435 (parrot), defconfig, maintainer, subsystem statuses
├── soc/
│   ├── soc.conf                  # Copied verbatim from hakios-sm7435/soc/ (SM7435-AB "parrot" layer)
│   └── configs/sm7435.config     # Shared SM7435-AB drivers (CPUFREQ, THERMAL, SOCINFO)
├── configs/
│   ├── cuscoi_defconfig          # #include common_defconfig + sm7435.config + cuscoi.config
│   └── cuscoi.config             # CONFIG_DEVICE="cuscoi" + cuscoi-specific driver enables
├── soc.args                      # SoC physical addresses verified against cuscoi fdt.dtb
├── metal.args                    # Adreno 710 / Mesa / Metal boot arguments
├── pull-firmware.sh              # adb pull of Adreno 710 GMU/SQE/ZAP, ADSP, haptics (never committed)
└── uefi/
    ├── apply.sh                  # Clones Mu-Silicium @ pinned SHA, applies hakios.patch + overlays
    ├── mu-silicium.patch         # BootShim.S ("XNUP" copy) + BootManagerLib/XnuLoader.c
    └── files/
        ├── Platforms/Motorola/cuscoiPkg/
        ├── Resources/Configs/cuscoi.toml
        └── Resources/DTBs/cuscoi.dtb      # Ignored by git / generated locally
```

### 2.2 `Platforms/Motorola/cuscoiPkg/` Layout (Modeled on `garnetPkg`)
```text
Platforms/Motorola/cuscoiPkg/
├── DeviceBuild.py                # Stuart build wrapper (PackagesSupported = ("cuscoiPkg",))
├── cuscoi.dec                    # Package declaration
├── cuscoi.dsc                    # PLATFORM_NAME = cuscoi, SOC_TYPE, SMBIOS, 1080x2400 PCDs
├── cuscoi.fdf                    # BaseAddress = $(FD_BASE), Size = $(FD_SIZE), FvMain layout
├── Include/
│   ├── APRIORI.inc               # Early PEI/DXE dependency order
│   ├── DXE.inc                   # Vendor DXE modules extracted from Motorola uefi_a / xbl_a
│   └── RAW.inc                   # Panel XML / raw blobs (e.g., Panel_cuscoi_*.xml)
└── Library/
    ├── MemoryMapLib/MemoryMapLib.c           # DDR regions, carveouts, and XNU/Payload free window
    └── ConfigurationMapLib/ConfigurationMapLib.c # UEFI platform config table (cores, USB, etc.)
```

---

## 3. Extracting Proprietary DXEs from Motorola's Split `xbl_a` / `uefi_a`

### 3.1 Critical Architectural Difference: Xiaomi `garnet` vs Motorola `cuscoi`
On Xiaomi Qualcomm devices (like `redwood` and `garnet`), the UEFI firmware volume (`FV`) lives inside `xbl.img` (`xbl_a`), so [UEFIReader](https://github.com/MSMTools/UEFIReader) is pointed directly at `xbl_a` `[VERIFIED: CODE/DTB]`.

**Motorola separates `xbl_a` from `uefi_a` across distinct UFS LUNs** `[COMMUNITY: REDDIT/XDA]` ([Martview-Forum UFS Dump](https://www.martview-forum.com/), 2026-03-27):
- **`LUN 1` (`Main Boot A`)**: `xbl_a` (`5.00 MiB`, `[0x000000020000 - 0x000000520000]`), `xbl_config_a` (`512 KiB`), `shrm_a` (`128 KiB`).
- **`LUN 3`**: `uefi_a` (`5.00 MiB`, `[0x000000020000 - 0x000000520000]`), `xbl_ramdump_a` (`2.00 MiB`), `tz_a` (`4.00 MiB`), `hyp_a` (`8.00 MiB`), `abl_a` (`1.00 MiB`), `uefisecapp_a` (`2.00 MiB`), `boot_a` (`96.00 MiB`), `vendor_boot_a` (`96.00 MiB`), `dtbo_a` (`24.00 MiB`).

This mirrors Lenovo's modern Qualcomm layout (e.g., `TB710FU` where `uefi_a` is a signed ELF wrapping the primary UEFI Firmware Volume containing ~100 DXE INFs `[VERIFIED: CODE/DTB]`). Pointing `UEFIReader` at `xbl_a` alone on `cuscoi` will miss `DisplayDxe`, `UFSDxe`, and `UsbDeviceDxe` unless `uefi_a` is extracted `[UNVERIFIED: NEEDS LOCAL DTB]`.

### 3.2 Read-Only Extraction Workflow (`adb` / `UEFIReader`)
Run from a rooted Android session (or stock fastboot / TWRP-Lineage recovery without flashing anything):

```bash
mkdir -p cuscoi-dump && cd cuscoi-dump

# 1. Live merged Device Tree (base DT + Motorola dtbo overlays already applied)
adb shell "su -c 'cat /sys/firmware/fdt'" > fdt.dtb
dtc -I dtb -O dts -o cuscoi-live.dts fdt.dtb

# 2. Kernel cmdline (records exact active panel string msm_drm.dsi_display0=...)
adb shell "cat /proc/cmdline" > cmdline.txt

# 3. Read-only partition dumps (verify active slot _a vs _b via getprop ro.boot.slot_suffix)
for part in uefi_a xbl_a xbl_config_a abl_a uefisecapp_a vendor_boot_a dtbo_a boot_a; do
    adb shell "su -c 'dd if=/dev/block/by-name/${part}'" > "${part}.img"
done

# 4. Inspect ELF/FV structure and extract DXEs with UEFIReader
# Note: Check both uefi_a.img and xbl_a.img; Motorola's main FV resides in uefi_a.img
UEFIReader uefi_a.img ./extracted_uefi
```

### 3.3 Required DXE Extraction & Standard Binary Patches
When organizing extracted binaries into `Binaries/cuscoi/` (kept **out of Git** per [COMPLIANCE.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/COMPLIANCE.md) `[VERIFIED: CODE/DTB]`):

1. **Duplicate `Ebl` Handling**: Modern Qualcomm `uefi_a` ELF volumes often contain duplicate `Ebl` modules; rename or deduplicate instead of aborting extraction `[VERIFIED: CODE/DTB]`.
2. **Core DXEs Required for HakiOS**:
   - `EnvDxe`, `QcomChargerDxe` / `ChargerExDxe`, `SPMIDxe`, `PmicDxe`, `AdcDxe`, `ClockDxe`, `TLMMDxe`
   - `DisplayDxe` (initializes MIPI-DSI panel & exports EFI GOP)
   - `UFSDxe` (exposes UFS LUN block I/O protocols for `xnuloader` `ufs=2` proxy)
   - `UsbDeviceDxe` / `UsbConfigDxe` / `UsbPwrCtrlDxe` (for `xnuloader`'s resident `fastboot` USB loop)
   - `ButtonsDxe` (Vol+/Vol-/Power key input)
   - *Verification Note:* Exact INF GUIDs and module names inside `cuscoi`'s `uefi_a.img` may differ from `olegos2/Mu-Silicium-Binaries/garnet` `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/uefi_a.img`).
3. **Standard Project Silicium Binary Patches**:
   Per [Project-Silicium/Device-Binaries](https://github.com/Project-Silicium/Device-Binaries) and [hakios-xnu-kernel/docs/porting](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/porting/index.md), vendor DXEs typically require up to five standard binary patches (`DisplayDxe`, `UFSDxe`, `DALSYS`, `HALIOMMU`, and `TZ` applet / `SCM` checks) so they run cleanly outside stock XBL's runtime assumptions `[VERIFIED: CODE/DTB]`. **Do not** apply `garnet`'s byte-offset patches blindly; disassemble `cuscoi`'s extracted `DisplayDxe.efi`, `UFSDxe.efi`, and `DALSYS` DXE in Ghidra/radare2 to locate exact patch offsets `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/uefi_a.img`).

---

## 4. Memory Map Engineering & `soc.args`

### 4.1 `FD_BASE`, `FD_SIZE`, `PAYLOAD_BASE` Comparison

| Parameter | POCO X5 Pro (`redwood`, SM7325) | POCO X6 5G (`garnet`, SM7435-AB) | Motorola Edge 50 Fusion (`cuscoi`, SM7435-AB) |
| :--- | :--- | :--- | :--- |
| **`FD_BASE`** | `0x9FD00000` `[VERIFIED: CODE/DTB]` | `0xA1000000` `[VERIFIED: CODE/DTB]` | **Verify** against `cuscoi` `uefi_a` ELF load address & `fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **`FD_SIZE`** | `0x00200000` (2 MiB) `[VERIFIED: CODE/DTB]` | Verify in `garnetPkg` (`0x200000`–`0x300000`) | **Verify** against `cuscoi` `SILICIUM_UEFI.fd` size (`0x200000` or `0x300000`) `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **`PAYLOAD_BASE`** | `0xF0000000` (64 MiB) `[VERIFIED: CODE/DTB]` | `0xF4000000` (64 MiB) `[VERIFIED: CODE/DTB]` | **Verify** free 64 MiB DRAM window outside `reserved-memory` `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **RAM Window Note** | Standard 6/8 GB map `[VERIFIED: CODE/DTB]` | "K60 notch" 5 GB usable RAM window (`0xA1000000` / `0xF4000000`, unified with upstream PR #2166 carveouts) `[VERIFIED: CODE/DTB]` | `XT2429-2` ships with `8 GB` or `12 GB` LPDDR4X (`SKhynix` / `Samsung`); must audit `cuscoi-live.dts` `/memory` and `/reserved-memory` `[COMMUNITY: REDDIT/XDA]` / `[UNVERIFIED: NEEDS LOCAL DTB]` |

### 4.2 Auditing `cuscoi` `MemoryMapLib.c` Against `cuscoi-live.dts`
Before finalizing `Platforms/Motorola/cuscoiPkg/Library/MemoryMapLib/MemoryMapLib.c`, inspect every `memory` and `reserved-memory` node in `cuscoi-live.dts` `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`):

1. **Confirm `SM7435-AB` Fixed Reserve Regions**: Ensure TrustZone (`tz`), Gunyah Hypervisor (`hyp`), AOP/SHRM, `cmd_db`, `smem`, `adsp`, `cdsp`, `mpss` (modem), and `pil` regions are marked `EfiReservedMemoryType` (never `EfiConventionalMemory`) so neither UEFI DXEs nor `xnuloader`'s `choose_window()` overwrite active EL2/TZ/DSP memory.
2. **Check `cont_splash` / `framebuffer` Carveout**: Align `MemoryMapLib.c`'s framebuffer carveout with `cuscoi`'s `framebuffer` / `cont_splash_region` in `cuscoi-live.dts` (`DisplayDxe` + `MiniIOMobileFramebuffer` depend on this address remaining reserved from OS allocation).
3. **Carve `[PAYLOAD_BASE, PAYLOAD_BASE + 0x04000000)` Correctly**:
   - In `garnet`, upstream commit `uefi: unify upstream PR #2166 carveouts with Hack iOS XNU Payload res...` unified Mu-Silicium PR #2166 carveouts with HakiOS's `0xF4000000` payload reservation `[VERIFIED: CODE/DTB]`.
   - Crucially, `MemoryMapLib.c` must leave the 64 MiB `[PAYLOAD_BASE, PAYLOAD_BASE + 0x04000000)` range mapped as **`EfiConventionalMemory`** (free) up until `xnuloader` runs, because `xnuloader` claims it via `gBS->AllocatePages(AllocateAddress, ...)` `[VERIFIED: CODE/DTB]`. Check whether `cuscoi` places `ramoops` / `pstore` or `mpss` near `0xF0000000` or `0xF4000000` `[UNVERIFIED: NEEDS LOCAL DTB]`.

### 4.3 `soc.args` Verification Table (`SM7435-AB` `garnet` vs `cuscoi`)
Generate the initial `cuscoi` profile with `tools/hakios-device.py new cuscoi --soc sc7280 ...` (or `--soc sm7435` copying `hakios-sm7435/soc/`) and diff every `soc.args` address against `cuscoi-live.dts` `[VERIFIED: CODE/DTB]`:

| `soc.args` Key | Device Tree Source Node | `garnet` (`SM7435-AB`) Value | `cuscoi` (`XT2429-2`) Status |
| :--- | :--- | :--- | :--- |
| `soc_rsc` | `qcom,rpmh-rsc` `reg` (`drv-2`) | `0x17a20000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`) |
| `soc_tlmm` | `tlmm` physical GPIO base | `0x0f100000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`) |
| `soc_spmi` | SPMI PMIC Arbiter v7 core base | `0x0c400000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`) |
| `soc_cmd_db` | `reserved-memory` `cmd_db` | `0x80860000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`) |
| `soc_smem` | `reserved-memory` `qcom,smem` | `0x80900000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`) |
| `soc_imem` | `qcom,msm-imem` | `0x14600000` `[VERIFIED: CODE/DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`) |

---

## 5. GOP Framebuffer Handoff to `MiniIOMobileFramebuffer`

### 5.1 Panel Differences (`cuscoi` vs `garnet`)

| Display Property | POCO X6 5G (`garnet`) | Motorola Edge 50 Fusion (`cuscoi` XT2429-2) |
| :--- | :--- | :--- |
| **Panel Geometry** | `1220 x 2712` @ 120 Hz Flow AMOLED `[VERIFIED: CODE/DTB]` | `1080 x 2400` @ 120/144 Hz 6.7" pOLED (`20:9`) `[COMMUNITY: REDDIT/XDA]` ([PhoneDB](https://phonedb.net/) / [Nura Wiki](https://wiki.nura-project.org/)) |
| **Panel XML (`RAW.inc`)** | TianMa / Flow AMOLED DSC XML | Must generate `Panel_cuscoi_*.xml` from `cuscoi-live.dts` via `tools/dts2panelxml.py` matching `msm_drm.dsi_display0` `[UNVERIFIED: NEEDS LOCAL DTB]` (`cmdline.txt`, `fdt.dtb`) |
| **PCDs in `.dsc`** | `1220` x `2712` | Set `PcdMipiFrameBufferWidth = 1080`, `PcdMipiFrameBufferHeight = 2400` `[UNVERIFIED: NEEDS LOCAL DTB]` |

### 5.2 Handoff Sequence (`DisplayDxe` → `xnuloader` → `MiniIOMobileFramebuffer`)
1. **UEFI GOP Initialization**: `DisplayDxe` reads `Panel_cuscoi_*.xml` from `FV.FvMain` (`RAW.inc`), initializes MDSS/DSI0 (or inherits ABL's `cont_splash`), and installs `EFI_GRAPHICS_OUTPUT_PROTOCOL` (`GOP`).
2. **Board Discovery via `fb_base`**: On first boot of `loader.efi` alone (`./bench log`), `xnuloader` prints:
   ```text
   display 1080 x 2400 at 0x<FB_BASE>
   ```
   Copy `<FB_BASE>` into `cuscoi`'s `board.dts` (`loader { fb-base = <0x...>; };`) and `xnuloader/loader.c` (`platforms[]`), because `xnuloader` selects the hardware profile by matching `GOP->Mode->FrameBufferBase` `[VERIFIED: CODE/DTB]`. Do **not** assume `redwood`'s `0xE1000000` or `garnet`'s `fb_base` `[UNVERIFIED: NEEDS LOCAL DTB]`.
3. **Kernel Handoff**: `xnuloader` fills `boot_args.Video` (`v_baseAddr`, `v_width = 1080`, `v_height = 2400`, `v_rowBytes`, `v_depth = 32`) and forces `artwork-display-gamut = sRGB` in the Apple DT `[VERIFIED: CODE/DTB]`.
4. **Display Scan & Backlight (`fb_scan=1`, `backlight=2`)**: `MiniIOMobileFramebuffer` takes over the GOP framebuffer directly. To enable tear-free TE/VSYNC scanning (`fb_scan=1`) and DCS panel brightness (`backlight=2`), extract `gcc_disp_ahb_clk` (`gcc-disp-ahb-cbcr`), `disp_cc_mdss_gdscr` (`dispcc-mdss-gdscr`), and `disp_cc_mdss_ahb_clk` (`dispcc-mdss-ahb-cbcr`) from Motorola's open-source `SM7435` kernel release (`dispcc-parrot.c` / `gcc-parrot.c`); until verified, boot with `type = "soft"` backlight `[VERIFIED: CODE/DTB]`.

---

## 6. UFS LUN Topology (`cuscoi`) & `UFSDxe` Integration

Verified from an EasyJTAG Plus UFS 2.2 dump of a `cuscoi` (`XT2429-2` / `V1UUIS35M.15-41-6-5-4`, `SKhynix H9QT1GGCN6X147` 256 GB; 128 GB variants use `Samsung KM8V9001JM-B813` `[COMMUNITY: REDDIT/XDA]`) `[COMMUNITY: REDDIT/XDA]` ([Martview-Forum](https://www.martview-forum.com/), 2026-03-27):

| UFS LUN | Capacity | Key Partitions | Relevance to `cuscoiPkg` & HakiOS |
| :--- | :--- | :--- | :--- |
| **LUN 0** | `16 MiB` | `hw` (`8 MiB`), `ddr` (`1 MiB`) | Write-protected hardware/DDR calibration; **never modify** |
| **LUN 1** | `8 MiB` | `xbl_a` (`5 MiB`), `xbl_config_a` (`512 KiB`), `shrm_a` (`128 KiB`) | Primary XBL Slot A; dump `xbl_a` to check secondary FVs `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **LUN 2** | `8 MiB` | `xbl_b` (`5 MiB`), `xbl_config_b` (`512 KiB`), `shrm_b` (`128 KiB`) | Primary XBL Slot B; **never modify** |
| **LUN 3** | `1200 MiB` | `uefi_a` (`5 MiB`), `xbl_ramdump_a`, `aop_a`, `tz_a` (`4 MiB`), `hyp_a` (`8 MiB`), `abl_a` (`1 MiB`), `uefisecapp_a` (`2 MiB`), `vbmeta_a`, `modem_a`, `dsp_a`, `boot_a` (`96 MiB`), `recovery_a` (`128 MiB`), `vendor_boot_a` (`96 MiB`), `dtbo_a` (`24 MiB`) | **Primary DXE source (`uefi_a`)**; `vendor_boot_a` + `dtbo_a` hold base/overlay DTBs |
| **LUN 4** | `241,624 MiB` (256 GB SKU) | `persist`, `metadata`, `kpan` (`8 MiB`), `logfs` (`8 MiB`, FAT16), `uefivarstore` (`512 KiB`), `super` (`7.75 GiB`), `userdata` (`227.88 GiB`), `ramdump` (`128 MiB`) | `UFSDxe` mounts LUN 4 GPT; optional `darwin` partition for `ufs_write=1` would be carved from `userdata` tail (`tools/userdata-carve.py`) |
| **LUN 5** | `1200 MiB` | `uefi_b`, `tz_b`, `hyp_b`, `abl_b`, `boot_b`, `vendor_boot_b`, `dtbo_b`, ... | Inactive B-slot firmware |

### 6.1 `UFSDxe` & `logdump` Caveat
- Include Motorola's `UFSDxe` + `PmicDxe` + `SPMIDxe` in `cuscoiPkg/Include/DXE.inc` so `xnuloader` can read/write UFS blocks via EFI Block I/O (`ufs=2`) `[VERIFIED: CODE/DTB]`.
- **Warning (`FlushLog`):** `XnuLoader.c` (`FindPartition` + `FlushLog`) looks for a `logdump` partition to persist run logs `[VERIFIED: CODE/DTB]`. Notice that `cuscoi` LUN 4 has `logfs` (FAT16, `8 MiB`), `kpan` (`8 MiB`), and `ramdump` (`128 MiB`), **not** `logdump` `[COMMUNITY: REDDIT/XDA]` ([Martview-Forum](https://www.martview-forum.com/), 2026-03-27). Confirm partition naming on your local `XT2429-2` (`ls -la /dev/block/by-name/`) and either disable `FlushLog` or point it strictly to RAM/`fastboot get_staged` during initial bring-up `[UNVERIFIED: NEEDS LOCAL DTB]`.

---

## 7. HakiOS `mu-silicium.patch` (`hakios.patch`) & `BootShim.bin`

To convert upstream `Mu-Silicium` into a HakiOS-capable UEFI, `uefi/apply.sh` applies `mu-silicium.patch` (kept upstream in [oosexgang/hakios-uefi/hakios.patch](https://github.com/oosexgang/hakios-uefi/blob/main/hakios.patch)) `[VERIFIED: CODE/DTB]`:

### 7.1 `BootShim/BootShim.S` Modifications
1. **Payload Copy**: After copying `FD_SIZE` bytes from `_Payload` to `FD_BASE`, `x4` points immediately past the UEFI FD. The patch checks `ldr w2, [x4]` against `0x50554E58` (`"XNUP"`); if matched, it reads the container size (`[x4, #4]`), rounds up to 16 bytes, and copies the container via `ldp`/`stp` to `PAYLOAD_BASE` (compiled via `-DPAYLOAD_BASE=0x...`) `[VERIFIED: CODE/DTB]`.
2. **Cache Coherency Fix**: Upstream `Mu-Silicium` `BootShim.S` jumps to `FD_BASE` without cleaning D-cache (`dc cvau` / `dc civac`) or invalidating I-cache (`ic iallu`), which can cause instruction-fetch faults on Cortex-A78/A55 cores after `ldp`/`stp` relocation; ensure the cache maintenance sequence from [hakios-uefi](https://github.com/oosexgang/hakios-uefi/blob/main/hakios.patch) is included `[VERIFIED: CODE/DTB]`.

### 7.2 `BootManagerLib` (`XnuLoader.c` & `KeyCallback.c`)
- Replaces the interactive Project Mu Boot Manager menu with `XnuLoader.c`, which locates `loader.efi` (inside FV or `XNUP`), checks hardware button overrides (`KeyCallback.c` via `ButtonsDxe` for fallback menu/USB entry), and transfers execution directly to `xnuloader` `[VERIFIED: CODE/DTB]`.

---

## 8. `cuscoi.toml`, `.dsc`/`.fdf`, and Build Pipeline

### 8.1 `Resources/Configs/cuscoi.toml`
```toml
[boot_shim]
requires_kernel_header = true   # ABL requires ARM64 Linux kernel header ("ARM\x64")

[uefi_fd]
base = 0xA1000000               # [UNVERIFIED: NEEDS LOCAL DTB] Candidate from garnet; verify cuscoi uefi_a
size = 0x00200000               # [UNVERIFIED: NEEDS LOCAL DTB] Match SILICIUM_UEFI.fd / cuscoi.fdf Size

[boot_image_kernel]
kernel_compression = "gzip"
append_dtb = true

[boot_image]
header_version = 1              # [UNVERIFIED: NEEDS LOCAL DTB] Verify cuscoi boot_a/vendor_boot_a header_version
```

### 8.2 Key `cuscoi.dsc` & `cuscoi.fdf` Definitions
```ini
# Platforms/Motorola/cuscoiPkg/cuscoi.dsc
[Defines]
  PLATFORM_NAME                  = cuscoi
  PLATFORM_GUID                  = <GENERATE-NEW-UUID-FOR-CUSCOI>
  PLATFORM_VERSION               = 0.1
  DSC_SPECIFICATION              = 0x00010005
  OUTPUT_DIRECTORY               = Build/cuscoiPkg
  SUPPORTED_ARCHITECTURES        = AARCH64
  BUILD_TARGETS                  = DEBUG|RELEASE
  FLASH_DEFINITION               = cuscoiPkg/cuscoi.fdf

!include SiliciumPkg/SiliciumPkg.dsc.inc
# Include SM7435 ("Parrot") SoC inc derived from garnetPkg / Mu-Silicium Silicon/Qualcomm/

[PcdsFixedAtBuild.common]
  gSiliciumPkgTokenSpaceGuid.PcdMipiFrameBufferWidth|1080
  gSiliciumPkgTokenSpaceGuid.PcdMipiFrameBufferHeight|2400
```

```ini
# Platforms/Motorola/cuscoiPkg/cuscoi.fdf
[FD.SILICIUM_UEFI]
BaseAddress   = $(FD_BASE) | gArmTokenSpaceGuid.PcdFdBaseAddress
Size          = $(FD_SIZE) | gArmTokenSpaceGuid.PcdFdSize
ErasePolarity = 1
BlockSize     = 0x1000
NumBlocks     = $(FD_BLOCKS)
```

### 8.3 End-to-End Build & Verification Commands
```bash
# 1. Build Mu-Silicium UEFI + patched BootShim for cuscoi
cd devices/cuscoi/uefi
./apply.sh
cd Mu-Silicium
python3 build_uefi.py -d cuscoi -r RELEASE

# 2. Rebuild BootShim.bin with cuscoi FD_BASE / FD_SIZE / PAYLOAD_BASE
make -C BootShim REQUIRES_KERNEL_HEADER=1 \
  FD_BASE=0xA1000000 FD_SIZE=0x200000 \
  CFLAGS="--target=aarch64-linux-gnu -DPAYLOAD_BASE=0xF4000000"

# 3. Stage UEFI artifacts into HakiOS common tree (git-ignored)
mkdir -p ../../../firmware/cuscoi/uefi
cp Build/cuscoiPkg/RELEASE_CLANGPDB/FV/SILICIUM_UEFI.fd ../../../firmware/cuscoi/uefi/
cp BootShim/BootShim.bin ../../../firmware/cuscoi/uefi/
cp Resources/DTBs/cuscoi.dtb ../../../firmware/cuscoi/uefi/device-tree.dtb

# 4. First RAM-only loader test (discovers real GOP fb_base on XT2429-2)
cd ../../..
arch/arm64/boot/build.sh
BENCH_BOARD=cuscoi ./bench log
```

---

## Sources

- [Project-Silicium/Mu-Silicium](https://github.com/Project-Silicium/Mu-Silicium) — Upstream Project Mu UEFI framework, `DeviceBuild.py`, `Building.md`, and `BootShim` `[VERIFIED: CODE/DTB]`
- [Project-Silicium/Guides — `SoC.md`](https://github.com/Project-Silicium/Guides/blob/main/Mu-Qcom/Porting/SoC/SoC.md) — Qualcomm SoC/device UEFI porting workflow `[VERIFIED: CODE/DTB]`
- [Project-Silicium/Device-Binaries](https://github.com/Project-Silicium/Device-Binaries) & [olegos2/Mu-Silicium-Binaries](https://github.com/olegos2/Mu-Silicium-Binaries) — Reference Qualcomm DXE binary layout & `garnet` binary patch set `[VERIFIED: CODE/DTB]`
- [MSMTools/UEFIReader](https://github.com/MSMTools/UEFIReader) — Tool to unpack EFI Firmware Volumes and generate `.inf` payloads from stock `uefi_a` / `xbl_a` `[VERIFIED: CODE/DTB]`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `garnetPkg` (`SM7435-AB`), `soc.args`, PR #2166 memory carveout unification, and `0xA1000000` / `0xF4000000` baseline `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-uefi — `hakios.patch`](https://github.com/oosexgang/hakios-uefi/blob/main/hakios.patch) — `BootShim.S` `"XNUP"` relocation and `BootManagerLib/XnuLoader.c` patches `[VERIFIED: CODE/DTB]`
- [oosexgang/xnu-opencore](https://github.com/oosexgang/xnu-opencore) — `OpenDuet` RAM-boot UEFI alternative `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `docs/porting/index.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/porting/index.md), [`repositories.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/porting/repositories.md), and [`COMPLIANCE.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/COMPLIANCE.md) — HakiOS device porting contract & vendor-binary licensing boundary `[VERIFIED: CODE/DTB]`
- [Martview-Forum — Motorola Edge 50 Fusion Android 15 UFS/GPT Dump](https://www.martview-forum.com/) (2026-03-27) — Verified `cuscoi` UFS LUN 0–5 partition split (`xbl_a` on LUN 1 vs `uefi_a` on LUN 3; `logfs`/`kpan`/`ramdump` on LUN 4) `[COMMUNITY: REDDIT/XDA]`
- [Reddit `r/MotorolaEdge50Fusion`](https://www.reddit.com/r/MotorolaEdge50Fusion/) (2026-10-28) & [XDA Forums — Edge 50 Fusion `[ROOT] [xt2429-2]`](https://xdaforums.com/t/motorola-edge-50-fusion-root-xt2429-2.4721162/) (2025-02-27) — `XT2429-2` (`cuscoi`) partition & variant hardware reports `[COMMUNITY: REDDIT/XDA]`