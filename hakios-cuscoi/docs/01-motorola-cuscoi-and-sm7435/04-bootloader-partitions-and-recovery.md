# Bootloader, Partition Layout, Stock Firmware & Anti-Brick Recovery (`XT2429-2` / `cuscoi`)

> **Hardware Target:** Motorola Edge 50 Fusion **EU/Poland `XT2429-2`** (codename `cuscoi` / `cuscoi_g`, Qualcomm `SM7435-AB` / `SM_NETRANI7`, Adreno 710, UFS 2.2/3.1 4096-byte logical blocks).
> **Strict Exclusion:** **NEVER** flash or cross-reference `XT2429-1` (`cusco`, Qualcomm `SM6450` / `SM_NETRANI`). See [Section 3.3](#33-cuscoi-vs-cusco-cross-flash-hazard).

---

## 1. UFS Multi-LUN & A/B Dynamic Partition Table

### 1.1 Physical UFS LUN Topology

Verified directly from `gpt.bin` (`gpt.default.xml` + `gpt_main0.bin`..`gpt_main5.bin`) in the official RETEU `XT2429-2_CUSCOI_RETEU` packages ([RETEU A14](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_14_U2UUIS34.40-108-3-2_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip), [RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) and `singleimage.bin` (`default.xml`) inside [blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip):

| UFS LUN | Block Node (Typical) | Provisioned Size | `bBootLunID` | Role (`default.xml` `desc`) | Provenance |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **LUN 0** (`partition:0`) | `/dev/block/sda` | 16,384 KiB (16 MiB) | `0` | Factory Provisioned RW (`hw`, `ddr`) | `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)) |
| **LUN 1** (`partition:1`) | `/dev/block/sdb` | 8,192 KiB (8 MiB) | `1` | Boot A (`xbl_a`, `xbl_config_a`, `shrm_a`, `apdp`) | `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)) |
| **LUN 2** (`partition:2`) | `/dev/block/sdc` | 8,192 KiB (8 MiB) | `2` | Boot B (`xbl_b`, `xbl_config_b`, `shrm_b`, `apdpb`) | `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)) |
| **LUN 3** (`partition:3`) | `/dev/block/sdd` | 1,228,800 KiB (1,200 MiB) | `0` | System A (27 Slot-A firmware/boot/modem partitions) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| **LUN 4** (`partition:4`) | `/dev/block/sde` | `LUNtoGrow="4"` (fills remaining UFS) | `0` | Data RW (calibration, `persist`, `super`, `userdata`) | `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)) |
| **LUN 5** (`partition:5`) | `/dev/block/sdf` | 1,228,800 KiB (1,200 MiB) | `0` | System B (27 Slot-B mirror of LUN 3) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |

> [!NOTE]
> All 6 LUN GPTs use **4096-byte logical sectors** (`bLogicalBlockSize="0x0c"`, `4096` bytes/LBA) and are identical across Android 14 (`U2UUIS34.40-108-3-2`) and Android 16 (`W1UUIS36H.110-51-1-3`) RETEU `gpt.bin` images (`211,712` bytes) `[VERIFIED: CODE/DTB]` ([RETEU A14](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_14_U2UUIS34.40-108-3-2_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip), [RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)). Exact `/dev/block/sd[a-f]` kernel letter assignment at runtime should still be confirmed locally:
> ```bash
> adb shell "ls -l /dev/block/by-name/ /dev/block/bootdevice/by-name/"
> adb shell "for d in /dev/block/sd?; do echo === \$d ===; sgdisk --print \$d; done"
> ```
> `[UNVERIFIED: NEEDS LOCAL DTB]` (Runtime `/dev/block/sdX` symlinks and total `userdata` capacity per SKU).

### 1.2 Complete GPT Partition Map (`gpt_main0.bin`–`gpt_main5.bin`)

#### LUN 0 (`gpt_main0.bin`), LUN 1 (`gpt_main1.bin` — Boot A), & LUN 2 (`gpt_main2.bin` — Boot B)

| LUN | Partition | LBA Range (4 KiB) | Exact Size (Bytes) | Human Size | Role / Sub-image Mapping | Provenance |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **LUN 0** | `hw` | `32..2079` | `8,388,608` | 8 MiB | Motorola hardware/board config (`utags`-adjacent) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| **LUN 0** | `ddr` | `2080..2335` | `1,048,576` | 1 MiB | LPDDR training parameters (wiped on `flashfile.xml` / blankflash) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| **LUN 1 / 2** | `xbl_a` / `xbl_b` | `32..1311` | `5,242,880` | 5 MiB | Primary Bootloader (`xbl_s.melf`) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| **LUN 1 / 2** | `xbl_config_a` / `xbl_config_b` | `1312..1439` | `524,288` | 512 KiB | XBL device configuration (`xbl_config.elf`) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| **LUN 1 / 2** | `shrm_a` / `shrm_b` | `1440..1471` | `131,072` | 128 KiB | Shared Resource Manager (`shrm.elf`) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| **LUN 1 / 2** | `apdp` / `apdpb` | `1472..1535` | `262,144` | 256 KiB | Qualcomm Debug Policy (erased in stock `flashfile.xml`) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |

#### LUN 3 (`gpt_main3.bin` — Slot A) & LUN 5 (`gpt_main5.bin` — Slot B)

