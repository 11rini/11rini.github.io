# Chapter 5.1 — Wi-Fi, Bluetooth (`bt=2`), Audio Routing, and WoWLAN over PDC

> **Target:** Motorola Edge 50 Fusion (EU/Poland `XT2429-2`, codename `cuscoi`, Qualcomm Snapdragon 7s Gen 2 / `SM7435-AB`, `parrot` platform) running iOS 27 via HakiOS / Darwin XNU (`xnu-12377.121.6`) `[VERIFIED: CODE/DTB]` ([`hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel)).  
> **Prerequisites:** PMIC/RPMh power rails, Qualcomm always-on **PDC**, `CXPC` deep sleep (`syssleep=1`), and Hexagon ADSP / `Q6AFE` audio bring-up documented in [Chapter 4: Power, Sleep, Audio, and Haptics](../04-power-sleep-audio-and-haptics/01-sm7435-rpmh-pdc-and-deep-sleep.md). SoC memory map and UFS storage layout are covered in [Chapter 1](../01-motorola-cuscoi-and-sm7435/) and [Chapter 2](../02-uefi-loader-and-storage/).

---

## 1. Reconciling `cuscoi`'s Exact WCN Wireless Silicon (`WCN3990` vs. `WCN6750`)

A strict hardware verification rule governs this chapter: **never assume `cuscoi` (`XT2429-2`) shares the same WCN wireless chip, NFC controller, or RF front-end as Xiaomi POCO X6 5G (`garnet`) or POCO X5 Pro (`redwood`)** `[VERIFIED: CODE/DTB]`. Even within the `SM7435-AB` (`parrot`) ecosystem, Xiaomi's `garnet` was initially described as carrying `WCN6750` in [`JosephMontfort/hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435) `[VERIFIED: CODE/DTB]`, whereas actual retail `garnet` hardware uses **`WCN3990` (`adrastea` SNOC) + `WCN3991` BT** while the `SM7435P` tablet `dizi` uses **`WCN6750`** (`[VERIFIED: CODE/DTB]`: [`vael01id/hakios-garnet`](https://github.com/vael01id/hakios-garnet); [`M0Rf30/android_device_xiaomi_dizi`](https://github.com/M0Rf30/android_device_xiaomi_dizi)). Likewise, `cuscoi` differs on peripheral ICs (`st21nfc` NFC, `goodix_ts` touch, `fs16xx` speaker amps vs. `garnet`'s `FT3683G` and `AW88261`) `[VERIFIED: CODE/DTB]`.

### 1.1 Conflicting Primary Artifacts on `XT2429` (`cuscoi`)

| Source Artifact | Reported Wireless IC / Driver | Reported Capabilities / Nets | Status & Citation |
| :--- | :--- | :--- | :--- |
| **`XT2429 Cuscoi Schematic`** (`CUSCO_M609_MAIN_D2-4_20231228_2213`) | Block diagram (Sheet 03): **`WCN6750`**; ToC (Sheet 01): `42. WCN3988`; GPIO nets (Sheet 05): **`CHK_`** (`Cherokee` = `WCN3990`/`WCN3991`) | Sheet 08 routes `WLAN0/1_I/Q`, `WLAN0/1_WSI`, `WLAN_COEX`, and breaks out `PCIE0` on `U401Q`; Sheet 05 routes `CHK_BT_UART_*` (`GPIO_14..17`), `CHK_SW_CTRL` (`GPIO_61`), `CHK_BT_WLAN_SLIMBUS_*` (`GPIO_129..130`) | `[COMMUNITY: REDDIT/XDA]` ([Scribd `CUSCO_M609`](https://www.scribd.com/document/1012802550/XT2429-Cuscoi-Schematiic), Dec 4, 2023) |
| **`Device Info HW`** (`cuscoi_g`, `cuscoi_ge`, kernels `5.10.x` & `6.6.118`) | **`wcn3990`** (`WIFI: wcn3990`) | Logged across Android 14 (API 34), Android 15 (API 35), and Android 16 (API 36) EU/Global `SM7435` uploads | `[COMMUNITY: REDDIT/XDA]` ([Device Info HW `cuscoi_ge`](https://deviceinfohw.ru/), Apr 2, 2026) |
| **Rooted `cuscoi` Wi-Fi Research** (`dotberg/pwnagotchi-zero`) | **`qcacld-3.0/adrastea`** (`/sys/module/adrastea/parameters/con_mode`) | Battle-tested on `Motorola Edge 50 Fusion (cuscoi, Android 14)`; firmware staged from `/vendor/firmware_mnt/image/adrastea/*` | `[COMMUNITY: REDDIT/XDA]` ([`dotberg/pwnagotchi-zero`](https://github.com/dotberg/pwnagotchi-zero), May 28, 2026) |
| **Retail / Lenovo EU Spec Sheets** (`XT2429-2`, Poland/RETEU) | Unspecified IC; marketed as **Wi-Fi 5 (`802.11 a/b/g/n/ac`) + Bluetooth 5.2** | Dual-band `2.4 GHz + 5 GHz` `802.11ac` (no Wi-Fi 6 / 6E advertised) paired with `Bluetooth 5.2` | `[COMMUNITY: REDDIT/XDA]` ([Lenovo / EU Retail `XT2429-2`](https://www.lenovo.com/), 2024–2025) |

### 1.2 Technical Reconciliation: Why `XT2429-2` Appears Split Between `WCN3990` and `WCN6750`

Qualcomm's `SM7435` / `SM6450` (`parrot` / `MontagueP`) base SoC device tree defines **all** candidate WCN nodes simultaneously (`qcom,wcn6750` / `icnss2`, `bt_wcn6750`, and `bt_wcn3990`), and the board `dtbo` activates the populated radio (`[VERIFIED: CODE/DTB]`: [`MontagueP` DTS dump](https://gitlab.com/Rama-Firmware-Dumps/Xiaomi/garnet/-/blob/missi-user-16-BP2A.250605.031.A3-OS3.0.2.0.WNRCNXM-release-keys/vendor_bootdts/03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts)). Two physical explanations account for the schematic-versus-telemetry mismatch:

1. **Hypothesis A — Production `cuscoi` (`XT2429-2`) Stuffs `WCN3990` (`Cherokee`) / `WCN3991` (Recommended Default Working Hypothesis):**
   - Multiple independent `Device Info HW` dumps on `cuscoi_ge` (`RETEU` `XT2429-2`) and `cuscoi_g` explicitly probe **`wcn3990`**, and `pwnagotchi-zero` verified on live `cuscoi` hardware that stock Android loads the **`adrastea`** (`qcacld-3.0`) SNOC module from `/vendor/firmware_mnt/image/adrastea/*`.
   - In the `CUSCO_M609` schematic, although Sheet 03's high-level block diagram is labeled `WCN6750` (and Sheet 01's legacy ToC lists `42. WCN3988` alongside `WTR2965`), Sheet 05's actual ball-level GPIO nets (`CHK_BT_UART_*`, `CHK_SW_CTRL`, `CHK_BT_WLAN_SLIMBUS_*`) carry Qualcomm's **`CHK_` (Cherokee = `WCN3990` / `WCN3991`)** naming.
   - Native `WCN3990` is a 2x2 MIMO `802.11ac` (Wi-Fi 5) + Bluetooth 5.0/5.1 silicon (`WCN3991` updates the BT core and shares `btqca` `>= QCA_WCN3991` command-complete semantics); Qualcomm/OEMs frequently qualify the Android BT 5.2 host stack/features or pair `WCN3990` WLAN with `WCN3991` / BT 5.2 qualified controller revisions while `Device Info HW` identifies the WLAN HAL node as `wcn3990`.

2. **Hypothesis B — `WCN6750` (`FastConnect 6700`) Hardware Software/NV-Capped to `802.11ac` + `BT 5.2`:**
   - Native `WCN6750` (`Moselle`, FastConnect 6700) supports **Wi-Fi 6E (`802.11ax`, 2.4/5/6 GHz) + Bluetooth 5.2** `[VERIFIED: CODE/DTB]`.
   - If a specific `XT2429-2` board revision actually populates `WCN6750` per Sheet 03 of `CUSCO_M609`, Motorola enforces the Wi-Fi 5 (`802.11ac`) SKU ceiling—while leaving **Bluetooth 5.2** intact—through three non-hardware layers:
     - **INI / Driver Capabilities (`WCNSS_qcom_cfg.ini`):** Setting `gDot11Mode` to `802.11ac` (disabling `11ax` / HE and 6 GHz channels) inside `/vendor/etc/wifi/<subdir>/WCNSS_qcom_cfg.ini` (`[UNVERIFIED: NEEDS LOCAL DTB]` — verify `/vendor/etc/wifi/` on `cuscoi`).
     - **Board Data File (`bdwlan*`) & RF Front-End BOM:** Omitting 6 GHz / Wi-Fi 6 FEMs and restricting TX power / HE regulatory tables inside `bdwlan*` (`board-2.bin`).
     - **QFPROM Fuse / NV (`qfprom@221c8000`):** Feature-config fuses (`feat_conf12@0130`, `feat_conf13@0134` in `MontagueP` DTS) or `WCN6750` WPSS firmware SKU flags masking `11ax`.

### 1.3 Exact Local Verification Check (`/vendor/firmware*` + `dtbo.img`)

Before writing `arch/arm64/boot/dts/cuscoi/board.dts` or selecting between `ath10k` (`WCN3990`) and `ath11k` (`WCN6750`), run these read-only checks against your local `XT2429-2` (`cuscoi`) firmware and live/extracted DTB (`[UNVERIFIED: NEEDS LOCAL DTB]` — requires local `cuscoi` `/vendor/firmware_mnt/image/`, `/vendor/bt_firmware/image/`, `/vendor/etc/wifi/`, and `dtbo.img` / `/sys/firmware/fdt`):

| Target File / Node on `cuscoi` | Inspection Command | `WCN3990` / `WCN3991` (`Cherokee` / `adrastea`) Signature | `WCN6750` (`Moselle` / `qca6750`) Signature |
| :--- | :--- | :--- | :--- |
| **WLAN Firmware Dir** | `adb shell ls -la /vendor/firmware_mnt/image/` | `adrastea/` subdir containing `wpss.mdt` + `.bXX` or `wlanmdsp.mbn` + `bdwlan*` | `qca6750/` subdir containing `wpss.mdt` + `.bXX` + `wlanmdsp.mbn` + `bdwlan*` |
| **BT Firmware Dir** | `adb shell ls -la /vendor/bt_firmware/image/` | `crbtfw*.tlv` + `crnv*.bin` (or `crnv*u.bin` for `WCN3991`) | `msbtfw*.mbn` / `msbtfw*.tlv` + `msnv*.bin` |
| **Active Wi-Fi Config** | `adb shell ls /vendor/etc/wifi/` & `grep -i dot11 /vendor/etc/wifi/*/WCNSS_qcom_cfg.ini` | `/vendor/etc/wifi/adrastea/WCNSS_qcom_cfg.ini` | `/vendor/etc/wifi/qca6750/WCNSS_qcom_cfg.ini` (check if `gDot11Mode` caps `11ax`) |
| **Loaded Android Driver** | `adb shell lsmod \| grep -E 'wlan\|adrastea\|qca\|cnss\|icnss'` | `adrastea.ko` / `qca_cld3_adrastea.ko` (`con_mode` under `/sys/module/adrastea/`) | `qca_cld3_qca6750.ko` (`icnss2`) |
| **Merged DTB / `dtbo.img`** | `adb shell su -c 'cat /sys/firmware/fdt' > fdt.dtb && dtc -I dtb -O dts fdt.dtb > cuscoi.dts` | Active `bt_wcn3990` (`4` power supplies) + `adrastea` / `wcn3990` node (`status = "okay"`) | Active `qcom,wcn6750` (`icnss2`) + `bt_wcn6750` (`8` power supplies) (`status = "okay"`) |

> **Resulting Rule for `cuscoi`:** If local inspection confirms `/vendor/firmware_mnt/image/adrastea/` + `crbtfw*.tlv` (consistent with `Device Info HW` and `pwnagotchi-zero`), `cuscoi` uses **`WCN3990`/`WCN3991` (`adrastea` SNOC)**, NOT `WCN6750`. If `qca6750/` + `msbtfw*` are present instead, it uses NV/BDF-capped **`WCN6750`**. Both bring-up paths are fully specified below.

---

## 2. Firmware Blobs, Bus Wiring (`SNOC` + `QUP UART`), and Driver Architecture

### 2.1 Why `cuscoi` Uses `SNOC` (Not `PCIe` / `NVMe`)

Despite `CUSCO_M609` Sheet 08 depicting `PCIE0_REFCLK/RX0/TX0` balls on `U401Q` (`SM6450` / `SM7435` silicon) and the base `MontagueP` SoC DTS containing `qcom,pcie@1c00000` (`cnss_pci0`):
- `cuscoi` (`XT2429-2`) storage is **UFS 2.2** (`phy-qcom-ufs-qmp-v4-waipio.ko` in `modules.list.msm.parrot`; `LPDDR4X + UFS` in `Device Info HW` and `r/MotoG` repair breakdown), **not NVMe over PCIe** (see [Chapter 2](../02-uefi-loader-and-storage/)).
- On `SM7435` smartphones, the external `WCN3990` or `WCN6750` RF companion die (`WLAN0/1_I/Q_P/M` analog baseband I/Q + `WLAN0/1_WSI_CLK/DATA` + `WLAN_COEX_CLK/DATA`, Sheet 08 of `CUSCO_M609`) attaches to the SoC's internal **WPSS (Wireless Processor Subsystem) Hexagon DSP** (`remoteproc_wpss`), which communicates with APPS over **SNOC (System NoC)**, **SMEM**, **SMP2P** (`qcom,smp2p-wpss`), **GLINK**, and **QRTR** (`icnss`/`icnss2`), **not PCIe** `[VERIFIED: CODE/DTB]`.

### 2.2 Firmware Blob Inventory (`fw-wifi/` and `fw-bt/`)

All vendor binaries are excluded from Git and extracted locally from the phone's `/vendor/firmware_mnt/image/` (`NON-HLOS`) and `/vendor/bt_firmware/image/` (`BTFM`) partitions `[VERIFIED: CODE/DTB]`:

| Subsystem | `WCN3990` / `WCN3991` (`adrastea` / `ath10k`) Blobs | `WCN6750` (`qca6750` / `ath11k`) Blobs | Consumer / Loader |
| :--- | :--- | :--- | :--- |
| **WPSS / WLAN DSP** | `adrastea/wpss.mdt` + `.b00..bXX` (`[UNVERIFIED: NEEDS LOCAL DTB]`) and/or `wlanmdsp.mbn` (`WLAN.HL.2.0`) | `qca6750/wpss.mdt` + `wpss.b02..b07` (`WLAN.MSL.1.0.1`) and/or `wlanmdsp.mbn` | TrustZone PAS (`qcom_scm_pas`) into `remoteproc_wpss` reserved DRAM |
| **WLAN Board Calibration** | `bdwlan*.bin` / `board-2.bin` | `bdwlan*` / `board-2.bin` | WLFW QMI `BDF_DOWNLOAD` request from WPSS |
| **BT Rampatch** | `qca/crbtfw%02x.tlv` (e.g., `crbtfw21.tlv` or `crbtfw32.tlv`, indexed by `rom_ver`) `[VERIFIED: CODE/DTB]` | `qca/msbtfw%02x.mbn` (ELF, fallback `msbtfw%02x.tlv`) `[VERIFIED: CODE/DTB]` | Kernel `btqca` over QUPv3 4-wire UART (`EDL_PATCH_TLV_REQ_CMD`) |
| **BT NVM Config** | `qca/crnv%02x.bin` (`crnv%02xu.bin` if `ver.soc_id == QCA_WCN3991_SOC_ID`) `[VERIFIED: CODE/DTB]` | `qca/msnv%02x.bin` `[VERIFIED: CODE/DTB]` | Kernel `btqca` (`TLV_TYPE_NVM`, after `10 ms` settle) |

*(Note: If an engineering board matched Sheet 01's legacy `WCN3988` label, `btqca.c` selects `qca/apbtfw%02x.tlv` and `qca/apnv%02x.bin` with shifted `rom_ver` bit extraction `((soc_ver & 0x0f00) >> 5) | (soc_ver & 0x0f)`.)*

### 2.3 Wi-Fi Bring-Up in `hakios-xnu-kernel` (`wifi/lx` + `LinuxKPI`)

`hakios-xnu-kernel` implements Wi-Fi via unmodified Linux Atheros wireless drivers compiled against **FreeBSD 15.1 LinuxKPI** headers (`wifi/lx/patches/`) and a custom XNU shim (`wifi/lx/src/lx_base.c`, `lx_bus.c`, `lx_80211.c`, `lx_wpa.c`), wrapped behind `bsd/dev/board/wifi.c` and `board/wlfw.c` (`[VERIFIED: CODE/DTB]`: [`drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md); [AtomGit `hakios-xnu-kernel` Wi-Fi analysis](https://gitcode.com/)):

1. **16-Step WPSS + QMI Bring-Up (`wifi_step=1..16`, `wifi=1`):**
   - **Steps 1–5 (Hardware & Power):** Inspect SMEM (`0x80900000`), AOSS/AOP mailbox & IPCC doorbells, RPMh resource rails, PMIC voltage rails (3 WLAN + 2 DSP on `WCN6750`), and TLMM pin muxes.
   - **Steps 6–11 (TrustZone PAS Boot):** Validate `wpss.mdt`/segments inside the small ramdisk, notify AOP mailbox, authenticate ELF header via TrustZone (`PAS_INIT_IMAGE`), copy segments to WPSS reserved memory and read back to verify, allocate outbound `SMP2P` entry (`qcom,smp2p-wpss`), authenticate and release WPSS reset (`PAS_AUTH_AND_RESET`), and wait for WPSS ready. *(Crucial safety note from `hakios-xnu-kernel`: always execute Linux's `dsp_ask_to_stop()` graceful stop sequence before resetting WPSS via TrustZone, otherwise WPSS locks up until hard reboot.)*
   - **Steps 12–16 (GLINK + QRTR + WLFW QMI):** Map GLINK SMEM FIFOs, open dual `"IPCRTR"` channels, start QRTR RX thread, locate the WLFW QMI service endpoint, and launch the Linux driver (`lx_prepare()`, `lx_start()`, `lx_stop()`, `lx_transmit()`).

2. **Choosing the Linux Driver for `cuscoi` (`ath10k` vs. `ath11k`):**
   - **If local DTB confirms `WCN6750`:** Use upstream `hakios-xnu-kernel` **`tools/mk-ath11k.sh`** (`drivers/net/wireless/ath/ath11k/` on LinuxKPI + `wifi-wcn6750` board feature). Enable `wifi_irq=1` (MSI/SNOC IRQ instead of 1000 Hz polling), `wifi_ba=1` (Block Ack; omitting cuts throughput to ~20%), and `wifi_wide=1` (40/80 MHz channels).
   - **If local DTB confirms `WCN3990` (`adrastea`, expected for `cuscoi`):** **`ath11k` does NOT support `WCN3990`!** You must compile mainline **`drivers/net/wireless/ath/ath10k/`** (`snoc.c`, `wmi-tlv.c`, `core.c`, `ce.c` — matching `compatible = "qcom,wcn3990-wifi"`, already proven unchanged on `wifi/lx` LinuxKPI on `fajita`) and wire its `CE` (Copy Engine) + `QMI_WLFW` SNOC interrupts/DMA windows (`qcom,msa-fixed-perm` / `wlanmdsp.mbn` + `board-2.bin`). Compare against `vael01id/hakios-garnet`, which runs `WCN3990 / Adrastea SNOC` (`wifi=1`) on `SM7435-AB`.

3. **Darwin `Apple80211` Userspace Bridge (`wifid` + `en0`):**
   - `MiniIONetworkStack.cpp` and `BoardWLAN.cpp` register `en0` in IOKit so `wifid` and `configd` attach.
   - `wifid` communicates with the kernel via `SIOCGA80211` / `SIOCSA80211` ioctls (`redwood_net.c` -> `redwood_apple80211.c` -> single-threaded `_sta.c` `power()`/`scan()`/`heard()`/`join()`, returning 401-channel `SUPPORTED_CHANNELS`, 5456-byte `SCAN_REQ`, `ASSOCIATE` type `20` with error `21` on wrong PSK, and posting kernel events class `6` subclass `1` over `PF_SYSTEM` for `IO80211.framework`).

### 2.4 QUPv3 UART Wiring, `btqca`, and `bt=2` Bring-Up

On `SM7435` (`MontagueP` DTS) and `CUSCO_M609` Sheet 05, Bluetooth HCI runs over a 4-wire QUPv3 GENI HSUART:
- **Serial Engine:** `qupv3_se2_4uart` at `0x00988000` (`qcom,qup_uart@988000`; schematic `GPIO_14` = `CHK_BT_UART_CTS`, `GPIO_15` = `CHK_BT_UART_RFR`, `GPIO_16` = `CHK_BT_UART_TX`, `GPIO_17` = `CHK_BT_UART_RX` — `[UNVERIFIED: NEEDS LOCAL DTB]` verify exact SE index and GPIO pin numbers in `cuscoi`'s `fdt.dtb`).
- **Control & Coex Pins:** `CHK_SW_CTRL` (`GPIO_61` on Sheet 05; `qcom,bt-sw-ctrl-gpio` on `garnet`) and `BT_EN` GPIO, plus `WLAN_COEX_UART_TX/RX` (`GPIO_59..60`) and `WCN_RF_CLK` (`PMK6450 RFCLK5` + `SLEEP_CLK`).
- **Power Sequencing:** 4 PMIC regulators on `WCN3990` (`vdd-io`, `vdd-core`/XTAL, `vdd-pa`, etc.) vs. 8 regulators on `WCN6750`, controlled via RPMh (`0x17a00000`).

**`btqca` Initialization Sequence (`drivers/bluetooth/btqca.c` & `hakios-xnu-kernel`):**
1. Enable PMIC rails, deassert `BT_EN`, configure `qupv3_se2_4uart` at initial `115200` bps (`8N1`, hardware RTS/CTS flow control), then switch to high-speed baudrate (`3.2 Mbps` / vendor QCA baudrate command).
2. Read controller version (`qca_read_soc_version()`, opcode `EDL_PATCH_CMD_OPCODE` / `EDL_PATCH_VER_REQ_CMD`):
   - **Critical `WCN3991` / `WCN6750` Quirk:** Unlike `WCN3990` (`soc_type < QCA_WCN3991`), which returns version and TLV ACKs inside `HCI_EV_VENDOR` (`0xFF`) events, **`QCA_WCN3991` and `WCN6750` return them inside `HCI_EV_CMD_COMPLETE` (`0x0E`)** with `rlen + 1` bytes `[VERIFIED: CODE/DTB]`.
   - If `WCN6750`, send `qca_send_patch_config_cmd()` (`{ EDL_PATCH_CONFIG_CMD, 0x01, 0, 0, 0 }`) before downloading segments.
3. Download rampatch (`crbtfw*.tlv` or `msbtfw*.mbn`/`.tlv`) in `MAX_SIZE_PER_TLV_SEGMENT` chunks (`EDL_PATCH_TLV_REQ_CMD`), wait `10 ms`, then download NVM (`crnv*.bin` or `msnv*.bin`).
   - In mainline Linux `btqca.c`, `qca_tlv_check_data()` patches `EDL_TAG_ID_HCI` (`tlv_nvm->data[0] |= 0x80` to enable H4 in-band sleep + baudrate byte) and `EDL_TAG_ID_DEEP_SLEEP` (`0x01`). In contrast, `hakios-xnu-kernel`'s `bluetooth-wcn-uart` / `bluetooth-wcn6750` driver (`Documentation/drivers.md`) sends the NVM configuration **unmodified with in-band sleep disabled** (`"no in-band sleep"`) to prevent UART sleep/wake state-machine desyncs before PDC power management is active.
4. Set MSFT vendor extension opcode (`0xFD70`, supported on `WCN3990`/`3991`/`6750`), execute `HCI_OP_RESET`, read FW build info (on `>= WCN3991`), and verify `BD_ADDR`.

**Staged Bring-Up in `hakios-xnu-kernel` (`Documentation/phone-test.ru.md`):**
- **`bt=-1` (`phone_look`):** Read-only probe (`bt-uart:` prints GPIO pin state, rails, and QUP UART registers).
- **`bt=1`:** Powers controller on and executes `qca_read_soc_version()`, logging `product id`, `ROM version`, and `SoC id`.
- **`bt=2` (`phone_bt`):** Uploads `userland/fw-bt/` (`rampatch` and `nvm` declared inside `board.dts` `bluetooth { }`; use `bt_fw=0` to test ROM-only), executes `HCI_RESET`, registers IOKit service `"bluetooth"`, and hands the H4 HCI stream (`uuid` + termios preserved) to Darwin's `bluetoothd` + `libhakios.bt.dylib` (`connected by bluetoothd , the channel opened`) `[VERIFIED: CODE/DTB]`. *(Note: `vael01id/hakios-garnet` uses `bt=3` for `WCN3991`.)*

---

## 3. Bluetooth Audio Routing (A2DP + HFP Bridged via `Q6AFE` `RT_PROXY_RX` / `RT_PROXY_TX`)

Bluetooth audio on `SM7435` splits across two distinct data planes that interact differently with Chapter 4's ADSP/AudioReach (`adsp=1`, `sound=4`) pipeline ([Chapter 4 Audio & ADSP](../04-power-sleep-audio-and-haptics/)) `[VERIFIED: CODE/DTB]`:

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Darwin User Space (audiomxd / CoreAudio / bluetoothd)                     │
│   ├── A2DP Media: SBC/AAC encoded in user space ─► HCI ACL over QUP UART  │
│   └── HFP Voice Call: Darwin CallKit / Audio HAL                          │
│         ▲                                              │                  │
│         │ 48 kHz PCM (capture downlink)                ▼ 48 kHz PCM (inj) │
├─────────┼──────────────────────────────────────────────┼──────────────────┤
│ XNU Kernel (HakiosAudio / Q6AFE RT_PROXY Shim)         │                  │
│   ┌─────┴───────────────┐                  ┌───────────┴──────────────┐   │
│   │ q6afe-afe-proxy-tx  │ (READ_V2 ring)   │ q6afe-afe-proxy-rx       │   │
│   └─────▲───────────────┘                  └───────────┬──────────────┘   │
├─────────┼──────────────────────────────────────────────┼──────────────────┤
│ Hexagon ADSP (remoteproc-adsp@03000000 / AudioReach SPF)                  │
│   │ VoiceMMode1 / Q6Voice ◄──► MPSS Cellular Modem (AMR-WB / EVS)         │
│   │ (Optional HW Bypass: bt_sco_rx/tx ──► SLIMbus@3340000 btfmslim)       │
└───────────────────────────────────────────────────────────────────────────┘
```

1. **A2DP Stereo Media Path (`HCI ACL` over `qupv3_se2_4uart`):**
   - When `bluetoothd` opens an A2DP `AVDTP` stream, `audiomxd` / `CoreAudio` encodes PCM to SBC or AAC on the APPS cores and writes **HCI ACL packets** over the `bt=2` H4 UART transport (`qupv3_se2_4uart` at `0x00988000`)—no ADSP involvement is strictly required for basic A2DP playback (`3.2 Mbps` UART easily accommodates `~328 kbps` SBC or `~256 kbps` AAC).
   - *(Optional Hardware Offload Path)*: `CUSCO_M609` Sheet 05 wires `GPIO_129..130` as `CHK_BT_WLAN_SLIMBUS_CLK/DATA0`, matching `/soc/slim@3340000/ngd@1/btfmslim-driver` in `MontagueP` DTS, allowing ADSP-to-WCN digital audio streaming if ADSP SLIMbus transport is brought up later.

2. **HFP / SCO Bidirectional Voice Call Bridge via `Q6AFE` `RT_PROXY_RX` / `RT_PROXY_TX`:**
   - Cellular VoLTE/CS voice streams (`VoiceMMode1`) terminate directly inside the **Hexagon ADSP + MPSS** (`adsp_pas` at `0x03000000`), completely bypassing APPS memory by default `[VERIFIED: CODE/DTB]`.
   - While `MontagueP` DTS defines `bt_sco_rx` / `bt_sco_tx` over `SLIMbus` (`slim@3340000`), `hakios-xnu-kernel` does not yet implement Qualcomm's `ngd`/`btfmslim` driver stack `[VERIFIED: CODE/DTB]`.
   - **Software-Bridged Solution (`afe_proxy_rx` / `afe_proxy_tx`):** `MontagueP` DTS explicitly exposes `qcom,msm-dai-q6-afe-proxy-rx` and `qcom,msm-dai-q6-afe-proxy-tx` (`afe_proxy_rx` / `afe_proxy_tx`). As demonstrated in recent Qualcomm mainline/postmarketOS reverse-engineering (`ihusky02/fp5-pmos-kernel`, Dec 8, 2026), XNU can bridge ADSP call audio to Darwin's `bluetoothd` HFP/mSBC/CVSD socket without SLIMbus by implementing **Q6AFE Real-Time Proxy (`RT_PROXY_RX` / `RT_PROXY_TX`)**:
     - Allocate a shared DMA buffer mapped in ADSP's SMMU context (`lpass_tbu@151f5000`) and register it via GPR/AudioReach SPF (`RT_PROXY` `READ_V2` / `WRITE_V2` ring descriptors).
     - Route ADSP `VoiceMMode1` RX -> `RT_PROXY_TX` (downlink caller speech read by XNU at 48 kHz, resampled to 16 kHz mSBC / 8 kHz CVSD and sent as HCI SCO packets over UART to the headset) and headset mic -> HCI SCO RX -> `RT_PROXY_RX` -> ADSP `VoiceMMode1` TX.
   - Status on `cuscoi`: `HakiosAudio` basic ADSP playback exists for `garnet`, whereas `RT_PROXY_RX`/`TX` HFP bridging is unimplemented in `hakios-xnu-kernel` `[UNVERIFIED: NEEDS LOCAL DTB]` (requires `cuscoi` `/vendor/etc/acdbdata/` and ADSP topology blobs to extract `RT_PROXY` AudioReach subgraph IDs).

---

## 4. Configuring WoWLAN (Wake-on-WLAN) Filters into Qualcomm's Always-On PDC

In upstream `hakios-xnu-kernel`, system sleep (`syssleep=1` in `osfmk/arm64/psci_smp.c`) shuts off secondary CPU cores via PSCI and drops the boot CPU into WFI (`CXPC` / cluster power collapse), waking currently via the PMIC power button (`board/buttons.c`). Cross-reference [Chapter 4: SM7435 RPMh, PDC, and Deep Sleep](../04-power-sleep-audio-and-haptics/01-sm7435-rpmh-pdc-and-deep-sleep.md) for `CXPC` entry prerequisites.

### 4.1 Why Standard Interrupts Cannot Wake XNU from `CXPC`

On Qualcomm SoCs, once APPS enters `CXPC` (`CLUSTER_PD` / `CX_RET`), the GICv3 distributor/redistributors and APPS-side TLMM interrupt logic lose power or stop forwarding edge events `[COMMUNITY: REDDIT/XDA]` ([`theTechGoose/steam-frame-wowlan`](https://github.com/theTechGoose/steam-frame-wowlan/blob/master/TECHNICAL.md), Dec 2026). **Only interrupts explicitly wired into Qualcomm's always-on PDC (`interrupt-controller@b220000` on `SM7435`; `qcom,pdc-ranges`) can trigger AOSS/RPMh power-rail restoration and exit WFI** `[VERIFIED: CODE/DTB]`. Specifically, PCIe ITS LPIs and controller-muxed pins (such as `CLKREQ#` owned by a PCIe root complex) have **no path to PDC**.

Because `cuscoi` integrates its WCN radio via **SNOC + WPSS Hexagon DSP** (`remoteproc_wpss`, not external PCIe), WoWLAN wakeups for incoming APNs pushes follow a three-stage sequence:

### 4.2 Stage 1 — Program WMI WoW Packet Filters in WLAN Firmware (Before `syssleep=1`)

Before XNU suspends (`ath11k_wow_enable()` in [`drivers/net/wireless/ath/ath11k/wow.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/net/wireless/ath/ath11k/wow.c), or `ath10k/wow.c` for `WCN3990`):
1. **Keep WPSS + WCN Rails Powered:** Do **not** invoke `dsp_ask_to_stop()` or vote off the WPSS / WCN PMIC rails during XNU sleep; only stop APPS TX/RX host CE ring polling (`lx_stop()` suspend state) while keeping the WPSS STA association and GTK rekey offload alive (`WIPHY_WOWLAN_SUPPORTS_GTK_REKEY | WIPHY_WOWLAN_DISCONNECT`).
2. **Install APNs Push Byte-Pattern Filters (`WMI_WOW_ADD_PATTERN_CMDID`):**
   - Apple Push Notification service (`apsd`) maintains a persistent TLS/TCP connection over port `5223` (or `443` fallback).
   - Convert Ethernet `802.3` TCP/IPv4 match patterns (matching destination IPv4 + IP protocol `0x06` TCP + source port `5223` / `0x1467` or `443` / `0x01BB` + non-ACK payload length) into **802.11 + RFC 1042 SNAP header offsets** (`ath11k_wow_convert_8023_to_80211()` shifts `pkt_offset` across the 24-byte `ieee80211_hdr_3addr` + 8-byte `rfc1042_hdr`).
   - Register the converted byte mask and pattern via `WMI_WOW_ADD_PATTERN_CMDID`, enable wake events (`WOW_PATTERN_MATCH_EVENT`, `WOW_DEAUTH_RECVD_EVENT`, `WOW_GTK_ERR_EVENT`), and issue `WMI_WOW_ENABLE_CMDID` (waiting for `HTC_SUSPEND_COMPLETE`).

### 4.3 Stage 2 & 3 — PDC Wake Routing (`SMP2P` / `IPCC` vs. TLMM Wake GPIO) and Resume

Once WPSS enters WoW standby (`ath11k` MHI/HTC suspended):
1. **Hardware Wake Trigger into `pdc@b220000` (`0x0b220000`):**
   - When an APNs packet arrives matching the `5223`/`443` filter, WPSS buffers the frame and asserts its APPS wake signal through one of two PDC-backed sources defined in `MontagueP` DTS (`[VERIFIED: CODE/DTB]`; `[UNVERIFIED: NEEDS LOCAL DTB]` verify exact SPI/GPIO numbers in `cuscoi`'s `fdt.dtb`):
     - **Path A (WPSS `SMP2P` / `IPCC` Wake IRQ — Primary on SNOC):** WPSS toggles its `qcom,smp2p-wpss` outbound bit (`smp2p-wpss` `master-kernel` / `slave-kernel`) and fires `ipcc_mproc` (`0x0ed18000`) GIC SPI, which is mapped in `pdc@b220000` `qcom,pdc-ranges` (`<pdc_pin gic_spi count>`). XNU's PDC driver must unmask and keep this SPI enabled (`IRQ_WAKE` / `ENABLE_BANK`) across `psci_smp.c` sleep entry.
     - **Path B (Dedicated TLMM Wake GPIO, if populated):** If `cuscoi`'s `dtbo` maps a dedicated `wlan-host-wake` TLMM GPIO, map that TLMM GPIO through `qcom,pdc-ranges` (`tlmm_irq` -> `pdc_pin`) in `pinctrl-parrot` and set rising/falling edge polarity in `PDC_IRQ_i_CFG` (`0x0b220000` + `0x110` offset per PDC pin, cross-linked to [Chapter 4 PDC register map](../04-power-sleep-audio-and-haptics/01-sm7435-rpmh-pdc-and-deep-sleep.md)).
2. **XNU Resume Handshake (`smp2p_wow_exit`):**
   - AOSS/RPMh restores APPS `VDD_CX` and clocks; XNU exits WFI in `psci_smp.c`, re-enables GICv3, handles the PDC wake IRQ, notifies WPSS of host wakeup via `WMI_WOW_HOSTWAKEUP_FROM_SLEEP_CMDID` and **`SMP2P` `smp2p_wow_exit`** (`ath11k_wcn6750_pm_resume()` / `ath11k_wow_op_resume()` flips the `smp2p-wpss` wake-exit state bit `[VERIFIED: CODE/DTB]`), flushes buffered CE RX rings to `en0`, and delivers the APNs TCP segment to `apsd`.
   - **Implementation Gap:** Upstream `hakios-xnu-kernel` currently keeps `wifi` active without `suspend()`/`resume()` WoW WMI hooks or PDC wake-IRQ mask retention `[VERIFIED: CODE/DTB]`.

---

## Sources

1. [`oosexgang/hakios-xnu-kernel` — README, `Documentation/drivers.md`, and `Documentation/phone-test.ru.md`](https://github.com/oosexgang/hakios-xnu-kernel)
2. [`JosephMontfort/hakios-sm7435` — `SM7435-AB` (`garnet`) bring-up status](https://github.com/JosephMontfort/hakios-sm7435)
3. [`vael01id/hakios-garnet` — `SM7435-AB` (`WCN3990`/`Adrastea` SNOC `wifi=1`, `WCN3991` `bt=3`, `IPA 5.2`)](https://github.com/vael01id/hakios-garnet)
4. [`M0Rf30/android_device_xiaomi_dizi` — `WCN3990` vs. `WCN6750` firmware paths & power rail differences](https://github.com/M0Rf30/android_device_xiaomi_dizi)
5. [`dotberg/pwnagotchi-zero` — Empirical `cuscoi` (`qcacld-3.0/adrastea`, `/vendor/firmware_mnt/image/adrastea/*`) verification (May 28, 2026)](https://github.com/dotberg/pwnagotchi-zero)
6. [`Rama-Firmware-Dumps/Xiaomi/garnet` — `03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts` (`SM7435`/`parrot` register map)](https://gitlab.com/Rama-Firmware-Dumps/Xiaomi/garnet/-/blob/missi-user-16-BP2A.250605.031.A3-OS3.0.2.0.WNRCNXM-release-keys/vendor_bootdts/03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts)
7. [`Moto-SM7435-Devs/android_kernel_motorola_cuscoi` — `modules.list.msm.parrot`](https://github.com/Moto-SM7435-Devs/android_kernel_motorola_cuscoi/blob/android-16/modules.list.msm.parrot)
8. [`MotorolaMobilityLLC/kernel-msm` Issue #897 — `XT2429-2` `cuscoi_ge` `RETEU` kernel `6.6.118` (Oct 29, 2026)](https://github.com/MotorolaMobilityLLC/kernel-msm/issues/897)
9. [Linux `drivers/bluetooth/btqca.c` — `QCA_WCN3990`/`3991`/`6750`/`3988` firmware names, NVM tags, & Command Complete handling](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/bluetooth/btqca.c)
10. [Linux `drivers/net/wireless/ath/ath11k/wow.c` — `WCN6750` `smp2p_wow_exit` & 802.3-to-802.11 WMI WoW patterns](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/net/wireless/ath/ath11k/wow.c)
11. [Linux `drivers/net/wireless/ath/ath10k/snoc.c` — `qcom,wcn3990-wifi` SNOC driver & `wlanmdsp.mbn`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/net/wireless/ath/ath10k/snoc.c)
12. [`theTechGoose/steam-frame-wowlan/TECHNICAL.md` — Qualcomm PDC (`qcom,pdc-ranges`) & deep-sleep wake path analysis (Dec 2026)](https://github.com/theTechGoose/steam-frame-wowlan/blob/master/TECHNICAL.md)
13. [`ihusky02/fp5-pmos-kernel` — Q6AFE `RT_PROXY_RX`/`RT_PROXY_TX` bridge for ADSP `VoiceMMode1` <-> Bluetooth HFP (Dec 8, 2026)](https://github.com/ihusky02/fp5-pmos-kernel)
14. [`XT2429 Cuscoi Schematic` (`CUSCO_M609_MAIN_D2-4_20231228_2213`)](https://www.scribd.com/document/1012802550/XT2429-Cuscoi-Schematiic)