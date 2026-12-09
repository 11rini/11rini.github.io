# HakiOS (iOS 27 / Darwin XNU) → Motorola Edge 50 Fusion (`cuscoi`)

> **Target:** EU/Poland `XT2429-2` (`cuscoi`, `SM7435-AB` / Snapdragon 7s Gen 2, `qcom,msm-id = <613 0x10000>`, Adreno 710 `0x07010000`)  
> **Non-Target:** Latin America `XT2429-1` (`cusco`, `SM6450` / Snapdragon 6 Gen 1) and Moto G96 5G `XT2531-2` (`cuscoi_g25`) — **DO NOT MIX**  
> **Governance:** All documentation follows [RULES.md](../RULES.md).

---

## Architecture & Porting Roadmap

```mermaid
flowchart LR
  S1["01. Hardware & SM7435-AB Baseline"] --> S2["02. HakiOS XNU & UEFI Bring-up"]
  S2 --> S3["03. Display, Touch & Metal GPU"]
  S2 --> S4["04. Power, Sleep, Audio & Haptics"]
  S2 --> S5["05. Cellular, Wi-Fi, BT & VoLTE"]
  S3 --> S6["06. Camera, iOS 27 Userland & APNs"]
  S4 --> S6
  S5 --> S6
```

| Phase | Directory | Scope | Status |
| :--- | :--- | :--- | :--- |
| 01 | [01-motorola-cuscoi-and-sm7435](./01-motorola-cuscoi-and-sm7435/) | `XT2429-2` board ID, `SM7435-AB` memory map, PMICs, partitions, `garnet` diff, DTB extraction | Researched (Pending Local DTB) |
| 02 | [02-hakios-kernel-and-uefi](./02-hakios-kernel-and-uefi/) | HakiOS / Darwin XNU bring-up, EDK2/UEFI chainloading, UART/framebuffer | Not Started |
| 03 | [03-display-touch-and-metal-gpu](./03-display-touch-and-metal-gpu/) | DSI panel, touch IC, Adreno 710 (`a710`) Metal/GPU driver path | Not Started |
| 04 | [04-power-sleep-audio-and-haptics](./04-power-sleep-audio-and-haptics/) | RPMh, deep sleep, PMIC regulators, smart PA / audio codec, ERM haptics | Not Started |
| 05 | [05-cellular-wifi-bt-and-volte](./05-cellular-wifi-bt-and-volte/) | Hexagon/MPSS modem, QRTR/QMI, Wi-Fi/BT firmware, IMS/VoLTE | Not Started |
| 06 | [06-camera-ios27-userland-and-apns](./06-camera-ios27-userland-and-apns/) | Camera ISP/sensors, iOS 27 userland services, APNs activation | Not Started |

### Category 1: `cuscoi` & `SM7435-AB` Baseline Index

| Doc | Title | Coverage |
| :--- | :--- | :--- |
| 01 | [cuscoi Hardware Blueprint](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md) | `XT2429-2` CPU/ISA, Adreno 710, LPDDR4X/UFS 2.2, `VTDR6115` 144 Hz DSI, `GT9916`, PMICs, 68W PD, `FS19xx`/`WCD937x`, `WCN3990`, sensors, cameras, UDFPS |
| 02 | [SM7435-AB (`parrot`) SoC & Memory Map](./01-motorola-cuscoi-and-sm7435/02-sm7435-parrot-soc-memory-map.md) | GICv3, `tlmm` (142 GPIOs), `spmi` v7, `rpmh-rsc`, `cmd_db`, `smem`, `imem`, QUPv3 SEs, SMMU, NoCs, reserved memory, PSCI/SCM, PIL firmware |
| 03 | [HakiOS `garnet` vs. `cuscoi` Diff](./01-motorola-cuscoi-and-sm7435/03-hakios-garnet-vs-cuscoi-diff.md) | ARMv8.2-A non-PAC (`pacstrip`/`a64emu`), `hakios-sm7435` `soc.args`/`bootargs`, 12-subsystem port classification (`garnet` vs `cuscoi`) |
| 04 | [Bootloader, Partitions & Recovery](./01-motorola-cuscoi-and-sm7435/04-bootloader-partitions-and-recovery.md) | UFS LUN 0–5 GPT, Motorola unlock/AVB, RETEU A14–A16 `HAB` ARB, EDL 9008 / A14-only blankflash gap, RAM-only `fastboot boot`, pre-flight backup |
| 05 | [Community Intel & Edge Cases](./01-motorola-cuscoi-and-sm7435/05-community-intel-and-edge-cases.md) | Public repo reality check, Darwin 27 / ABL / Adreno 710 / TZ PAS blockers & dead ends, `cusco`/`cuscoi`/`cuscoi_g25` trap, sister devices |
| 06 | [Local DTB & ABL Quirks Runbook](./01-motorola-cuscoi-and-sm7435/06-local-dtb-and-stock-dump-extraction.md) | `mpss_region`/`video_region` overlap check, ABL `ufdt` / Header v4 quirks, deterministic extraction commands for all `[UNVERIFIED: NEEDS LOCAL DTB]` items |

