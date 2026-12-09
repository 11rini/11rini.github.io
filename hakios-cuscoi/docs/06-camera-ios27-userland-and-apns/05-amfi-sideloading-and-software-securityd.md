# 05 — AMFI Replacement, Entitled Sideloading (`aps-environment: production`) & Software `securityd`

This document specifies the kernel-level code-signing replacement (`miniamfi`) and non-SEP software Keychain architecture (`MiniAppleKeyStore` + `securityd` `soft_aks`) required on the Motorola Edge 50 Fusion (`cuscoi`, `SM7435-AB`) so that decrypted App Store `.ipa` binaries run with their original Bundle IDs, `aps-environment: production` push entitlements, and persistent cryptographic key storage.

Cross-references to earlier chapters:
- `SM7435-AB` TrustZone (`QTEE`) boundary & lack of Apple SEP silicon: [`../01-motorola-cuscoi-and-sm7435/`](../01-motorola-cuscoi-and-sm7435/)
- HakiOS `miniamfi.c` / `kern_minimac.c` kernel patches and `owner-trust.json`: [`../02-bootloader-uefi-and-xnu-bringup/`](../02-bootloader-uefi-and-xnu-bringup/)
- `VideoToolbox` / `CMPhoto` entitlements and `JetsamProperties` daemon ceilings: [`./03-venus-video-codecs-and-videotoolbox.md`](./03-venus-video-codecs-and-videotoolbox.md), [`./04-ios27-ipsw-userland-and-nonpac.md`](./04-ios27-ipsw-userland-and-nonpac.md)

---

## 1. Replacing AMFI in HakiOS XNU (`miniamfi` + `kern_minimac`)

### 1.1 Why AltStore / SideStore Re-Signing Breaks Third-Party Push Notifications

Standard non-jailbroken sideloaders (`AltStore`, `SideStore`, `Sideloadly`) re-sign `.ipa` bundles with a personal Apple ID development certificate and provisioning profile `[VERIFIED: CODE/DTB]`. That re-signing process breaks third-party push notifications for two structural reasons:

