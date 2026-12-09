# `cuscoi` (`XT2429-2`) Board & Peripheral Hardware Blueprint

> **Target:** Motorola Edge 50 Fusion — EU/Poland **`XT2429-2`** (codename **`cuscoi`** / **`cuscoi_g`**, SoC **`SM7435-AB`** / Snapdragon 7s Gen 2, Adreno 710).  
> **Strict Exclusion:** This document exclusively maps **`cuscoi` (`XT2429-2`, `qcom,msm-id = <613 0x10000>`)**. It does **not** merge or assume parity with LATAM **`cusco` (`XT2429-1`, `SM6450`, `qcom,msm-id = <537 0x10000>`)** or POCO X6 5G (**`garnet`**).

---

## 1. Platform Identity & Variant Disambiguation

| Parameter | `cuscoi` (`XT2429-2`) Target | Excluded Sibling (`cusco` / `XT2429-1`) | Status / Provenance |
| :--- | :--- | :--- | :--- |
| **Marketing / Product** | Motorola Edge 50 Fusion (`cuscoi` / `cuscoi_g`) | Edge 50 Fusion LATAM (`cusco`) | `[VERIFIED: CODE/DTB]` ([deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **SoC Part / Platform** | Qualcomm `SM7435-AB` (Snapdragon 7s Gen 2, 4 nm, `parrot` platform) | `SM6450` (Snapdragon 6 Gen 1) | `[VERIFIED: CODE/DTB]` ([socinfo.c](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435/lineage-23.0/drivers/soc/qcom/socinfo.c)) |
| **`qcom,msm-id`** | `<613 0x10000>` (`PARROT` / SM7435) | `<537 0x10000>` (`PARROT` / SM6450) | `[VERIFIED: CODE/DTB]` ([parrot-cuscoi-evb-overlay.dts](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cuscoi-evb-overlay.dts)) |
| **`qcom,board-id`** | `<0x44 0x9000>` | `<0x45 0x9000>` | `[VERIFIED: CODE/DTB]` ([parrot-cuscoi-evb-overlay.dts](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cuscoi-evb-overlay.dts)) |
| **FCC ID** | `IHDT56AR5` (`XT2429-2`) | Regional LATAM grants | `[COMMUNITY: REDDIT/XDA]` ([fccid.io/IHDT56AR5](https://fccid.io/IHDT56AR5), 2024-04) |
| **Stock Kernel Releases** | Android 14/15 (`5.10.218`, `U2UUI34`/`VUUIS35`), Android 16 (`6.6.118`, `w1uuis36h.110-51-1-3`) | Separate `cusco` SKUs | `[VERIFIED: CODE/DTB]` ([MotorolaMobilityLLC/kernel-msm](https://github.com/MotorolaMobilityLLC/kernel-msm/tree/android-16-release-w1uuis36h.110-51-1-3)) |

> [!NOTE]
> Motorola's kernel devicetree for `cuscoi` ([parrot-cuscoi-evb-overlay.dts](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cuscoi-evb-overlay.dts)) directly `#include`s carrier-board DTSIs (`parrot-cusco-common-overlay.dtsi`, `parrot-sde-display-cusco-common.dtsi`, `parrot-cuso-audio-overlay.dtsi`) while overriding `qcom,msm-id`, `qcom,board-id`, and `parrot-camera-sensor-cuscoi-*`. Additionally, LineageOS's unified `lineage-24.0` vendor tree merges `noida` (`XT2531-1/2`, `gc32e1`, `ov08f`, `ft3683g`) blobs alongside `cuscoi`; `cuscoi`-only blobs are cross-checked against `lineage-22.2` ([moto-sm7435-dev/cuscoi-vendor.mk](https://raw.githubusercontent.com/moto-sm7435-dev/proprietary_vendor_motorola_cuscoi/lineage-22.2/cuscoi-vendor.mk)).

---

## 2. Board Architecture Overview

```mermaid
flowchart TB
    SoC["SM7435-AB (SoC ID 613)<br/>4x A55 @ 1.96 GHz + 4x A78 @ 2.40 GHz<br/>Adreno 710 (0x07010000) @ 940 MHz"]

    subgraph Display_Touch["Display & Touch"]
        DSI["MDSS DSI0 (0x0ae94000) + PHY (0x0ae94900)<br/>4-lane Video Mode + DSC 1.1"]
        Panel["1080x2400 144Hz pOLED<br/>VTDR6115 (TM / CSOT)"]
        Touch["Goodix GT9916 Touch<br/>QUPv3 SE9 SPI (0x00a8c000) @ 15 MHz"]
    end

    subgraph Power_SPMI["Power & Charging (SPMI / Glink)"]
        SPMI0["Primary SPMI Bus (spmi@0)"]
        PMK["PMK8350 (SID 0)<br/>PON / RTC / SDAM / XOADC"]
        PM6450["PM6450 (SID 1)<br/>SoC Rails / GPIO / Therm"]
        PM6150L["PM6150L (SID 4, 5)<br/>Disp / Flash / ADC5"]
        PM7250B["PM7250B (SID 8, 9)<br/>USB-PD / FG / Vib LDO (0x5300)"]
        SMB["SMB1394 Charge Pump<br/>ADSP SPMI@1 (SID 9, 11, 12)"]
    end

    subgraph Peripherals["QUPv3 & Subsystems"]
        SE2["SE2 I2C (0x00988000)<br/>WL2866D @ 0x28 + Dual FS16xx/19xx @ 0x34, 0x35"]
        SE4["SE4 I2C (0x00990000)<br/>SAR SX937x @ 0x2c / AW96308 @ 0x12"]
        SE6["SE6 I2C (0x00a80000)<br/>ST21NFC @ 0x08 (+ ST54J/L eSE)"]
        SSC["ADSP SSC Sensors<br/>ICM4x6xx (0x68), MMC56x3x (0x30)/QMC630x (0x2c), STK3ACX (0x48)"]
        WCN["WCN3990 (Adrastea)<br/>WPSS @ 0x08a00000 / icnss @ 0x22800000"]
        MPSS["Snapdragon X62 5G MPSS<br/>modem_pas @ 0x04080000 (240 MiB)"]
        UFS["UFS 2.2 (2-lane)<br/>ufshc @ 0x01d84000"]
        FPS["Optical UDFPS (JIIOV / Goodix)<br/>TZ QSEE SPI + HLOS GPIO/Netlink"]
    end

    SoC --> DSI --> Panel
    SoC --> Touch
    SoC --> SPMI0
    SPMI0 --> PMK & PM6450 & PM6150L & PM7250B
    PM7250B <--> SMB
    SoC --> SE2 & SE4 & SE6 & SSC & WCN & MPSS & UFS & FPS
```

---

## 3. SoC Compute, GPU, Memory & Storage

### 3.1 CPU Cluster Topology & OPP Table (`SM7435-AB`)

| Property | Cluster 0 (Little / Kryo Silver) | Cluster 1 (Big / Kryo Gold) | Status / Provenance |
| :--- | :--- | :--- | :--- |
| **Core Count & IDs** | 4 cores (`CPU0`–`CPU3`, `reg = 0x0..0x300`) | 4 cores (`CPU4`–`CPU7`, `reg = 0x400..0x700`) | `[VERIFIED: CODE/DTB]` ([parrot.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot.dtsi)) |
| **Microarchitecture** | ARM Cortex-A55 | ARM Cortex-A78 | `[VERIFIED: CODE/DTB]` ([deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **MIDR Part & Revision** | Part `0xD05`, Rev `r2p0` | Part `0xD41`, Rev `r1p2` | `[VERIFIED: CODE/DTB]` ([cputype.h](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435/lineage-23.0/arch/arm64/include/asm/cputype.h), [deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **DMIPS Capacity** | `1024` | `1945` | `[VERIFIED: CODE/DTB]` ([parrot.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot.dtsi)) |
| **EPSS Domain MMIO** | `0x17d91000` (`freq-domain0`) | `0x17d92000` (`freq-domain1`) | `[VERIFIED: CODE/DTB]` ([parrot.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot.dtsi)) |
| **Verified OPP Steps (kHz)** | `691200, 806400, 940800, 1113600, 1324800, 1497600, 1651200, 1804800, 1958400` | `691200, 960000, 1190400, 1344000, 1497600, 1651200, 1900800, 2054400, 2112000, 2208000, 2304000, 2400000` | `[VERIFIED: CODE/DTB]` ([power_profile.xml](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_cuscoi/lineage-24.0/overlay/device/Frameworks/res/xml/power_profile.xml)) |
| **Clock Range** | `691.2 MHz – 1.9584 GHz` (`1.96 GHz`) | `691.2 MHz – 2.4000 GHz` (`2.40 GHz`) | `[VERIFIED: CODE/DTB]` ([deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **Cache Hierarchy** | Private L1 + Private L2 (`L2_0`..`L2_3`) → Shared `L3_0` | Private L1 + Private L2 (`L2_4`..`L2_7`) → Shared `L3_0` | `[VERIFIED: CODE/DTB]` ([parrot.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot.dtsi)) |
| **Exact Cache Sizes** | L1/L2/L3 byte counts (reported externally as 1.5 MiB total L2 / 3 MB L3) | Same shared L3; exact per-level sizes unprinted in DTB | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/sys/devices/system/cpu/cpu*/cache/index*/size`) |

### 3.2 ISA Level & Architectural Extensions

| Feature / Extension | Status on `SM7435-AB` (`cuscoi`) | Impact on Darwin XNU / iOS 27 Bring-up | Status / Provenance |
| :--- | :--- | :--- | :--- |
| **Base Architecture** | **ARMv8.2-A** (`armv8-2a-dotprod`) | Full 64-bit AArch64 (`arm64-v8a`), 4K/16K/64K page check required in EL1 | `[VERIFIED: CODE/DTB]` ([BoardConfigCommon.mk](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_sm7435-common/lineage-23.0/BoardConfigCommon.mk)) |
| **DotProd / FP16 / LSE / RDM / CRC32** | Enabled (`armv8-2a-dotprod`) | Supported natively in hardware | `[VERIFIED: CODE/DTB]` ([BoardConfigCommon.mk](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_sm7435-common/lineage-23.0/BoardConfigCommon.mk)) |
| **PAC (`FEAT_PAuth`)** | **Absent** across cluster pair (Cortex-A55 `r2p0` has no PAC) | Requires `arm64e` PAC emulation/stripping or non-PAC `arm64` XNU target | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/proc/cpuinfo` `Features`, `ID_AA64ISAR1_EL1`) |
| **MTE (`FEAT_MTE`)** | **Absent** (ARMv8.5-A feature, absent on A55/A78) | Must disable MTE in XNU kernel/userland | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/proc/cpuinfo` `Features`, `ID_AA64PFR1_EL1`) |
| **BTI (`FEAT_BTI`)** | **Absent** (ARMv8.5-A feature, absent on A55/A78) | Must disable BTI enforcement (`SCTLR_EL1.BT0/BT1`) | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/proc/cpuinfo` `Features`, `ID_AA64PFR1_EL1`) |

### 3.3 Adreno 710 GPU (`0x07010000`) & GMU

| Component | Exact Specification / Address / Value | Status / Provenance |
| :--- | :--- | :--- |
| **GPU Identity** | `qcom,adreno-gpu-gen7-3-0`, `Adreno710v1`, `.chipid = 0x07010000` | `[VERIFIED: CODE/DTB]` ([adreno-gpulist.h](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435/lineage-23.0/drivers/gpu/msm/adreno-gpulist.h), [parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| **KGSL MMIO Windows** | `kgsl_3d0_reg_memory`: `0x03d00000` (`0x40000`), `cx_dbgc`: `0x03d61000` (`0x800`), `rscc`: `0x03d50000` (`0x10000`), `cx_misc`: `0x03d9e000` (`0x1000`), `qdss_gfx`: `0x10900000` (`0x80000`) | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| **SMMU / IOMMU** | `qcom,kgsl-iommu@3da0000` (`0x03da0000`, `0x50000`); contexts `gfx3d_user` (`cb 0x0`), `gfx3d_secure` (`cb 0x2`) | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| **GMEM / Bus / UBWC** | `SZ_512K` (512 KiB) GMEM, 32-byte min access / 32-bit bus, `highest_bank_bit = 15`, `qcom,ubwc-mode = <4>` | `[VERIFIED: CODE/DTB]` ([adreno-gpulist.h](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435/lineage-23.0/drivers/gpu/msm/adreno-gpulist.h), [parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| **GMU** | `qcom,gmu@3d69000` (`qcom,gen7-gmu`, `GMU_VERSION(4,0,0)`): `gmu` `0x03d68000` (`0x37000`), `gmu_pdc` `0x0b270000` (`0x10000`), `gmu_ao_blk_dec0` `0x03d40000` (`0x10000`); IRQs SPI 304 (HFI), SPI 305 (GMU) | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| **GPU Firmware** | `a710_sqe.fw`, `gmu_gen70000.bin`, `a710_zap` (zap-shader) | `[VERIFIED: CODE/DTB]` ([adreno-gpulist.h](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435/lineage-23.0/drivers/gpu/msm/adreno-gpulist.h)) |
| **DCVS Features** | `ADRENO_APRIV \| IOCOHERENT \| CONTENT_PROTECTION \| IFPC \| PREEMPTION \| BCL \| ACD` | `[VERIFIED: CODE/DTB]` ([adreno-gpulist.h](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435/lineage-23.0/drivers/gpu/msm/adreno-gpulist.h)) |

**Adreno 710 OPP & DDR Bus Table (`speed_bin = 0`, `initial-pwrlevel = 7`):**

| Level | GPU Freq (MHz) | RPMh Voltage Corner | DDR7 Index (MHz) | DDR8 Index (MHz) | ACD Level | Provenance |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `0` | `940` | `TURBO_L1` | `8` (`2133`) | `10` (`3196`) | `0xA82B5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| `1` | `875` | `TURBO` | `8` (`2133`) | `9` (`2736`) | `0x882C5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| `2` | `816` | `NOM_L1` | `8` (`2133`) | `9` (`2736`) | `0x882C5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| `3` | `734` | `NOM` | `7` (`1708`) | `8` (`2092`) | `0xA82C5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| `4` | `650` | `SVS_L2` | `6` (`1555`) | `8` (`2092`) | `0xA82C5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| `5` | `600` | `SVS_L1` | `5` (`1353`) | `7` (`1708`) | `0xA82C5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| `6` | `500` | `SVS` | `4` (`1017`) | `6` (`1555`) | `0xA82C5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| `7` | `345` | `LOW_SVS` | `2` (`547`) | `3` (`547`) | `0x882D5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| `8` | `295` | `LOW_SVS_D1` | `2` (`547`) | `3` (`547`) | `0xA82E5FFD` | `[VERIFIED: CODE/DTB]` ([parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |

### 3.4 RAM & UFS Storage

| Subsystem | Verified Hardware & Configuration | Status / Provenance |
| :--- | :--- | :--- |
| **DRAM Type & Capacity** | **LPDDR4X** (8 GB or 12 GB SKU; `12 GB LPDDR4X` verified on `cuscoi_g`); `ddr-type = <7>` (`200–2133 MHz` bus table) | `[VERIFIED: CODE/DTB]` ([deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355), [parrot-gpu.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-gpu.dtsi)) |
| **DRAM Die / Rank Map** | Exact `ddr_type` & physical rank layout on target unit | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/proc/device-tree/memory`, `/proc/device-tree/ddr-regions`) |
| **UFS Controller & PHY** | `ufshc@1d84000` (`ufs_mem` `0x1d84000` `0x3000`, `ufs_ice` `0x1d88000` `0x8000`, `ufs_ice_hwkm` `0x1d90000` `0x9000`), `ufsphy_mem@1d87000` (`qcom,ufs-phy-qmp-v4-parrot`), 2 lanes per direction | `[VERIFIED: CODE/DTB]` ([parrot.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot.dtsi), [parrot-qrd.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-qrd.dtsi)) |
| **UFS Version & Power** | **UFS 2.2** (`ufs-dev-types = <2>`, `qcom,ufs-dev-revert`); `VCC` `L24B` (1.2A), `VCCQ` `L13B` (1.2A), `VCCQ2` `L19B` (750mA), PHY `L5B`/`L16B`; `CONFIG_UFSFEATURE=y`, `CONFIG_UFSHID=y`, `CONFIG_MICRON_UFSHID=y`, `CONFIG_SCSI_SKHID=y` | `[VERIFIED: CODE/DTB]` ([parrot-qrd.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-qrd.dtsi), [moto-parrot-cuscoi.config](https://raw.githubusercontent.com/MotorolaMobilityLLC/kernel-msm/android-16-release-w1uuis36h.110-51-1-3/arch/arm64/configs/vendor/ext_config/moto-parrot-cuscoi.config)) |
| **UFS Flash Part Vendor** | Exact Micron / SK Hynix UFS 2.2 chip model | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/sys/devices/platform/soc/1d84000.ufshc/string_descriptors/*`) |

---

## 4. Display (`VTDR6115`) & Touchscreen (`GT9916`)

### 4.1 6.67" 144Hz pOLED Panel & DSI Controller

| Parameter | Specification / Value | Status / Provenance |
| :--- | :--- | :--- |
| **Display Controller & PHY** | `mdss_mdp@0x0ae00000` (`qcom,sde-kms`), `mdss_dsi0@0x0ae94000` (`qcom,dsi-ctrl-hw-v2.6`), `mdss_dsi_phy0@0x0ae94900` (`qcom,dsi-phy-v4.3`) | `[VERIFIED: CODE/DTB]` ([parrot-sde-common.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/parrot-sde-common.dtsi)) |
| **Panel Controller IC** | **VTDR6115** (second-sourced: **Tianma `tm_vtdr6115`** and **CSOT `csot_vtdr6115`**) | `[VERIFIED: CODE/DTB]` ([parrot-sde-display-cusco-common-base.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/parrot-sde-display-cusco-common-base.dtsi)) |
| **Active Dimensions & Mode** | `1080 x 2400`, `69 x 155 mm` (~6.67"), `dsi_video_mode`, `non_burst_sync_event`, 4 DSI lanes (`lane-0..3-state`), `30 bpp` (`qcom,mdss-dsi-bpp = <30>`) | `[VERIFIED: CODE/DTB]` ([dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-144hz-vid-fhd.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-144hz-vid-fhd.dtsi)) |
| **DSC Compression** | Enabled (`qcom,compression-mode = "dsc"`): `slice-height = 12`, `slice-width = 540`, `slice-per-pkt = 2`, `bpc = 10`, `bpp = 8`, block prediction enabled | `[VERIFIED: CODE/DTB]` ([dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-144hz-vid-fhd.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-144hz-vid-fhd.dtsi)) |
| **GPIOs & Power Rails** | Reset `tlmm 98` (`<1 2>, <0 5>, <1 20>`), TE `tlmm 99`, `vddio` `1.8V` (`tlmm 57`), `vci` `3.0V` (`L4E`), `dvdd` `1.25V` (`tlmm 125`), DSI `1.2V` `L16B`, PHY `0.9V` `L5B` | `[VERIFIED: CODE/DTB]` ([parrot-sde-display-cusco-common-base.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/parrot-sde-display-cusco-common-base.dtsi)) |
| **Backlight & LHBM/FOD** | DCS command `0x51` (`bl_ctrl_dcs`, `1..4095`, default `1757`, inverted DBV); Local HBM via reg `0x63` (allowed @ 120/144 Hz, blocked @ 60/90 Hz) | `[VERIFIED: CODE/DTB]` ([dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-144hz-vid-fhd.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-144hz-vid-fhd.dtsi)) |
| **Cont-Splash Region** | `0xb8000000` (`0x02b00000`, 43 MiB) | `[VERIFIED: CODE/DTB]` ([parrot-sde-display-cusco-common-base.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/parrot-sde-display-cusco-common-base.dtsi)) |

**VTDR6115 Refresh Rate & Porch Timings:**

| Refresh Rate | HFP / HBP / HPW | VFP / VBP / VPW | DFPS DCS Mode (`dfps_immediate_porch_mode_vfp`) | Status / Provenance |
| :--- | :--- | :--- | :--- | :--- |
| **144 Hz (Native)** | `22 / 20 / 10` | `28 / 8 / 4` | `0x6C = 0x02`, `0x62 = 0x00` | `[VERIFIED: CODE/DTB]` ([TM 144Hz DTSI](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-144hz-vid-fhd.dtsi)) |
| **120 Hz** | `32 / 32 / 32` (120Hz profile) | `528 / 20 / 4` (120Hz profile) | `0x6C = 0x01`, `0x62 = 0x00`, `0xB1` (`F0 AA 10`) | `[VERIFIED: CODE/DTB]` ([TM 120Hz DTSI](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-120hz-vid-fhd.dtsi)) |
| **90 Hz / 60 Hz** | Derived via VFP DFPS porch scaling | Dynamic VFP scaling | 90Hz: `0x6C = 0x01, 0x62 = 0x01, 0xB1`; 60Hz: `0x6C = 0x00, 0x62 = 0x00` | `[VERIFIED: CODE/DTB]` ([TM 144Hz DTSI](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/display/display/dsi-panel-mot-tm-vtdr6115-667-1080x2400-dsc-144hz-vid-fhd.dtsi)) |
| **Exact Panel Supplier & Byte Clock** | Tianma vs CSOT selected at boot via `/chosen/mmi,panel_name` | Calculated DSI bit/byte clock per unit | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/proc/device-tree/chosen/mmi,panel_name`, `/sys/kernel/debug/dri/0/`) |

### 4.2 Touchscreen Controller

| Parameter | Specification / Value | Status / Provenance |
| :--- | :--- | :--- |
| **Touch IC & Driver** | **Goodix GT9916** (`compatible = "goodix,gt9916"`, `goodix_brl_mmi.ko`), matched to `tm_vtdr6115` / `csot_vtdr6115` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-touchscreen-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-touchscreen-overlay.dtsi), [deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **Bus & Clock** | **QUPv3 SE9 SPI** (`qupv3_se9_spi@0xa8c000`, `reg = <0>`, `spi-max-frequency = <15000000>`); `qupv3_se9_i2c` disabled | `[VERIFIED: CODE/DTB]` ([parrot-cusco-touchscreen-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-touchscreen-overlay.dtsi)) |
| **GPIOs & Interrupt** | Reset: `tlmm 131`; IRQ: `tlmm 65` (`flags = 0x2002`, falling-edge); IOVDD enable: `tlmm 126` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-touchscreen-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-touchscreen-overlay.dtsi)) |
| **Analog Power (`avdd`)** | PMIC regulator `L28B` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-touchscreen-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-touchscreen-overlay.dtsi)) |
| **Coordinate Scale** | `17280 x 38400` (`1080*16` x `2400*16`), max 10 fingers, max pressure `4096` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-touchscreen-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-touchscreen-overlay.dtsi)) |
| **Firmware Blobs** | `goodix-tm-gt9916-24031804-65F85906-cuscoi.bin` (Tianma), `goodix-csot-gt9916-24020202-65bcaea5-cuscoi.bin` (CSOT) | `[VERIFIED: CODE/DTB]` ([cuscoi-vendor.mk](https://raw.githubusercontent.com/Motorola-Parrot/proprietary_vendor_motorola_cuscoi/lineage-24.0/cuscoi-vendor.mk)) |

> [!IMPORTANT]
> `focaltech_v3_4.ko` and `focaltech-boe-ft3683g-34-20250423-cuscoi.bin` appear in LineageOS `lineage-24.0` for unified `noida` (`XT2531-*`) BOE panels, **not** in `cuscoi`'s `parrot-cusco-touchscreen-overlay.dtsi` (which enables only `goodix,gt9916` for `vtdr6115` panels).

---

## 5. Power Management, 68W Charging, Audio & Wireless

### 5.1 PMIC Topology & SPMI SIDs

| PMIC | Bus / Address | Role on `cuscoi` | Status / Provenance |
| :--- | :--- | :--- | :--- |
| **`PMK8350`** | SPMI Bus 0, **SID `0`** | Power-On (`pon_hlos@1300` PWR/VOLDN), RTC, SDAM NVRAM, XOADC (`0x3100`), ADC_TM (`0x3400`) | `[VERIFIED: CODE/DTB]` ([pmk8350.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/pmk8350.dtsi), [parrot-pmic-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-pmic-overlay.dtsi)) |
| **`PM6450`** | SPMI Bus 0, **SID `1`** | Primary SoC buck/LDO rails, VolUp GPIO (`pm6450_gpios 1`), `chg_pump_therm` (`gpio4`), `quiet_therm` (`gpio2`) | `[VERIFIED: CODE/DTB]` ([pm6450.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/pm6450.dtsi), [parrot-pmic-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-pmic-overlay.dtsi)) |
| **`PM6150L`** | SPMI Bus 0, **SID `4` & `5`** | SID `4`: `vadc` (`0x3100`), `adc_tm` (`0x3400/0x3500`), thermistors, `gpio`; SID `5`: dual camera flash (`0xd300`, 550mA), LPG, OLEDB/AB/IBB | `[VERIFIED: CODE/DTB]` ([pm6150l.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/pm6150l.dtsi), [parrot-cusco-thermal-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-thermal-overlay.dtsi)) |
| **`PM7250B`** | SPMI Bus 0, **SID `8` & `9`** | Remapped from SID 2; USB Type-C PD PHY, SMB5 charger & QG fuel gauge (ADSP-managed), `vibrator@5300`, USB/SMB thermistors | `[VERIFIED: CODE/DTB]` ([parrot-pm7250b.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-pm7250b.dtsi)) |
| **`SMB1394`** | Secondary SPMI (`spmi@1`), **SID `9`, `11` (`0xb`), `12` (`0xc`)** | High-current charge-pump companion on ADSP PMIC bus (`smb1394_glink_debug`) | `[VERIFIED: CODE/DTB]` ([parrot-pm7250b.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-pm7250b.dtsi)) |
| **`WL2866D`** | `qupv3_se2_i2c` (`0x988000`), **I2C `0x28`** | 4-channel Camera LDO PMIC (`ldo1`–`ldo4`), CS GPIO `tlmm 33`, VIN1 `S8B`, VIN2 `BOB` | `[VERIFIED: CODE/DTB]` ([moto-cusco-wl2866d.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/moto-cusco-wl2866d.dtsi)) |
| **`PMR735A` / `PM8010I/J`** | SPMI SID `4` / SE2 I2C `0x8`, `0xc` | Explicitly **disabled** on `cuscoi` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-common-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-common-overlay.dtsi)) |

### 5.2 68W TurboPower Charging Subsystem

| Component | Configuration / Value | Status / Provenance |
| :--- | :--- | :--- |
| **Control Path** | `pm7250b_charger`, `pm7250b_qg`, and `pm7250b_pdphy` are disabled in HLOS; charging/fuel-gauge/USB-PD execute on **ADSP** via PMIC Glink (`PMIC_RTR_ADSP_APPS`) + `qti_glink_charger.ko` + `mmi_charger` | `[VERIFIED: CODE/DTB]` ([parrot-pm7250b.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-pm7250b.dtsi), [parrot-cusco-charger-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-charger-overlay.dtsi)) |
| **Power & Battery Specs** | `5000 mAh` nominal battery (`df-serialnum = "SB18E04682"`, alt `"SB18E06876"`), `pd-power-max = 68000` (68W), `hvdcp-power-max = 18000` (18W), `dcp-power-max = 10000` (10W), `max-fv-mv = 4500`, `max-fcc-ma = 4000` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-charger-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-charger-overlay.dtsi)) |
| **Charge Pump / Fuel Gauge IC** | `SMB1394` on secondary SPMI (`spmi@1` SID `9/11/12`) + `PM7250B` QG/PDPHY; `cps4038.bin` wireless property in QRD overlay is unused on `XT2429-2` (no WLC coil). Exact presence of any discrete I2C OVP / auxiliary pump chip on `XT2429-2` PCB needs local check | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/sys/class/power_supply/*`, `/sys/kernel/debug/spmi/spmi-0`, ADSP `bm_adsp_ulog`) |

### 5.3 Audio Codec & Stereo Speaker Amplifiers

| Component | Bus / Address / Routing | Status / Provenance |
| :--- | :--- | :--- |
| **Smart Speaker PAs (Stereo)** | Dual **FourSemi FS16xx / FS19xx** (`compatible = "foursemi,fs16xx"`, driver `fs19xx_dlkm.ko`, firmware `fs19xx.fsm`) on **`qupv3_se2_i2c` (`0x988000`)**: Left **`0x34`** (RST `tlmm 103`, IRQ `tlmm 104`), Right **`0x35`** (RST `tlmm 106`, IRQ `tlmm 105`) | `[VERIFIED: CODE/DTB]` ([parrot-cuso-audio-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/audio/parrot-cuso-audio-overlay.dtsi), [deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **Speaker I2S Interface** | **Quinary MI2S** (`qcom,mi2s-audio-intf = <1>`, `MI2S-LPAIF_VA-RX-PRIMARY` / `VI_FEEDBACK` `MI2S-LPAIF_VA-TX-PRIMARY`), 32-bit stereo (`PAL_AUDIO_FMT_PCM_S32_LE`) | `[VERIFIED: CODE/DTB]` ([parrot-cuso-audio-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/audio/parrot-cuso-audio-overlay.dtsi), [resourcemanager_parrot_qrd.xml](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_cuscoi/lineage-24.0/configs/audio/resourcemanager_parrot_qrd.xml)) |
| **Audio Codec** | **Qualcomm WCD937x** (`wcd937x_tx_slave` at SoundWire `0x0A 0x01170223` on `va_swr_master`, `wcd937x_rx_slave` at `0x0A 0x01170224` on `rx_swr_master`); `wcd938x` & `fsa4480` disabled | `[VERIFIED: CODE/DTB]` ([parrot-cuso-audio-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/audio/parrot-cuso-audio-overlay.dtsi), [parrot-cusco-common-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-common-overlay.dtsi)) |

### 5.4 Wi-Fi, Bluetooth & Cellular Modem

| Subsystem | Chip / Driver / Memory Map | Status / Provenance |
| :--- | :--- | :--- |
| **Wi-Fi / Bluetooth** | **Qualcomm WCN3990 (`Adrastea`)** — Wi-Fi 5 (802.11ac) + Bluetooth 5.2 (`qca_cld3_adrastea.ko`, `adrastea/wpss.mdt`). **NOT WCN6750** | `[VERIFIED: CODE/DTB]` ([parrot-cusco-common-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-common-overlay.dtsi), [device.mk](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_cuscoi/lineage-24.0/device.mk), [deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **WCN Resources** | `wpss_pas@0x08a00000`, `qcom,icnss@0x22800000` (`wlan_fw_mem` @ `0x82a00000`, `0x300000`), BT SW Ctrl `tlmm 61`, WLAN antenna switch `tlmm 34` (`wlan_antenna.ko`) | `[VERIFIED: CODE/DTB]` ([parrot-wcn3990.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-wcn3990.dtsi), [parrot-cusco-wlan-antenna-control.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-wlan-antenna-control.dtsi)) |
| **Cellular Modem** | Integrated **Snapdragon X62 5G Modem-RF** MPSS (`modem_pas@0x04080000`, `qcom,parrot-modem-pas`, `mpss_mem` `0x8bc00000` size `0xf000000` / 240 MiB, `rmnet-ipa3`) | `[VERIFIED: CODE/DTB]` ([parrot.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot.dtsi), [parrot-cusco-common-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-common-overlay.dtsi)), `[COMMUNITY: REDDIT/XDA]` ([Notebookcheck SM7435](https://www.notebookcheck.net/Qualcomm-Snapdragon-7s-Gen-2-Processor-Benchmarks-and-Specs.758667.0.html), 2023-09) |

---

## 6. Camera Subsystem (3 Physical Sensors + OIS/VCM)

| Slot | Sensor & Second Sources | CSIPHY / CCI Bus | Clocks & GPIOs | Power Rails & EEPROM | Status / Provenance |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Rear Main (50MP + OIS)** | **Sony LYT-700C / IMX896** (`mot_cusco_imx896_qtech`, `mot_cusco_imx896_mp_qtech`) | `csiphy-sd-index = <1>`, `cam_cci0` **CCI Master 1** | `MCLK0` `tlmm 39` (24 MHz), `RST0` `tlmm 44` | `VIO` `tlmm 47` (1.8V), `VANA` `tlmm 43` (1.8V), `V_CUSTOM1` `tlmm 42` (2.8V), `VDIG` `wl2866d ldo2` (1.104V), `VAF` `wl2866d ldo4` (2.8V); EEPROM `mot_gt24p128f_imx896_eeprom` (`qcom,eeprom@0`) | `[VERIFIED: CODE/DTB]` ([parrot-camera-sensor-cuscoi-common.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/camera/parrot-camera-sensor-cuscoi-common.dtsi), [moto-sm7435-dev/cuscoi-vendor.mk](https://raw.githubusercontent.com/moto-sm7435-dev/proprietary_vendor_motorola_cuscoi/lineage-22.2/cuscoi-vendor.mk)) |
| **Rear Ultrawide + Macro (13MP AF)** | **GalaxyCore GC13A2** (`mot_cusco_gc13a2_ofilm`) or **SK Hynix HI1336** (`mot_cusco_hi1336_ofilm`) | `csiphy-sd-index = <0>`, `cam_cci0` **CCI Master 0** | `MCLK2` `tlmm 41` (24 MHz), `RST2` `tlmm 46` | `VIO` `tlmm 47` (1.8V), `VANA` `tlmm 53` (2.8V), `VDIG` `tlmm 58` (1.1V), `VAF` `wl2866d ldo3` (2.8V); EEPROM `mot_gt24p64e_gc13a2_eeprom` / `hi1336` (`qcom,eeprom@2`) | `[VERIFIED: CODE/DTB]` ([parrot-camera-sensor-cuscoi-common.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/camera/parrot-camera-sensor-cuscoi-common.dtsi), [moto-sm7435-dev/cuscoi-vendor.mk](https://raw.githubusercontent.com/moto-sm7435-dev/proprietary_vendor_motorola_cuscoi/lineage-22.2/cuscoi-vendor.mk)) |
| **Front Selfie (32MP FF)** | **Samsung S5KJD1** (`mot_cusco_s5kjd1_ofilm`) or **OmniVision OV32B40** (`mot_cusco_ov32b40_ofilm`) | `csiphy-sd-index = <2>`, `cam_cci1` **CCI Master 1** | `MCLK1` `tlmm 40` (24 MHz), `RST1` `tlmm 45` | `VIO` `tlmm 47` (1.8V), `VANA` `tlmm 32` (2.8V), `VDIG` `wl2866d ldo1` (1.05V); EEPROM `mot_gt24p64e_s5kjd1_eeprom` / `ov32b40` (`qcom,eeprom@1`) | `[VERIFIED: CODE/DTB]` ([parrot-camera-sensor-cuscoi-common.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/camera/parrot-camera-sensor-cuscoi-common.dtsi), [moto-sm7435-dev/cuscoi-vendor.mk](https://raw.githubusercontent.com/moto-sm7435-dev/proprietary_vendor_motorola_cuscoi/lineage-22.2/cuscoi-vendor.mk)) |
| **VCM / OIS Driver ICs** | DT binds `actuator_main` (`qcom,actuator@0`, `cci-master = 1`) and `actuator_wide` (`qcom,actuator@1`, `cci-master = 0`); CamX uses `libmotoisdataqueue.so` (`cam_ois_core.c` supports DW9781C / DW9784 / AW86006), but exact VCM/OIS IC silicon & I2C slave addresses live inside binary `sensormodule` blobs | — | — | `[UNVERIFIED: NEEDS LOCAL DTB]` (`/vendor/lib64/camera/com.qti.sensormodule.mot_cusco_*.bin` & `dmesg \| grep -iE 'ois\|actuator\|cam_sensor'`) |

---

## 7. Biometrics, Haptics, Sensors, NFC & SIM/eSIM

### 7.1 Biometrics (Optical In-Display Fingerprint) & Haptics

| Subsystem | Exact Hardware & Bus Topology | Status / Provenance |
| :--- | :--- | :--- |
| **Optical UDFPS IC** | Second-sourced **JIIOV / ANC (`jiiov,fingerprint`, `anc_fps_mmi.ko`)** (seen on `cuscoi_g` dump) and **Goodix Optical (`goodix,fingerprint`, `goodix_fod_mmi.ko`)**; probed sequentially by `init.oem.fingerprint2.sh` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-fps-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-fps-overlay.dtsi), [init.oem.fingerprint2.sh](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_cuscoi/lineage-24.0/init/init.oem.fingerprint2.sh), [deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **UDFPS Bus & TZ Split** | In HLOS, both drivers build with **`USE_PLATFORM_BUS = 1`** (not HLOS SPI), driving only RST (`tlmm 101`), IRQ (`tlmm 111`), PWR (`tlmm 132`), and Netlink events; **SPI sensor I/O executes inside QSEE TrustZone**. Exact TZ QUP SPI SE & Goodix/JIIOV die revision require local inspection | `[VERIFIED: CODE/DTB]` ([gf_spi.h](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-modules/lineage-23.0/motorola/drivers/input/misc/goodix_fod_mmi/gf_spi.h), [jiiov_platform.c](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-modules/lineage-23.0/motorola/drivers/input/misc/anc_fps_mmi/jiiov_platform.c)) / `[UNVERIFIED: NEEDS LOCAL DTB]` (`dmesg \| grep -iE 'jiiov\|goodix\|anc_fps'`, QSEE TZ log) |
| **Haptic Motor & Driver** | **PM7250B integrated LDO vibrator (`pm7250b_vib`, `qcom,qpnp-vibrator-ldo` @ SPMI SID 8 `0x5300`)**, `2.9V` (`qcom,vib-ldo-volt-uv = <2900000>`, short/long disabled-overdrive); drives a DC **ERM** motor (no discrete I2C LRA driver in `cuscoi` DTB/modules) | `[VERIFIED: CODE/DTB]` ([parrot-cusco-common-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-common-overlay.dtsi), [pm7250b.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/pm7250b.dtsi)) |

### 7.2 Sensors, NFC, eSE & Dual-SIM/eSIM

| Peripheral | IC / Model | Bus / Address / IRQ / Power | Status / Provenance |
| :--- | :--- | :--- | :--- |
| **IMU (Accel + Gyro)** | **TDK InvenSense `ICM-4x6xx`** | ADSP SSC `bus_type=0` (I2C/I3C), `bus_instance=1`, I2C **`0x68`** (I3C `10`), `400 kHz`, DRI **IRQ `66`**, `/pmic/client/sensor_vddio` | `[VERIFIED: CODE/DTB]` ([icm4x6xx_0.json](https://raw.githubusercontent.com/Motorola-Parrot/proprietary_vendor_motorola_cuscoi/lineage-24.0/proprietary/vendor/etc/sensors/config/icm4x6xx_0.json), [deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **Magnetometer** | **MEMSIC `MMC56x3x`** (primary) or **QST `QMC630x`** (second-source) | SSC `bus_instance=1`, `400 kHz`; `MMC56x3x` I2C **`0x30` (`48`)** / I3C `20` (polled); `QMC630x` I2C **`0x2C` (`44`)** / I3C `50` (IRQ `97`) | `[VERIFIED: CODE/DTB]` ([mmc56x3x_0.json](https://raw.githubusercontent.com/Motorola-Parrot/proprietary_vendor_motorola_cuscoi/lineage-24.0/proprietary/vendor/etc/sensors/config/mmc56x3x_0.json), [qmc630x_0.json](https://raw.githubusercontent.com/Motorola-Parrot/proprietary_vendor_motorola_cuscoi/lineage-24.0/proprietary/vendor/etc/sensors/config/qmc630x_0.json)) |
| **ALS + Proximity** | **Sensortek `STK3ACX`** | SSC `bus_instance=1`, I2C **`0x48` (`72`)**, `400 kHz`, DRI **IRQ `63`**, `sensor_vdd` + `sensor_vddio` | `[VERIFIED: CODE/DTB]` ([stk3acx_0.json](https://raw.githubusercontent.com/Motorola-Parrot/proprietary_vendor_motorola_cuscoi/lineage-24.0/proprietary/vendor/etc/sensors/config/stk3acx_0.json), [deviceinfohw #103355](http://deviceinfohw.ru/devices/item.php?item=103355)) |
| **SAR / CapSense** | **Semtech `SX937x`** (`sx937x_sar.ko`) & **Awinic `AW96308`** (`awinic_sar.ko`) | **`qupv3_se4_i2c` (`0x990000`)**: `SX937x` @ **`0x2C`** (`L21B`), `AW96308` @ **`0x12`**; shared IRQ `tlmm 62` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-sensor-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-sensor-overlay.dtsi)) |
| **NFC + eSE** | **STMicroelectronics `ST21NFC`** (`stm_nfc_i2c.ko`) + **`ST54J`/`ST54L`** eSE (`st54spi`) | **`qupv3_se6_i2c` (`0xa80000`)**, I2C **`0x08`** (`1 MHz`); IRQ `tlmm 9`, RST `tlmm 6`, CLKREQ `tlmm 7` | `[VERIFIED: CODE/DTB]` ([parrot-cusco-nfc-overlay.dtsi](https://raw.githubusercontent.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/lineage-23.0/qcom/parrot-cusco-nfc-overlay.dtsi), [init.vendor.st21nfc.rc](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_cuscoi/lineage-24.0/init/init.vendor.st21nfc.rc)) |
| **SIM / eSIM Config** | Dual-SIM DSDS (`persist.radio.multisim.config=dsds`): Physical Nano-SIM (`slot0`) + **eSIM (`ro.telephony.esim_slot_id=1`)**; SKUs `b/be/bn/d/de/dn` (EU `XT2429-2` = `de` Dual-SIM + eSIM + NFC) | Modem UIM / LPA (`IUimLpa/UimLpa0`) | `[VERIFIED: CODE/DTB]` ([product.prop](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_cuscoi/lineage-24.0/configs/properties/product.prop), [BoardConfig.mk](https://raw.githubusercontent.com/Motorola-Parrot/android_device_motorola_cuscoi/lineage-24.0/BoardConfig.mk), [manifest_de.xml](https://raw.githubusercontent.com/EvolutionX-Cuscoi/android_device_motorola_cuscoi/17/sku/manifest_de.xml)) |

---

## 8. Local Verification Checklist (`[UNVERIFIED: NEEDS LOCAL DTB]`)

Run the following on the target EU `XT2429-2` unit via `adb shell` (root) or extracted `boot` / `vendor_boot` / `dtbo` images before writing XNU Mach/I/O drivers:

1. **Active DTB & Panel/Touch SKU:** `cat /proc/device-tree/chosen/mmi,panel_name` and extract `dtbo` / `vendor_boot` DTB with `dtc -I fs /proc/device-tree`.
2. **CPU MIDR, Cache & ISA Flags:** `cat /proc/cpuinfo`, `ls /sys/devices/system/cpu/cpu*/cache/index*/size`, and EL1 reads of `MIDR_EL1`, `ID_AA64ISAR1_EL1`, `ID_AA64PFR1_EL1`.
3. **RAM & UFS Die Vendor:** `cat /sys/devices/platform/soc/1d84000.ufshc/string_descriptors/{manufacturer_name,product_name}` and `cat /proc/device-tree/ddr-regions/*`.
4. **Camera OIS / VCM Slave IDs:** `dmesg | grep -iE 'ois|actuator|cam_sensor'` and inspect `com.qti.sensormodule.mot_cusco_imx896_qtech.bin` / `gc13a2` / `s5kjd1`.
5. **Charging & Fingerprint Runtime Identity:** `ls /sys/class/power_supply/`, `cat /mnt/vendor/persist/fps/vendor_id`, and `dmesg | grep -iE 'jiiov|goodix|smb1394|glink_charger'`.

---

## Sources

- [Device Info HW — Motorola Edge 50 Fusion (`cuscoi_g`, item 103355)](http://deviceinfohw.ru/devices/item.php?item=103355)
- [MotorolaMobilityLLC/kernel-msm (`android-16-release-w1uuis36h.110-51-1-3`)](https://github.com/MotorolaMobilityLLC/kernel-msm/tree/android-16-release-w1uuis36h.110-51-1-3)
- [MotorolaMobilityLLC/motorola-kernel-modules (`android-16-release-w1uuis36h.110-51-1-3`)](https://github.com/MotorolaMobilityLLC/motorola-kernel-modules/tree/android-16-release-w1uuis36h.110-51-1-3)
- [Motorola-Parrot/android_kernel_motorola_sm7435 (`lineage-23.0`)](https://github.com/Motorola-Parrot/android_kernel_motorola_sm7435/tree/lineage-23.0)
- [Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees (`lineage-23.0`)](https://github.com/Motorola-Parrot/android_kernel_motorola_sm7435-devicetrees/tree/lineage-23.0)
- [Motorola-Parrot/android_kernel_motorola_sm7435-modules (`lineage-23.0`)](https://github.com/Motorola-Parrot/android_kernel_motorola_sm7435-modules/tree/lineage-23.0)
- [Motorola-Parrot/android_device_motorola_cuscoi (`lineage-24.0`)](https://github.com/Motorola-Parrot/android_device_motorola_cuscoi/tree/lineage-24.0)
- [Motorola-Parrot/android_device_motorola_sm7435-common (`lineage-23.0`)](https://github.com/Motorola-Parrot/android_device_motorola_sm7435-common/tree/lineage-23.0)
- [Motorola-Parrot/proprietary_vendor_motorola_cuscoi (`lineage-24.0`)](https://github.com/Motorola-Parrot/proprietary_vendor_motorola_cuscoi/tree/lineage-24.0)
- [moto-sm7435-dev/proprietary_vendor_motorola_cuscoi (`lineage-22.2`)](https://github.com/moto-sm7435-dev/proprietary_vendor_motorola_cuscoi/tree/lineage-22.2)
- [EvolutionX-Cuscoi/android_device_motorola_cuscoi (`17`)](https://github.com/EvolutionX-Cuscoi/android_device_motorola_cuscoi/tree/17)
- [FCC ID Database — IHDT56AR5 (Motorola XT2429-2)](https://fccid.io/IHDT56AR5)
- [Notebookcheck — Qualcomm Snapdragon 7s Gen 2 (SM7435-AB) Specs](https://www.notebookcheck.net/Qualcomm-Snapdragon-7s-Gen-2-Processor-Benchmarks-and-Specs.758667.0.html)
