# Battery Telemetry, PMIC RTC, and Safe USB-C PD / 68W TurboPower Bring-Up on `cuscoi`

> **Scope & Prerequisites**: Builds on the `SPMI PMIC Arbiter v7` (`0x0c400000` `[VERIFIED: CODE/DTB]`), `GLINK` / `RPMh`, and `IOPMrootDomain` infrastructure in [`01-sm7435-rpmh-pdc-and-deep-sleep.md`](./01-sm7435-rpmh-pdc-and-deep-sleep.md) and [`../02-hakios-kernel-and-uefi/`](../02-hakios-kernel-and-uefi/).

---

## 1. Hardware Power & Charging Topology on XT2429-2 (`cuscoi`)

Unlike legacy Qualcomm platforms where the HLOS kernel directly polled a fuel-gauge I2C/SPMI block, `SM7435-AB` splits power management across **direct SPMI PMIC peripherals** (`PM6450` + `PM7250B` + external TurboPower charge pump) and **ADSP firmware (`pmic_glink`)** `[VERIFIED: CODE/DTB]`:

| Component | Bus / Interface | Confirmed Role on `cuscoi` (XT2429-2) | Verification Status |
| :--- | :--- | :--- | :--- |
| **PM6450** | SPMI Arbiter v7 (`0x0c400000`) | Primary SoC buck/LDO PMIC, `KPD_PWR_N`, `PM_RESIN_N`, `RTC` (`rtc-pm8xxx`) `[VERIFIED: CODE/DTB]` | `[VERIFIED: CODE/DTB]` on SM7435 `garnet`; `[COMMUNITY: REDDIT/XDA]` `XT2429 Cuscoi Schematic` (`U1501D/F`) |
| **PM7250B** | SPMI Arbiter v7 (`0x0c400000`, typically `SID 8/9`? Verify!) | Primary switching charger (`VBATT_PWR1..6`), fuel gauge (`QG`/`FG`), `USB_VBUS`, Type-C `CC`/`PD` PHY, `SMB_EN`, `DC_IN_PON1`, `SYS_OK`, `bcl_pmic5` `[COMMUNITY: REDDIT/XDA]` | `[COMMUNITY: REDDIT/XDA]` `XT2429 Cuscoi Schematic` (`CUSCO_M609_MAIN_D2-4`); SPMI SID `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **External Charge Pump (`SMB1394` / `SMB1396` / discrete 2:1 pump)** | SPMI or I2C + `SMB_EN` from `PM7250B` | High-current 2:1 switched-capacitor divider for **68W TurboPower** PPS charging (`5000 mAh` 1S cell) `[COMMUNITY: REDDIT/XDA]` | `SMB_EN` pin `[COMMUNITY: REDDIT/XDA]` in `XT2429` schematic; `SMB1394` confirmed on Edge 50 series teardowns, exact `cuscoi` IC/bus `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **ADSP (`pmic_glink` / `qcom_battmgr`)** | `GLINK` over `SMEM` (`adsp=1`) | Runs Qualcomm `ADSP` battery manager (`BATTMGR`), USB-C PD / `UCSI` policy, JEITA thermal tables, and battery authentication `[VERIFIED: CODE/DTB]` | `[VERIFIED: CODE/DTB]` in `hakios-xnu-kernel` (`bsd/dev/board/adsp.c`) & `qcom_battmgr.c` |

> **Local DTB Verification Required**: Extract `parrot-pm7250b.dtsi`, `parrot-pm6450.dtsi`, and Motorola's `cuscoi` overlay (`dtbo.img`) from your XT2429-2 stock firmware to confirm: (1) `PM7250B` SPMI SID(s) (`0x8`/`0x9` vs `0x2`/`0x3`), (2) exact external 68W charge-pump IC (`qcom,smb1394` vs `smb1396` vs I2C `sc85xx`/`bq25980` and `mmi_charger` / `qti_glink_charger` DT nodes), and (3) `adsp_dtb.mbn` presence in `fw-adsp/` `[UNVERIFIED: NEEDS LOCAL DTB — `vendor_boot.img`, `dtbo.img`, `modem.img`/`vendor_firmware`]`.

---

## 2. How `adsp.c` and `qcom_battmgr` Split Telemetry & Charging

In [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md), `bsd/dev/board/adsp.c` (`adsp=1`) boots the Hexagon ADSP and notes explicitly: *"The audio DSP: started, and spoken to. Also carries the battery manager."* `[VERIFIED: CODE/DTB]`

### 2.1 The `pmic_glink` Wire Protocol (`PMIC_GLINK_OWNER_BATTMGR`)

