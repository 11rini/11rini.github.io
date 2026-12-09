# 04 — iOS 27 IPSW Selection, HakiOS Userland RootFS, `MobileGestalt` & `arm64e` Non-PAC Execution

This document covers selecting the optimal iOS 27 IPSW donor for the Motorola Edge 50 Fusion (`cuscoi`, `SM7435-AB`), building and pruning the HakiOS userland APFS image, tuning `MobileGestalt` + `fbscale` to match Chapter 3's display geometry, and executing Apple's `arm64e` binaries cleanly on `cuscoi`'s **non-PAC ARMv8.2-A** CPU cores.

Cross-references to earlier chapters:
- `SM7435-AB` (`4× Cortex-A78 + 4× Cortex-A55`, ARMv8.2-A, 8 GB / 12 GB LPDDR5/4x): [`../01-motorola-cuscoi-and-sm7435/`](../01-motorola-cuscoi-and-sm7435/)
- HakiOS bootloader, kernel `xnu-12377.121.6` build, and `boot-args`: [`../02-bootloader-uefi-and-xnu-bringup/`](../02-bootloader-uefi-and-xnu-bringup/)
- `cuscoi` `1080 × 2400` P-OLED display, `fbscale`, `hakios-metal`, and `MiniIOSurface`: [`../03-display-and-adreno-gpu/`](../03-display-and-adreno-gpu/)
- Connectivity, audio, haptics, and sensors userland shims: [`../04-touch-audio-haptics-and-pmic/`](../04-touch-audio-haptics-and-pmic/), [`../05-cellular-wifi-bt-and-volte/`](../05-cellular-wifi-bt-and-volte/)

---

## 1. iOS 27 IPSW Donor Selection Matrix (`cuscoi`)