### Category 2: HakiOS Kernel & UEFI (`cuscoi` / SM7435-AB)

| Document | Scope | Key Verification Dependencies |
| :--- | :--- | :--- |
| [01. End-to-End Boot Chain](02-hakios-kernel-and-uefi/01-end-to-end-boot-chain.md) | `PBL → XBL → ABL → BootShim → UEFI → xnuloader → XNU → launchd`, `XNUP` format, 64 MiB + 1 MiB layout, RAM-only isolation | Local `cuscoi` `fdt.dtb` & `uefi_a.img` for final `FD_BASE` / `PAYLOAD_BASE` |
| [02. `Mu-Silicium` `cuscoiPkg` Porting](02-hakios-kernel-and-uefi/02-mu-silicium-cuscoipkg-porting.md) | `cuscoiPkg` vs `OpenDuet`, extracting DXEs from split `uefi_a`/`xbl_a`, `MemoryMapLib`, `1080x2400` GOP, 6-LUN UFS | `cuscoi/uefi_a.img`, `xbl_a.img`, `fdt.dtb`, `cmdline.txt` |
| [03. `xnuloader` & `./bench` Tooling](02-hakios-kernel-and-uefi/03-xnuloader-and-bench-tooling.md) | `struct platform`, `tools/boards.py`, `./bench` lifecycle, `phone_first`–`phone_bt`, `make qemu`, `loader_return.c` | `BENCH_BOARD=cuscoi ./bench log` (`fb_base` discovery) |
| [04. `hakios-device-cuscoi` Scaffolding](02-hakios-kernel-and-uefi/04-hakios-device-cuscoi-scaffolding.md) | Host toolchain, `kernel/build.sh`, `pacstrip`/`fips26.py`, `hakios-device.py`, `soc.args`, 7-tier bring-up ladder | `cuscoi-fdt.dtb` (`tools/soc-args.py`) & touch/Wi-Fi IC IDs |
| [05. ARMv8.2-A Non-PAC & 8-Core SMP](02-hakios-kernel-and-uefi/05-xnu-armv82-non-pac-and-smp.md) | `cpus=8`, `bootcpu=7`, `CPACR_EL1`, GICv3, `19.2 MHz` timer, Haven SMC, `arm64e` on non-PAC, HakiOS vs `UniXNU` | `cuscoi/fdt.dtb` (`arm,gic-v3`, `arm,armv8-timer`, `/cpus`) |
| [06. APFS Storage & Anti-Brick UFS Safety](02-hakios-kernel-and-uefi/06-apfs-storage-and-dual-boot.md) | RAM-only vs `var_store=1 ufs_write=1` vs `darwin` partition, `userdata-carve.py`, 6-LUN `cuscoi` safety matrix | `ls -la /dev/block/by-name/` & LUN 4 partition table dump |
| [07. Troubleshooting Playbook](02-hakios-kernel-and-uefi/07-bringup-troubleshooting-playbook.md) | Symptom → root cause → file/register lookup for ABL, `BootShim`, `xnuloader`, USB, SMP, `launchd`, and Adreno 710 | `logs/last.log`, `<RUN>.live.log`, `fw-gpu/` GMU binary |

### Category 3: Display, Touch & Metal GPU (`cuscoi` / SM7435-AB)

- [01 — Display Pipeline, DSI Bring-Up, and iOS 27 Logical Scaling](03-display-touch-and-metal-gpu/01-display-pipeline-and-scaling.md)
- [02 — Touchscreen Bring-Up, Protocol Decoding & HakiOS HID Wiring](03-display-touch-and-metal-gpu/02-touchscreen-bringup-and-hid.md)
- [03 — Adreno 710 (`0x07010000`) Architecture, GMU Patching & `HakiosGPU` Bring-Up](03-display-touch-and-metal-gpu/03-adreno-710-and-hakiosgpu-bringup.md)
- [04 — Rendering Paths Compared: Freedreno GLES vs. `hakios-metal` vs. `metal2vulkan`](03-display-touch-and-metal-gpu/04-metal-vs-freedreno-vs-metal2vulkan.md)
- [05 — iOS 27 Liquid Glass Bottlenecks & 90 Hz Optimization Playbook](03-display-touch-and-metal-gpu/05-ios27-liquid-glass-optimization.md)
- [06 — Graphics, Metal, Touch & Display Debugging Playbook](03-display-touch-and-metal-gpu/06-graphics-and-display-debugging.md)

