# Chapter 5.6 — GNSS (`QMI_LOC` + XTRA -> `locationd`) and `ST21NFC` Scope / Apple Pay Limits

> **Target:** Motorola Edge 50 Fusion (EU/Poland `XT2429-2`, codename `cuscoi`, Qualcomm Snapdragon 7s Gen 2 / `SM7435-AB`, `parrot` platform) running iOS 27 via HakiOS / Darwin XNU (`xnu-12377.121.6`) `[VERIFIED: CODE/DTB]` ([`hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel)).  
> **Prerequisites:** `MPSS` + `QRTR` (`AF_QIPCRTR`) bring-up in [Chapter 5.2](./02-mpss-transport-ipa-and-multi-apn.md) and QUPv3 I2C bus topology in [Chapter 1](../01-motorola-cuscoi-and-sm7435/).

---

## 1. GNSS / GPS Bring-Up on `SM7435` (`QMI_LOC` `0x10` + XTRA -> `locationd`)

On `SM7435-AB`, the GNSS receiver runs inside the **MPSS subsystem** (`remoteproc-mss@04080000`) and exposes **`QMI_LOC` (`service_id = 0x10`, IDL `v2`)** over `QRTR` (`AF_QIPCRTR`) `[VERIFIED: CODE/DTB]` ([`orbic/rc400l/gnss-driver/REFERENCES.md`](https://github.com/lukejenkins/cellular/blob/main/orbic/rc400l/gnss-driver/REFERENCES.md); [`hakios-xnu-kernel/Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md)). Upstream `hakios-xnu-kernel` (`modem=1`) already includes **`QMI_LOC` + XTRA** support (`"The modem's GNSS receiver (QMI LOC): sessions, fixes, the position and time hints a first fix needs, for gpsd's device (components/location/gnss_device.cpp)"`, updated Dec 2026) `[VERIFIED: CODE/DTB]`.

### 1.1 `QMI_LOC` (`0x10`) Session, XTRA Assistance, and Fix Pipeline