Every partition below exists identically on **LUN 3** (`_a`) and **LUN 5** (`_b`) at identical LBAs `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)):

| Partition (`_a` / `_b`) | LBA Range (4 KiB) | Exact Size (Bytes) | Human Size | Source Image / Role | Provenance |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `uefi_a/b` | `32..1311` | `5,242,880` | 5 MiB | `uefi.elf` (Qualcomm XBL Core UEFI DXE/BDS, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `xbl_ramdump_a/b` | `1312..1823` | `2,097,152` | 2 MiB | `XblRamdump.elf` (inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `aop_a/b` | `1824..1951` | `524,288` | 512 KiB | `aop.mbn` (Always-On Processor, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `aop_config_a/b` | `1952..2079` | `524,288` | 512 KiB | `aop_devcfg.mbn` (inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `tz_a/b` | `2080..3103` | `4,194,304` | 4 MiB | `tz.mbn` (Qualcomm TrustZone QSEE EL3/S-EL1, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `hyp_a/b` | `3104..5151` | `8,388,608` | 8 MiB | `hyp.mbn` (Qualcomm EL2 Hypervisor / Gunyah, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `storsec_a/b` | `5152..5183` | `131,072` | 128 KiB | `storsec.mbn` (UFS RPMB/Storage Security TA, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `devcfg_a/b` | `5184..5215` | `131,072` | 128 KiB | `devcfg.mbn` (TZ Device Config, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `keymaster_a/b` | `5216..5343` | `524,288` | 512 KiB | `keymaster.mbn` (KeyMint/Keymaster TA, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `prov_a/b` | `5344..5407` | `262,144` | 256 KiB | `prov64.mbn` (Provisioning TA, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `abl_a/b` | `5408..5663` | `1,048,576` | 1 MiB | `abl.elf` (Android Bootloader UEFI app / fastbootd trigger, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `cpucp_a/b` | `5664..5919` | `1,048,576` | 1 MiB | `cpucp.elf` (CPU Control Processor firmware, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `qupfw_a/b` | `5920..5939` | `81,920` | 80 KiB | `qupfw.elf` (QUPv3 SPI/I2C/UART SE firmware, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `uefisecapp_a/b` | `5940..6451` | `2,097,152` | 2 MiB | `uefi_sec.mbn` (UEFI Security App, inside `bootloader.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `vbmeta_a/b` | `6452..6467` | `65,536` | 64 KiB | `vbmeta.img` (AVB2 root descriptor; **no `vbmeta_vendor` exists on `cuscoi`**) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `vbmeta_system_a/b` | `6468..6483` | `65,536` | 64 KiB | `vbmeta_system.img` (AVB2 chained vbmeta for `system`, `system_ext`, `product`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `fsg_a/b` | `6496..39263` | `134,217,728` | 128 MiB | `fsg.mbn` (Motorola Golden File System / modem EFS defaults, mounted `/vendor/fsg`) | `[VERIFIED: CODE/DTB]` ([fstab.qcom](https://github.com/moto-sm7435-dev/android_device_motorola_sm6450-common/blob/lineage-22.2/rootdir/etc/fstab.qcom)) |
| `modem_a/b` | `39264..140383` | `414,187,520` | 395 MiB | `NON-HLOS.bin` (Modem, ADSP, CDSP, WPSS, Wi-Fi/IPA firmware; `/vendor/firmware_mnt`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `bluetooth_a/b` | `140384..141407` | `4,194,304` | 4 MiB | `BTFM.bin` (BT/FM firmware; `/vendor/bt_firmware`) | `[VERIFIED: CODE/DTB]` ([fstab.qcom](https://github.com/moto-sm7435-dev/android_device_motorola_sm6450-common/blob/lineage-22.2/rootdir/etc/fstab.qcom)) |
| `dsp_a/b` | `141408..157791` | `67,108,864` | 64 MiB | `dspso.bin` (DSP dynamic shared objects; `/vendor/dsp`) | `[VERIFIED: CODE/DTB]` ([fstab.qcom](https://github.com/moto-sm7435-dev/android_device_motorola_sm6450-common/blob/lineage-22.2/rootdir/etc/fstab.qcom)) |
| `logo_a/b` | `157792..165983` | `33,554,432` | 32 MiB | `logo.bin` (Boot splash & fastboot/unlocked warning bitmaps) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `boot_a/b` | `165984..190559` | `100,663,296` | 96 MiB | `boot.img` (Header v4: kernel+ramdisk on A14/A15; kernel-only `ramdisk_sz=0` on A16) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `init_boot_a/b` | `190560..192607` | `8,388,608` | 8 MiB | `init_boot.img` (Header v4: unused on A14/A15; holds `2,455,272`-byte generic ramdisk on A16) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `recovery_a/b` | `192608..225375` | `134,217,728` | 128 MiB | `recovery.img` (Header v4, `kernel_sz=0`; uses `boot_a/b` kernel + `vendor_boot_a/b` DTB) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `vendor_boot_a/b` | `225376..249951` | `100,663,296` | 96 MiB | `vendor_boot.img` (`VNDRBOOT` v4: DTB, vendor ramdisk/DLKM stage-1 modules, `bootconfig`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `dtbo_a/b` | `249952..256095` | `25,165,824` | 24 MiB | `dtbo.img` (Board-specific Device Tree Overlays; image size `24,117,248` B) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `pvmfw_a/b` | `256096..256351` | `1,048,576` | 1 MiB | Protected VM Firmware (Android AVF / Gunyah pKVM) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |

#### LUN 4 (`gpt_main4.bin` — Shared / Persistent / Dynamic `super` + `userdata`)

| Partition | LBA Range (4 KiB) | Exact Size (Bytes) | Human Size | Criticality / Role | Provenance |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ssd` | `32..33` | `8,192` | 8 KiB | Software Secure Data / keys metadata | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `persist` | `64..8255` | `33,554,432` | 32 MiB | **IRREPLACEABLE** factory sensor/DRM/Wi-Fi/BT/audio calibration (`/mnt/vendor/persist`) | `[VERIFIED: CODE/DTB]` ([fstab.qcom](https://github.com/moto-sm7435-dev/android_device_motorola_sm6450-common/blob/lineage-22.2/rootdir/etc/fstab.qcom)) |
| `prodpersist` | `8256..10303` | `8,388,608` | 8 MiB | **CRITICAL** Motorola product persistence (`/mnt/product/persist`, backed up in `singleimage.bin`) | `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)) |
| `misc` | `10304..10559` | `1,048,576` | 1 MiB | Bootloader Control Block (BCB) for `fastbootd`/recovery | `[VERIFIED: CODE/DTB]` ([fstab.qcom](https://github.com/moto-sm7435-dev/android_device_motorola_sm6450-common/blob/lineage-22.2/rootdir/etc/fstab.qcom)) |
| `frp` | `10560..10687` | `524,288` | 512 KiB | Factory Reset Protection & `oem_unlock` persistent flag | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `utags` / `utagsBackup` | `10688..10943` | `524,288` × 2 | 512 KiB × 2 | **CRITICAL** Motorola device SKU/CID/IMEI-adjacent hardware tags | `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)) |
| `cid` | `10944..10975` | `131,072` | 128 KiB | **CRITICAL** Motorola Customer ID (`0x0032` = Retail / RETEU) | `[VERIFIED: CODE/DTB]` ([signing-info.txt](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `metadata` | `10976..27359` | `67,108,864` | 64 MiB | FBE wrapped-key metadata (`/metadata/vold/metadata_encryption`) & OTA metadata | `[VERIFIED: CODE/DTB]` ([recovery.fstab](https://github.com/Motorola-Parrot/android_device_motorola_cuscoi-twrp/blob/android-12.1/recovery/root/system/etc/recovery.fstab)) |
| `kpan` | `27360..29407` | `8,388,608` | 8 MiB | Kernel panic dump store | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `carrier` | `29408..33407` | `16,384,000` | 15.625 MiB | Carrier customization (erased in stock `flashfile.xml`) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `flashfile.xml`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `modemst1` / `modemst2` | `33408..34943` | `3,145,728` × 2 | 3 MiB × 2 | **CRITICAL** Runtime modem EFS1/EFS2 (IMEI/NV calibration; erased on stock flash, regenerated from `fsg`+`fsc`) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `fsc` | `34944..34975` | `131,072` | 128 KiB | **CRITICAL** Modem File System Cookie (NEVER erase; backs `modemst1/2`) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `logfs` | `34976..37023` | `8,388,608` | 8 MiB | UEFI/XBL boot log FATFS | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `qmcs` | `37024..44703` | `31,457,280` | 30 MiB | Qualcomm Crash / Modem crash dump storage | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `devinfo` | `44704..44704` | `4,096` | 4 KiB | **CRITICAL** Device unlock/lock state & bootloader metadata (`ANDROID-BOOT!`) | `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)) |
| `pad3`, `limits`, `limits-cdsp`, `uefivarstore`, `connsec`, `tzsc`, `rtice`, `secdata`, `secdataBackup`, `spunvm`, `xbl_sc_logs`, `pad4` | `44705..53503` | `262,144`..`33,554,432` | 256 KiB..32 MiB | Qualcomm thermal limits, UEFI NVRAM (`uefivarstore`, 512 KiB), TZ security (`secdata` 28 KiB), SPU NVM (`spunvm` 32 MiB), XBL SC logs | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| `super` | `53504..2085119` | `8,321,499,136` | 7,936 MiB | Dynamic LP container (`BOARD_SUPER_PARTITION_SIZE := 8317304832` in LOS tree; `8,321,499,136` B in GPT) | `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip), [cuscoi BoardConfig.mk](https://github.com/moto-sm7435-dev/android_device_motorola_cuscoi/blob/lineage-22.2/BoardConfig.mk)) |
| `userdata` | `2085120..end` | Grown to LUN 4 end | ~110 / ~238 GiB | F2FS encrypted user data (`aes-256-xts:aes-256-cts:v2+inlinecrypt_optimized+wrappedkey_v0`) | `[VERIFIED: CODE/DTB]` ([recovery.fstab](https://github.com/Motorola-Parrot/android_device_motorola_cuscoi-twrp/blob/android-12.1/recovery/root/system/etc/recovery.fstab)) |

### 1.3 Dynamic Logical Partitions inside `super`

Defined in `moto-sm7435-dev/android_device_motorola_cuscoi` (`BoardConfig.mk`) and `sm6450-common` (`BoardConfigCommon.mk`, `fstab.qcom`):

- **Group:** `mot_dp_group` (LineageOS) / `qti_dynamic_partitions` (TWRP), max group size **`8,313,110,528` bytes** (`BOARD_SUPER_PARTITION_SIZE - 4 MiB` metadata reserve) `[VERIFIED: CODE/DTB]` ([cuscoi BoardConfig.mk](https://github.com/moto-sm7435-dev/android_device_motorola_cuscoi/blob/lineage-22.2/BoardConfig.mk#L60-L61)).
- **Logical A/B members:** `system_{a,b}`, `system_ext_{a,b}`, `product_{a,b}`, `vendor_{a,b}`, `vendor_dlkm_{a,b}` (ext4/erofs, `first_stage_mount`, AVB-protected via `vbmeta_system` and `vbmeta`) `[VERIFIED: CODE/DTB]` ([BoardConfigCommon.mk](https://github.com/moto-sm7435-dev/android_device_motorola_sm6450-common/blob/lineage-22.2/BoardConfigCommon.mk#L131-L132), [recovery.fstab](https://github.com/Motorola-Parrot/android_device_motorola_cuscoi-twrp/blob/android-12.1/recovery/root/system/etc/recovery.fstab#L38-L47)).
- Exact per-build logical partition byte extents: `[UNVERIFIED: NEEDS LOCAL DTB]` — inspect locally with `adb shell lpdump /dev/block/by-name/super`.

---

## 2. Bootloader Unlocking, Consequences & AVB/dm-verity

### 2.1 Official Motorola Unlock Procedure

Motorola uses a **token-gated `oem` unlock** rather than an open `fastboot flashing unlock` `[COMMUNITY: REDDIT/XDA]` ([Lenovo Forum](https://forums.lenovo.com/t5/MOTOROLA-Android-Developer-Community/OEM-bootloader-unlock-key/m-p/5253886)), `[VERIFIED: CODE/DTB]` ([AOSP Device State](https://source.android.com/docs/security/features/verifiedboot/device-state)):

1. Enable **Developer Options** → toggle **OEM unlocking** (`get_unlock_ability` = `1`) and **USB debugging** `[VERIFIED: CODE/DTB]` ([AOSP Device State](https://source.android.com/docs/security/features/verifiedboot/device-state)).
2. Reboot to bootloader and extract unlock token payload:
   ```bash
   adb reboot bootloader
   fastboot oem get_unlock_data
   ```
   Concatenate the 5 `(bootloader)` hex lines into one unbroken string (strip `(bootloader)` prefixes and whitespace) `[COMMUNITY: REDDIT/XDA]` ([Lenovo Forum](https://forums.lenovo.com/t5/MOTOROLA-Android-Developer-Community/OEM-bootloader-unlock-key/m-p/5253886)).
3. Submit the string on the [Motorola Bootloader Unlock Portal](https://en-us.support.motorola.com/app/standalone/bootloader/unlock-your-device-a) to receive a 20-character `UNIQUE_KEY` via email `[COMMUNITY: REDDIT/XDA]` ([Lenovo Forum](https://forums.lenovo.com/t5/MOTOROLA-Android-Developer-Community/OEM-bootloader-unlock-key/m-p/5253886)).
4. Execute unlock (triggers immediate factory wipe of `userdata`/`metadata`):
   ```bash
   fastboot oem unlock <UNIQUE_KEY>
   ```
   - **Command note:** `fastboot oem unlock <UNIQUE_KEY>` is Motorola's required command; `fastboot flashing unlock` without Motorola's OEM key is rejected by Motorola `abl` (`SM_NETRANI7`) `[COMMUNITY: REDDIT/XDA]` ([XDA Root Thread 2025-02-27](https://xdaforums.com/t/motorola-edge-50-fusion-root-xt2429-2.4721162/)).

### 2.2 Security, DRM & Hardware Keystore Consequences

| Subsystem | Unlocked State Effect on `cuscoi` | Reversible on Relock? | Provenance |
| :--- | :--- | :--- | :--- |
| **User Data & Warranty** | Mandatory `userdata`/`metadata` wipe; warranty voided per Motorola unlock agreement | Data unrecoverable; unlock history remains recorded in `cid`/`devinfo` / Motorola DB | `[COMMUNITY: REDDIT/XDA]` ([Lenovo Forum](https://forums.lenovo.com/t5/MOTOROLA-Android-Developer-Community/OEM-bootloader-unlock-key/m-p/5253886)) |
| **Verified Boot State** | `ro.boot.verifiedbootstate=orange`, `ro.boot.vbmeta.device_state=unlocked`; orange-state warning screen at every boot | Yes, only after flashing 100% signed stock firmware and relocking | `[VERIFIED: CODE/DTB]` ([AOSP Device State](https://source.android.com/docs/security/features/verifiedboot/device-state)) |
| **Widevine DRM** | Effectively drops to **Widevine L3** (480p/540p) in Netflix/Prime/Disney+ due to broken TEE secure-path attestation, even if *DRM Info* occasionally displays L1 | Typically restored only after 100% stock flash + relock (see hazard below) | `[COMMUNITY: REDDIT/XDA]` ([XDA Widevine Thread](https://xdaforums.com/t/widevine-drm-not-working-after-bootloader-unlock.4670735/)) |
| **StrongBox / KeyMint & Play Integrity** | Hardware-backed KeyMint attestation (`keymaster.mbn` / `uefisecapp`) fails verified boot lock check; `MEETS_DEVICE_INTEGRITY` and `MEETS_STRONG_INTEGRITY` fail | Restored only if stock verified boot is restored and relocked | `[COMMUNITY: REDDIT/XDA]` ([XDA Widevine Thread](https://xdaforums.com/t/widevine-drm-not-working-after-bootloader-unlock.4670735/)) |
| **Persistent Keys (`persist`)** | `persist` is **not** wiped by `oem unlock`, preserving factory Widevine/sensor calibration unless manually overwritten | — | `[VERIFIED: CODE/DTB]` ([RETEU A16 `flashfile.xml`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |

### 2.3 Bootloader Re-Locking Hard-Brick Hazard

> [!CAUTION]
> **NEVER** run `fastboot oem lock` or `fastboot flashing lock` while ANY partition on Slot A or Slot B contains modified, unsigned, Magisk-patched, LineageOS/HakiOS, or downgraded images.

When relocked, `abl` enforces strict AVB2/HAB signature verification across active-slot `boot`, `init_boot`, `vendor_boot`, `dtbo`, `recovery`, `vbmeta`, and `vbmeta_system` `[VERIFIED: CODE/DTB]` ([AOSP Device State](https://source.android.com/docs/security/features/verifiedboot/device-state)). A single signature mismatch locks fastboot (`flashing_locked`) while refusing to boot (`No valid operating system` / `AP Fastboot Flash Mode (Secure)`), locking you out of recovery without an authorized service center or matching-HAB blankflash `[COMMUNITY: REDDIT/XDA]` ([Reddit Brick Thread](https://www.reddit.com/r/motorola/comments/1o59tn0/motorola_edge_50_fusion_bricked_after_reverting/), [Reddit AP Fastboot](https://www.reddit.com/r/motorola/comments/1p5n4qs/help_motorola_edge_50_fusion_stuck_in_ap_fastboot/)).

### 2.4 AVB 2.0 & dm-verity Disable Commands

On `cuscoi`, `vbmeta` (`64 KiB`) and `vbmeta_system` (`64 KiB`) are the **only** AVB metadata partitions (`vbmeta_vendor` does **not** exist in GPT) `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)). When flashing unsigned/custom images on an unlocked bootloader:

```bash
# Disable dm-verity (flag bit 0) + AVB verification (flag bit 1) -> flags=3
fastboot --disable-verity --disable-verification flash vbmeta vbmeta.img
fastboot --disable-verity --disable-verification flash vbmeta_system vbmeta_system.img
```

Verified against AOSP `avbtool` (`AVB_VBMETA_IMAGE_FLAGS_VERIFICATION_DISABLED` / `--flags 3` in `cuscoi` TWRP & LineageOS `BoardConfig`) `[VERIFIED: CODE/DTB]` ([cuscoi-twrp BoardConfig.mk](https://github.com/Motorola-Parrot/android_device_motorola_cuscoi-twrp/blob/android-12.1/BoardConfig.mk#L135-L145), [AOSP dm-verity](https://source.android.com/docs/security/features/verifiedboot/dm-verity)).

---

## 3. Stock RETEU Firmware Pipeline, Anti-Rollback & Cross-Flash Hazard

### 3.1 Official RETEU (`XT2429-2`) Mirrors & Verified Builds

Primary community mirror: [`mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/) (and official Lenovo/Motorola **Software Fix**, formerly RSA) `[VERIFIED: CODE/DTB]`:

| Android | Build ID (`RETEU`, `cid50` / `0x0032`) | Archive Filename | Size (KiB) | Mirror Date | `HAB_SECURITY_VERSION` | `init_boot.img` Flashed? | Provenance |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **14** | `U2UUIS34.40-108-3-2` | `XT2429-2_CUSCOI_RETEU_14_U2UUIS34.40-108-3-2_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip` | `4,533,194` | `2024-11-23` | `8` | No (ramdisk in `boot.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A14](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_14_U2UUIS34.40-108-3-2_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| **15** | `V1UUIS35H.15-41-6-5-3` | `XT2429-2_CUSCOI_RETEU_15_V1UUIS35H.15-41-6-5-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip` | `4,960,725` | `2025-10-16` | `[UNVERIFIED: NEEDS LOCAL DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` | `[VERIFIED: CODE/DTB]` ([RETEU dir](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/)) |
| **15** | `V1UUI35H.15-41-6-16` | `XT2429-2_CUSCOI_RETEU_15_V1UUI35H.15-41-6-16_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip` | `5,048,318` | `2025-10-06` | `[UNVERIFIED: NEEDS LOCAL DTB]` | `[UNVERIFIED: NEEDS LOCAL DTB]` | `[VERIFIED: CODE/DTB]` ([RETEU dir](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/)) |
| **15** | `V1UUI35H.15-41-6-18` | `XT2429-2_CUSCOI_RETEU_15_V1UUI35H.15-41-6-18_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip` | `5,057,975` | `2025-11-18` | `18` | No (ramdisk in `boot.img`) | `[VERIFIED: CODE/DTB]` ([RETEU A15](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_15_V1UUI35H.15-41-6-18_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |
| **16** | `W1UUIS36H.110-51-1-3` | `XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip` | `5,631,980` | `2026-08-28` | `28` | **Yes** (`8,388,608` B; `boot.img` `ramdisk_sz=0`) | `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)) |

### 3.2 `flashfile.xml` vs `servicefile.xml` Flashing Sequence

Verified directly from `flashfile.xml` and `servicefile.xml` inside the RETEU A16 zip (`max-sparse-size="335544320"`, `cid_value="0x0032"`) `[VERIFIED: CODE/DTB]` ([RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)):

| Step | Fastboot Command | Target (`bootloader.img` / Partition) | `servicefile.xml` Delta |
| :--- | :--- | :--- | :--- |
| 1–2 | `fastboot getvar max-sparse-size` → `fastboot oem fb_mode_set` | Sets FB flashing flag in `utags`/`misc` | Identical |
| 3 | `fastboot flash partition gpt.bin` | Updates `partition:0`..`partition:5` (`gpt_main0..5.bin`) | Identical |
| 4 | `fastboot flash bootloader bootloader.img` | Unpacks `SINGLE_N_LONELY` → `tz`, `hyp`, `devcfg`, `keymaster`, `storsec`, `uefisecapp`, `prov`, `abl`, `aop`, `aop_config`, `qupfw`, `cpucp`, `shrm`, `uefi`, `xbl_ramdump`, `xbl_config`, `xbl` | Identical |
| 5–6 | `fastboot flash vbmeta vbmeta.img` → `vbmeta_system` | AVB2 descriptors | Identical |
| 7–10 | `flash modem NON-HLOS.bin` → `flash fsg fsg.mbn` → `erase modemst1` → `erase modemst2` | Modem + clean EFS regeneration from `fsg` (**`fsc` is NOT erased**) | Identical |
| 11–13 | `flash bluetooth BTFM.bin` → `flash dsp dspso.bin` → `flash logo logo.bin` | Subsystem firmware & boot splash | Identical |
| 14–18 | `flash boot boot.img` → (`flash init_boot init_boot.img` on A16+) → `flash vendor_boot vendor_boot.img` → `flash dtbo dtbo.img` → `flash recovery recovery.img` | Kernel, ramdisk, vendor ramdisk/DTB, DTBO, recovery | Identical |
| 19 | `fastboot flash super super.img_sparsechunk.0` .. `.19` (`.16` on A14, `.18` on A15) | Sparse dynamic partitions | Identical |
| 20–25 | `erase apdp` → `erase apdpb` → `erase carrier` → (**`erase userdata` → `erase metadata`**) → `erase ddr` | Clean debug policy, carrier, user data, DDR training | **`servicefile.xml` omits `erase userdata` & `erase metadata`** |
| 26 | `fastboot oem fb_mode_clear` | Clears fastboot mode flag | Identical |

### 3.3 `cuscoi` vs `cusco` Cross-Flash Hazard

Verified directly by comparing `singleimage.bin` XML manifests in `cuscoi` vs `cusco` blankflash/bootloader containers `[VERIFIED: CODE/DTB]`:

| Parameter | EU/Poland `XT2429-2` (`cuscoi`) | LATAM `XT2429-1` (`cusco`) | Provenance |
| :--- | :--- | :--- | :--- |
| **SoC / Marketing** | `SM7435-AB` (Snapdragon 7s Gen 2) | `SM6450` (Snapdragon 6 Gen 1) | `[VERIFIED: CODE/DTB]` ([RULES.md](../../RULES.md)) |
| **Motorola `cpu.name` Tag** | `SM_NETRANI7` (`product:cuscoi`) | `SM_NETRANI` | `[VERIFIED: CODE/DTB]` ([cuscoi blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip), [cusco blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cusco/blankflash/blankflash_cusco_retail_14_U2UUS34.40-64-1-5_rebuild.zip)) |
| **Board ID** | `1087` (`storage.type="UFS"`) | `1087` (`storage.type="UFS"`) | `[VERIFIED: CODE/DTB]` ([cuscoi blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip), [cusco blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cusco/blankflash/blankflash_cusco_retail_14_U2UUS34.40-64-1-5_rebuild.zip)) |
| **Cross-Flash Consequence** | **HARD BRICK RISK**: `cusco` `xbl_s.melf` / `ddr` / `tz` / `abl` / `blankflash` targets `SM_NETRANI` (`SM6450`), causing XBL/DDR initialization failure or EDL 9008 lockup if forced onto `cuscoi` | — | `[VERIFIED: CODE/DTB]` + `[COMMUNITY: REDDIT/XDA]` ([XDA Edge 50 Fusion](https://xdaforums.com/tags/motorola-edge-50-fusion/)) |

### 3.4 Anti-Rollback (ARB) & HAB Security Fuse Rules

1. **`HAB_SECURITY_VERSION` Progression:** `signing-info.txt` in official RETEU packages proves Motorola increments `HAB_SECURITY_VERSION` across major Android releases: **`8`** (A14 `U2UUIS34.40-108-3-2`) → **`18`** (A15 `V1UUI35H.15-41-6-18`) → **`28`** (A16 `W1UUIS36H.110-51-1-3`), with `enforce_anti_rollback_check_in_ota=true` `[VERIFIED: CODE/DTB]` ([RETEU A14](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_14_U2UUIS34.40-108-3-2_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip), [RETEU A15](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_15_V1UUI35H.15-41-6-18_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip), [RETEU A16](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip)).
2. **Qualcomm ELF ARB vs Motorola HAB:** Within `signing-info.txt`, `BOOTLOADER_ANTI_ROLLBACK_VER_SUM=000` (individual `abl.elf`, `tz.mbn`, `xbl_config.elf`, `uefi.elf` counters are `0x00`), while LineageOS `BoardConfig.mk` sets `BOARD_AVB_ROLLBACK_INDEX := 13` and `BOARD_AVB_VBMETA_SYSTEM_ROLLBACK_INDEX := 13` `[VERIFIED: CODE/DTB]` ([cuscoi BoardConfig.mk](https://github.com/moto-sm7435-dev/android_device_motorola_cuscoi/blob/lineage-22.2/BoardConfig.mk#L75-L76)).
3. **Downgrade Brick Rule:** Downgrading across `HAB_SECURITY_VERSION` boundaries (e.g., A15 → A14) triggers `"your device is hab version X and the firmware is Y"` / `Preflash validation failed` and wipes bootable slot priority when bootloader is locked `[COMMUNITY: REDDIT/XDA]` ([Lenovo Forum](https://forums.lenovo.com/t5/motorola-edge-50-fusion/Motorola-edge-50-fusion-cuscoi-bricked/m-p/5383070), [Reddit Downgrade Brick](https://www.reddit.com/r/motorola/comments/1o59tn0/motorola_edge_50_fusion_bricked_after_reverting/)).
4. **Local QFPROM Fuse Verification:** Exact blown QFPROM ARB fuse state on a given physical unit is `[UNVERIFIED: NEEDS LOCAL DTB]` — verify before any downgrade via `fastboot getvar all` (`version-bootloader`, `securestate`, `qe`, `cid`) and `adb shell cat /sys/devices/platform/soc/*qfprom*` (if exposed).

---

## 4. EDL 9008 Mode & Blankflash Availability (`cuscoi` / `SM7435-AB`)

### 4.1 EDL Entry Methods

| Method | Availability on `cuscoi` (`XT2429-2`) | Notes / Provenance |
| :--- | :--- | :--- |
| `adb reboot edl` | Works **only** when OS/recovery has ADB + authorized/unlocked state; blocked on locked/bricked boot | `[COMMUNITY: REDDIT/XDA]` ([Reddit AP Fastboot](https://www.reddit.com/r/motorola/comments/1p5n4qs/help_motorola_edge_50_fusion_stuck_in_ap_fastboot/)) |
| `fastboot oem edl` | **Blocked** when `flashing_locked` (`cid:0x0032`); requires Motorola factory auth or unlocked/custom trigger | `[COMMUNITY: REDDIT/XDA]` ([Reddit AP Fastboot](https://www.reddit.com/r/motorola/comments/1p5n4qs/help_motorola_edge_50_fusion_stuck_in_ap_fastboot/)) |
| **EDL Deep-Flash Cable** (D+/GND short) | Generally **ineffective** on modern `SM_NETRANI7` PBL unless combined with corrupted XBL or hardware testpoint | `[COMMUNITY: REDDIT/XDA]` ([Reddit AP Fastboot](https://www.reddit.com/r/motorola/comments/1p5n4qs/help_motorola_edge_50_fusion_stuck_in_ap_fastboot/)) |
| **Automatic 9008 Fallback** | Occurs if `xbl_a` & `xbl_b` fail PBL signature/integrity check (`Qualcomm HS-USB QDLoader 9008`) | `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)) |
| **Motherboard Testpoints** | Required to force 9008 if stuck in locked `AP Fastboot` with valid `xbl` | `[UNVERIFIED: NEEDS LOCAL DTB]` — **exact PCB testpoint pad locations are not publicly verified in open schematics; physical motherboard inspection required** |

### 4.2 Public Blankflash & Firehose Programmer Status (CRITICAL)

- **Android 14 Blankflash EXISTS:** [`blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip) (`7,543 KB`, mirror date `2024-12-17`, also indexed at [Hovatek Thread 49895](https://www.hovatek.com/forum/thread-49895.html)) `[VERIFIED: CODE/DTB]`.
- **Internal Contents Verified:** Extracting `singleimage.bin` (`30,107,648` B) confirms it contains:
  - `qboot.exe` / `qboot` + `blank-flash.bat` (`.\qboot.exe blank-flash %*`) / `blank-flash.sh`
  - `pkg.xml` (`protocol:qboot cpu.name:SM_NETRANI7`, `board id="1087"`) referencing a **Motorola-signed `programmer.elf`** (Firehose DDR programmer for `SM7435-AB`)
  - `default.xml` (provisions UFS LUNs 0–5, flashes `gpt.bin`, wipes `ddr`, and flashes `abl_a`..`xbl_a` (`xbl_s.melf`) while backing up `cid`, `frp`, `hw`, `misc`, `persist`, `prodpersist`, `utags`, `devinfo`) `[VERIFIED: CODE/DTB]` ([blankflash](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)).
- **Android 15 & Android 16 Blankflash BLOCKED / MISSING:** As of `2026-08-28`, [`mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/) holds **ONLY** the Android 14 `U2UUIS34.40-108-3-2` (`HAB_SECURITY_VERSION 8`) package `[VERIFIED: CODE/DTB]`. **No public Android 15 (`HAB 18`) or Android 16 (`HAB 28`) `cuscoi` blankflash or standalone signed Firehose programmer exists.** Running an A14 blankflash on an A15/A16 unit risks Sahara/Firehose rollback rejection (`sahara_download()->general error` / `ReadFile() failed`), leaving EDL recovery **blocked** without a newer Motorola-signed blankflash or authorized service tool `[COMMUNITY: REDDIT/XDA]` ([Hovatek Thread 49895](https://www.hovatek.com/forum/thread-49895.html), [Reddit AP Fastboot](https://www.reddit.com/r/motorola/comments/1p5n4qs/help_motorola_edge_50_fusion_stuck_in_ap_fastboot/)).

---

## 5. RAM-Only `fastboot boot`, Slot-B Isolation & Pre-Flight Backup

### 5.1 RAM-Only `fastboot boot` Rules (Header v4 & A14/A15 vs A16 Split)

Inspection of official RETEU images proves a **critical boot-image layout shift** between Android 14/15 and Android 16 `[VERIFIED: CODE/DTB]`:

| RETEU Build | `boot.img` (`ANDROID!` v4) | `init_boot.img` (`ANDROID!` v4) | `vendor_boot.img` (`VNDRBOOT` v4) |
| :--- | :--- | :--- | :--- |
| **A14** (`U2UUIS34.40-108-3-2`) | `kernel_sz=46,775,372`, **`ramdisk_sz=1,380,092`** | Partition exists in GPT (8 MiB), **not flashed** | `page_sz=4096`, `vendor_ramdisk_sz=12,426,239`, `bootconfig` |
| **A15** (`V1UUI35H.15-41-6-18`) | `kernel_sz=46,854,116`, **`ramdisk_sz=1,380,093`** | Partition exists in GPT (8 MiB), **not flashed** | `page_sz=4096`, `vendor_ramdisk_sz=12,427,998` |
| **A16** (`W1UUIS36H.110-51-1-3`) | `kernel_sz=36,801,024`, **`ramdisk_sz=0`** | **`kernel_sz=0`, `ramdisk_sz=2,455,272`** | `page_sz=4096`, `vendor_ramdisk_sz=7,400,417`, `bootconfig` |

**Safety rules for RAM-only UEFI/HakiOS testing (`fastboot boot`):**
1. **`fastboot boot <payload.img>` writes zero bytes to UFS** — it loads the `ANDROID!` payload directly into DRAM via `abl` `[VERIFIED: CODE/DTB]` ([AOSP Generic Boot](https://source.android.com/docs/core/architecture/partitions/generic-boot)).
2. **Header v4 dependency caveat:** Because `cuscoi` uses boot header **v4**, `abl` reads DTB / `bootconfig` / vendor ramdisk from the active slot's flashed `vendor_boot_<slot>` and `dtbo_<slot>` during `fastboot boot` unless the payload carries its own self-contained UEFI image (e.g., Linux-header-wrapped EDK2 UEFI FD/FV) `[VERIFIED: CODE/DTB]` ([AOSP Vendor Boot](https://source.android.com/docs/core/architecture/partitions/vendor-boot-partitions)). Never pass a raw `init_boot.img` (`kernel_sz=0`) or `vendor_boot.img` (`VNDRBOOT` magic) to `fastboot boot`.
3. **Never touch `xbl`/`tz`/`hyp`/`abl` during early bringup:** Use `fastboot boot hakios_uefi_boot.img` exclusively until UART/framebuffer/EL2 handoff is verified; a crash simply resets back to stock Android on the next reboot `[COMMUNITY: REDDIT/XDA]` ([XDA Root Thread 2025-02-27](https://xdaforums.com/t/motorola-edge-50-fusion-root-xt2429-2.4721162/)).

### 5.2 Slot B Isolation Rules

If flashing a persistent HakiOS test image is later required, isolate it strictly to **Slot B (`_b`)** while keeping **Slot A (`_a`)** 100% stock:
- **Safe Slot-B targets:** `boot_b`, `dtbo_b`, `vbmeta_b` (`--disable-verity --disable-verification`), and `vendor_boot_b` (if custom DTB is required).
- **FORBIDDEN targets (shared or critical):**
  - **NEVER** overwrite `xbl_b`, `xbl_config_b`, `shrm_b`, `tz_b`, `hyp_b`, `abl_b`, `uefi_b` (corrupting LUN 2 or LUN 5 chain can fail boot or trip secure boot checks).
  - **NEVER** flash or resize `super` or `userdata` from Slot B (`super` on LUN 4 is **shared** across both slots; overwriting `super` breaks Slot A Android).
- **Switching slots safely:** `fastboot set_active b` to test; if Slot B fails `max_boot_attempts`, XBL/ABL falls back or you manually recover via `fastboot set_active a`.

### 5.3 Mandatory Pre-Flight Backup (Run Before Any Flash)

Boot a temporary custom recovery (`fastboot boot recovery_cuscoi.img`, e.g., [XDA LineageOS Recovery 2025-03-04](https://xdaforums.com/t/motorola-edge-50-fusion-lineageos-recovery.4722660/)) or rooted ADB shell and pull raw images + SHA-256 checksums of every irreplaceable and bootloader partition off-device `[VERIFIED: CODE/DTB]` ([RETEU A16 `gpt.bin`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip), [blankflash `default.xml`](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip)):

```bash
mkdir -p ./cuscoi_preflight_backup && cd ./cuscoi_preflight_backup
PARTITIONS=(
  persist prodpersist modemst1 modemst2 fsc fsg_a fsg_b
  devinfo cid utags utagsBackup hw ddr ssd secdata secdataBackup
  xbl_a xbl_b xbl_config_a xbl_config_b abl_a abl_b uefi_a uefi_b
  tz_a tz_b hyp_a hyp_b aop_a aop_b devcfg_a devcfg_b qupfw_a qupfw_b uefisecapp_a uefisecapp_b
  boot_a boot_b init_boot_a init_boot_b vendor_boot_a vendor_boot_b dtbo_a dtbo_b vbmeta_a vbmeta_b vbmeta_system_a vbmeta_system_b
)
for p in "${PARTITIONS[@]}"; do
  adb exec-out "dd if=/dev/block/by-name/$p bs=4096 2>/dev/null" > "${p}.img"
done
sha256sum *.img > SHA256SUMS.txt
```

---

## 6. Boot & Hard-Brick Recovery Decision Flowchart

```mermaid
flowchart TD
    Start["XT2429-2 cuscoi Boot / Test Action"] --> CheckSlot{"Testing HakiOS UEFI?"}
    CheckSlot -- "Yes (Initial Bringup)" --> RamBoot["RAM-only: fastboot boot hakios.img<br/>(Zero UFS writes)"]
    RamBoot -- "Pass / Reboot" --> StockA["Returns to Stock Slot A"]
    CheckSlot -- "Persistent Test Needed" --> Backup["Pre-Flight Backup:<br/>persist, modemst1/2, fsc, fsg, devinfo, abl, xbl"]
    Backup --> SlotB["Flash ONLY *_b:<br/>boot_b, dtbo_b, vbmeta_b (--disable-verity --disable-verification)<br/>KEEP super & xbl_b/tz_b UNTOUCHED"]

    Start -- "Device Unbootable" --> State{"USB Enumeration State?"}
    State -- "Fastboot Accessible" --> Unlocked{"Bootloader Unlocked?"}
    Unlocked -- "Yes" --> FlashRETEU["Flash matching/newer RETEU XT2429-2 package<br/>via flashfile.xml (NEVER cusco XT2429-1)"]
    Unlocked -- "No (flashing_locked)" --> RSA["Use Lenovo Software Fix (RSA) with exact/newer HAB version<br/>(DO NOT downgrade HAB 18/28 -> 8)"]

    State -- "Black Screen / QDLoader 9008" --> HABCheck{"Last Flashed HAB Version?"}
    HABCheck -- "Android 14 (HAB 8)" --> Blankflash["Run blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2<br/>(qboot.exe blank-flash on USB 2.0)"]
    Blankflash --> FlashRETEU
    HABCheck -- "Android 15/16 (HAB 18 / 28)" --> Blocked["BLOCKED: No public A15/A16 cuscoi blankflash<br/>(A14 programmer.elf fails ARB check)<br/>Requires newer Motorola-signed blankflash or service auth"]
```

---

## Sources

- [RETEU Android 14 Official Firmware (`XT2429-2_CUSCOI_RETEU_14_U2UUIS34.40-108-3-2`)](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_14_U2UUIS34.40-108-3-2_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip) (`gpt.bin`, `flashfile.xml`, `signing-info.txt`, `boot.img`)
- [RETEU Android 15 Official Firmware (`XT2429-2_CUSCOI_RETEU_15_V1UUI35H.15-41-6-18`)](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_15_V1UUI35H.15-41-6-18_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip) (`flashfile.xml`, `signing-info.txt`, `boot.img`)
- [RETEU Android 16 Official Firmware (`XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3`)](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/XT2429-2_CUSCOI_RETEU_16_W1UUIS36H.110-51-1-3_subsidy-DEFAULT_regulatory-DEFAULT_cid50_CFC.xml.zip) (`gpt.bin`, `bootloader.img`, `flashfile.xml`, `servicefile.xml`, `signing-info.txt`, `init_boot.img`)
- [RETEU Official Mirror Index (`cuscoi/official/RETEU`)](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/official/RETEU/)
- [`cuscoi` Public Blankflash (`blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip`)](https://mirrors.lolinet.com/firmware/lenomola/2024/cuscoi/blankflash/blankflash_cuscoi_retail_14_U2UUIS34.40-108-3-2_rebuild.zip) (`singleimage.bin`, `default.xml`, `pkg.xml`, `qboot.exe`)
- [`cusco` (`XT2429-1` / `SM6450`) Blankflash Mirror (`SM_NETRANI` comparison)](https://mirrors.lolinet.com/firmware/lenomola/2024/cusco/blankflash/blankflash_cusco_retail_14_U2UUS34.40-64-1-5_rebuild.zip)
- [LineageOS Device Tree for `cuscoi` (`moto-sm7435-dev/android_device_motorola_cuscoi`)](https://github.com/moto-sm7435-dev/android_device_motorola_cuscoi/blob/lineage-22.2/BoardConfig.mk)
- [LineageOS Common Tree (`moto-sm7435-dev/android_device_motorola_sm6450-common`)](https://github.com/moto-sm7435-dev/android_device_motorola_sm6450-common/blob/lineage-22.2/BoardConfigCommon.mk)
- [TWRP Tree for `cuscoi` (`Motorola-Parrot/android_device_motorola_cuscoi-twrp`)](https://github.com/Motorola-Parrot/android_device_motorola_cuscoi-twrp/blob/android-12.1/recovery/root/system/etc/recovery.fstab)
- [Motorola Official Bootloader Unlock Portal](https://en-us.support.motorola.com/app/standalone/bootloader/unlock-your-device-a)
- [Lenovo Developer Community: OEM Bootloader Unlock Key](https://forums.lenovo.com/t5/MOTOROLA-Android-Developer-Community/OEM-bootloader-unlock-key/m-p/5253886)
- [Lenovo Support Forum: Motorola Edge 50 Fusion `cuscoi` Bricked / HAB Version Mismatch](https://forums.lenovo.com/t5/motorola-edge-50-fusion/Motorola-edge-50-fusion-cuscoi-bricked/m-p/5383070)
- [XDA Forums: Motorola Edge 50 Fusion `[ROOT] [xt2429-2]` (2025-02-27)](https://xdaforums.com/t/motorola-edge-50-fusion-root-xt2429-2.4721162/)
- [XDA Forums: Motorola Edge 50 Fusion `[LineageOS] [RECOVERY]` (2025-03-04)](https://xdaforums.com/t/motorola-edge-50-fusion-lineageos-recovery.4722660/)
- [XDA Forums: Motorola Edge 50 Fusion `[BACKUP/RESTORE SCRIPT]` (2025-03-18)](https://xdaforums.com/t/motorola-edge-50-fusion-backup-restore-script-custom-recovery.4725892/)
- [XDA Forums: Widevine DRM After Bootloader Unlock](https://xdaforums.com/t/widevine-drm-not-working-after-bootloader-unlock.4670735/)
- [Reddit `r/motorola`: Edge 50 Fusion Bricked After Reverting](https://www.reddit.com/r/motorola/comments/1o59tn0/motorola_edge_50_fusion_bricked_after_reverting/)
- [Reddit `r/motorola`: Edge 50 Fusion Stuck in AP Fastboot](https://www.reddit.com/r/motorola/comments/1p5n4qs/help_motorola_edge_50_fusion_stuck_in_ap_fastboot/)
- [Hovatek Forum: Motorola Edge 50 Fusion Blankflash Files (Thread 49895)](https://www.hovatek.com/forum/thread-49895.html)
- [AOSP Docs: Generic Boot / Header v4 & `init_boot`](https://source.android.com/docs/core/architecture/partitions/generic-boot)
- [AOSP Docs: Vendor Boot Partitions](https://source.android.com/docs/core/architecture/partitions/vendor-boot-partitions)
- [AOSP Docs: Verifying Boot / Device State & AVB dm-verity](https://source.android.com/docs/security/features/verifiedboot/dm-verity)
