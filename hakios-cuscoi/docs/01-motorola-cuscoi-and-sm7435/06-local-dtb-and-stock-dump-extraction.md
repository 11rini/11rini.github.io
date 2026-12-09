# Motorola ABL/DTBO Quirks & Local DTB Extraction Runbook (`XT2429-2` / `cuscoi`)

> **Target:** Motorola Edge 50 Fusion EU/Poland **`XT2429-2`** (`cuscoi`, `SM7435-AB`, `qcom,msm-id = <613 0x10000>`, `qcom,board-id = <0x44 0x9000>`).  
> **Scope:** Documents Motorola-specific ABL/DTBO/memory-carveout quirks uncovered across [`01`](./01-cuscoi-hardware-blueprint.md)–[`05`](./05-community-intel-and-edge-cases.md) and provides the deterministic extraction runbook to close all `[UNVERIFIED: NEEDS LOCAL DTB]` items before UEFI compilation.

---

## 1. Critical Motorola `cuscoi` Bootloader & DTB Quirks

### 1.1 `mpss_region` vs. `video_region` Reserved-Memory Overlap Anomaly

Cross-checking base `parrot-reserved-memory.dtsi` against `cuscoi` DTBO `01_dtbdump_amxbr.dts` reveals an **apparent 6 MiB overlap** in source DTS that must be resolved on live hardware before authoring `cuscoiPkg/Library/MemoryMapLib/MemoryMapLib.c`:

