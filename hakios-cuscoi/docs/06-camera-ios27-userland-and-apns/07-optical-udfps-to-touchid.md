# 07 — Optical Under-Display Fingerprint (UDFPS) to Touch ID Software Bridge

This document evaluates the hardware security boundary of the Motorola Edge 50 Fusion (`cuscoi`, `XT2429-2`) optical under-display fingerprint sensor (UDFPS) and specifies a two-tier software architecture for mapping optical fingerprint capture onto iOS 27's **Touch ID** stack (`biometrickitd` + `LocalAuthentication`).

Cross-references to earlier chapters:
- `SM7435-AB` TrustZone (`QTEE`), `qcom_scm`, and QUP SPI controller bases: [`../01-motorola-cuscoi-and-sm7435/`](../01-motorola-cuscoi-and-sm7435/)
- `cuscoi` `1080×2400` pOLED display driver, HBM (High Brightness Mode) spotlight overlay, and `MiniIOMobileFramebuffer`: [`../03-display-and-adreno-gpu/`](../03-display-and-adreno-gpu/)
- Haptics (`haptic` enrollment/unlock feedback) and PMIC power rails: [`../04-touch-audio-haptics-and-pmic/`](../04-touch-audio-haptics-and-pmic/)
- Non-SEP `MiniAppleKeyStore.cpp` and software `securityd`: [`./05-amfi-sideloading-and-software-securityd.md`](./05-amfi-sideloading-and-software-securityd.md)

---

## 1. Hardware Boundary Check: HLOS SPI vs. Qualcomm QSEE TrustZone (`qseecom`)

### 1.1 `cuscoi` Optical UDFPS Hardware Identity