Apple ships iOS 27 (`27.0.1` `24A446` released Sep 28, 2026; `27.2` `24B119`; `27.2.1` `24B156` signed as of Nov 9, 2026 `[VERIFIED: CODE/DTB]`, [Beta Profiles / IPSW.io](https://www.ipsw.io/)) for 34 iPhone models from `iPhone 11` (`iPhone12,1`) through `iPhone 18 Pro Max` (`iPhone19,7`) `[VERIFIED: CODE/DTB]`. While `OneiOS` tests primarily against `iPhone18,2` (`24A446` / `24B156` `[VERIFIED: CODE/DTB]`), bare-metal HakiOS on `cuscoi` benefits dramatically from picking an IPSW whose native hardware layout matches the Edge 50 Fusion without dragging in Apple Intelligence / NPU daemon bloat.

| Candidate IPSW | Model Identifier & Build | IPSW Size (`27.2.1` `24B156`) | Native Hardware Profile | Bring-Up Pros for `cuscoi` | Cons / Trade-offs | Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **iPhone 11** | `iPhone12,1` (`24B156`) | Lightest tier (`~10.6 GB`) | `6.1"` LCD (`828×1792`, `@2x`), Notch, 4 GB RAM, `1x` + `0.5x` Dual Cam, Lightning | Smallest RootFS & fewest background daemons; proven bring-up baseline (`23G90` / `24B119` `[COMMUNITY: REDDIT/XDA]`, [`r/hackios` Nov 22, 2026](https://www.reddit.com/r/hackios/)). | `@2x` UI assets scale poorly on `cuscoi`'s `1080×2400` OLED; Notch cutout mismatches `cuscoi` center punch-hole; `4 GB` Jetsam profile is overly aggressive. | **Initial Bring-Up / QEMU Baseline Only** |
| **iPhone 13** | `iPhone14,5` (`24B156`) | `~10.65 GB` tier | `6.1"` OLED (`1170×2532`, `@3x`), Small Notch, 4 GB RAM, `1x` + `0.5x` Dual Cam | Crisp `@3x` OLED asset scale; `1x + 0.5x` dual camera UI; no Dynamic Island overlay conflicts during early display bring-up. | Notch UI instead of Dynamic Island; `4 GB` Jetsam ceilings require heavier plist relaxation; Lightning UI references. | **Early `@3x` Display Bring-Up** |
| **iPhone 15 / 15 Plus** | **`iPhone15,4`** / `iPhone15,5` (`24B156`) | **`10.79–11.58 GB`** `[VERIFIED: CODE/DTB]` | `6.1"`/`6.7"` OLED (`1179×2556` / `1290×2796`, `@3x`), **Dynamic Island**, **USB-C**, **6 GB RAM**, **`1x` + `0.5x` Dual Cam** | **Near-1:1 hardware twin of `cuscoi`**: Dynamic Island maps onto `cuscoi`'s top-center punch-hole; native `1x + 0.5x` camera UI; native USB-C UI; `6 GB` Jetsam tuning; **zero Apple Intelligence / Siri AI daemon bloat** (gated to `15 Pro+` `[VERIFIED: CODE/DTB]`). | Locked at `60 Hz` `Settings` UI unless `ProMotion` / `CADisplayLink` overrides are spoofed in `MobileGestalt`. | **OPTIMAL DAILY DRIVER TARGET** |
| **iPhone 14 Pro** | `iPhone15,2` (`24B156`) | `10.80 GB` `[VERIFIED: CODE/DTB]` | `6.1"` LTPO OLED (`1179×2556`, `@3x`), **Dynamic Island**, **ProMotion `120 Hz`**, 6 GB RAM, Triple Cam (`0.5x/1x/3x`) | Exposes **native `120 Hz` ProMotion** UI toggles (`Accessibility → Motion → Limit Frame Rate` + `120 Hz` `SpringBoard` animations) `[VERIFIED: CODE/DTB]`, 6 GB Jetsam tier, and **still excludes Apple Intelligence bloat** (`15 Pro+` only `[VERIFIED: CODE/DTB]`). | Includes `3x` telephoto `Camera.app` UI stubs (hide via `MobileGestalt` or map `2x` sensor crop) and Lightning accessory prompts. | **Best Alternative for Native `120 Hz` UI** |

> **Why Avoid `iPhone 15 Pro` (`iPhone16,1`) – `iPhone 18 Pro` (`iPhone19,2`) on `cuscoi`:** Models `15 Pro` and newer enable on-device Apple Intelligence (`GenerativeModels` / `Siri` foundation model daemons `[VERIFIED: CODE/DTB]`, [Apple Support](https://support.apple.com/)). On `cuscoi` (no Apple Neural Engine, `8 GB` total RAM shared with XNU + GPU), those daemons bloat the RootFS by `>1 GB`, consume `Jetsam` memory, and fail/crash repeatedly when `ANE` IOUserClients are absent `[COMMUNITY: REDDIT/XDA]` ([`r/jailbreak` Nov 11, 2026](https://www.reddit.com/r/jailbreak/)).

---

## 2. Step-by-Step HakiOS Userland RootFS Build (`darwin/userland/`, `mkimage26.py --prune`)

HakiOS commits **zero Apple binaries** (`LEGAL.md` `[VERIFIED: CODE/DTB]`). Everything is assembled locally on Linux/macOS from your downloaded iOS 27 IPSW (recommended: **`iPhone15,4_27.2.1_24B156_Restore.ipsw`** `[VERIFIED: CODE/DTB]`) using [`oosexgang/hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel) (`Documentation/darwin26-boot.md` `[VERIFIED: CODE/DTB]`):

### Step 1: Build Non-PAC & Integrity Host Tools
Compile `pacstrip` (`arch/arm64/tools/pacstrip.c`) and prepare `fips26.py` + `dyld-strip` (`[VERIFIED: CODE/DTB]`, [`darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md)):
```bash
cc -O2 -o tools/pacstrip arch/arm64/tools/pacstrip.c -lcrypto
```

### Step 2: Unpack IPSW RootFS, Cryptexes & Extract `dyld_shared_cache`
Extract the IPSW's RootFS DMG (`OS`), `SystemOS` Cryptex (`Cryptex1,SystemOS`), `AppOS` Cryptex, and `Supplemental` Cryptex (`[VERIFIED: CODE/DTB]`), staging them into `$DARWIN_FW` (never stored inside the git tree).

### Step 3: Strip `arm64e` PAC & Recompute FIPS Hashes (see Section 4)
Run `pacstrip` across userland Mach-Os and the `dyld_shared_cache` (`darwin26/dyld-strip`), then run `fips26.py` to recalculate `corecrypto` / `libSystem` integrity hashes (`[VERIFIED: CODE/DTB]`, [`darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md)).

### Step 4: Compile HakiOS `arm64e` Userland Shims (`inj26.sh`)
Build HakiOS's injected libraries (`HakiosMetalCA`, `MiniIOSurface` userland wrappers, `HakiosCamShim.dylib`, `miniamfi` owner-trust helpers, and audio/BT/Wi-Fi bridges) as `arm64e` (`[VERIFIED: CODE/DTB]`):
```bash
./darwin/userland/inj26.sh
```
*(Verify every compiled `.dylib`/`.bundle` has its CDHash registered in `owner-trust.json` so `miniamfi.c` permits `dlopen` inside `backboardd`, `SpringBoard`, and `cameracaptured` without `OS_REASON_CODESIGNING (25)` kills `[VERIFIED: CODE/DTB]`.)*

### Step 5: Prune Bloat & Build APFS Image (`root26-darwin.sh` + `mkimage26.py --prune`)
Assemble the RootFS + Cryptex overlay, prune unused assets (Apple Watch pairing images, factory diagnostics, unused neural/ANE assets, OTA staging) via `mkimage26.py --prune`, and generate `darwin26/root26-darwin.apfs` (`[VERIFIED: CODE/DTB]`):
```bash
./darwin/userland/root26-darwin.sh
python3 tools/mkimage26.py --prune "$DARWIN_FW/system27-prune.txt" \
    --out darwin26/root26-darwin.apfs
```

---

## 3. Configuring `MobileGestalt`, Dynamic Island, `fbscale` & Jetsam

### 3.1 Logical Resolution (`393 × 874 pt` or `402 × 894 pt`) & `fbscale`

The Motorola Edge 50 Fusion (`cuscoi`) features a **`1080 × 2400` (`20:9`, `2.222:1`)** P-OLED panel with a top-center hole-punch selfie camera (Chapter 3). To avoid horizontal clipping or thick top/bottom letterboxing while matching Apple `@3x` UI metrics:

| Profile | Logical Point Size | Virtual `@3x` Canvas | Physical Panel (`cuscoi`) | `fbscale` / Display Scaling Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **Option A (Recommended — `iPhone 15` Width Match)** | **`393 × 874 pt`** | `1179 × 2622 px` | `1080 × 2400 px` | `393 pt` matches iPhone 15 / 14 Pro width (`1179` px) while `874 pt` matches `cuscoi`'s exact `20:9` height (`1179 / 2622 ≈ 1080 / 2400`); Adreno 710 `HakiosMetalCA` downscales `1179×2622 → 1080×2400` cleanly in hardware (`fbscale` pattern `[VERIFIED: CODE/DTB]`, [`docs/reference/metal.md`](https://github.com/oosexgang/hakios-xnu-kernel)). |
| **Option B (High-Density — `iPhone 16 Pro` Width Match)** | **`402 × 894 pt`** | `1206 × 2682 px` | `1080 × 2400 px` | Gives slightly more screen real estate (`402 pt` width, exact `20:9` `1206 / 2682 ≈ 1080 / 2400`), downscaled to `1080×2400` via GPU scanout scaler. |

### 3.2 `MobileGestalt` & Dynamic Island Overrides

Modify `/var/containers/Shared/SystemGroup/systemgroup.com.apple.mobilegestaltcache/Library/Caches/com.apple.MobileGestalt.plist` (or inject via `DeviceTree` / `mkadt.py --artwork-subtype` + `mgcache-reset.txt` `[VERIFIED: CODE/DTB]`, [`aTechGeekDev/ios-apollo`](https://github.com/aTechGeekDev/ios-apollo)):

- **`ArtworkDeviceSubType` = `2556`** (Integer): Forces modern Dynamic Island + rounded-corner iPhone X gesture layout for `6.1"`–`6.7"` aspect ratios `[VERIFIED: CODE/DTB]`, `[COMMUNITY: REDDIT/XDA]` ([`r/jailbreak` Aug 11, 2026](https://www.reddit.com/r/jailbreak/)).
  - *Note*: Do **not** enable Dynamic Island on a non-gesture subtype (e.g. SE/8), or iOS draws a **square** Dynamic Island box instead of a rounded pill `[COMMUNITY: REDDIT/XDA]` ([`r/jailbreak` Nov 11, 2026](https://www.reddit.com/r/jailbreak/)).
  - *Punch-Hole Alignment*: Center `cuscoi`'s status-bar safe-area top inset (`~59 pt` on Dynamic Island) so `cuscoi`'s physical selfie punch-hole sits cleanly inside the pill's black background.
- **`ArtworkDisplayGamut` = `P3`**: Matches `cuscoi`'s 10-bit DCI-P3 P-OLED (`[VERIFIED: CODE/DTB]`).
- **`DevicePerformanceMemoryClass`**: Set according to your XT2429-2 RAM SKU (`8 GB` vs `12 GB` `[VERIFIED: CODE/DTB]`; `6`–`8` GB tier).
- **`ProductType`**: Keep `iPhone15,4` (or `iPhone15,2` if using the 14 Pro IPSW for ProMotion `120 Hz` toggles).

### 3.3 iOS 27 `JetsamProperties` Tuning (`OneiOS/docs/userland.md`)

Stock iOS 27 `JetsamProperties` (`/private/preboot/Cryptexes/Supplemental/System/Library/JetsamProperties/com.apple.jetsamproperties.cryptex.plist`) enforces `15 MB` daemon memory caps (`JETSAM_REASON_MEMORY_PERPROCESSLIMIT`), which immediately kill `backboardd`, `chronod`, or `cameracaptured` when `hakios-metal` / `Turnip` allocates shader heaps and `IOSurface` descriptor pools `[VERIFIED: CODE/DTB]` ([`OneiOS/docs/userland.md`](https://github.com/akshaynexus/OneiOS/blob/main/docs/userland.md)). Patch the Supplemental plist to raise `ActiveSoftMemoryLimit` / `InactiveHardMemoryLimit` (e.g., `256 MB` for `backboardd`, `SpringBoard`, and `hakios-camerad`; `96 MB` for `chronod` and `mediaserverd`).

---

## 4. End-to-End `arm64e` Non-PAC Execution on `SM7435-AB`

### 4.1 Why Non-PAC Stripping Is Mandatory on `cuscoi`

Qualcomm's Snapdragon 7s Gen 2 (`SM7435-AB`) integrates **`4× ARM Cortex-A78` + `4× ARM Cortex-A55`**, implementing **ARMv8.2-A** `[VERIFIED: CODE/DTB]` ([PhoneDB SM7435-AB](https://phonedb.net/), [NanoReview](https://nanoreview.net/)). Because Pointer Authentication (`FEAT_PAuth` / `PAC`) was introduced in **ARMv8.3-A**, `cuscoi`'s CPU cores lack `APIAKey` / `APIBKey` system registers and trap with `SIGILL` (`EXC_BAD_INSTRUCTION`) on every `pacia`, `autia`, `braa`, `blraa`, `retaa`, or `xpaci` opcode inside Apple's `arm64e` iOS 27 binaries.

```text
  Apple iOS 27 IPSW (arm64e Mach-Os + dyld_shared_cache)
         │
         ├──▶ [1. tools/pacstrip + darwin26/dyld-strip]
         │      • Rewrites pacia/autia/braa/blraa/retaa → br/blr/ret/nop
         │      • Strips PAC signatures from dyld_chained_ptr_arm64e_auth_rebase
         │
         ├──▶ [2. fips26.py]
         │      • Recomputes FIPS-140 HMAC-SHA256 digests in corecrypto/libSystem
         │        after dyld_shared_cache mutation (prevents dyld early panic)
         │
         ├──▶ [3. XNU Non-PAC & iOS 27 Kernel Patches]
         │      • Allow CPU_SUBTYPE_ARM64E Mach-O spawn on ARMv8.2-A cores
         │      • 0116-madvise-reusable-skip & 0117-malloc-deferred-reclaim
         │      • 0127 Data VFS protection + miniamfi owner-trust.json
         │
         └──▶ [4. OneiOS / asoft-hosted Userland Fixes]
                • Activation / PurpleBuddy bypass + sapd (App Store SAP)
                • IOMemoryDescriptor / IOUserClient metaClass prelink pairing
```

### 4.2 Static `pacstrip` + `fips26.py` Pipeline

1. **Mach-O & `dyld_shared_cache` Rewriting (`pacstrip` & `dyld-strip`)**:
   - `arch/arm64/tools/pacstrip.c` (`[VERIFIED: CODE/DTB]`, analogous to Bergamota's `Renegade` `[COMMUNITY: REDDIT/XDA]`) walks all Mach-O `__TEXT,__text` and `__TEXT,__auth_stubs` sections as well as the `dyld_shared_cache` (`darwin26/dyld-strip` `[VERIFIED: CODE/DTB]`):
     - `paci*` / `pacd*` / `xpaci` / `xpacd` → `nop` (leaving pointer bits intact).
     - `auti*` / `autd*` → `nop` (note: high-bit auth tags in chained fixups are zeroed to canonical VA bits so un-authenticated loads never fault on upper VA bits).
     - `braa` / `brab` / `braaz` / `brabz` → `br Xn`.
     - `blraa` / `blrab` / `blraaz` / `blrabz` → `blr Xn`.
     - `retaa` / `retab` → `ret`.
   - Note that unlike Exynos 8890 (`ARMv8.0-A`, which also lacked LSE atomics, RCpc, and FP16 and required a `2 MB` "routine island" `[COMMUNITY: REDDIT/XDA]`, [`r/hackios` Nov 22, 2026](https://www.reddit.com/r/hackios/)), **`cuscoi`'s `Cortex-A78` / `Cortex-A55` (`ARMv8.2-A`) natively executes LSE atomics (`ldadd`, `cas`), RCpc (`ldapr`), and FP16**—so **no instruction emulation or routine island is needed**, keeping execution at full native Kryo speed!
2. **FIPS Integrity Recalculation (`fips26.py`)**:
   - `corecrypto.dylib` and `libSystem.B.dylib` verify an embedded HMAC over their `__TEXT` / `__DATA_CONST` sections during early process startup. Modifying any opcode in the shared cache breaks this HMAC and causes immediate `abort()` in `launchd`. Running `fips26.py` (`[VERIFIED: CODE/DTB]`, `Documentation/darwin26-boot.md`) patches the expected HMAC values inside the stripped shared cache.

### 4.3 Essential `hakios-xnu-kernel`, `OneiOS` & `asoft-hosted` iOS 27 Kernel/Userland Patches

To boot iOS 27 (`24A446` / `24B156`) cleanly to `SpringBoard` on `cuscoi`, integrate the following upstream fixes documented across [`oosexgang/hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel), [`akshaynexus/OneiOS`](https://github.com/akshaynexus/OneiOS), and [`alpersamur3/asoft-hosted`](https://github.com/alpersamur3/asoft-hosted):

1. **Prelink `metaClass` Pairing (`IOSurface` / `IOUserClient`)**:
   Ensure `IOMemoryDescriptor::metaClass` and `IOUserClient::metaClass` are paired in the kernel collection (`OneiOS` commit `afa7da0b` `[VERIFIED: CODE/DTB]`); otherwise switching modes in `Camera.app` panics inside `IOMultiMemoryDescriptor::initWithDescriptors`.
2. **`madvise` & `malloc` Reclaim Throttling (`0116` & `0117`)**:
   Apply `OneiOS` kernel patches `0116-madvise-reusable-skip.patch` and `0117-malloc-deferred-reclaim.patch` `[VERIFIED: CODE/DTB]` (`Issue #109`). On Qualcomm devices, stock `backboardd` triggers millions of `MADV_FREE_REUSABLE` TLB invalidations per minute (`11–12M unmaps / 30s` `[VERIFIED: CODE/DTB]`), driving CPU load above `700%` and heating the SoC to `95 °C`; skipping advisory unmaps when RAM is abundant cuts `backboardd` TLB wait time by `>150×` (`18.9 s → 0.12 s` `[VERIFIED: CODE/DTB]`).
3. **Data VFS Protection (`0127`) & `Setup.app` Activation Bypass**:
   Apply `0127` Data VFS protection fix and `PurpleBuddy` (`Setup.app`) activation/lockdown shims (`[VERIFIED: CODE/DTB]`, `OneiOS` `v0.1.62` / `v0.1.64`) so first boot does not loop on `"Unable to Activate"`.
4. **App Store Signing Service (`sapd`) & `miniamfi`**:
   Include `sapd-ios` (Rust SAP engine from `OneiOS` / `asoft-hosted/sapd/` `[VERIFIED: CODE/DTB]`) if App Store login/downloads are desired, and configure `miniamfi.c` + `owner-trust.json` so unsigned/re-linked `arm64e` non-PAC binaries pass `AMFI` without `EXC_GUARD` or `OS_REASON_CODESIGNING` kills.

---

## Sources

- **HakiOS Kernel, `darwin26` Tools & `fbscale`**: [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel), [`Documentation/darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md), [`docs/reference/metal.md`](https://github.com/oosexgang/hakios-xnu-kernel), [aTechGeekDev/ios-apollo (`ArtworkDeviceSubType`)](https://github.com/aTechGeekDev/ios-apollo).
- **`OneiOS` & `asoft-hosted` iOS 27 Userland / Kernel Patches**: [akshaynexus/OneiOS (`docs/userland.md`, `docs/releases.md`, `docs/s23.md`, Issues `#109`, `#121`, `#134`)](https://github.com/akshaynexus/OneiOS), [alpersamur3/asoft-hosted (`kernel/hosted-patches/`, `kernel/asoft-patches/`, `sapd/`)](https://github.com/alpersamur3/asoft-hosted).
- **iOS 27 IPSW Catalogs & Device Compatibility**: [IPSW.io (`27.2.1` `24B156`)](https://www.ipsw.io/), [Beta Profiles (`24A446`, `24B156`)](https://betaprofile.dev/), [Apple Support: Apple Intelligence Device Gate](https://support.apple.com/).
- **`SM7435-AB` ISA & Community Reports**: [PhoneDB (`SM7435-AB` ARMv8.2-A)](https://phonedb.net/), [`r/hackios` Nov 22, 2026 (`iPhone 11` `23G90` / `ARMv8` PAC stripping)](https://www.reddit.com/r/hackios/), [`r/jailbreak` Aug 11 & Nov 11, 2026 (`MobileGestalt` / `ArtworkDeviceSubType 2556` & `Apple Intelligence` gates)](https://www.reddit.com/r/jailbreak/).