| Region | Base `parrot-reserved-memory.dtsi` | `cuscoi` DTBO (`fragment@61`) | Effective Range | Conflict / Verification Required |
| :--- | :--- | :--- | :--- | :--- |
| `mpss_region@8bc00000` | `0x8bc00000` (`0x0e600000` = 230 MiB, ends `0x9a200000`) | **`0x0f000000` (240 MiB)** | `0x8bc00000` – `0x9ac00000` | Overlaps `0x9a200000`–`0x9a900000` in unmerged DTS `[VERIFIED: CODE/DTB]` ([parrot-cusco-common-overlay.dtsi](https://github.com/Moto-SM7435-Devs/android_kernel_motorola_sm7435-devicetrees/blob/android-16/qcom/parrot-cusco-common-overlay.dtsi#L52-L54), [01_dtbdump_amxbr.dts](https://github.com/Moto-SM7435-Devs/motorola_cuscoi_dump_old/blob/user-16-VUUI35HV-W1-ST23-06a6c6-release-keys/dtbo/dts/01_dtbdump_amxbr.dts#L3671-L3677)) |
| `video_region@9a200000` | `0x9a200000` (`0x00700000` = 7 MiB) | Unchanged in `amxbr` DTBO | `0x9a200000` – `0x9a900000` | Must verify post-ABL merged `/sys/firmware/fdt` to see whether ABL relocates `video_region` or rejects/trims the overlap `[UNVERIFIED: NEEDS LOCAL DTB]` (`/sys/firmware/fdt`, `/proc/iomem`) |

### 1.2 ABL `ufdt` Overlay Merge & Boot Header v4 Constraints

| Quirk | Observed Mechanism | Consequence for HakiOS `fastboot boot` | Provenance |
| :--- | :--- | :--- | :--- |
| **ABL `ufdt` `ApplyOverlay` Failure** | Stock Qualcomm/Motorola `abl` merges overlays from `dtbo_<slot>` onto the DTB in `vendor_boot_<slot>` (or appended to a `fastboot boot` image) matching `qcom,msm-id` (`<0x265 0x10000>`) and `qcom,board-id` (`<0x44 0x9000>`). | Packing a stripped or `garnet` DTB into `boot.img` causes `ApplyOverlay: ufdt apply overlay failed` and a ~3 s reboot back to fastboot. | `[COMMUNITY: REDDIT/XDA]` ([hakios-xnu-kernel#26, 2026-10-27](https://github.com/oosexgang/hakios-xnu-kernel/issues/26)), `[VERIFIED: CODE/DTB]` ([01_dtbdump_amxbr.dts](https://github.com/Moto-SM7435-Devs/motorola_cuscoi_dump_old/blob/user-16-VUUI35HV-W1-ST23-06a6c6-release-keys/dtbo/dts/01_dtbdump_amxbr.dts#L7-L10)) |
| **Boot Header v4 & A14/A15 vs. A16 Split** | `cuscoi` enforces `BOARD_BOOT_HEADER_VERSION := 4`; A14/A15 store ramdisk inside `boot.img` (`ramdisk_sz ~1.38 MB`), while A16 (`W1UUIS36H`) zeroes `boot.img` `ramdisk_sz=0` and moves ramdisk to `init_boot.img`. | Header v4 requires `text_offset = 0` in the `Image` header and skips passing `boot.img` ramdisk directly to custom payloads; stage `XNUP` behind `BootShim`/`SILICIUM_UEFI.fd` (or `xnu-opencore`) and never `fastboot boot` `init_boot.img`. | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)), `[COMMUNITY: REDDIT/XDA]` ([PR #57, 2026-11-06](https://github.com/oosexgang/hakios-xnu-kernel/pull/57)) |
| **"Dirty" ABL Fastboot State** | Entering fastboot via hardware keys or after a kernel panic leaves ABL's `fastboot boot` load state dirty (`Load Error`). | Always issue `fastboot reboot-bootloader` cleanly before `fastboot boot`. | `[COMMUNITY: REDDIT/XDA]` ([hakios-xnu-kernel#26, 2026-10-27](https://github.com/oosexgang/hakios-xnu-kernel/issues/26)) |
| **Three-Way `cusco*` Identity Collision** | `cusco` (`XT2429-1`, `SM6450`), `cuscoi` (`XT2429-2`, `SM7435-AB`), and `cuscoi_g25` (`XT2531-2` Moto G96 5G, `SM7435`, also sets `ro.product.device=cuscoi`) share naming/trees. | Verify `ro.boot.hardware.sku=XT2429-2` and `ro.hardware.egl=adreno` + kernel `6.6.x`/`5.10.x` before trusting any extracted blob or DTB. | `[COMMUNITY: REDDIT/XDA]` ([kernel-msm#869, 2026-08-14](https://github.com/MotorolaMobilityLLC/kernel-msm/issues/869), [kernel-msm#903, 2026-11-14](https://github.com/MotorolaMobilityLLC/kernel-msm/issues/903)) |

---

## 2. Verification & Extraction Pipeline

```mermaid
flowchart LR
    SKU["1. Gate Device Identity<br/>XT2429-2 / SM7435-AB / cid 0x0032"] --> DUMP["2. Dump Live FDT & Sysfs<br/>/sys/firmware/fdt, cmdline, memblock"]
    DUMP --> PART["3. Pull Boot/Firmware Partitions<br/>boot, vendor_boot, dtbo, uefi, modem"]
    PART --> RESOLVE["4. Resolve All UNVERIFIED Rows<br/>Panel, Touch, GPU HBB, OIS, TZ Carveouts"]
    RESOLVE --> UEFI["5. Generate cuscoiPkg & board.dts<br/>MemoryMapLib.c + DXE FV + soc.args"]
```

---

## 3. Non-Destructive Local Extraction Commands

Run from a host connected to the target **`XT2429-2`** (with ADB root or booted into a temporary custom recovery via `fastboot boot recovery_cuscoi.img` — zero UFS writes):

### 3.1 Gate 1 — Fastboot & Device Identity Check

```bash
# Confirm exact XT2429-2 (cuscoi) hardware before dumping
fastboot getvar product          # Expected: cuscoi (NOT cusco)
fastboot getvar sku              # Expected: XT2429-2
fastboot getvar cid              # Expected: 0x0032 (RETEU Retail)
fastboot getvar securestate      # Check locked/unlocked & HAB state
fastboot getvar version-bootloader
fastboot oem memmap              # Record UEFI/ABL physical memory map if exposed
```

### 3.2 Gate 2 — Live Merged FDT, CPU/RAM/UFS & Panel/Touch Probe (`adb shell`)

```bash
mkdir -p ./cuscoi_local_dump && cd ./cuscoi_local_dump

# 1. Pull post-ABL merged Flattened Device Tree (resolves mpss_region vs video_region & carveouts)
adb exec-out "cat /sys/firmware/fdt" > live_merged.dtb
dtc -I dtb -O dts -o live_merged.dts live_merged.dtb

# 2. Boot cmdline, active panel supplier (tm vs csot), and memory map
adb shell "cat /proc/cmdline" > cmdline.txt
adb shell "cat /proc/device-tree/chosen/mmi,panel_name 2>/dev/null; echo" > panel_name.txt
adb shell "cat /proc/iomem" > iomem.txt
adb shell "cat /sys/kernel/debug/memblock/reserved 2>/dev/null" > memblock_reserved.txt

# 3. CPU MIDR / ISA features / exact L1-L3 cache byte sizes
adb shell "cat /proc/cpuinfo" > cpuinfo.txt
adb shell "grep -H . /sys/devices/system/cpu/cpu*/cache/index*/{level,type,size} 2>/dev/null" > cpu_caches.txt

# 4. DRAM & UFS 2.2 flash vendor + Adreno 710 highest-bank-bit
adb shell "ls /dev/block/by-name/ -l" > by_name.txt
adb shell "grep -H . /sys/devices/platform/soc/1d84000.ufshc/string_descriptors/* 2>/dev/null" > ufs_vendor.txt
adb shell "xxd -p /proc/device-tree/soc/qcom,kgsl-3d0/qcom,highest-bank-bit 2>/dev/null" > gpu_hbb.txt

# 5. Active Touch, UDFPS, Audio PA, Charger & Camera OIS/VCM runtime probe
adb shell "cat /proc/bus/input/devices" > input_devices.txt
adb shell "cat /mnt/vendor/persist/fps/vendor_id 2>/dev/null; ls -l /dev/goodix_fp /dev/jiiov_fp 2>/dev/null" > udfps.txt
adb shell "ls /sys/class/power_supply/ /proc/asound/" > power_audio.txt
adb shell "dmesg | grep -iE 'vtdr6115|goodix|focaltech|jiiov|anc_fps|fs19xx|smb1394|glink_charger|ois|actuator|cam_sensor'" > dmesg_hw.txt
```

### 3.3 Gate 3 — Subsystem Firmware & UEFI DXE Extraction

```bash
# 6. Inventory exact split ELF segment counts (.bXX) and touch/audio/GPU blobs
adb shell "ls -1 /vendor/firmware_mnt/image/ | grep -E '^(adsp|cdsp|modem|ipa_fws)'" > firmware_mnt_list.txt
adb shell "ls -1 /vendor/firmware_mnt/image/adrastea/ /vendor/bt_firmware/image/ /vendor/firmware/" > firmware_list.txt
adb shell "ls -1 /vendor/lib64/camera/com.qti.sensormodule.mot_cusco_*" > camera_sensormodules.txt

# 7. Extract Camera sensormodule & UEFI/ABL partitions for DXE/CFG inspection (slot A stock)
adb exec-out "dd if=/dev/block/by-name/uefi_a bs=4096 2>/dev/null" > uefi_a.img
adb exec-out "dd if=/dev/block/by-name/abl_a bs=4096 2>/dev/null" > abl_a.img
adb exec-out "dd if=/dev/block/by-name/vendor_boot_a bs=4096 2>/dev/null" > vendor_boot_a.img
adb exec-out "dd if=/dev/block/by-name/dtbo_a bs=4096 2>/dev/null" > dtbo_a.img
```

---

## 4. `[UNVERIFIED: NEEDS LOCAL DTB]` Resolution Matrix

| Target Unknown (from `01`–`05`) | Extracted Artifact to Inspect | Action Once Resolved |
| :--- | :--- | :--- |
| **`mpss_region` vs. `video_region` overlap + XBL/UEFI carveouts** | `live_merged.dts` (`reserved-memory`), `iomem.txt`, `memblock_reserved.txt`, `fastboot oem memmap` | Lock exact non-overlapping `MemoryMapLib.c` `Kernel` (`SYS_MEM`), `XNU Payload`, and `PIL Reserved` ranges for `cuscoiPkg`. |
| **Active DSI Panel Supplier & 60/90Hz Byte Clocks** | `panel_name.txt`, `cmdline.txt` (`msm_drm.dsi_display0=`), `/sys/kernel/debug/dri/0/` | Select `tm_vtdr6115` vs. `csot_vtdr6115` timings and lock `SimpleFbDxe` / `MiniIOMobileFramebuffer` / `CA_HEARTBEAT_RATE`. |
| **Touch IC & FW Hash** | `input_devices.txt`, `dmesg_hw.txt`, `firmware_list.txt` (`goodix-*-gt9916-*-cuscoi.bin`) | Confirm `goodix,gt9916` (`CONFIG_HAKIOS_GOODIX=y`), `rst=131`, `irq=65`, `iovdd=126`, `avdd=L28B`. |
| **Adreno 710 `highest-bank-bit` & Firmware** | `gpu_hbb.txt`, `firmware_list.txt` (`a710_sqe.fw`, `gmu_gen70000.bin`, `a710_zap.*`) | Set `adreno_hbb` (`14` vs `15`) and copy exact ZAP/GMU/SQE binaries for HakiOS. |
| **CPU Cache Sizes & EL1 Feature Registers** | `cpu_caches.txt`, `cpuinfo.txt` | Record exact L1/L2/L3 cache sizes and `Features` string confirming no `paca`/`mte`/`bti`. |
| **UEFI DXE & Charger Config (`PM7250B` + `SMB1394`)** | `uefi_a.img` (unpack via `UEFITool` / `uefi-firmware-parser`) | Extract `cuscoi`-signed `QcomChargerCfg.cfg`, `SecParti.cfg`, `PmicDxeLa.inf`, `QcomChargerDxeLA.inf` for `cuscoiPkg`. |
| **Camera OIS/VCM Slave IDs & Optical UDFPS Vendor** | `camera_sensormodules.txt`, `dmesg_hw.txt`, `udfps.txt` | Identify VCM/OIS IC (`DW9781C`/`DW9784`/`AW86006`) and installed UDFPS (`jiiov` vs `goodix`) for Phase 06. |
| **Split PIL `.bXX` Segment Counts & Camera CCI Nodes** | `firmware_mnt_list.txt`, `live_merged.dts` (`qcom,cam-*`) | Stage complete `adsp*`, `cdsp*`, `modem.*`, `ipa_fws*` segments and close missing `kernel-camera-devicetree` `u2uans34` gap. |

---

## Sources

- [Hardware Blueprint (`01-cuscoi-hardware-blueprint.md`)](./01-cuscoi-hardware-blueprint.md)
- [SM7435-AB Memory Map (`02-sm7435-parrot-soc-memory-map.md`)](./02-sm7435-parrot-soc-memory-map.md)
- [HakiOS `garnet` vs. `cuscoi` Diff (`03-hakios-garnet-vs-cuscoi-diff.md`)](./03-hakios-garnet-vs-cuscoi-diff.md)
- [Bootloader, Partitions & Recovery (`04-bootloader-partitions-and-recovery.md`)](./04-bootloader-partitions-and-recovery.md)
- [Community Intel & Edge Cases (`05-community-intel-and-edge-cases.md`)](./05-community-intel-and-edge-cases.md)
- [Moto-SM7435-Devs/motorola_cuscoi_dump_old (`01_dtbdump_amxbr.dts`)](https://github.com/Moto-SM7435-Devs/motorola_cuscoi_dump_old/blob/user-16-VUUI35HV-W1-ST23-06a6c6-release-keys/dtbo/dts/01_dtbdump_amxbr.dts)
- [Moto-SM7435-Devs/android_kernel_motorola_sm7435-devicetrees (`parrot-cusco-common-overlay.dtsi`)](https://github.com/Moto-SM7435-Devs/android_kernel_motorola_sm7435-devicetrees/blob/android-16/qcom/parrot-cusco-common-overlay.dtsi)
- [RETEU Android 16 Official Firmware (`XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3`)](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)
- [oosexgang/hakios-xnu-kernel Issues & PRs (`#26`, `#57`)](https://github.com/oosexgang/hakios-xnu-kernel/issues/26)
- [MotorolaMobilityLLC/kernel-msm Issues (`#869`, `#903`)](https://github.com/MotorolaMobilityLLC/kernel-msm/issues/869)