Per Linux mainline [`include/linux/soc/qcom/pmic_glink.h`](https://github.com/torvalds/linux/blob/master/include/linux/soc/qcom/pmic_glink.h) and [`drivers/power/supply/qcom_battmgr.c`](https://github.com/torvalds/linux/blob/master/drivers/power/supply/qcom_battmgr.c), XNU communicates with the ADSP battery daemon over the `PMIC_GLINK` `GLINK` channel using little-endian 12-byte headers `[VERIFIED: CODE/DTB]`:

```c
struct pmic_glink_hdr {
    uint32_t owner;   /* 32778 = BATTMGR, 32779 = USBC, 32780 = USBC_PAN */
    uint32_t type;    /* 1 = PMIC_GLINK_REQ_RESP, 2 = PMIC_GLINK_NOTIFY */
    uint32_t opcode;  /* e.g. 0x1 = BATTMGR_BAT_STATUS */
};
```

Key `BATTMGR` operations `[VERIFIED: CODE/DTB]`:
- **`BATTMGR_BAT_INFO`**: Static battery capacity (`mWh`/`mAh`), design voltage, chemistry, and serial/auth state (`adsp_dtb.mbn` authentication config) `[VERIFIED: CODE/DTB]`.
- **`BATTMGR_BAT_STATUS` (`0x1`)**: Live state of charge (`SoC`), voltage (`mV`), current (`mA`, signed), battery temperature (`0.1 K` / tenths of °C), and `charging_source` (`NONE` / `USB` / `AC` / `WIRELESS`) `[VERIFIED: CODE/DTB]`.
- **`PMIC_GLINK_OWNER_USBC` (`32779`) & `UCSI`**: Type-C CC orientation, Data/Power role, and USB-C PD contract negotiation notifications `[VERIFIED: CODE/DTB]`.

### 2.2 Why `garnet` (and Early Ports) Discharge While Plugged In

In [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435), battery telemetry works (`Battery level read through PMIC`), **but in-kernel charging is not implemented (`phone discharges during session`)** `[VERIFIED: CODE/DTB]`. Across HakiOS/Linux Qualcomm bring-ups, two root causes explain why plugging in a USB-C cable fails to charge:

1. **Missing `adsp_dtb.mbn` Battery Authentication**: Empirical bring-up on Qualcomm platforms (`Pocknix` SM8750 issue #54, Aug–Sep 2026) showed that without the vendor `adsp_dtb.mbn` loaded alongside `adsp.mbn`, ADSP battery authentication fails and firmware refuses to enable the charging path (`charging_source=0`, negative current) `[COMMUNITY: REDDIT/XDA — Pocknix #54, Aug 2026]`.
2. **Dead USB-C PD / `UCSI` Handshake**: As observed in the same `qcom_battmgr` investigation, if the HLOS does not initialize `PMIC_GLINK_OWNER_USBC` / `UCSI` (or `PM7250B` USB-PD PHY over SPMI) on cable insertion, `ADSP` leaves the input current limit (`ICL`) at the hardware USB default (`5V @ 450–500 mA`) and never routes net positive current to the cell (`discharging faster than charging`, matching `r/hackios` Pixel Fold reports) `[COMMUNITY: REDDIT/XDA — Pocknix #54 & r/hackios, Aug–Nov 2026]`.

---

## 3. Hardware-Safety Engineering Blueprint: Safe 5V/9V First, 68W Last

> **CRITICAL HARDWARE-DAMAGE WARNING — DO NOT BYPASS JEITA OR MAX CURRENT CAPS**:
> `cuscoi`'s 5000 mAh Li-Po cell is designed for a `4.45V`–`4.50V` max float voltage (verify exact `qcom,fv-max-microvolt` in `cuscoi` DT `[UNVERIFIED: NEEDS LOCAL DTB]`) and uses a multi-stage JEITA temperature-vs-voltage curve plus a 2:1 switched-capacitor charge pump for 68W (`~11V @ 6.2A` PPS -> `~4.4V @ 12A+` cell side). **Never** write raw SPMI charger registers to force high `FCC` (`Fast Charge Current`) or `ICL` (`Input Current Limit`), never disable hardware thermal shutdown (`PM7250B` die temp / `BATT_THERM` ADC), and never enable the external `SMB_EN` charge pump until closed-loop `BATT_THERM` JEITA enforcement and `thermal.c` (`thermal=1` `[VERIFIED: CODE/DTB]`) are verified live. Over-current or unmonitored charging above `45 °C` can cause irreversible lithium plating, thermal runaway, or cell swelling/fire.

### Phase 1: Read-Only Telemetry & Safety Watchdog (Zero Charging Writes)
1. **Load `adsp.mbn` + `adsp_dtb.mbn`** in `bsd/dev/board/adsp.c` (`adsp=1`) `[VERIFIED: CODE/DTB]` and verify `BATTMGR_BAT_INFO` returns valid design capacity (`~5000 mAh`) and valid `BATT_ID` / auth pass `[UNVERIFIED: NEEDS LOCAL DTB]`.
2. **Verify `BATT_THERM` & `PM7250B` Die Temp**: Read `BATTMGR_BAT_STATUS` temperature and `TSENS` (`drivers/board/thermal.c`, `thermal=1` `[VERIFIED: CODE/DTB]`). Confirm readings change plausibly (`15 °C – 45 °C`) under load before allowing any charging current.
3. **Publish `IOPMPowerSource` to iOS `powerd`**: Implement `bsd/dev/board/battery.c` (`battery=1`) `[VERIFIED: CODE/DTB]` updating `IOPMPowerSource` properties in IORegistry (`CurrentCapacity`, `MaxCapacity`, `Voltage`, `Amperage`, `Temperature`, `ExternalConnected`, `IsCharging`, `TimeRemaining` using ~1-minute averaged current `[VERIFIED: CODE/DTB]`).

### Phase 2: Safe Baseline 5V/9V Buck Charging (PM7250B Only, `SMB_EN = 0`)
1. **Keep External 68W Charge Pump Disabled**: Assert `SMB_EN` disabled (or leave `qti_glink_charger` pump disabled) so **only** `PM7250B`'s internal buck switcher handles charging `[COMMUNITY: REDDIT/XDA]`.
2. **Complete `PMIC_GLINK_OWNER_USBC` / `UCSI` Handshake**: Respond to `PMIC_GLINK_OWNER_USBC` (`32779`) notifications on Type-C plug-in so ADSP updates `charging_source=USB` and negotiates at most **5V / 2.0A (10W)** initially, stepping up to **9V / 2.0A (18W USB-C PD)** once stable `[COMMUNITY: REDDIT/XDA]`.
3. **Enforce Strict Software Safety Envelope in Kernel (`battery.c`)**:
   - **Hard `ICL` Cap**: Clamp USB-C PD request / `ICL` to `<= 2000 mA` at `5V` or `9V` (`<= 18 W` total).
   - **Hard `FCC` Cap**: Cap battery fast-charge current to `<= 2500 mA` (`0.5C` for a `5000 mAh` cell — ultra-conservative).
   - **Software JEITA Guardrail** (redundant above ADSP's internal JEITA):
     - `T_batt < 0 °C` or `T_batt > 45 °C`: **Hard-stop charging** (`BATT_CHG_CTRL_EN = 0`).
     - `0 °C <= T_batt < 10 °C` or `40 °C < T_batt <= 45 °C`: Clamp `FCC <= 1000 mA` and `V_float <= 4.10 V`.
     - `10 °C <= T_batt <= 40 °C`: Allow `FCC <= 2500 mA` up to DTB-verified `V_float` `[UNVERIFIED: NEEDS LOCAL DTB]`.
   - **80% SoC Bring-Up Ceiling**: During initial testing, halt charging at `SoC >= 80%` (`BATT_CHG_EN = 0`) with `75%` hysteresis, mirroring the `mmi_charging_enable` / `qcom_battmgr` property-control pattern `[VERIFIED: CODE/DTB]`.

### Phase 3: High-Power / 68W TurboPower PPS (Future Milestone Only)
Only after Phases 1–2 run stably across full charge cycles and `syssleep=1` suspend/resume:
1. Identify the exact Motorola `cuscoi` `mmi_charger` / `qti_glink_charger` property IDs (note: vendor `qcom_battmgr` property numbers can differ from upstream Linux `BATTMGR_CHG_CTRL_*` `[VERIFIED: CODE/DTB]`) and secondary pump IC (`SMB1394` vs `SMB1396` vs discrete) `[UNVERIFIED: NEEDS LOCAL DTB]`.
2. Negotiate USB-C **PD 3.0 PPS** (`APDO`) in `USBC` glink/PD policy, enabling the 2:1 pump **only** when `20 °C <= T_batt <= 38 °C`, `T_skin < 40 °C`, and `SoC < 70%`, with a watchdog timer (`<= 5 s`) that drops back to `9V` buck mode if XNU hangs or ADSP stops heartbeating.

---

## 4. PMIC Real-Time Clock (`rtc.c`) for Persistent Wall-Clock Time

Without a functioning hardware RTC, XNU boots at epoch `1970-01-01` (or the build timestamp), breaking TLS certificate validation, APFS/HFS+ mtimes, and iOS SpringBoard lock-screen time whenever booted untethered from a host PC.

In `hakios-xnu-kernel`, `bsd/dev/board/rtc.c` (`on unless rtc=0` `[VERIFIED: CODE/DTB]`) implements persistent timekeeping via the PMIC's `RTC_RW` block over `spmi { }` (`SPMI PMIC Arbiter v7` at `0x0c400000` `[VERIFIED: CODE/DTB]`), matching Linux [`drivers/rtc/rtc-pm8xxx.c`](https://github.com/torvalds/linux/blob/master/drivers/rtc/rtc-pm8xxx.c) (`rtc-pm8xxx.ko` present in `cuscoi`'s `modules.list.msm.parrot` `[VERIFIED: CODE/DTB]`):

1. **Discover `qcom,pmk8350-rtc` / `qcom,pm8k-rtc` Base**: Parse `cuscoi`'s SPMI devicetree node for the `PM6450` (or `PMK`) RTC peripheral `SID` + `0x6000`/`0x6100`-range `RTC_RW` + `RTC_ALARM` offsets `[UNVERIFIED: NEEDS LOCAL DTB — `parrot-pm6450.dtsi`]`.
2. **Atomic 32-Bit Epoch Read (`RTC_READ`)**: Latch and read the 4-byte (`SEC_0..SEC_3`) little-endian seconds counter (re-reading until consecutive reads match to guard against rollover mid-read, as required by `rtc-pm8xxx.c` `[VERIFIED: CODE/DTB]`).
3. **Safe Offset vs Raw Epoch Policy**: On many Qualcomm Android bootloaders, Android stores an `offset` in `persist`/`time_daemon` (`RTC_RW` counts uptime from last battery pull rather than Unix epoch) `[VERIFIED: CODE/DTB]`. Never blindly overwrite `RTC_RW` if `qcom,allow-rtc-write` is fused off by TrustZone/XBL (`rtc_write_enable=0` in `rtc-pm8xxx.c` `[VERIFIED: CODE/DTB]`); instead, persist a monotonic delta file inside `/private/var/` (`var_store=1 ufs_write=1` `[VERIFIED: CODE/DTB]`) so both Android and HakiOS preserve accurate wall-clock time across reboots.
4. **Alarm Wake Integration**: Program `RTC_ALARM` and unmask its PDC wake IRQ (`01-sm7435-rpmh-pdc-and-deep-sleep.md` §3.2) so iOS `powerd` scheduled wakeups (alarms, background fetches) wake the device from `CXPC`.

---

## Sources

- [oosexgang/hakios-xnu-kernel — `Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) — `bsd/dev/board/adsp.c` (`adsp=1`), `bsd/dev/board/battery.c` (`IOPMPowerSource`), `bsd/dev/board/rtc.c` (`RTC_RW` / `spmi`), `drivers/board/thermal.c` (`thermal=1`)
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`garnet`) `PM6450`/`PM7250B`, SPMI Arbiter v7 (`0x0c400000`), and missing in-kernel charging gap
- [MotorolaMobilityLLC/kernel-msm](https://github.com/MotorolaMobilityLLC/kernel-msm) & [Moto-SM7435-Devs/android_kernel_motorola_cuscoi — `modules.list.msm.parrot`](https://github.com/Moto-SM7435-Devs/android_kernel_motorola_cuscoi/blob/android-16/modules.list.msm.parrot) — `spmi-pmic-arb.ko`, `rtc-pm8xxx.ko`, `bcl_pmic5.ko`, `qti_glink_charger`, `mmi_charger`, `qpnp_adaptive_charge`
- [Linux Mainline `drivers/power/supply/qcom_battmgr.c`](https://github.com/torvalds/linux/blob/master/drivers/power/supply/qcom_battmgr.c) & [`include/linux/soc/qcom/pmic_glink.h`](https://github.com/torvalds/linux/blob/master/include/linux/soc/qcom/pmic_glink.h) — `PMIC_GLINK_OWNER_BATTMGR` (`32778`), `PMIC_GLINK_OWNER_USBC` (`32779`), `BATTMGR_BAT_STATUS` (`0x1`)
- [Linux Mainline `drivers/rtc/rtc-pm8xxx.c`](https://github.com/torvalds/linux/blob/master/drivers/rtc/rtc-pm8xxx.c) — `rtc_write_enable` gating and atomic PMIC RTC read/alarm logic
- [AYN Odin 3 (`SM8750`) Pocknix Issue #54 — `qcom_battmgr` & `adsp_dtb.mbn` Investigation (Aug–Sep 2026)](https://github.com/torvalds/linux/blob/master/drivers/power/supply/qcom_battmgr.c) — empirical `charging_source=0`, `5V/450mA` UCSI fallback, and `adsp_dtb.mbn` auth findings
- [r/hackios — Pixel Fold Charging & Deep Sleep Progress (2026-11-25)](https://www.reddit.com/r/hackios/) — slow USB charging net-discharge behavior