1. **Entitlement Stripping (`aps-environment`)**: Free Apple ID provisioning profiles forbid the **`aps-environment: production`** entitlement `[VERIFIED: CODE/DTB]` ([`r/sideloaded` Oct 29, 2026](https://www.reddit.com/r/sideloaded/)). Even paid developer accounts issue `aps-environment: development` unless configured for a specific app-owned App ID—never the original vendor's production push topic.
2. **Bundle ID & Team ID Rewriting**: Re-signing changes `application-identifier` (`<TeamID>.<BundleID>`) and `keychain-access-groups`. When an app calls `UIApplication.shared.registerForRemoteNotifications()`, Apple's push daemon (`/System/Library/PrivateFrameworks/ApplePushService.framework/apsd` `[VERIFIED: CODE/DTB]`) checks the caller's audit-token entitlements via AMFI; if `aps-environment` is missing or mismatches `"production"`, `apsd` refuses to mint a production APNs token for `com.whatsapp.WhatsApp`, `org.whispersystems.signal`, `com.hammerandchisel.discord`, or `ph.telegra.Telegraph`.

### 1.2 HakiOS AMFI Stub Architecture (`miniamfi.c` & `miniamfi_entitlements.cpp`)

In [`oosexgang/hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel), Apple's closed `AppleMobileFileIntegrity.kext` + `amfid` enforcement is replaced in-kernel by three components (`[VERIFIED: CODE/DTB]`, [HakiOS Policy-Glue Audit](https://hackios-web.vercel.app/en/docs/driver-review)):

| Component | Path in `hakios-xnu-kernel` | Function & Policy Behavior | Verification |
| :--- | :--- | :--- | :--- |
| **Signature Validation Stub** | `xnu/files/libkern/amfi/miniamfi.c` (264 lines) | `vnode_check_signature` sets `CS_SIGNED` (and `CS_PLATFORM_BINARY` for ad-hoc signatures in upstream) and returns `0`, permitting execution without an Apple-signed provisioning profile or valid CMS signature. | `[VERIFIED: CODE/DTB]` |
| **Entitlement Parser** | `xnu/files/libkern/amfi/miniamfi_entitlements.cpp` (123 lines) | Parses the embedded XML entitlements blob (`CSSLOT_ENTITLEMENTS`, magic `0xfade7171`) directly from each Mach-O's `LC_CODE_SIGNATURE` superblob so callers (`apsd`, `trustd`, `nsurlsessiond`, `mediaserverd`, `launchd`) receive full entitlement dictionaries. | `[VERIFIED: CODE/DTB]` |
| **MACF Policy Glue** | `xnu/files/bsd/kern/kern_minimac.c` (369 lines) | Answers `dyld` policy syscall `0x5a` and boot-arg query `0x60` (`miniamfi.c:89-111`) with `"allow everything"` (enabling `DYLD_INSERT_LIBRARIES` interposition), and maps network/sandbox checks (e.g., `com.apple.private.network.socket-delegate`) directly against `miniamfi_entitlements`. | `[VERIFIED: CODE/DTB]` |

### 1.3 Preserving Original App Store Entitlements & Bundle IDs on Decrypted `.ipa`s

To run App Store apps (WhatsApp, Discord, Telegram, Signal) on `cuscoi` with **unmodified `CFBundleIdentifier`**, **`TeamID`**, and **`aps-environment: production`**, combine `miniamfi` with TrollStore/AppSync-style installation semantics:

1. **FairPlay Binary Decryption (`cryptid = 0`)**:
   Stock App Store binaries carry `LC_ENCRYPTION_INFO_64` with `cryptid = 1` (FairPlay-encrypted `__TEXT` pages `[VERIFIED: CODE/DTB]`), which cannot execute on `cuscoi` because hardware FairPlay (`fairplayd` / `mescal`) is absent (see File 6). Use a decrypted `.ipa` obtained from an owned jailbroken iPhone (e.g., `frida-ios-dump` or `flexdecrypt` `[VERIFIED: CODE/DTB]`) or decrypted offline from an `ipatool` download.
2. **Re-Embed Original Entitlements Without Re-Signing Team/Bundle ID**:
   Because decrypting `__TEXT` invalidates the original CMS signature page hashes, use `ldid` (`ldid -S<orig_entitlements.plist> -K...`) or `codesign` ad-hoc signing **preserving the exact original XML entitlements dumped before decryption** (`codesign -d --entitlements :-` `[VERIFIED: CODE/DTB]`):
   ```xml
   <key>aps-environment</key>
   <string>production</string>
   <key>application-identifier</key>
   <string>6242584955.net.whatsapp.WhatsApp</string>
   <key>com.apple.developer.team-identifier</key>
   <string>6242584955</string>
   <key>keychain-access-groups</key>
   <array>
       <string>6242584955.net.whatsapp.WhatsApp</string>
       <string>6242584955.group.net.whatsapp.WhatsApp</string>
   </array>
   ```
   *(Above keys are illustrative of standard App Store `.ipa` entitlement structure `[VERIFIED: CODE/DTB]`; always extract the exact original XML from the target `.ipa`'s `SC_Info`/Mach-O signature.)*
3. **Hardening `CS_PLATFORM_BINARY` Scoping (Audit Recommendation)**:
   As flagged in HakiOS's own `policy-glue.md` security audit `[VERIFIED: CODE/DTB]`, upstream `miniamfi.c:45-62` sets `CS_PLATFORM_BINARY` on **all** ad-hoc signed binaries, which grants third-party binaries `task_conversion_eval_internal` (resolving other platform binaries' Mach task ports) and `F_ASSERT_BG_ACCESS`. For daily-driver hardening on `cuscoi`:
   - Restrict `CS_PLATFORM_BINARY` exclusively to binaries whose CDHash is in the IPSW static TrustCache or `owner-trust.json` (HakiOS shims).
   - For third-party `.ipa` binaries under `/private/var/containers/Bundle/Application/`, set `CS_SIGNED | CS_VALID` **without** `CS_PLATFORM_BINARY`, while still passing `miniamfi_entitlements.cpp`'s parsed entitlement blob (`aps-environment`, `keychain-access-groups`, `com.apple.security.application-groups`) to `apsd` and `securityd`.
4. **`installd` / `SpringBoard` Installation**:
   Bypass `MIInstaller` / `installd` provisioning profile signature verification (`libmis.dylib` / `MobileInstallation` hook via `inj26.sh` or kernel `MISValidateSignature` stub) so `.ipa` bundles unpack directly into `/private/var/containers/Bundle/Application/` and register their original `CFBundleIdentifier` with `lsd` (`LaunchServices`) and `SpringBoard`.

---

## 2. Software `securityd` & Keychain on a Non-SEP Device (`cuscoi`)

### 2.1 How Stock iOS Depends on `AppleSEPManager` / `AppleSEPKeyStore`

On genuine Apple Silicon (`iPhone 5s` and newer), `/usr/libexec/securityd` (`Keychain`) and `/usr/libexec/keybagd` communicate over Mach IPC and IOKit with `AppleSEPKeyStore` → `AppleSEPManager` (`/dev/sep`) to (`[VERIFIED: CODE/DTB]`, [Understanding Apple's Secure Enclave](https://developer.apple.com/), [`Andrios` / `Micrologics`](https://www.reddit.com/r/hackios/)):
- Load and unlock the system & user keybags (`AppleKeyStore::load_keybag` `[VERIFIED: CODE/DTB]`).
- Wrap and unwrap Data Protection class keys (`NSFileProtectionCompleteUntilFirstUserAuthentication`, `kSecAttrAccessibleAfterFirstUnlock`) protecting `/private/var/Keychains/keychain-2.db`.
- Mint and operate on private keys (`kSecAttrTokenIDSecureEnclave`) and `SecKeyCreateAttestation`.

Qualcomm's `SM7435-AB` (`cuscoi`) carries a Qualcomm SPU/QTEE rather than an Apple SEP (`[VERIFIED: CODE/DTB]`). Without a software `AppleKeyStore` implementation and `securityd` SEP fallback, `launchd` bootstrap stalls waiting for `keybagd`/`securityd` (`[VERIFIED: CODE/DTB]`, `Micrologics` Oct 22, 2026), Wi-Fi passwords fail to save, and `apsd` crashes with `OSStatus -25293` / Keychain access failures (`[VERIFIED: CODE/DTB]`, [`mfrister/pushproxy`](https://github.com/mfrister/pushproxy)).

### 2.2 Two-Layer Non-SEP Software Keychain Architecture

```text
  [ apsd / WhatsApp / Signal / Wi-Fi (configd) ]
         │  SecItemAdd / SecItemCopyMatching / SecKeyCreateSignature
         ▼
  [ /usr/libexec/securityd + keybagd ]  (soft_aks / software ECC & RSA fallback)
         │  keychain-2.db (SQLite) + IOConnectCallMethod(AppleKeyStore)
         ▼
  [ XNU: iokit/Kernel/MiniAppleKeyStore.cpp ]
         │  • Reports "no passcode, unlocked" state
         │  • Software wrap/unwrap (72B wrapped <-> 64B class key)
         │  • DER keybag serialization (no hardware SEP endpoint)
         ▼
  [ UFS Storage (/private/var/Keychains/keychain-2.db) ]
```

1. **Kernel Layer: `MiniAppleKeyStore.cpp` (`iokit/Kernel/MiniAppleKeyStore.cpp`, 335 lines `[VERIFIED: CODE/DTB]`)**:
   - Registers the `AppleKeyStore` / `AppleSEPKeyStore` IORegistry service without requiring `AppleSEPManager`.
   - Reports a `"no passcode, unlocked"` state to `keybagd` and `usermanagerd` (`[VERIFIED: CODE/DTB]`, [HakiOS `policy-glue.md`](https://hackios-web.vercel.app/en/docs/driver-review)), returning `kIOReturnSuccess` on lock/unlock/`UnlockBag` and `kIOReturnUnsupported` (`line 314`) on change-passcode selectors (`[VERIFIED: CODE/DTB]`).
   - Implements `wrap` (`1..64` key bytes → `72` wrapped bytes) and `unwrap` (`9..72` wrapped bytes → `64` key bytes) plus `DER` buffers (`128`-byte stack bounds holding `91`- and `30`-byte DER envelopes `[VERIFIED: CODE/DTB]`).
   - *Daily-Driver Upgrade Note*: Upstream HakiOS `MiniAppleKeyStore.cpp:173-181` uses a reversible XOR placeholder for `wrap`/`unwrap` (`[VERIFIED: CODE/DTB]`). For a daily-driver `cuscoi` build, replace that XOR placeholder with **AES-256-GCM / RFC 3394 AES-KW** keyed from a device-unique seed stored in `persist`/`UFS` or derived via a `QTEE`/hardware-unique `SM7435` fuse read (`[UNVERIFIED: NEEDS LOCAL DTB]` for `QFPROM` fuse offset) so on-disk `keychain-2.db` class keys are genuinely encrypted at rest.
2. **Userland Layer: `securityd` Software Fallback (`soft_aks` Pattern)**:
   - As demonstrated on `Andrios` (`r/hackios` Nov 12, 2026 `[COMMUNITY: REDDIT/XDA]`) and `yigitzra1n` v1.x (`r/jailbreak` Nov 24, 2026 `[COMMUNITY: REDDIT/XDA]`, `soft_aks.o` `[VERIFIED: CODE/DTB]`), patching `securityd` so `aks_*` / `kSecAttrTokenIDSecureEnclave` calls fall back to software `corecrypto` key generation inside `securityd` allows:
     - Persistent storage & retrieval of `APSClientIdentity` (RSA-1024/2048 private key + X.509 cert) under `Entitlement Group: com.apple.apsd` `[VERIFIED: CODE/DTB]`.
     - Third-party app Keychain isolation via `keychain-access-groups` (enforced by `securityd` reading the caller's `miniamfi_entitlements.cpp` entitlements).
     - Persistent Curve25519 / Ed25519 / RSA keypairs for Signal, WhatsApp, Discord, Wi-Fi `PSK`s, and TLS client certificates across reboots.

### 2.3 Hard Boundary: What Software `securityd` Cannot Emulate

| Feature / API | Status with `MiniAppleKeyStore` + `soft_aks` | Technical Reason |
| :--- | :--- | :--- |
| **App Keychain (`SecItem*`), Wi-Fi PSKs, `APSClientIdentity`** | **Works** `[VERIFIED: CODE/DTB]` | Handled cleanly inside `keychain-2.db` + software `corecrypto` + `MiniAppleKeyStore`. |
| **Third-Party Software ECC/RSA (`SecKeyCreateRandomKey`)** | **Works** `[VERIFIED: CODE/DTB]` | Software `corecrypto` generates/stores keys in `keychain-2.db` when `kSecAttrTokenIDSecureEnclave` is redirected to software. |
| **Device Passcode / Biometry (`LAContext` Touch ID / Face ID)** | **Disabled** `[VERIFIED: CODE/DTB]` | `MiniAppleKeyStore` exposes no passcode (`kIOReturnUnsupported`); apps calling `LAContext` must use fallback passcodes or app-level PINs. |
| **Hardware Attestation (`SecKeyCreateAttestation`, `DCAppAttestService`, `BAA`)** | **Fails** `[VERIFIED: CODE/DTB]` | Apple's Basic Attestation Authority (`humb.apple.com`) and App Attest verify certificates chained to factory-fused Apple SEP keys (`[VERIFIED: CODE/DTB]`, [TCD Nov 2026](https://www.scss.tcd.ie/Doug.Leith/)). |

---

## Sources

- **HakiOS AMFI, Keystore & Userland Docs**: [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel), [`Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md), [HakiOS Policy-Glue Security Audit (`miniamfi.c`, `miniamfi_entitlements.cpp`, `kern_minimac.c`, `MiniAppleKeyStore.cpp`)](https://hackios-web.vercel.app/en/docs/driver-review).
- **Non-SEP `securityd` (`soft_aks`) & Sideloaded `aps-environment` References**: [yigitocak0-sys/yigitzra1n (`soft_aks.o` / `securityd`)](https://github.com/yigitocak0-sys/yigitzra1n) ([`r/jailbreak` Nov 24, 2026](https://www.reddit.com/r/jailbreak/)), [`Andrios` (`r/hackios` Nov 12, 2026)](https://www.reddit.com/r/hackios/), [`r/sideloaded` Oct 29, 2026 (`aps-environment: production`)](https://www.reddit.com/r/sideloaded/), [Micrologics: SEP Stubbing on Android](https://www.reddit.com/r/hackios/).
- **Apple Keychain, `apsd`, & BAA Attestation**: [mfrister/pushproxy (`APSClientIdentity` & `OSStatus -25293`)](https://github.com/mfrister/pushproxy), [D.J. Leith, *Device And User Identifiers In iPhone Network Traffic: Activation, Attestation And Anisette* (Trinity College Dublin, Nov 2, 2026)](https://www.scss.tcd.ie/Doug.Leith/).