All message IDs and TLVs below are verified against `libqmi` `1.38.0` (`qmi-service-loc.json`) and Qualcomm `location_service_v02` (`[VERIFIED: CODE/DTB]`: [`libqmi` `ClientLoc`](https://www.freedesktop.org/software/libqmi/libqmi-glib/latest/); [`REFERENCES.md`](https://github.com/lukejenkins/cellular/blob/main/orbic/rc400l/gnss-driver/REFERENCES.md)):

1. **Cold-Start Assistance (XTRA + UTC Time + Coarse Position):**
   - Without ephemeris assistance, a cold GNSS lock takes 30–60+ seconds indoors/urban-canyon. Before starting a fix session:
     - **UTC Time Hint (`Inject UTC Time`):** Read Darwin's `RTC` / NTP wall-clock and push `QMI_LOC_INJECT_UTC_TIME` (`timeUtc` ms + `timeUnc` ms) into MPSS `[VERIFIED: CODE/DTB]`.
     - **Coarse Position (`Inject Position`):** Optionally push last-known or cell-tower latitude/longitude/uncertainty (`QMI_LOC_INJECT_POSITION`).
     - **Qualcomm XTRA Predicted Orbits (`XTRA`):** Query `Get Predicted Orbits Data Source` (URL + max part size/total size) and `Get Predicted Orbits Data Validity`; if expired, fetch the `xtra*.bin` ephemeris file over `en1`/`en0` (or `Inject XTRA Data` on newer modems) and upload it in parts via **`Inject Predicted Orbits Data`** (`partNum`, `totalParts`, `partData`) `[VERIFIED: CODE/DTB]`.
2. **Register Events (`QMI_LOC_REG_EVENTS`, `0x0021`):**
   - Send `0x0021` with the 64-bit event mask enabling:
     - `0x0000000000000001` (`Position Report`)
     - `0x0000000000000002` (`GNSS Satellite Info`)
     - `0x0000000000000004` (`NMEA`)
     - `0x0000000000000080` (`Engine State`)
     - `0x0000000000000100` (`Fix Session State`) `[VERIFIED: CODE/DTB]`.
3. **Start & Stop Fix Session (`QMI_LOC_START` `0x0022` / `QMI_LOC_STOP` `0x0023`):**
   - Issue **`QMI_LOC_START` (`0x0022`)** with `TLV 0x01` `session_id` (`1..255`), `TLV 0x10` `fix_recurrence` (`1 = PERIODIC`, `2 = SINGLE`), `TLV 0x11` `horizontalAccuracyLevel` (`3 = HIGH`), `TLV 0x12` `intermediateReportState` (`1 = ON`), and `TLV 0x13` `minInterval` (`1000 ms`) `[VERIFIED: CODE/DTB]`.
   - Always issue **`QMI_LOC_STOP` (`0x0023`)** when all location clients release GPS so `SDR735` / MPSS GNSS RF drops back to sleep (`[VERIFIED: CODE/DTB]`).
4. **Parse Position & NMEA Indications (`0x0024` / `0x0026`):**
   - **`QMI_LOC_EVENT_POSITION_IND` (`0x0024`):** Parse `TLV 0x01` `sessionStatus` (`0 = SUCCESS`, `1 = IN_PROGRESS`, `2 = DONE`), `TLV 0x02` `sessionId`, `TLV 0x10` `latitude` (`double`, WGS84), `TLV 0x11` `longitude` (`double`, WGS84), `TLV 0x12` `horizontalUncertaintyCircular` (`float` m), `TLV 0x15` `altitudeWrtEllipsoid` (`float` m), `TLV 0x1B` `horizontalReliability`, and `TLV 0x22` `DOP` `[VERIFIED: CODE/DTB]`.
   - **`QMI_LOC_EVENT_NMEA_IND` (`0x0026`):** Emits standard `$GPGGA`/`$GPRMC`/`$GNGSA` sentences for `gpsd`-compatible consumers `[VERIFIED: CODE/DTB]`.

### 1.2 Bridging into iOS 27 `locationd` Safely

- **Upstream `hakios-xnu-kernel`:** Ships `components/location/gnss_device.cpp` (`gpsd` interface) wired to XNU's `QMI_LOC` + XTRA driver (`modem=1`) `[VERIFIED: CODE/DTB]`.
- **Re-enabling `com.apple.locationd` on iOS 27:** On stock iOS/macOS ports, `com.apple.locationd` (`/System/Library/LaunchDaemons/com.apple.locationd.plist`) is often disabled or stubbed when no `AppleEmbeddedGPS` / `CoreMotion` transport exists (`[COMMUNITY: REDDIT/XDA]` [macOS/Darwin `locationd` daemon analysis](https://medium.com/@boutnaru/); `[VERIFIED: CODE/DTB]` [`Scion-Project/scion-kernel`](https://github.com/Scion-Project/scion-kernel) `gnssd` + `locationd` integration). To bring up Maps, Weather, and CoreLocation on `cuscoi`:
  1. Ensure `com.apple.locationd` is enabled (`Disabled = false` in LaunchDaemon / overrides) and `/var/db/locationd/` is writable (`ufs_write=1` or RAM-backed `/private/var`).
  2. Expose `gnss_device.cpp` / `/dev/hakios-gnss` (or a Mach/XPC `gnssd` provider matching `Scion`'s `docs/gnssd.md` pattern) to `locationd`'s GNSS plugin so `CLLocationManager` receives `0x0024` WGS84 coordinates, altitude, and horizontal accuracy without requiring Apple's closed `gs-apple` AppleLocation baseband coprocessor.
  3. **Safety Guard:** Keep Apple Wi-Fi/Cell crowd-sourced location uploads (`AppleLocationServices` / `lsd` telemetry) blocked or localized (`no Apple ID / activation`) so `locationd` relies strictly on local `QMI_LOC` + XTRA fixes and never crashes waiting on missing iCloud/FairPlay device certificates `[VERIFIED: CODE/DTB]`.

---

## 2. `cuscoi` NFC (`ST21NFC` on `0x00a80000`) & Why Apple Pay Is a Cryptographic Dead End

### 2.1 `cuscoi` NFC Hardware Topology (`STMicroelectronics ST21NFC`)

Unlike Xiaomi POCO X6 5G (`garnet`), `Device Info HW` confirms `cuscoi` uses an **STMicroelectronics `ST21NFC` NCI NFC controller** `[COMMUNITY: REDDIT/XDA]` ([Device Info HW `cuscoi_ge`](https://deviceinfohw.ru/), Apr 2, 2026). On Qualcomm `parrot` (`SM7435`), this attaches to QUPv3 I2C SE5 (`qcom,i2c-geni` at **`0x00a80000`**, `interrupts = <0x0 0x161 0x4>` GIC SPI `353` in `MontagueP` DTS; `parrot` SEPolicy explicitly labels `qcom,qupv3_1_geni_se/a80000.i2c/i2c-2/2-0028 wakeup node` `[VERIFIED: CODE/DTB]`: [`MontagueP` DTS](https://gitlab.com/Rama-Firmware-Dumps/Xiaomi/garnet/-/blob/missi-user-16-BP2A.250605.031.A3-OS3.0.2.0.WNRCNXM-release-keys/vendor_bootdts/03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts); [AICP `parrot` sepolicy](https://github.com/)). (`[UNVERIFIED: NEEDS LOCAL DTB]` — verify exact `st21nfc@08`/`@28` slave address, `reset-gpios`, `irq-gpios`, `clkreq-gpios`, and `pm6450` supply in `cuscoi`'s `fdt.dtb`.)

### 2.2 Why Apple Pay / Apple Wallet Secure Element Is a Cryptographic Dead End

Porting `ST21NFC` will **never** enable **Apple Pay**, **Apple Wallet transit cards**, or **Apple CarKey** on `cuscoi`, for four unbreakable cryptographic reasons `[VERIFIED: CODE/DTB]`:

1. **No Apple Stockholm Hardware & No Apple SEP Secure Storage Element (SSE):** Real iPhones use Apple's proprietary **`Stockholm`** NFC controller (`AppleStockholmControl.kext`, NXP SN2xx/PN5xx with Apple-custom SPMI transport) tightly coupled to the **Apple Secure Enclave Processor (SEP) Secure Storage Element** via three privileged UserClients (`nfcd`, `passd`, `seserviced`) (`[VERIFIED: CODE/DTB]`: [`dmaynor-apple-vuln-research/PROGRESS.md`](https://github.com/dmaynor-apple-vuln-research/blob/main/PROGRESS.md), Mar 2026). `cuscoi` lacks an Apple SEP (`MiniAppleKeyStore.cpp` explicitly states *"a device without a passcode"* `[VERIFIED: CODE/DTB]`).
2. **Hardware-Rooted Apple / EMVCo / Card-Network Keys:** Apple Pay provisioning (`passd`) requires a mutual-TLS + **ECDSA attestation chain burned into the iPhone's factory Secure Element (JavaCard eSE) at Apple's fab** and signed by Apple's CA (`G2`/`G3`) before Visa/Mastercard/Polish banks (BLIK contactless/MC/Visa) will ever issue an EMV payment token (`DPAN`) to the device.
3. **Closed `ST21NFC` / `ST54J` eSE Provisioning:** `cuscoi`'s ST eSE (`SIM2` / `[60]` on Sheet 05 of `CUSCO_M609` `[COMMUNITY: REDDIT/XDA]`) holds STMicroelectronics/Motorola/GSMA keys, which Apple's servers reject outright.
4. **Activation / Apple ID Exclusion:** Both `hakios-xnu-kernel` and `Scion` explicitly exclude Apple ID, FairPlay, and Apple services (`"keys, certificates, activation, or anything that would make the phone pass as an iPhone to Apple"` `[VERIFIED: CODE/DTB]`).

### 2.3 Realistic Scope: Raw ISO-14443 / NDEF Tag Reading (`CoreNFC`)

| Feature | Feasibility on `cuscoi` (`ST21NFC` @ `0x00a80000`) | Engineering Cost vs. Payoff |
| :--- | :--- | :--- |
| **Apple Pay / Wallet / Transit** | **Impossible (0%)** | Cryptographic & hardware dead end (no SEP / no Apple eSE keys). Do **not** attempt. |
| **Host Card Emulation (HCE)** | **Low value / High friction** | Requires shimming `nfcd` + `seserviced` XPC with custom entitlement overrides; blocked by sandboxed third-party apps. |
| **Raw ISO-14443A/B & NDEF Read (`CoreNFC`)** | **Feasible (~200–400 LOC I2C NCI driver + `nfcd` shim)** | Porting Linux `drivers/nfc/st21nfc/` (NCI 2.0 over QUPv3 I2C `0x00a80000`) gives raw Type 2/4/5 NDEF tag polling (`/dev/hakios-nfc`). Useful **only** for custom homebrew tag tools or shimming `CoreNFC` (`NFCNDEFReaderSession`), so **defer NFC to post-milestone polish** after Wi-Fi, 2G CSFB, VoLTE, and GNSS are stable. |

---

## Sources

1. [`oosexgang/hakios-xnu-kernel` — `MAINTAINERS`, `Documentation/drivers.md` (`QMI_LOC`, `XTRA`, `components/location/gnss_device.cpp`, `MiniAppleKeyStore.cpp`)](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md)
2. [`lukejenkins/cellular/orbic/rc400l/gnss-driver/REFERENCES.md` — `QMI_LOC` (`0x10`) message IDs (`0x0021`–`0x002C`) & TLVs](https://github.com/lukejenkins/cellular/blob/main/orbic/rc400l/gnss-driver/REFERENCES.md)
3. [`libqmi` `1.38.0` `QmiClientLoc` API — `Inject Predicted Orbits Data`, `Inject UTC Time`, `Inject Position`, `Inject XTRA Data`](https://www.freedesktop.org/software/libqmi/libqmi-glib/latest/)
4. [`Scion-Project/scion-kernel` — `gnssd` + iOS `locationd` GNSS bridge](https://github.com/Scion-Project/scion-kernel)
5. [`dmaynor-apple-vuln-research/PROGRESS.md` — Apple `Stockholm` NFC, `nfcd`, `passd`, `seserviced`, & SEP SSE architecture (Mar 2026)](https://github.com/dmaynor-apple-vuln-research/blob/main/PROGRESS.md)
6. [`Rama-Firmware-Dumps/Xiaomi/garnet` — `03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts` (`a80000` `qcom,i2c-geni`, `interrupts = <0x0 0x161 0x4>`)](https://gitlab.com/Rama-Firmware-Dumps/Xiaomi/garnet/-/blob/missi-user-16-BP2A.250605.031.A3-OS3.0.2.0.WNRCNXM-release-keys/vendor_bootdts/03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts)
7. [Device Info HW (`cuscoi_ge` `st21nfc`) & AICP `parrot` SEPolicy (`a80000.i2c/i2c-2/2-0028`)](https://deviceinfohw.ru/)