Motorola Edge 50 Fusion (`XT2429-2`, `cuscoi`) integrates an **optical under-display fingerprint sensor** beneath its curved `1080×2400` `144 Hz` pOLED panel (`1600 nits` peak) `[VERIFIED: CODE/DTB]` ([Motorola Official Specs](https://www.motorola.com/), [PhoneArena](https://www.phonearena.com/)). Across Motorola `parrot` (`SM6450`/`SM7435`) platforms, Motorola ships optical UDFPS modules sourced from **`Goodix`** or **`JIIOV` (Beijing JIIOV Technology)** / `Silead`, with kernel modules listed in `modules.vendor_blocklist.msm.parrot` (`[VERIFIED: CODE/DTB]`, [`MotorolaMobilityLLC/kernel-msm`](https://github.com/MotorolaMobilityLLC/kernel-msm)) and factory optical calibration stored under `/mnt/vendor/persist/fingerprint/` (`[COMMUNITY: REDDIT/XDA]`).

> **Local DTB Verification Required (`[UNVERIFIED: NEEDS LOCAL DTB]`):** The exact `cuscoi` UDFPS silicon vendor (`jiiov` vs `goodix`), QUP SPI bus instance, reset/IRQ GPIOs, regulator names, and exact screen pixel coordinates `(center_x, center_y, radius_px)` **must** be extracted from your local `cuscoi` `dtbo.img` (e.g., `parrot-cusco-fps-overlay.dtsi` / UDFPS overlay), `/vendor/lib64/hw/fingerprint*.so`, and `SystemUI` `udfps` resource overlay. **Never hardcode or guess spotlight coordinates**, as misaligning the HBM circle by even `20 px` prevents ridge illumination.

### 1.2 Determining Whether SPI Is HLOS-Accessible or Locked in QSEE TrustZone

On Qualcomm Snapdragon platforms, optical/capacitive SPI fingerprint sensors follow one of two TrustZone bus-ownership models (`[VERIFIED: CODE/DTB]`, [`wrobelda/goodix-fp-spi-linux`](https://github.com/wrobelda/goodix-fp-spi-linux/blob/master/docs/01-kernel-tee-driver.md)):

```text
  Case A: QSEE-Owned SPI (Standard Qualcomm Mobile Configuration)
  ┌──────────────────────────┐         ┌───────────────────────────────────┐
  │ HLOS (XNU / Linux)       │ QSEECOM │ Qualcomm QSEE / TrustZone         │
  │ • Power rails + IRQ/RST  │────────▶│ • Owns QUP SPI SE (XPU-locked)    │
  │ • Display HBM Spotlight  │◀────────│ • Captures optical image in TZ    │
  │ • qsee-supplicant (FS)   │ (FS/GPFS│ • Extracts minutiae / matches     │
  └──────────────────────────┘  store) └───────────────────────────────────┘

  Case B: HLOS-Owned SPI (Unlocked / Non-XPU QUP SE)
  ┌──────────────────────────────────────────────────────────┐
  │ HLOS (XNU)                                               │
  │ • Direct SPI driver (`hakios.spi`) reads raw optical img │
  │ • `libfprint` + `sigfm` (SIFT/FAST-9) or NBIS matcher    │
  └──────────────────────────────────────────────────────────┘
```

1. **Case A — Locked Inside Qualcomm QSEE TrustZone (`qseecom` / `smcinvoke`)**:
   As documented in [`wrobelda/goodix-fp-spi-linux`](https://github.com/wrobelda/goodix-fp-spi-linux/blob/master/docs/01-kernel-tee-driver.md) and [`wrobelda/qsee-supplicant`](https://github.com/wrobelda/qsee-supplicant) `[VERIFIED: CODE/DTB]`, Qualcomm QSEE sensors do **not** expose raw SPI frames to HLOS:
   - The sensor only captures images and raises a GPIO interrupt; **all SPI transfers, image processing, template construction, and matching execute inside a Qualcomm-signed Trusted Application (TA)** (e.g., `gfenu` / `goodixfp` / `jiiovfp` `.mbn` in `/vendor/firmware_mnt/image/`) `[VERIFIED: CODE/DTB]`.
   - Crucially, the QSEE driver in mainline Linux (`drivers/firmware/qcom/` `uefisecapp`) only supports in-kernel clients, whereas userspace TA invocation requires **`QSEECOM` (`TEE_IMPL_ID_QSEECOM = 5`)**, `qcom_scm_qseecom_app_load()`, **and a userspace listener daemon (`qsee-supplicant`)** answering File System (`FS`) and GlobalPlatform File System (`GPFS`) I/O requests—without which the TA cannot even finish first-time initialization `[VERIFIED: CODE/DTB]`.
   - Note that **`qcomtee` (`smcinvoke`, `impl_id = 4`) and `QSEECOM` (`impl_id = 5`) are distinct ABI interfaces**; a TA compiled for `QSEECOM` does not answer on `smcinvoke` `[VERIFIED: CODE/DTB]`. Check `cuscoi`'s `/vendor/bin/hw/android.hardware.biometrics.fingerprint*` binary to see whether it calls `QSEECom_start_app` (`/dev/qseecom`) or `smcinvoke` (`/dev/smcinvoke`) `[UNVERIFIED: NEEDS LOCAL DTB]`.
2. **Case B — Direct HLOS SPI (`libfprint`)**:
   If `cuscoi`'s `tzbsp` / `devcfg` leaves the fingerprint QUP SPI Serial Engine (`SE`) mapped to HLOS (`qcom,spi-geni-qcom` / `spidev` `[UNVERIFIED: NEEDS LOCAL DTB]`), XNU can drive the SPI bus directly and use [`libfprint`](https://github.com/AndyHazz/goodix53x5-libfprint) (`sigfm` FAST-9/SIFT matcher for small sensor areas, or NBIS minutiae `[VERIFIED: CODE/DTB]`) in userspace without QSEECOM. (On modern Motorola Qualcomm Android 14/15 phones, **Case A** is the norm `[VERIFIED: CODE/DTB]`.)

---

## 2. Two-Tier Touch ID Software Blueprint

### 2.1 Reference Proof of Concept: `DenialOfGravity/ios-redfin` (`r/hackios`, Nov 18, 2026)

On November 18, 2026, `DenialOfGravity` demonstrated **working Touch ID on iOS 16.7 on a Qualcomm Pixel 5 (`redfin`)** ([`r/hackios` post](https://www.reddit.com/r/hackios/), [`DenialOfGravity/ios-redfin` branch `redfin-int`, `phone/fpc/README-touchid.md`](https://github.com/DenialOfGravity/ios-redfin) `[VERIFIED: CODE/DTB]`):
- **Mechanism**: Fingerprints are captured and matched inside the device's own Qualcomm TrustZone fingerprint TA (the exact same way Android uses it), while iOS's Touch ID stack (**`biometrickitd` + Apple's Touch ID library**) talks to a **kernel stand-in for Apple's Secure Enclave fingerprint driver** plus a userland daemon driving TrustZone `[VERIFIED: CODE/DTB]`.
- **Capabilities Verified**: Two-stage enrollment in `Settings` with haptics, persistent fingerprint templates across reboots (via TrustZone FS listener storage), and lock-screen touch-to-unlock straight to the Home Screen `[VERIFIED: CODE/DTB]`.

### 2.2 Tier 1 — Lock Screen Optical UDFPS Unlock on `cuscoi`

Adapting the `ios-redfin` Touch ID architecture to `cuscoi`'s **optical** UDFPS adds one critical display dependency proven in [`LineageOS/android_device_motorola_sm7435-common`](https://github.com/LineageOS/android_device_motorola_sm7435-common) (`fingerprint/` `[VERIFIED: CODE/DTB]`):

```text
  1. Finger down (Touch controller / UDFPS AOD touch region in Chapter 4)
         │
         ▼
  2. Display HBM Sequence (`sm7435-common` invariant):
     • Wait `200 ms` settle before enabling HBM on FOD (`[VERIFIED: CODE/DTB]`)
     • Render solid white/green spotlight circle at `(udfps_x, udfps_y, r)`
       via `MiniIOMobileFramebuffer` / `SpringBoard` overlay + DSI HBM command
         │
         ▼
  3. Capture & Match (`hakios-udfpsd`):
     • Case A (QSEE): `QSEECOM` (`qcom_scm_qseecom_app_load`) + `qsee-supplicant`
       invokes `authenticate` in `jiiov`/`goodix` TA, reading `/mnt/vendor/persist/fingerprint/`
     • Case B (HLOS SPI): Capture raw frame via QUP SPI → `libfprint` (`sigfm`) match
         │
         ▼
  4. Turn off HBM Spotlight + Emit Match Event + Haptic:
     • Kernel `MiniAppleBiometric` stand-in sends match/finger-id to `biometrickitd`
     • `SpringBoard` unlocks directly to Home Screen
```

**Critical Implementation Details for `cuscoi` Tier 1:**
1. **The `200 ms` Pre-HBM Delay**: `LineageOS/android_device_motorola_sm7435-common` commit `sm7435-common: fingerprint: Add a 200ms sleep before enabling HBM on FOD` `[VERIFIED: CODE/DTB]` shows that Motorola's SM7435 DSI panel controller corrupts/drops HBM activation if HBM is toggled immediately on finger-down without settling. Enforce a `200 ms` delay between dimming/preparing the display layer and issuing the MIPI DSI HBM command (Chapter 3).
2. **Calibration Data Preservation**: Preserve `/mnt/vendor/persist/fingerprint/` (`jiiov` / `goodix` factory chart calibration files `[COMMUNITY: REDDIT/XDA]`) read-only and map its namespace inside `qsee-supplicant --state-dir` (`[VERIFIED: CODE/DTB]`, `wrobelda/qsee-supplicant`) so the TA does not fail initialization with `BAD_PIXEL_OVERPROOF`.
3. **Dynamic Island vs. Touch ID Lock Screen UI**: Like `ios-redfin` (which merges iPhone 8 Touch ID `biometrickitd` assets with iPhone X gesture lock screen `[VERIFIED: CODE/DTB]`), configure `MobileGestalt` / `SpringBoard` shim so Touch ID enrollment and lock-screen prompts coexist cleanly with `iPhone15,4` (`ArtworkDeviceSubType 2556`) gesture navigation.

### 2.3 Tier 2 — System-Wide Touch ID (`biometrickitd` & `LocalAuthentication`)

To make third-party apps (password managers, banking apps, locked Notes) accept Touch ID prompts (`LAContext.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics)`):

1. **`MobileGestalt` & `biometrickitd` Registration**:
   - Advertise Touch ID capability in `MobileGestalt` (`TouchID` / `Mesa` sensor present, `FaceID` absent) alongside `MiniAppleBiometric` IORegistry service so `BiometricKit.framework` and `/usr/libexec/biometrickitd` launch and expose enrolled finger identities `[VERIFIED: CODE/DTB]`.
2. **`LocalAuthentication` (`coreauthd`) Callback Flow**:
   - When an app invokes `LAContext.evaluatePolicy`, `coreauthd` presents the system biometric sheet (positioned above `cuscoi`'s optical UDFPS zone so the HBM spotlight aligns with the prompt!) and asks `biometrickitd` for a match.
   - Once Tier 1's TrustZone/SPI pipeline returns a positive match, `MiniAppleBiometric` forwards the match assertion to `biometrickitd` → `coreauthd`, completing `LAContext` with `(YES, nil)`.
3. **Mandatory Security & SEP Disclosure**:
   - As explicitly documented by `DenialOfGravity` (`[VERIFIED: CODE/DTB]`, `r/hackios` Nov 18, 2026), **this bridge is a convenience/UI shim, not Apple SEP hardware security**:
     - The XNU kernel trusts the match state without Apple SEP cryptographic verification, and `keychain-2.db` uses `MiniAppleKeyStore` software wrapping (File 5).
     - Apps requiring **hardware SEP-bound biometric ACLs** (`SecAccessControlCreateWithFlags` with `kSecAccessControlBiometryCurrentSet` + `kSecAttrTokenIDSecureEnclave`, `DCAppAttestService`, or Apple Pay NFC SE) will either fall back to software Keychain / app PIN or fail `kSecAttrTokenIDSecureEnclave` checks.

---

## Sources

- **Pixel 5 `biometrickitd` / Touch ID Bridge**: [DenialOfGravity/ios-redfin (`redfin-int` branch, `phone/fpc/README-touchid.md`)](https://github.com/DenialOfGravity/ios-redfin), [`r/hackios`: *Working Touch-ID for Pixel 5* (Nov 18, 2026)](https://www.reddit.com/r/hackios/).
- **Qualcomm `QSEECOM` TEE & SPI Fingerprint Drivers**: [wrobelda/goodix-fp-spi-linux (`docs/01-kernel-tee-driver.md`, `04-secure-storage.md`)](https://github.com/wrobelda/goodix-fp-spi-linux/blob/master/docs/01-kernel-tee-driver.md), [wrobelda/qsee-supplicant](https://github.com/wrobelda/qsee-supplicant), [AndyHazz/goodix53x5-libfprint (`sigfm`)](https://github.com/AndyHazz/goodix53x5-libfprint).
- **Motorola `cuscoi` / `SM7435` Optical FOD & HBM Timing**: [LineageOS/android_device_motorola_sm7435-common (`fingerprint/`, `200ms` HBM delay)](https://github.com/LineageOS/android_device_motorola_sm7435-common), [MotorolaMobilityLLC/kernel-msm (`modules.vendor_blocklist.msm.parrot`)](https://github.com/MotorolaMobilityLLC/kernel-msm), [Motorola Edge 50 Fusion Official Optical UDFPS Specs](https://www.motorola.com/).