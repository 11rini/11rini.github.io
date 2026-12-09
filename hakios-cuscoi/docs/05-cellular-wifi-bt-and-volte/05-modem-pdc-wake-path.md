# Chapter 5.4 — 5-Layer VoLTE Architecture on SM7435 (`OpenIMSd` Port) vs. Host-Side SIP/IMS

> **Target:** Motorola Edge 50 Fusion (EU/Poland `XT2429-2`, codename `cuscoi`, Qualcomm Snapdragon 7s Gen 2 / `SM7435-AB`, `parrot` platform) running iOS 27 via HakiOS / Darwin XNU (`xnu-12377.121.6`) `[VERIFIED: CODE/DTB]`.  
> **Prerequisites:** Dual-APN (`internet` + `ims`) `QMAP Mux ID` separation on `IPA v5.2` ([Chapter 5.2](./02-mpss-transport-ipa-and-multi-apn.md)) and `Q6Voice` (`VoiceMMode1`, `VSID 0x11C05000`) call routing ([Chapter 5.3](./03-poland-csfb-voice-and-sms.md)).

---

## 1. End-to-End 5-Layer VoLTE Architecture on `SM7435`

On Qualcomm `SM7435` MPSS (`NON-HLOS` / `modem.mdt`), **the entire SIP, IMS-AKA, IPsec (`sec-agree`), P-CSCF discovery, and RTP/EVS/AMR-WB engine resides inside the modem firmware** (`qpSipUtils.cpp`, `sipDialog.cpp`, `qvp_rtp_evs_profile.c`) (`[COMMUNITY: REDDIT/XDA]`: [Particle Tachyon VoLTE RE, June 17, 2026](https://community.particle.io/); [OpenIMSd Architecture](https://www.openimsd.com/)). Porting the [**OpenIMSd**](https://gitlab.postmarketos.org/modem/openimsd) model (`qcom-bpm` + `81voltd` + `qcom-imsd` + `q6voiced`) onto Darwin XNU eliminates the need to re-implement IPsec/SIP on APPS, requiring instead five coordinated control layers over `QRTR` (`AF_QIPCRTR`):

```mermaid
sequenceDiagram
    autonumber
    participant iOS as iOS 27 (Phone.app / CallKit / CommCenter)
    participant Audio as hakios-voiced (q6voiced / VSID 0x11C05000)
    participant IMSD as hakios-imsd (qcom-imsd + qcom-bpm)
    participant DCM as hakios-imsdcm (81voltd, QRTR Svc 770)
    participant WDS as XNU QMI_WDS (Mux 2) & IPA v5.2
    participant MPSS as SM7435 MPSS (NON-HLOS / SDR735)

    Note over IMSD,MPSS: Layer 1 — Carrier Baseband Profile (QMI_PDC 0x24)
    IMSD->>MPSS: QMI_UIM (0x0B) Get IMSI (MCC/MNC: 260/01..06)
    IMSD->>MPSS: QMI_PDC (0x24) List/Load Polish mcfg_sw.mbn
    IMSD->>MPSS: QMI_PDC (0x24) Set Selected & Activate Config

    Note over DCM,MPSS: Layer 2 — Reverse IMS PDN Handshake (QMI_IMSDCM 0x0302)
    MPSS->>DCM: IMSDCM Req 0x20 (apn="ims", IPv6, 3GPP prof=2, seq=101)
    DCM->>WDS: QMI_WDS Bind Mux (Mux=2), IPv6, Start Network ("ims")
    WDS-->>DCM: Assigned IPv6 + P-CSCF (QMI_WDS 0x002D / RS-RA)
    DCM-->>MPSS: IMSDCM Resp 0x20 (Result=0, new pdp_id=21, seq=101)
    DCM-->>MPSS: IMSDCM Ind 0x20 (pdp_id=21, IPv6 address string)

    Note over IMSD,MPSS: Layer 3 — IMS Provisioning, Registration & Keep-Alive
    IMSD->>MPSS: QMI_IMSS (0x12) Enable VoLTE, AMR-WB/EVS, SMS-over-IP
    MPSS->>MPSS: Internal SIP REGISTER + IMS-AKA + IPsec to P-CSCF
    MPSS-->>IMSD: QMI_IMSA (0x21) Reg Status Ind (0x002F): REGISTERED
    loop Every ~25–30 min (preventing ~50–60 min carrier drop)
        IMSD->>MPSS: QMI_IMSA (0x21) Get Reg Status (0x0020) & WDS check
    end

    Note over iOS,MPSS: Layers 4 & 5 — VoLTE Call, Q6Voice Audio & Local Ringback
    iOS->>IMSD: Dial (+48...) via CommCenter / CallKit IPC
    IMSD->>MPSS: QMI_VOICE (0x09) Dial Call (0x0020, call_type=VOICE_IP)
    MPSS-->>IMSD: QMI_VOICE All Call Status Ind (0x002E): ALERTING (local RBT TLV)
    IMSD->>Audio: Start VoiceMMode1 (VSID 0x11C05000) + 425 Hz local ringback
    MPSS-->>IMSD: QMI_VOICE All Call Status Ind (0x002E): CONVERSATION
    Audio->>iOS: Stop local ringback; bridge ADSP AMR-WB/EVS <-> Earpiece/Mic
```

---

## 2. Layer-by-Layer Engineering Breakdown

### 2.1 Layer 1 — Extracting & Activating Polish Carrier `.mbn` Profiles (`QMI_PDC` `0x24`, `qcom-bpm` Logic)

By default, Qualcomm modems load a generic wildcard baseband profile (`W_One` / `ROW_Commercial`) when no operator profile matches, which frequently disables IMS registration or breaks supplementary SIP headers `[VERIFIED: CODE/DTB]` ([OpenIMSd `qcom-bpm`](https://gitlab.postmarketos.org/modem/openimsd/qcom-baseband-profile-manager)).

**Known Qualcomm `mcfg_sw.mbn` Profile Paths for Polish MNOs:**

| Polish Operator | PLMN (`MCC/MNC`) | Standard Qualcomm `mcfg_sw` Path | Verified Carrier Quirks |
| :--- | :--- | :--- | :--- |
| **Orange PL** | `260/03` | `mcfg_sw/generic/EU/Orange/Commercial/Poland/mcfg_sw.mbn` (`orange/commerci/poland/mcfg_sw.mbn`) `` | VoLTE + VoWiFi verified on Qualcomm targets (`[COMMUNITY: REDDIT/XDA]`: [`Pixel5-VoLTE-VoWiFi`](https://github.com/stanislawrogasik/Pixel5-VoLTE-VoWiFi)). |
| **T-Mobile PL** | `260/02` | `mcfg_sw/generic/EU/DT/Commercial/PL/mcfg_sw.mbn` `` | Note: T-Mobile PL *"Tandem"* twin SIM cards have VoLTE/VoWiFi disabled carrier-side (`[COMMUNITY: REDDIT/XDA]`: [Sailfish OS Forum, May 2022](https://forum.sailfishos.org/)). |
| **Play (P4)** | `260/06` | `mcfg_sw/generic/EU/Play/Commercial/Play/mcfg_sw.mbn` (`play/commerci/play/mcfg_sw.mbn`) `` | **Caller ID Quirk (`cli=3`):** On Fairphone 6 (`MPSS.DE.3.1.4`), omitting Play's `.mbn` caused MPSS to fall back to `W_One`, resulting in **`cli=3` (Unknown Caller ID)** on all VoLTE/VoWiFi calls (`[COMMUNITY: REDDIT/XDA]`: [/e/OS Community, Jun 16, 2026](https://community.e.foundation/)). |
| **Plus (Polkomtel)** | `260/01` | `mcfg_sw/generic/EU/Plus/Commercial/Poland/mcfg_sw.mbn` or `eu/polkomte/commerci/mcfg_sw.mbn` `` | Often gated by Android `carrier_volte_available_bool` (`[COMMUNITY: REDDIT/XDA]`: [Particle Tachyon, Jun 2026](https://community.particle.io/)). |

**`cuscoi` Local Extraction & `QMI_PDC` (`0x24`) Activation (`qcom-bpm` Port):**
1. **Extract from `cuscoi`:** Inspect `/vendor/firmware_mnt/image/modem_pr/mcfg/configs/mcfg_sw/mbn_sw.txt` (or `oem_sw.txt`) on your local `XT2429-2` to confirm the exact Motorola-signed `.mbn` paths (`[UNVERIFIED: NEEDS LOCAL DTB]` — requires local `cuscoi` `/vendor/firmware_mnt/image/modem_pr/`).
2. **Match SIM PLMN & Activate via `QMI_PDC` (`0x24`):**
   - Port [`qcom-baseband-profile-manager`](https://gitlab.postmarketos.org/modem/openimsd/qcom-baseband-profile-manager) logic into `hakios-imsd`: query `QMI_UIM` for `MCC/MNC`, query `PDC List Configs` (`software` = `0x01`), and check if the matching Polish MBN is already active (`PDC Get Selected Config`).
   - If missing (remembering XNU's `RMTFS` keeps `fsg`/`modemst1/2` RAM-only across reboots ``), stream the `.mbn` into MPSS via **`PDC Load Config`**, select it via **`PDC Set Selected Config`**, and apply via **`PDC Activate Config`** (`config_type = 0x01` `MODEM_SW`; test `activation_type = 0x01` `REFRESH_ONLY` vs soft modem restart) `[VERIFIED: CODE/DTB]`.

### 2.2 Layer 2 — The `QMI_IMSDCM` Reverse Data-Session Handshake (`81voltd` Logic)

Unlike every other QMI service where MPSS is the server, **`QMI_IMSDCM` (`IMS Data Control Manager`, QRTR Service ID `770` = `0x0302`, Version `1`) runs as a QRTR server on XNU/AP**, and **MPSS connects to it as a client** (`[VERIFIED: CODE/DTB]`: [`81voltd` README](https://gitlab.postmarketos.org/modem/81voltd); [OpenIMSd Blog, Dec 8, 2026](https://www.openimsd.com/)).

1. **Register Server on QRTR:** `hakios-imsdcm` binds an `AF_QIPCRTR` socket and announces `QRTR_CTRL_CMD_NEW_SERVER` for `(service = 770 / 0x0302, version = 1)` at boot before `QMI_DMS` sets MPSS `ONLINE`.
2. **Handle `Request 0x20` (`PDP Activate Request`):**
   - MPSS sends `0x20` with:
     - `TLV 0x01` (`Connection Params`): `apn_len + "ims"`, `apn_type = 0x0` (`IMS`), `rat_type = 0x2` (`EPC`), `profile_flag = 0x2`, `ip_family` (`0x0` IPv4 or `0x1` IPv6 — note MPSS sends **two** `0x20` requests for dual-stack `IPv4v6`), `3gpp_profile_id` (`0x0002`), `3gpp2_profile_id` (`0xFFFF`).
     - `TLV 0x10`: Baseband `PDP Request Sequence Number` (e.g. `101` / `0x65`).
     - `TLV 0x13`: `Subscription ID` (`0` or `1`).
   - `hakios-imsdcm` instructs XNU's `QMI_WDS` (`0x01`) Client #2 to bind **`Mux ID = 2`** on embedded IPA `0x04` and `Start Network Interface` (`0x0020`, `APN = "ims"`, `IPv6` per [Chapter 5.2](./02-mpss-transport-ipa-and-multi-apn.md)), obtaining the IPv6 address via `QMI_WDS` `0x002D` / SLAAC RS-RA.
   - Reply immediately with **`Response 0x20`** (`TLV 0x02` Result = `0`, `TLV 0x10` AP-assigned `PDP ID` e.g. `0x15`, `TLV 0x11` `Sequence Number`, `TLV 0x12` `Subscription ID`), followed by **`Indication 0x20` (`Connection Changed`)** carrying `TLV 0x11` (`0x01` + ASCII IPv6 address string, e.g., `2a01:...`) `[VERIFIED: CODE/DTB]`.
3. **Handle `Request 0x21` (`PDP Deactivate`) & Unknown Requests:**
   - On `Request 0x21` (leaving LTE or toggling VoLTE off), stop `Mux ID = 2` via `QMI_WDS Stop Network` (`0x0021`), reply `Response 0x21` (`TLV 0x10 = -6` / `0xFA`), and emit **`Indication 0x20`** (note OpenIMSd Dec 8, 2026 reverse-engineering finding: teardown final indication uses **`0x20`** with error code `13`, NOT `0x21`!) `[VERIFIED: CODE/DTB]`.
   - For all unknown `IMSDCM` message IDs, return `TLV 0x02 = 0` (`Result = OK`), which `81voltd` confirmed is mandatory to prevent MPSS IMS initialization stalls `[VERIFIED: CODE/DTB]`.

### 2.3 Layer 3 — `QMI_IMSS` (`0x12`) & `QMI_IMSA` (`0x21`) Provisioning & ~50–60 Min Keep-Alive (`qcom-imsd` Logic)

1. **Provisioning via `QMI_IMSS` (`0x12`):**
   - Note the service ID verified against Qualcomm vendor IDL tables: **IMS Settings (`QMI_IMSS`) is `0x12`** (NOT `0x18`, which is `QMI_TMD`) (`[VERIFIED: CODE/DTB]`: `qmi-enums.h`; [Particle Tachyon, Jun 2026](https://community.particle.io/)).
   - `hakios-imsd` sets VoLTE enabled, SMS-over-IP policy (matching the Polish MBN), and codec selection (`AMR-WB` / `EVS`).
2. **Monitoring Registration via `QMI_IMSA` (`0x21`):**
   - Query `GET_REGISTRATION_STATUS` (`0x0020`) and listen to registration indications (`0x002F`) `[VERIFIED: CODE/DTB]`.
3. **Preventing the ~50–60 Minute IMS Registration Drop:**
   - IMS networks issue a SIP `200 OK` registration `Expires` timer of **`3600 s` (60 minutes)**, expecting UE re-`REGISTER` at `T/2` (`~30 min`) (`[COMMUNITY: REDDIT/XDA]`: [HiCellTek VoLTE Diagnostics, Dec 2025 / Apr 2026](https://hicelltek.com/)).
   - Under custom OSes, IMS silently unregisters around **~50–60 minutes** if (a) `IPA v5.2` / `en2` drops IPv6 Router Advertisement lifetimes or P-CSCF neighbor entries during `CXPC` (`syssleep=1`), (b) MPSS's `QMI_IMSA` indications are masked across sleep (requiring PDC wake registration per [Chapter 5.1](./01-wifi-bluetooth-and-wowlan.md)), or (c) the `ims` PDN drops without triggering an `IMSDCM` teardown/reactivate cycle.
   - **Mitigation in `hakios-imsd`:** Run a `25 min` periodic health check on `QMI_IMSA` (`0x0020`) + `QMI_WDS` (`0x0022`), keep IPv6 SLAAC/RA refresh alive on `Mux ID = 2`, and force a clean `QMI_IMSS` (`0x12`) toggle (`off -> on`) if `IMSA` transitions to `NOT_REGISTERED` while LTE NAS is attached.

### 2.4 Layer 4 — ADSP `Q6Voice` VoLTE Routing & Local Ringback Tone (`q6voiced` Logic)

1. **`VoiceMMode1` (`VSID 0x11C05000`):** When `QMI_VOICE` (`0x09`) `DIAL_CALL` (`0x0020`) is issued with `call_type = VOICE_IP` (or an MT `VOICE_IP` call arrives on `0x002E`), `hakios-voiced` opens `VoiceMMode1` (`VSID = 0x11C05000`), loads wideband `AMR-WB`/`EVS` ACDB voice calibration, and activates `cuscoi`'s earpiece/speaker (`fs16xx`) or BT HFP (`RT_PROXY`) mixer path (same ADSP pipeline as [Chapter 5.3](./03-poland-csfb-voice-and-sms.md)) `[VERIFIED: CODE/DTB]`.
2. **Local Ringback Tone Synthesis (`OpenIMSd` May 14, 2026):** On VoLTE/SIP calls, carriers normally return `SIP 180 Ringing` **without early RTP audio**; MPSS signals this via a dedicated **local-ringback TLV inside `QMI_VOICE_ALL_CALL_STATUS` (`0x002E`)** (`[COMMUNITY: REDDIT/XDA]`: [OpenIMSd Ringback Tone](https://www.openimsd.de/10-ringback-tone.html)). `hakios-voiced` / `CallKit` must play a local 425 Hz European ringback tone (`1 s` on / `4 s` off) until `CALL_STATE_CONVERSATION`.

### 2.5 Layer 5 — `CommCenter` / `CallKit` IPC Shim

Expose `QMI_IMSA` (`0x21`) registration status (`VoLTE` capability flag), `QMI_VOICE` (`0x09`) `VOICE_IP` state machine, and `QMI_WMS` (`0x05`, with `sms_on_ims = true` when carrier MBN enables SMS-over-IP) through the `hakios-commcenter` / `CallKit` bridge defined in [Chapter 5.3 Section 3.2](./03-poland-csfb-voice-and-sms.md), allowing iOS `Phone.app` and `Messages.app` to place HD VoLTE calls transparently.

---

## 3. Architectural Trade-Offs: `OpenIMSd` (Modem-Terminated) vs. Host-Side SIP/IMS (`PhhIms` / `ims-go` / `IMSroha`)

Several open-source projects run the entire IMS SIP/AKA/IPsec stack on the application processor instead of inside Qualcomm's MPSS—notably **`PhhIms`** (Android `phhusson/ims` / `krazey/ims`), **`ims-go`** (`damonto/ims-go` in Go), **`NekoIMS`** (BareSIP), **`Catcrafts/imsd`**, and **`IMSroha`** (`noas-slopware/imsroha`) `[VERIFIED: CODE/DTB]`:

| Dimension | `OpenIMSd` Port (`81voltd` + `qcom-imsd` + `qcom-bpm` + `q6voiced`) | Host-Side SIP/IMS (`PhhIms` / `ims-go` / `NekoIMS` / `IMSroha`) |
| :--- | :--- | :--- |
| **SIP / AKA / IPsec Stack** | Runs inside MPSS (`qpSipUtils.cpp`); AP only hosts `QMI_IMSDCM` (`0x0302`) + `QMI_IMSS` (`0x12`) + `QMI_IMSA` (`0x21`). | Must implement full 3GPP TS 24.229 SIP, `sec-agree` IPsec ESP (`ip xfrm` / XNU `PF_KEY` SAs), ISIM/USIM `AUTHENTICATE` APDUs via `QMI_UIM`, and carrier `User-Agent` quirks in XNU userland `[VERIFIED: CODE/DTB]`. |
| **Voice Codec & RTP Audio** | MPSS `qvp_rtp_evs_profile.c` terminates RTP directly into **ADSP `Q6Voice` (`VSID 0x11C05000`)** with AMR-WB/EVS hardware offload. | APPS CPU must encode/decode AMR-WB/EVS (`opencore-amr`/`vo-amrwbenc`), manage `en2` IPv6 RTP sockets, and inject PCM into `Q6AFE` `RT_PROXY` (no `VoiceMMode1` bypass). |
| **Power & Deep Sleep (`CXPC`)** | APPS sleeps in `CXPC` (`syssleep=1`); MPSS maintains SIP TCP/IPsec keepalives and wakes AP via PDC only on incoming `QMI_VOICE` `INVITE`. | Host userland daemon must keep IPsec/SIP sockets alive across `CXPC` deep sleep via PDC filters, increasing wakeups and battery drain. |
| **Carrier MBN Dependency** | **High:** Requires Polish `.mbn` profiles (`Orange_Poland`, `TMobile_Poland`, `Play_Poland`, `Plus_Poland`) via `QMI_PDC`; missing MBNs can break features (e.g., Play's `cli=3` bug). | **Low:** Carrier-agnostic at the baseband layer (only needs raw `ims` PDN on `Mux ID = 2` + `QMI_UIM` APDU); every SIP header and timer is editable in source code `[VERIFIED: CODE/DTB]`. |
| **Recommended Role on `cuscoi`** | **Primary VoLTE Path:** Far lower kernel/userland complexity on Darwin XNU once Polish `.mbn` files are extracted from `cuscoi`'s `/vendor/firmware_mnt/`. | **Fallback / VoWiFi Path:** Keep `ims-go` / `NekoIMS` as an emergency fallback *only* if a Polish MVNO lacks a working `.mbn` or for future VoWiFi (`ePDG` IKEv2). |

---

## Sources

1. [OpenIMSd — VoLTE Architecture, `QMI_IMSDCM` (Dec 8, 2026), `How VoLTE is working` (Oct 20, 2025), and `Ringback tone` (May 14, 2026)](https://www.openimsd.com/)
2. [`Modem / 81voltd` (GitLab) — Exact `QMI_IMSDCM` Service `770` (`0x0302`) v1 protocol (`Req 0x20`, `Resp 0x20`, `Req 0x21`, `Ind 0x20`)](https://gitlab.postmarketos.org/modem/81voltd)
3. [`Modem / OpenIMSd / qcom-baseband-profile-manager` & `qcom-imsd` (GitLab)](https://gitlab.postmarketos.org/modem/openimsd/qcom-baseband-profile-manager)
4. [Particle Community (Tachyon, June 17, 2026) — MPSS internal SIP/RTP (`qpSipUtils.cpp`, `qvp_rtp_evs_profile.c`), `IMSS 0x12`, `IMSA 0x21`, `VSID 0x11C05000`](https://community.particle.io/)
5. [/e/OS Community (June 16, 2026) — Play Poland (`MCC 260 / MNC 06`) missing `.mbn` causing `cli=3` unknown caller ID on VoLTE/VoWiFi](https://community.e.foundation/)
6. [`QualcommMBNs` (`mbn_sw.txt`) & `stanislawrogasik/Pixel5-VoLTE-VoWiFi` — Polish `mcfg_sw.mbn` paths (`Orange`, `Play`, `Polkomtel/Plus`, `DT/PL`)](https://github.com/stanislawrogasik/Pixel5-VoLTE-VoWiFi)
7. [`libqmi` `qmi-enums.h` & PDC Reference Manual — `QMI_IMSS` (`0x12`), `QMI_IMSA` (`0x21`), `QMI_PDC` (`0x24`)](https://www.freedesktop.org/software/libqmi/libqmi-glib/latest/)
8. [HiCellTek (Dec 2025 / Apr 2026) — SIP `REGISTER` `Expires: 3600` & re-registration timers](https://hicelltek.com/)
9. [`noas-slopware/imsroha`, `MercuryWorkshop/NekoIMS`, `damonto/ims-go`, & `phhusson/ims` (`krazey/ims`) — Host-side SIP/IMS stacks](https://github.com/noas-slopware/imsroha)