### Category 4: Power, Sleep, Audio & Haptics (`04-power-sleep-audio-and-haptics/`)

1. [SM7435 RPMh, PDC & Deep Sleep (`syssleep=1`)](04-power-sleep-audio-and-haptics/01-sm7435-rpmh-pdc-and-deep-sleep.md)
2. [Battery, PMIC RTC & Safe 68W Charging Bring-Up](04-power-sleep-audio-and-haptics/02-battery-pmic-rtc-and-68w-charging.md)
3. [ADSP Audio & `FS16xx` SmartPA Protection (`-20 dBFS`)](04-power-sleep-audio-and-haptics/03-adsp-audio-and-smartpa-protection.md)
4. [Haptics & Taptic Engine Tuning (`pm7250b_vib`)](04-power-sleep-audio-and-haptics/04-haptics-and-taptic-engine-tuning.md)
5. [TSENS Thermal, `small_cores=0x0f` & iOS 27 Daemon Tuning](04-power-sleep-audio-and-haptics/05-thermal-and-ios27-background-power-tuning.md)
6. [Power, Audio & Haptics Debugging Runbook](04-power-sleep-audio-and-haptics/06-power-audio-haptics-debugging.md)

### Category 6: Camera, iOS 27 Userland & APNs (`06-camera-ios27-userland-and-apns/`)

| Doc | Document | Scope |
| :--- | :--- | :--- |
| 6.1 | [`06-camera-ios27-userland-and-apns/01-camera-rdi-frontend-and-sensors.md`](06-camera-ios27-userland-and-apns/01-camera-rdi-frontend-and-sensors.md) | `CSIPHY → CSID → IFE RDI` bypass rationale; `LYT-700C` (`IMX896`), `HI1336`, `S5KJD1`, OIS/VCM, `PM6150C` flash map; `120/240 fps` slow-mo modes. |
| 6.2 | [`06-camera-ios27-userland-and-apns/02-adreno-softisp-hdrplus-and-avfoundation.md`](06-camera-ios27-userland-and-apns/02-adreno-softisp-hdrplus-and-avfoundation.md) | Adreno 710 dual-path GPU SoftISP (`30–240 fps`) + `timothybrooks/hdr-plus` RAW burst pipeline + iOS 27 `cameracaptured`/`AVFoundation` bridge. |
| 6.3 | [`06-camera-ios27-userland-and-apns/03-venus-video-codecs-and-videotoolbox.md`](06-camera-ios27-userland-and-apns/03-venus-video-codecs-and-videotoolbox.md) | Qualcomm Venus VPU 2.0 (`vpu20_1v.mbn`) TZ PAS boot, HFI queues, `apps_smmu`, and Darwin `VideoToolbox` (`VTPV` + iOS 27 HEIC tiles). |
| 6.4 | [`06-camera-ios27-userland-and-apns/04-ios27-ipsw-userland-and-nonpac.md`](06-camera-ios27-userland-and-apns/04-ios27-ipsw-userland-and-nonpac.md) | iOS 27 IPSW matrix (`iPhone15,4` daily-driver twin vs `14 Pro` / `11` / `13`), `mkimage26.py --prune`, `MobileGestalt` (`393×874 pt`, `2556`), and `pacstrip` + `fips26.py`. |
| 6.5 | [`06-camera-ios27-userland-and-apns/05-amfi-sideloading-and-software-securityd.md`](06-camera-ios27-userland-and-apns/05-amfi-sideloading-and-software-securityd.md) | `miniamfi.c` + `miniamfi_entitlements.cpp` preserving `aps-environment: production` on decrypted `.ipa`s + `MiniAppleKeyStore` / software `securityd`. |
| 6.6 | [`06-camera-ios27-userland-and-apns/06-apns-hackintosh-certs-and-apple-services.md`](06-camera-ios27-userland-and-apns/06-apns-hackintosh-certs-and-apple-services.md) | Throwaway Hackintosh `APSClientIdentity` minting, rotation, `5223` mTLS push verification, WoWLAN/PDC wakeups, and Anisette/FairPlay/Octagon/IDS boundaries. |
| 6.7 | [`06-camera-ios27-userland-and-apns/07-optical-udfps-to-touchid.md`](06-camera-ios27-userland-and-apns/07-optical-udfps-to-touchid.md) | `cuscoi` optical UDFPS (`QSEECOM` vs SPI), `200 ms` HBM spotlight sequencing, and Tier 1/Tier 2 `biometrickitd` + `LocalAuthentication` Touch ID bridge. |
| 6.8 | [`06-camera-ios27-userland-and-apns/08-daily-driver-reality-matrix.md`](06-camera-ios27-userland-and-apns/08-daily-driver-reality-matrix.md) | Full 4-tier subsystem reality matrix (`garnet` shared vs `cuscoi` port vs upstream HakiOS vs permanent dead ends) & master local DTB/firmware extraction checklist. |

