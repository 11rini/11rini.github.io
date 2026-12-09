# Chapter 5.3 — Poland 2G CSFB Day-1 Voice, `QMI_WMS` SMS, `Q6Voice`, and `CommCenter` / `CallKit` Bridging

> **Target:** Motorola Edge 50 Fusion (EU/Poland `XT2429-2`, codename `cuscoi`, Qualcomm Snapdragon 7s Gen 2 / `SM7435-AB`, `parrot` platform) running iOS 27 via HakiOS / Darwin XNU (`xnu-12377.121.6`) `[VERIFIED: CODE/DTB]` ([`hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel)).  
> **Prerequisites:** `MPSS` + `SDR735` boot, `QRTR` (`AF_QIPCRTR`), `QMI_UIM` SIM/eSIM provisioning, and `IPA v5.2` bring-up in [Chapter 5.2](./02-mpss-transport-ipa-and-multi-apn.md), plus Hexagon ADSP / `Q6Voice` audio routing in [Chapter 4](../04-power-sleep-audio-and-haptics/).

---

## 1. Poland's Cellular Network Reality (Late 2026) & Why 2G CSFB Is Day-1 Voice

Before tackling the multi-daemon VoLTE stack ([Chapter 5.4](./04-volte-ims-and-openimsd-port.md)), **2G GSM Circuit-Switched Fallback (CSFB)** is the mandatory Day-1 voice milestone on `XT2429-2` in Poland (`[COMMUNITY: REDDIT/XDA]` — operator retirement schedules updated through Nov 2026).

### 1.1 Polish MNO 2G / 3G Shutdown Schedule (Status as of December 2026)

| Polish Operator (`PLMN`) | 3G (UMTS 900/2100) Status | 2G (GSM 900/1800) Status & Target | Practical Impact on `cuscoi` |
| :--- | :--- | :--- | :--- |
| **T-Mobile PL** (`260/02`) | **Shut down** (completed Q2/mid-2023) | **Active** — contractually guaranteed unchanged through **31 Dec 2027**; gradual phase-out possible from **2028** | No 3G CS fallback; LTE data + **2G GSM CSFB** required until VoLTE is active (`[COMMUNITY: REDDIT/XDA]`: [Jablotech B2B, Nov 24, 2026](https://b2b.jablotech.pl/)) |
| **Orange PL** (`260/03`) | **Shut down** (completed Nov 2025) | **Active** — group phase-out target **2028–2030** (2030 latest) | No 3G CS fallback; LTE data + **2G GSM CSFB** works nationwide (`[COMMUNITY: REDDIT/XDA]`: [Jablotech B2B, Nov 24, 2026](https://b2b.jablotech.pl/); [Rosenberger Telematics, Sep 2026](https://www.rosenberger-telematics.com/)) |
| **Play / P4** (`260/06`) | **Final retirement** (started Apr 2025; completed across 2026 / tail into 2027) | **Active** — **no official shutdown date** announced | Treat 3G as unavailable; LTE data + **2G GSM CSFB** works (`[COMMUNITY: REDDIT/XDA]`: [Jablotech B2B, Nov 24, 2026](https://b2b.jablotech.pl/)) |
| **Plus / Polkomtel** (`260/01`) | **Phasing out** (started Nov 2026 in 3 areas; nationwide Jan–Dec 2027) | **Active** — **no official shutdown date** announced | 3G disappearing rapidly; **2G GSM CSFB** remains universally available (`[COMMUNITY: REDDIT/XDA]`: [Jablotech B2B, Nov 24, 2026](https://b2b.jablotech.pl/)) |

### 1.2 Why 2G CSFB Works Out of the Box Without IMS

1. **Zero Carrier-Profile or IMS Dependency:** When `cuscoi` attaches to LTE (`QMI_NAS` combined EPS/IMSI attach) without an active `ims` PDN, an incoming paging request or outgoing `QMI_VOICE_DIAL_CALL` (`0x0020`) triggers **3GPP TS 23.272 CSFB**: the eNodeB releases RRC on LTE and redirects `SDR735` directly onto **2G GSM 900/1800** (since 3G is retired), establishes a GSM Traffic Channel (`TCH`), completes the voice call natively inside MPSS + ADSP, and reselects back to LTE after hangup `[VERIFIED: CODE/DTB]`.
2. **Mandatory `QMI_NAS` Radio-Tech Rule:** Ensure `QMI_NAS` `Set System Selection Preference` (`0x0033` / `Mode Preference`) keeps **`GSM` enabled alongside `LTE` (and `NR5G`)** — locking `cuscoi` to `LTE-only` before VoLTE is operational silently breaks all incoming/outgoing calls in Poland `[COMMUNITY: REDDIT/XDA]`.
3. **Day-1 Trade-Offs:** During an active 2G CSFB call, LTE packet data on `en1` pauses (`SUSPENDED` in `QMI_WDS`) and audio uses narrowband GSM (`FR`/`EFR`/`AMR-NB`) rather than VoLTE AMR-WB/EVS.

---

## 2. `QMI_WMS` (`0x05`) SMS PDU Send/Receive & `QMI_VOICE` (`0x09`) 2G CSFB Sequences

All QMI messages below travel over `QRTR` (`AF_QIPCRTR`, see [Chapter 5.2](./02-mpss-transport-ipa-and-multi-apn.md)), using client IDs allocated per service `[VERIFIED: CODE/DTB]`.

### 2.1 `QMI_WMS` (`0x05`) SMS Initialization, Receive (`SMS-DELIVER`), and Send (`SMS-SUBMIT`)

Message definitions are verified in [`libqmi/data/qmi-service-wms.json`](https://gitlab.freedesktop.org/mobile-broadband/libqmi/-/blob/main/data/qmi-service-wms.json) and the [`libqmi` WMS Reference](https://www.freedesktop.org/software/libqmi/libqmi-glib/latest/ch06.html) `[VERIFIED: CODE/DTB]`:

1. **Enable MT-SMS Routing (`Set Event Report` `0x0001` + `WMS Set Routes`):**
   - Call **`QMI_WMS_SET_EVENT_REPORT` (`0x0001`)** with `TLV 0x10` (`New MT Message Indicator = 1`) `[VERIFIED: CODE/DTB]`.
   - Call **`WMS Set Routes`** (`qmi_client_wms_set_routes()`) setting `Message Type = POINT_TO_POINT`, `Message Class = CLASS_0..CLASS_3 / NONE`, `Storage = NV` (or `NONE` with `Receipt Action = TRANSFER_ONLY` so raw TPDUs stream directly without exhausting SIM/NV flash slots) `[VERIFIED: CODE/DTB]`.
2. **Incoming SMS (`QMI_WMS_EVENT_REPORT` Indication `0x0001`):**
   - MPSS emits `QMI_WMS_EVENT_REPORT` (`0x0001`):
     - If `TRANSFER_ONLY`, parse **`TLV 0x11` (`Transfer Route MT Message`)**: `Ack Indicator`, `Transaction ID` (`uint32`), `Format` (`0x06` = 3GPP GW PP), and the raw **3GPP TS 23.040 `SMS-DELIVER` PDU** (`[VERIFIED: CODE/DTB]`).
     - If `STORE_AND_NOTIFY`, parse **`TLV 0x10` (`MT Message`)** (`Storage Type`, `Memory Index`), fetch the PDU via `WMS Raw Read`, and purge via `WMS Delete` after persistence.
   - **Decoding (`SMS-DELIVER` -> UTF-8):**
     - Skip the SMSC address header (`smsc_len + 1` bytes), read `TP-MTI` (check `TP-UDHI` bit `0x40` for concatenation `IEI 0x00`/`0x08`), decode `TP-OA` (semi-octet BCD or GSM 7-bit alphanumeric sender ID common on Polish bank/courier SMS), read `TP-SCTS` (7-byte swapped-nibble timestamp + timezone), and inspect **`TP-DCS`**:
       - `0x00` / `(dcs & 0x0C) == 0x00`: **GSM 7-bit default alphabet** (unpack 7-bit septets; handle `0x1B` escape table; note Polish SMS gateways frequently transliterate or use GSM-7 National Language Locking/Single Shift Tables).
       - `(dcs & 0x0C) == 0x08`: **UCS-2 (`UTF-16BE`)** (mandatory for native Polish diacritics `ą ć ę ł ń ó ś ź ż`; convert big-endian `uint16` code units to UTF-8).
   - **Mandatory Ack (`WMS Send Ack`):** Immediately send `WMS Send Ack` (`qmi_client_wms_send_ack()`) echoing `Transaction ID` and `Ack Status = SUCCESS (0x00)` so the Polish SMSC does not endlessly re-deliver the message `[VERIFIED: CODE/DTB]`.
3. **Outgoing SMS (`QMI_WMS_RAW_SEND` `0x0020`):**
   - Build a 3GPP `SMS-SUBMIT` PDU: `0x00` (use SIM `EF_SMSP` default SMSC), `TP-MTI = 0x01` (or `0x41` with `UDHI` for multi-part), `TP-MR = 0x00`, `TP-DA` (international `+48...` `0x91` BCD), `TP-PID = 0x00`, **`TP-DCS`** (`0x00` if ASCII/GSM-7 clean, **`0x08` UCS-2** if Polish diacritics are present), `TP-VP` (if `VPF` set), `TP-UDL`, and packed payload.
   - Send via **`QMI_WMS_RAW_SEND` (`0x0020`)** (`Format = GW_PP 0x06`, `Raw Message Data`); for Day-1 2G/LTE NAS SMS, keep `SMS on IMS` (`qmi_message_wms_raw_send_input_set_sms_on_ims()`) set to **`FALSE`** (falling back to `Raw Write` `0x0021` + `Send From Memory Storage` `0x0042` if any modem build rejects direct raw send) `[VERIFIED: CODE/DTB]`.

### 2.2 `QMI_VOICE` (`0x09`) 2G CSFB Voice Call Sequence

Message flows are verified in [`libqmi` Voice Service](https://www.freedesktop.org/software/libqmi/libqmi-glib/latest/ch07.html), Particle/Tachyon QMI traces, and Quectel/Qualcomm logs `[VERIFIED: CODE/DTB]`:

| Direction / Action | `QMI_VOICE` (`0x09`) Message | Key Parameters & Behavior |
| :--- | :--- | :--- |
| **Subscribe Events** | `VOICE Indication Register` | Enable call status, supplementary service (CLIP/CLIR), and DTMF notifications `[VERIFIED: CODE/DTB]`. |
| **Dial Outgoing (MO)** | **`QMI_VOICE_DIAL_CALL`** (`0x0020`) | `TLV 0x01` `Calling Number` (ASCII, e.g. `+48...` or `112`); `Call Type = VOICE` (CS call — triggers 2G CSFB on LTE) `[VERIFIED: CODE/DTB]`. |
| **Call State + CLIP** | **`QMI_VOICE_ALL_CALL_STATUS`** Ind (`0x002E`) | Emitted on every state transition: `Call ID`, `Call State` (`ORIGINATING`, `INCOMING`, `ALERTING`, `CONVERSATION`, `HOLD`, `END`), `Call Type`, `Direction`, plus **CLIP Caller ID** (`Remote Party Number`) `[VERIFIED: CODE/DTB]`. |
| **Answer Incoming (MT)** | `VOICE Answer Call` | Pass `Call ID` from `ALL_CALL_STATUS` (`INCOMING`) `[VERIFIED: CODE/DTB]`. |
| **Hangup / Reject** | `VOICE End Call` (or `VOICE Manage Calls`) | Pass `Call ID` to release TCH and trigger fast return from 2G GSM back to LTE `[VERIFIED: CODE/DTB]`. |
| **DTMF (IVR Menus)** | `VOICE Start Continuous DTMF` / `Stop Continuous DTMF` / `Burst DTMF` | Pass `Call ID` + ASCII DTMF digit (`'0'..'9'`, `'*'`, `'#'`) during `CONVERSATION` `[VERIFIED: CODE/DTB]`. |

> **2G Ringback Tone Rule (`OpenIMSd` May 14, 2026):** On 2G GSM networks, if the MSC delays TCH assignment until the callee answers (no early media), `QMI_VOICE_ALL_CALL_STATUS` (`0x002E`) enters `ALERTING` without network audio; check the Qualcomm ringback/alerting TLV and synthesize a local European 425 Hz ringback tone if early media is absent `[COMMUNITY: REDDIT/XDA]` ([OpenIMSd Ringback Tone](https://www.openimsd.de/10-ringback-tone.html)).

---

## 3. ADSP `Q6Voice` (`VoiceMMode1`) Audio Wiring & iOS 27 `CommCenter` / `CallKit` Integration

### 3.1 Wiring `QMI_VOICE` into Chapter 4's ADSP `Q6Voice` (`VoiceMMode1` / `VSID`)

Cellular call audio on `SM7435` never passes through normal ALSA/CoreAudio playback by default: MPSS streams encoded voice directly across the Hexagon **ADSP (`remoteproc-adsp@03000000`)** via **`VoiceMMode1`** (`VSID = 0x11C05000` for primary subscription; `0x11DC5000` for `VOICEMMODE2`) (`[VERIFIED: CODE/DTB]`: [Thundercomm/Qualcomm `voice_extn.h` & Tachyon/AudioReach HAL traces](https://community.particle.io/); cross-link [Chapter 4](../04-power-sleep-audio-and-haptics/)).

When `QMI_VOICE_ALL_CALL_STATUS` (`0x002E`) transitions `INACTIVE -> ACTIVE` (`ORIGINATING`/`INCOMING`/`CONVERSATION`):
1. **Open Hostless `VoiceMMode1` Front-End (`VSID 0x11C05000`):** XNU's `HakiosAudio` / `hakios-voiced` daemon opens the `VoiceMMode1` RX/TX hostless PCM / AudioReach SPF subgraph (`8 kHz` / `16 kHz` mono) bound to **`VSID = 0x11C05000`**.
2. **Push ACDB Voice Calibration & Flip Mixer Legs:**
   - Send ACDB voice calibration (`handset` earpiece + bottom mic, `speaker` via `cuscoi`'s **`fs16xx`** smart-PA amplifiers ``, `headphones`, or `BT_SCO` bridged via Chapter 5.1's `Q6AFE` `RT_PROXY_RX`/`TX`).
   - Enable the ADSP-to-codec voice mixer legs (matching `cuscoi`'s `/vendor/etc/mixer_paths*.xml` and `/vendor/etc/acdbdata/` — `[UNVERIFIED: NEEDS LOCAL DTB]`: exact `cuscoi` `fs16xx` + `wcd937x`/`pm6450` ACDB IDs and AudioReach SPF subgraph/KV pairs must be extracted from `cuscoi`'s `/vendor/`).
3. **Volume Control:** Because `Q6Voice` mixes voice purely inside ADSP, in-call volume steps from iOS's volume buttons must update **ADSP RX gain / codec hardware volume controls** rather than scaling user-space PCM buffers `[COMMUNITY: REDDIT/XDA]`.

### 3.2 Bridging Calls + SMS into iOS 27 `CommCenter`, `CallKit`, and `Messages.app`

Across the iOS-on-non-Apple-hardware ecosystem as of December 2026:
- [`akshaynexus/OneiOS`](https://github.com/akshaynexus/OneiOS) explicitly lists *"Cellular modem, phone calls, SMS"* as non-goals `[VERIFIED: CODE/DTB]`.
- `alpersamur3/asoft-ios` / `asoft-ios-android` explicitly lists *"calls/sms"* as non-working `[COMMUNITY: REDDIT/XDA]` ([r/hackios, Nov 11, 2026](https://www.reddit.com/r/hackios/)).
- Upstream [`hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/cellular.md) implements LTE IPv4 (`en1`) and status-bar bars (`userland/src/inject_sb.c` reading `sysctl kern.hakios.cellular_bars`) while leaving calls, SMS, and `CommCenter` unimplemented `[VERIFIED: CODE/DTB]`.
- Crucially, **`miOS`** (a Dec 8, 2026 `r/hackios` port on Moto G Power 5G) demonstrated that **stock iOS `CommCenter` natively expects a Qualcomm baseband speaking QMI**—when an emulated/exposed QMI transport pipe is provided to `CommCenter`, calls both ways with audio, SMS, carrier name, and LTE data work through stock iOS (`[COMMUNITY: REDDIT/XDA]`: [`miOS` on `r/hackios`](https://www.reddit.com/r/hackios/), Dec 8, 2026).

For `cuscoi` (`SM7435-AB`, which already has a *real* Qualcomm MPSS speaking native QMI over `QRTR`), bridge voice + SMS via a two-tier user-space strategy:

1. **Tier 1 (Preferred Long-Term) — Direct `CommCenter` QMI/QMUX Bridge (`hakios-commcenter`):**
   - Inspect iOS 27's `CommCenter` (`AppleBaseband` / `libATCommandStudio` / QMI transport plugins) Mach/IOKit entitlements and transport nodes (`IOSerialBSDClient` / `AppleQMUX` / `QRTR` proxy).
   - Expose XNU's `QRTR` (`AF_QIPCRTR`) QMI endpoints (`CTL`, `DMS`, `NAS`, `UIM`, `WDS`, `WMS`, `VOICE`) directly to `CommCenter` so `CoreTelephony`, `Phone.app`, `CallKit` (`callservicesd`), and `Messages.app` (`imagent`) operate unmodified.
2. **Tier 2 (Day-1 Bring-Up Shim) — `hakios-telephony` Daemon + `CallKit` / `sms.db` Bridge:**
   - While Tier 1 `CommCenter` entitlement/transport shims are being finalized on iOS 27.2, run a dedicated HakiOS daemon (`hakios-telephony`) directly on `AF_QIPCRTR`:
     - **Calls -> `CallKit`:** Register a persistent `CXProvider` (`CallKit` / `callservicesd` XPC) or `CTCall` bridge so incoming `QMI_VOICE_ALL_CALL_STATUS` (`0x002E`) rings the native iOS lock-screen incoming call UI, answers/ends via `QMI_VOICE`, and triggers `hakios-voiced` (`VSID 0x11C05000`).
     - **SMS -> `Messages.app`:** Decode incoming `QMI_WMS_EVENT_REPORT` (`0x0001`) PDUs into UTF-8 and insert them via `imagent` / `IMCore` XPC (or into `/var/mobile/Library/SMS/sms.db` with `notify_post` refresh) and intercept outgoing SMS submissions to `QMI_WMS_RAW_SEND` (`0x0020`).
     - **Status Bar:** Continue feeding `kern.hakios.cellular_bars` + carrier string (`Orange`, `T-Mobile.pl`, `Play`, `Plus`) to `userland/src/inject_sb.c` `[VERIFIED: CODE/DTB]`.

---

## Sources

1. [`oosexgang/hakios-xnu-kernel/docs/cellular.md` — `inject_sb.c`, `QRTR`, `kern.hakios.cellular_*`, and current Calls/SMS gaps](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/cellular.md)
2. [`akshaynexus/OneiOS` — Scope & iOS 27 `xnuhost` architecture](https://github.com/akshaynexus/OneiOS)
3. [`alpersamur3/asoft-ios-android` — `r/hackios` status report (Nov 11, 2026)](https://www.reddit.com/r/hackios/)
4. [`miOS` (`r/hackios`, Dec 8, 2026) — Stock `CommCenter` running natively over QMI baseband bridge](https://www.reddit.com/r/hackios/)
5. [`libqmi` `qmi-service-wms.json` & WMS Reference Manual — `0x0001` Event Report, `0x0020` Raw Send, `0x0021` Raw Write, `Set Routes`, `Send Ack`](https://gitlab.freedesktop.org/mobile-broadband/libqmi/-/blob/main/data/qmi-service-wms.json)
6. [`libqmi` Voice Service Reference Manual & `qmi-enums.h` — `QMI_VOICE` (`0x09`), `0x0020` Dial Call, `0x002E` All Call Status, Answer/End/DTMF](https://www.freedesktop.org/software/libqmi/libqmi-glib/latest/ch07.html)
7. [OpenIMSd — Ringback tone behavior on 2G CS vs. 4G VoLTE (May 14, 2026)](https://www.openimsd.de/10-ringback-tone.html)
8. [Particle Community (Tachyon, June 17, 2026) — `VoiceMMode1` `VSID 0x11C05000`, `QMI_VOICE 0x09`, `IMSA 0x21`, `IMSS 0x12`](https://community.particle.io/)
9. [Jablotech B2B (Nov 24, 2026) & Rosenberger Telematics (Sep 2026) — Polish 2G/3G shutdown schedules (`T-Mobile PL`, `Orange PL`, `Play`, `Plus`)](https://b2b.jablotech.pl/)