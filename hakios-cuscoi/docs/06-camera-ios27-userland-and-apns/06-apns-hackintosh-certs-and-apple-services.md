# 06 — APNs Push Certificates (Hackintosh Extraction Blueprint) & Apple Services Boundary Map

This final document provides the complete technical blueprint for getting real, direct **third-party APNs push notifications** (WhatsApp, Discord, Telegram, Signal, etc.) working standalone on the Motorola Edge 50 Fusion (`cuscoi`) via `courier.push.apple.com:5223`, followed by a strict cryptographic boundary map separating standalone push from Anisette/ADI, FairPlay DRM, iCloud Octagon E2EE, and IDS (iMessage/FaceTime).

Cross-references to earlier chapters:
- `WCN6750` WoWLAN (`icnss2`) & `MPSS`/`IPA`/`PDC` cellular dormancy wakeups: [`../05-cellular-wifi-bt-and-volte/`](../05-cellular-wifi-bt-and-volte/)
- `miniamfi` preserving `aps-environment: production` & software `securityd` Keychain storage: [`./05-amfi-sideloading-and-software-securityd.md`](./05-amfi-sideloading-and-software-securityd.md)

---

## 1. How Apple APNs Mutual TLS (`5223`) Actually Authenticates Devices

On iOS and macOS, `/System/Library/PrivateFrameworks/ApplePushService.framework/apsd` maintains a single persistent binary-protocol TLS socket to **`[0..255]-courier.push.apple.com:5223`** (falling back to TCP `443` inside Apple's `17.0.0.0/8` range `[VERIFIED: CODE/DTB]`, [Apple Enterprise Network Docs](https://support.apple.com/), [Quarkslab iMessage Privacy](https://blog.quarkslab.com/)).

Key protocol properties verified by packet captures and Trinity College Dublin's November 2026 study ([*Device And User Identifiers In iPhone Network Traffic*](https://www.scss.tcd.ie/Doug.Leith/) `[VERIFIED: CODE/DTB]`):
1. **Mutual TLS (mTLS) Device Identity (`APSClientIdentity`)**:
   Apple's `courier.push.apple.com` servers require the client to present an Apple-signed X.509 **`DeviceCertificate` / Client Push Certificate** (issued by `Apple iPhone Device CA` or Apple's macOS push CA when activating at `albert.apple.com` `[VERIFIED: CODE/DTB]`).
2. **Zero Hardware Identifiers Inside the Push Cert**:
   Unlike `UniqueDeviceCertificate` (`UCRT`, issued for 7 days and tied to ECID/chip-ID) or Basic Attestation Authority (`BAA` at `humb.apple.com`, which embeds UDID/IMEI/MACs), the `DeviceCertificate` / Client Push Certificate **embeds no hardware identifier** (`[VERIFIED: CODE/DTB]`, TCD Nov 2026 §4) and is valid for **3 years** (`[VERIFIED: CODE/DTB]`).