---

## Subsystem Verification Matrix (`[VERIFIED]` vs. `[UNVERIFIED: NEEDS LOCAL DTB]`)

> Summary of Category 1 verification state per [RULES.md](../RULES.md). Run the commands in [06-local-dtb-and-stock-dump-extraction.md](./01-motorola-cuscoi-and-sm7435/06-local-dtb-and-stock-dump-extraction.md) on the target `XT2429-2` to resolve every remaining `[UNVERIFIED: NEEDS LOCAL DTB]` item.

| Subsystem | `[VERIFIED: CODE/DTB]` Baseline | `[UNVERIFIED: NEEDS LOCAL DTB]` Gap | Local Verification Target |
| :--- | :--- | :--- | :--- |
| **SoC, CPU & ISA** | `SM7435-AB` (`qcom,msm-id = <613 0x10000>`, `qcom,board-id = <0x44 0x9000>`), 4× A55 (`0xD05`, 691–1958 MHz) + 4× A78 (`0xD41`, 691–2400 MHz), ARMv8.2-A (`armv8-2a-dotprod`) ([01](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md#31-cpu-cluster-topology--opp-table-sm7435-ab)) | Exact L1/L2/L3 cache byte sizes and EL1 `MIDR_EL1` / `ID_AA64ISAR1_EL1` / `ID_AA64PFR1_EL1` confirming absence of PAC/MTE/BTI | `/sys/devices/system/cpu/cpu*/cache/index*/size`, `/proc/cpuinfo` |
| **Memory Map & Carveouts** | All MMIO bases (`GICv3` `0x17200000`, `tlmm` `0x0f000000`, `spmi` `0x0c42d000`, `apps_rsc` `0x17a20000`, `cmd_db` `0x80860000`, `smem` `0x80900000`, `imem` `0x146aa000`) & fixed carveouts ([02](./01-motorola-cuscoi-and-sm7435/02-sm7435-parrot-soc-memory-map.md#41-fixed-address-reserved-memory-01_dtbdump_parrot_socdts--01_dtbo_amxbrdts)) | Apparent 6 MiB overlap between `cuscoi` `mpss_region` (`0x8bc00000`, `0x0f000000`) & `video_region@9a200000`, plus XBL/UEFI-private carveouts and unit DRAM die map | `/sys/firmware/fdt`, `/proc/iomem`, `/sys/kernel/debug/memblock/reserved`, `fastboot oem memmap` |
| **Storage (UFS 2.2)** | `ufshc@01d84000`, `ufsphy@01d87000`, 2-lane UFS 2.2, complete 6-LUN GPT layout (`gpt_main0..5.bin`) ([04](./01-motorola-cuscoi-and-sm7435/04-bootloader-partitions-and-recovery.md#12-complete-gpt-partition-map-gpt_main0bin-gpt_main5bin)) | Target unit UFS flash vendor (`Micron` vs `SK Hynix`), runtime `/dev/block/sdX` mapping, and logical `super` extents | `/sys/devices/platform/soc/1d84000.ufshc/string_descriptors/*`, `lpdump /dev/block/by-name/super` |
| **Display Panel** | `mdss_mdp@0x0ae00000`, `mdss_dsi0@0x0ae94000`, `INTF_1` `0x0ae36000`, **VTDR6115** 1080×2400 144 Hz pOLED (DSC 10bpc/8bpp, 144/120 Hz porches, `splash_region@0xb8000000`) ([01](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md#41-667-144hz-poled-panel--dsi-controller)) | Exact supplier fitted on target unit (`tm_vtdr6115` vs `csot_vtdr6115`) and calculated 60/90 Hz DSI byte clocks | `/proc/device-tree/chosen/mmi,panel_name`, `/proc/cmdline`, `/sys/kernel/debug/dri/0/` |
| **Touchscreen** | **Goodix GT9916** on `qupv3_se9_spi@0x00a8c000` (15 MHz, RST `131`, IRQ `65`, IOVDD `126`, AVDD `L28B`) ([01](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md#42-touchscreen-controller)) | Active panel-matched FW hash (`goodix-tm-gt9916-*.bin` vs `csot`) on target unit | `/proc/bus/input/devices`, `/sys/bus/spi/devices/`, `/vendor/firmware/goodix-*` |
| **GPU (`Adreno 710`)** | `0x07010000`, `kgsl-3d0@0x03d00000`, GMU `0x03d68000`, 9 OPPs `295–940 MHz`, `a710_sqe.fw`, `gmu_gen70000.bin`, `a710_zap.*` ([01](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md#33-adreno-710-gpu-0x07010000--gmu)) | `cuscoi` runtime `qcom,highest-bank-bit` (`14` in `garnet` vs `15` in `parrot-gpu.dtsi`) and `a710_zap` `.bXX` count | `/proc/device-tree/soc/qcom,kgsl-3d0/qcom,highest-bank-bit`, `/vendor/firmware/` |
| **PMICs & 68W Charging** | `PMK8350` (`@0`), `PM6450` (`@1`), `PM6150L` (`@4/@5`), `PM7250B` (`@8/@9` + `spmi@1` `SMB1394`), ADSP Glink 68W PD ([01](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md#51-pmic-topology--spmi-sids)) | Any discrete OVP/pump-charger ICs & `cuscoi` UEFI `QcomChargerCfg.cfg` / DXE binaries | `/sys/class/power_supply/*`, `/sys/kernel/debug/spmi/spmi-0`, `uefi_a.img` FV |
| **Audio & Haptics** | Dual **FourSemi FS16xx/FS19xx** (`0x34`, `0x35` on `qupv3_se2_i2c`), `WCD937x`, `adsp2.mdt`; **PM7250B** LDO vibrator `0x5300` (2.9V ERM) ([01](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md#53-audio-codec--stereo-speaker-amplifiers)) | Exact `adsp2` / `adsp` `.bXX` segment filenames & runtime `fs19xx` register/preset behavior | `/vendor/firmware/fs19xx.fsm`, `/vendor/firmware_mnt/image/adsp*`, `/proc/asound/` |
| **Wi-Fi, BT & Modem** | **WCN3990 (`Adrastea`)** (`wpss_pas@0x08a00000`, `icnss@0x22800000`, `adrastea/wpss.mdt`, BT HSUART `0x00a94000`), X62 MPSS (`0x04080000`), DSDS + eSIM ([01](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md#54-wi-fi-bluetooth--cellular-modem)) | Exact split `.bXX` segment counts for `modem.*` / `cdsp.*` / `ipa_fws.*` & BT `crbtfw`/`BTFM.bin` inventory | `/vendor/firmware_mnt/image/`, `/vendor/bt_firmware/image/` |
| **Cameras & Biometrics** | 50MP **LYT-700C / IMX896**, 13MP **GC13A2 / HI1336**, 32MP **S5KJD1 / OV32B40**, `wl2866d@28`; **JIIOV/Goodix** optical UDFPS (TZ SPI) ([01](./01-motorola-cuscoi-and-sm7435/01-cuscoi-hardware-blueprint.md#6-camera-subsystem-3-physical-sensors--oisvcm)) | Exact VCM/OIS IC & slave addresses (`kernel-camera-devicetree` lacks `u2uans34`), fitted UDFPS silicon (`jiiov` vs `goodix`), TZ SPI SE | `/vendor/lib64/camera/com.qti.sensormodule.mot_cusco_*.bin`, `/mnt/vendor/persist/fps/vendor_id`, `dmesg` |
| **Bootloader & EDL** | `HAB` ARB `8`→`18`→`28`, A14 `U2UUIS34` blankflash exists; A15/A16 (`HAB 18/28`) blankflash missing; A16 `init_boot` split ([04](./01-motorola-cuscoi-and-sm7435/04-bootloader-partitions-and-recovery.md#4-edl-9008-mode--blankflash-availability-cuscoi--sm7435-ab)) | Target unit's blown `HAB`/`QFPROM` fuse state & PCB EDL testpoint pads | `fastboot getvar all`, physical motherboard inspection (if ever needed) |

---

## Sources

- [Repository Rules & Evidence Standard](../RULES.md)
- [Sidebar Navigation](./_sidebar.md)
- [Category 1 Verification Runbook (`06-local-dtb-and-stock-dump-extraction.md`)](./01-motorola-cuscoi-and-sm7435/06-local-dtb-and-stock-dump-extraction.md)