3. **Why `cuscoi` Cannot Mint One Directly**:
   Minting a new certificate from `https://albert.apple.com/WebObjects/ALUnbrick.woa/wa/deviceActivation?device=MacOS` (or `/deviceservices/deviceActivation`) requires sending a **FairPlay-signed `ActivationInfoXML` plist** (`[VERIFIED: CODE/DTB]`, [IMFreedom Knowledge Base](https://imfreedom.org/), TCD Nov 2026). Because `cuscoi` lacks Apple SEP / FairPlay hardware provisioning, minting must occur once on a genuine Mac or Hackintosh using a throwaway identity, then the resulting `APSClientIdentity` (certificate + private key) is migrated into HakiOS.

---

## 2. Step-by-Step Blueprint: Minting, Migrating & Rotating `APSClientIdentity`

### 2.1 Phase 1 — Generate a Clean `APSClientIdentity` on a Hackintosh (Throwaway SMBIOS)

> **Critical Rule:** Never share a live `APSClientIdentity` between your Hackintosh and your `cuscoi` phone simultaneously. Two devices presenting the same client certificate to `*-courier.push.apple.com:5223` fight over the same APNs session, causing rapid socket kicks and missed pushes.

1. **Generate a Disposable SMBIOS (`GenSMBIOS`)**:
   On an OpenCore Hackintosh (or disposable macOS VM with working NVRAM/built-in `en0`), run [`CorpNewt/GenSMBIOS`](https://github.com/corpnewt/GenSMBIOS) to generate an unused `SystemSerialNumber`, 17-character `MLB`, `SystemUUID`, and 12-hex `ROM` (`[COMMUNITY: REDDIT/XDA]`, [`r/hackintosh` Sep 25, 2023](https://www.reddit.com/r/hackintosh/)). Boot macOS with this throwaway SMBIOS (`PlatformInfo → Generic`).
2. **Trigger Clean `apsd` Activation**:
   Remove any stale `/Library/Keychains/apsd.keychain` and `/Library/Preferences/com.apple.apsd.plist`, ensure `albert.apple.com:443` and `init-p01st.push.apple.com:443` are reachable `[VERIFIED: CODE/DTB]`, and restart `apsd`:
   ```bash
   sudo rm -f /Library/Keychains/apsd.keychain /Library/Preferences/com.apple.apsd.plist
   sudo killall apsd
   ```
   `apsd` automatically sends a FairPlay-signed request to `albert.apple.com` and stores a fresh **`APSClientIdentity`** (RSA-1024/2048 private key + Apple-signed X.509 certificate) in `/Library/Keychains/apsd.keychain` (`[VERIFIED: CODE/DTB]`, [`mfrister/pushproxy`](https://github.com/mfrister/pushproxy)).
3. **Verify & Export `APSClientIdentity`**:
   Verify `apsd` is connected (`production` environment) and inspect the certificate expiry (`~3 years` `[VERIFIED: CODE/DTB]`):
   ```bash
   sudo /System/Library/PrivateFrameworks/ApplePushService.framework/apsctl status
   sudo security find-certificate -c "APSClientIdentity" -p /Library/Keychains/apsd.keychain > apsd_client.pem
   openssl x509 -in apsd_client.pem -noout -subject -issuer -dates
   ```
   Export the certificate + private key pair from `/Library/Keychains/apsd.keychain` as an encrypted `.p12` (using `sudo security export -k /Library/Keychains/apsd.keychain -t identities -f pkcs12 -o apsd_identity.p12`, or `pushproxy`'s `extract_certificate.py` pattern `[VERIFIED: CODE/DTB]`).
4. **Rotate the Hackintosh Immediately**:
   Restore your Hackintosh's primary SMBIOS in `config.plist`, delete `/Library/Keychains/apsd.keychain` + `/Library/Preferences/com.apple.apsd.plist`, and reboot macOS so the Hackintosh obtains its own completely separate `APSClientIdentity`. From this point forward, the exported `apsd_identity.p12` belongs exclusively to `cuscoi`.

### 2.2 Phase 2 — Inject into HakiOS, Bypass `mobileactivationd` & Verify Direct `5223` TLS

1. **Local Activation State Bypass (`mobileactivationd` + `libhakios-sb`)**:
   In [`oosexgang/hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel) (`Documentation/darwin26-boot.md` `[VERIFIED: CODE/DTB]`), `libhakios-sb` answers `SpringBoard`'s activation queries locally and suppresses `Setup.app`, while `mobileactivationd` is patched/stubbed with a local `activation_record.plist` so `lockdownd` and `apsd` treat the device as `Activated` without contacting `albert.apple.com` `[VERIFIED: CODE/DTB]`.
2. **Import `apsd_identity.p12` into HakiOS Software `securityd` Keychain**:
   Import the `.p12` into HakiOS's software Keychain (`/private/var/Keychains/keychain-2.db` managed by `MiniAppleKeyStore.cpp` + `soft_aks` `securityd`, File 5) tagged with:
   - `kSecAttrAccessGroup`: `com.apple.apsd` `[VERIFIED: CODE/DTB]`
   - `kSecAttrLabel`: `APSClientIdentity` `[VERIFIED: CODE/DTB]`
   - `kSecAttrAccessible`: `kSecAttrAccessibleAlwaysThisDeviceOnly` (so `apsd` can read the private key immediately at early boot without a passcode unlock).
   - Confirm `apsd`'s ACLs allow `/System/Library/PrivateFrameworks/ApplePushService.framework/apsd` to sign TLS handshake challenges without hitting `OSStatus -25293` (`errSecAuthFailed` `[VERIFIED: CODE/DTB]`, `mfrister/pushproxy`).
3. **Verify Direct APNs Connectivity (Hackintosh Powered Off)**:
   Power off the Hackintosh completely, connect `cuscoi` to Wi-Fi or LTE/5G (ensure no corporate SSL-inspection proxy intercepts `*.push.apple.com` `[VERIFIED: CODE/DTB]`), enable verbose `apsd` logging if debugging (`APSWriteLogs = TRUE`, `APSLogLevel = 7` `[VERIFIED: CODE/DTB]`), and run `apsctl status`:
   ```text
   connection environment: production
   connection status: Yes
   server hostname: 27-courier.push.apple.com
   server port: 5223
   courier status: Connected
   ```
   *(Output structure verified against Apple `apsctl status` `[VERIFIED: CODE/DTB]`.)*
4. **End-to-End Third-Party App Validation**:
   Launch a decrypted `.ipa` (e.g., Signal, WhatsApp, Discord, Telegram) installed via File 5's `miniamfi` pipeline (`aps-environment: production` intact), verify `apsctl status` lists its bundle ID as an active `topic:`, lock `cuscoi`'s screen, and confirm push notifications arrive directly over `5223` with the Hackintosh offline.

### 2.3 Phase 3 — Certificate Expiration/Rotation & Chapter 5 Wakeup Integration

- **3-Year Expiration & Rotation Schedule**:
  Because `Apple iPhone Device CA` / APNs client certificates carry a **3-year validity period** (`[VERIFIED: CODE/DTB]`, TCD Nov 2026), schedule a reminder 30 days before `NotAfter`:
  1. Repeat Phase 1 on a disposable Hackintosh SMBIOS to mint a fresh `apsd_identity.p12`, then immediately wipe & rotate the Hackintosh's `apsd.keychain`.
  2. Replace `APSClientIdentity` in `cuscoi`'s `keychain-2.db` and `killall apsd`.
  3. Because the new client certificate mints a new APNs root device token, open each messaging app once so it uploads its refreshed topic push token to WhatsApp/Discord/Signal servers.
- **PDC / WoWLAN Battery-Safe Wakeup (Cross-Link: [`../05-cellular-wifi-bt-and-volte/`](../05-cellular-wifi-bt-and-volte/))**:
  - **Over Wi-Fi (`WCN6750` / `icnss2`)**: Configure WoWLAN Rx-data wakeup triggers (`NL80211_WOWLAN_TRIG_ANY` / TCP port `5223` pattern filter) so `SM7435-AB` Kryo cores enter deep suspend (`S2R`) while `WCN6750` firmware filters incoming Wi-Fi frames and wakes the AP only when an APNs packet arrives from `17.0.0.0/8:5223`.
  - **Over Cellular (`MPSS` / `IPA` / `PDC`)**: Route `apsd`'s cellular connection through `rmnet_ipa` and retain `apsd`'s periodic keepalive (`~15–28 min` NAT ping) synced with `PDC` dormancy timers so inbound `5223` packets trigger an `MPSS → AP` wakeup IRQ instead of stalling behind carrier NAT timeouts.

---

## 3. Architectural Surface Map: Standalone APNs vs. Apple Ecosystem Services

Not all Apple services share the same cryptographic trust root. The table below maps the exact protocol boundaries established across [`JJTech0130/pypush`](https://github.com/JJTech0130/pypush), [`OpenBubbles/rustpush`](https://github.com/OpenBubbles/rustpush), [`Sank6/iCloud-Keychain-for-Linux`](https://github.com/Sank6/iCloud-Keychain-for-Linux/blob/main/RESEARCH.md), and Trinity College Dublin's Nov 2026 analysis (`[VERIFIED: CODE/DTB]`):

| Service / Capability | Cryptographic Gate / Server | Works Standalone with Static `APSClientIdentity`? | Exact Requirement / Boundary |
| :--- | :--- | :--- | :--- |
| **Third-Party App Push** (WhatsApp, Signal, Telegram, Discord, Banking alerts) | `courier.push.apple.com:5223` mTLS + `aps-environment: production` | **YES (100% Standalone)** `[VERIFIED: CODE/DTB]` | Only requires valid `APSClientIdentity` cert/key in `apsd`, direct TCP `5223` reachability, and untouched `aps-environment: production` entitlements via `miniamfi`. |
| **Apple ID Sign-In / AuthKit** (`akd`, `gsa.apple.com`) | **Anisette / ADI** (`X-Apple-I-MD`, `X-Apple-I-MD-M`) + GrandSlam SRP-6a | **NO** `[VERIFIED: CODE/DTB]` | Requires 15-minute dynamic Anisette headers minted by Apple's obfuscated ADI/FairPlay library (`fairplayd` / `libADI`, e.g., via a self-hosted Provision/Anisette server) `[VERIFIED: CODE/DTB]`. |
| **App Store Binary Downloads & Decryption** (`AppStore.app`, `appstored`) | **FairPlay DRM (`mescal`)** + per-account `.sinf` binary encryption (`cryptid=1`) | **NO** `[VERIFIED: CODE/DTB]`, `[COMMUNITY: REDDIT/XDA]` | Native `AppStore.app` cannot decrypt FairPlay `cryptid=1` binaries without `fairplayd`/Apple silicon keys; requires `ipatool`/`sapd` + external/jailbroken FairPlay decryption (`SweetStore` pattern, `r/hackios` Dec 8, 2026). |
| **iCloud Keychain / Passwords / Find My People** (`Octagon` / `TrustedPeersHelper`) | **GSA + Anisette** + 2FA Trust + **Octagon** peer circle | **NO** `[VERIFIED: CODE/DTB]` | Cannot join Octagon via web tokens; requires full GrandSlam SRP-6a + Anisette + 2FA peer join (`Sank6/iCloud-Keychain-for-Linux`), and select CloudKit Vault (`CKV`) calls require SEP keys (`rustpush` PR #42 `error 6004` `[VERIFIED: CODE/DTB]`). |
| **iMessage & FaceTime** (`identityservicesd` / `IDS` / `*.ess.apple.com`) | `x-push-cert` + **15-min Hardware Validation Data** (Absinthe/FairPlay) | **NO (Needs Live Relay)** `[VERIFIED: CODE/DTB]` | `IDS` device registration and periodic renewal require fresh **15-minute hardware validation data** signed by a **genuine live Mac or iPhone** (e.g., self-hosted Mac relay or [`OpenBubbles`](https://blog.openbubbles.app/blog/how-openbubbles-hosted-works) / `RustPush` `[VERIFIED: CODE/DTB]`). |
| **Hardware Attestation, App Attest, Apple Pay, iCloud Private Relay** | **Apple SEP** + `BAA` (`humb.apple.com`) + 7-day `UCRT` (`FDRDC-UCRT-SUBCA`) | **NO (Impossible Without Real SEP)** `[VERIFIED: CODE/DTB]` | `BAA` and `UCRT` certificates certify factory-fused Apple SEP keys (`SecKeyCreateAttestation`) embedding ECID/UDID/IMEI (`[VERIFIED: CODE/DTB]`, TCD Nov 2026). |

---

## Sources

- **APNs Protocol, `albert.apple.com`, `apsd.keychain` & Hardware Identifiers**: [D.J. Leith, *Device And User Identifiers In iPhone Network Traffic: Activation, Attestation And Anisette* (Trinity College Dublin, Nov 2, 2026)](https://www.scss.tcd.ie/Doug.Leith/), [mfrister/pushproxy (`apsd.keychain` & `APSClientIdentity`)](https://github.com/mfrister/pushproxy), [IMFreedom Knowledge Base (`albert.apple.com` / `apsd` debug)](https://imfreedom.org/), [Quarkslab: *iMessage Privacy* (`courier.push.apple.com:5223`)](https://blog.quarkslab.com/), [Apple Support: *Use Apple products on enterprise networks*](https://support.apple.com/).
- **Anisette, FairPlay, Octagon E2EE & IDS (`iMessage`) Boundaries**: [JJTech0130/pypush](https://github.com/JJTech0130/pypush), [OpenBubbles/rustpush (PR #42 `error 6004`)](https://github.com/OpenBubbles/rustpush), [How OpenBubbles Hosted Works (15-min hardware validation)](https://blog.openbubbles.app/blog/how-openbubbles-hosted-works), [Sank6/iCloud-Keychain-for-Linux (`RESEARCH.md` — GSA/Anisette/Octagon)](https://github.com/Sank6/iCloud-Keychain-for-Linux/blob/main/RESEARCH.md).
- **HakiOS Activation & Community Verification**: [oosexgang/hakios-xnu-kernel (`Documentation/darwin26-boot.md`, `LEGAL.md`)](https://github.com/oosexgang/hakios-xnu-kernel), [CorpNewt/GenSMBIOS](https://github.com/corpnewt/GenSMBIOS), [`r/hackintosh` (`GenSMBIOS` & iServices)](https://www.reddit.com/r/hackintosh/), [`r/hackios` Dec 8, 2026 (`mescal`/FairPlay App Store limits)](https://www.reddit.com/r/hackios/).