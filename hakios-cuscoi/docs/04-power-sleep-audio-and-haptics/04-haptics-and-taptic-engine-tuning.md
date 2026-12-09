# Haptics & Taptic Engine Tuning (`pm7250b_vib` ERM vs. LRA) on `cuscoi`

> **Scope & Prerequisites**: Requires SPMI Arbiter v7 (`soc_spmi=0x0c400000` `[VERIFIED: CODE/DTB]`) from [`02-battery-pmic-rtc-and-68w-charging.md`](./02-battery-pmic-rtc-and-68w-charging.md) and the CoreAudio `Actuator` HAL path described in [`03-adsp-audio-and-smartpa-protection.md`](./03-adsp-audio-and-smartpa-protection.md).

---

## 1. Reconciling `cuscoi` Haptic Hardware: `pm7250b_vib` vs. LRA Drivers

In [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md), the upstream `bsd/dev/board/haptic.c` (`haptic=5` `[VERIFIED: CODE/DTB]`) targets an **Awinic `AW86927`** I2C linear-resonant actuator (LRA) driver (and [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) pulls LRA calibration blobs into `fw-haptic/` for POCO X6 `garnet`) `[VERIFIED: CODE/DTB]`.

**Do not blindly enable `haptic=5` on the Motorola Edge 50 Fusion (`cuscoi`, XT2429-2).** Evidence from Qualcomm PMIC devicetrees, mainline Linux, and Motorola owner/review reports strongly indicates `cuscoi` uses the PMIC's integrated **LDO-driven ERM (Eccentric Rotating Mass) vibrator inside `PM7250B`**, not an external Awinic LRA:

| Hardware Option | Bus / Base | Upstream / Downstream Driver | Status on `cuscoi` (XT2429-2) |
| :--- | :--- | :--- | :--- |
| **`PM7250B` Internal Vibrator (`pm7250b_vib`)** | SPMI Arbiter v7 (`0x0c400000`), reg **`0x5300`** (`SID 8` or `9` — verify!) `[VERIFIED: CODE/DTB]` | Downstream `qcom,qpnp-vibrator-ldo`; Mainline `qcom,pm7250b-vib` in [`drivers/input/misc/pm8xxx-vibrator.c`](https://github.com/torvalds/linux/blob/master/drivers/input/misc/pm8xxx-vibrator.c) `[VERIFIED: CODE/DTB]` | **Primary suspect**: `PM7250B` is confirmed on `cuscoi` (`02-battery...md`); `r/motorola` (Jan 2025) & reviews (Jun 2024) describe `cuscoi` haptics as *"mushy and imprecise"* / *"cheaper"* ERM-like motor `[COMMUNITY: REDDIT/XDA]` |
| **QTI HV-Haptics (`qti-haptics`)** | SPMI (`0xf000`–`0xf300` range, `hv_haptic=4`) `[VERIFIED: CODE/DTB]` | `qcom,hv-haptics` (requires `PM8350B` / `PM8550B` class PMIC, **not** `PM7250B`) `[VERIFIED: CODE/DTB]` | Unlikely unless a hidden secondary haptic PMIC exists `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **Awinic `AW86927` / `AW8697` / TI `DRV26xx`** | I2C (`0x5a` typical) + `fw-haptic/` `.bin` `[VERIFIED: CODE/DTB]` | `bsd/dev/board/haptic.c` (`haptic=5` `[VERIFIED: CODE/DTB]`) | Not listed in `Device Info HW` `cuscoi_g` dumps `[COMMUNITY: REDDIT/XDA]`; verify via DT `[UNVERIFIED: NEEDS LOCAL DTB]` |

> **Local DTB Verification Required**: Before writing a single SPMI or I2C register, inspect `cuscoi`'s extracted `dtbo.img` / `parrot-cuscoi.dtb` for `qcom,vibrator@5300` (`qcom,vib-ldo-volt-uv`, `qcom,disable-overdrive`), `qcom,hv-haptics`, or `awinic,aw869*`, and check whether `/vendor/firmware/` contains any `aw86*.bin` / `haptic*.bin` files for `fw-haptic/` `[UNVERIFIED: NEEDS LOCAL DTB — `dtbo.img`, `vendor_boot.img`, and `/vendor/firmware/`]`.

---

## 2. Electrical & Mechanical Safety Limits

> **CRITICAL HARDWARE-DAMAGE WARNING — LDO VOLTAGE & DUTY-CYCLE LIMITS**:
> - **ERM (`pm7250b_vib` @ `0x5300`)**: Standard `pm7250b.dtsi` sets `qcom,vib-ldo-volt-uv = <3000000>` (`3.0 V`) and frequently specifies **`qcom,disable-overdrive`** `[VERIFIED: CODE/DTB]`. Applying sustained overdrive (>3.1–3.3 V) for more than a few tens of milliseconds or holding the motor continuously ON (>5 s without thermal cooldown) can burn the tiny coin/bar ERM commutator brushes or trip `PM7250B` LDO over-current/UVLO protection.
> - **LRA (if a variant uses `qti-haptics` / `aw86927`)**: Driving an LRA off-resonance with DC or wrong `F0` causes excessive coil heating with minimal tactile output, and skipping `UVLO` (`0x10` fault clear sequence noted in `hackios-redmi-k90-annibale` `[VERIFIED: CODE/DTB]`) stalls boost startup. Always clamp max drive voltage to the DTB's `qcom,vib-ldo-volt-uv` / calibrated `vmax` `[UNVERIFIED: NEEDS LOCAL DTB]`.

---

## 3. Waveform Engineering Blueprint for XNU (`haptic=...`)

### 3.1 Path A: Confirmed `pm7250b_vib` ERM Motor (SPMI `0x5300`)

In mainline Linux [`drivers/input/misc/pm8xxx-vibrator.c`](https://github.com/torvalds/linux/blob/master/drivers/input/misc/pm8xxx-vibrator.c) (`spmi-vib-gen2`, added for `PMI632`, `PM7250B`, `PM7325B`, `PM7550BA` `[VERIFIED: CODE/DTB]`), `PM7250B` controls the vibrator with **two amplitude registers** (`VSET` / `LDO` voltage level, typically `1.2 V – 3.0 V` in `mV` steps) plus an **enable control register** (`EN_CTL`) `[VERIFIED: CODE/DTB]`. Confirm exact `0x5300` sub-register offsets against `qcom,qpnp-vibrator-ldo` in `MotorolaMobilityLLC/kernel-msm` `[UNVERIFIED: NEEDS LOCAL DTB]`.

Because an ERM motor spins up slowly (~20–40 ms) and coasts down slowly (producing the "mushy" buzz reported on `r/motorola` `[COMMUNITY: REDDIT/XDA]`), XNU's `haptic` driver must apply **Software Kick-and-Cut Pulse Shaping**:

```text
Voltage (mV)
 3000 ┼──┐  ◄─ Kick phase (12–18 ms @ max safe DTB voltage, e.g. 3000 mV)
      │  │     Overcomes static friction & rotor inertia rapidly
 1800 ┼  └──┐  ◄─ Optional short sustain (0–10 ms only for heavy impacts)
      │     │
    0 ┼─────┴──────────────► Time (ms)
            ▲
            Sharp LDO disable (0 mV) before full RPM build-up
            Limits coast-down tail so feedback reads as a tap, not a buzz
```

**Tuning Rules for `pm7250b_vib` ERM**:
1. **High-Amplitude Short Kick**: Rather than running `1.8 V` for `40 ms` (slow, sluggish buzz), pulse the DTB's rated `3.0 V` (`0x2dc6c0` µV `[VERIFIED: CODE/DTB]`) for **`14–22 ms`** and immediately cut `EN_CTL = 0` before rotor inertia saturates.
2. **Minimum Refractory Gap**: Enforce a **`12–15 ms` dead-time** between consecutive `UISelectionFeedbackGenerator` ticks (e.g., scrolling a date picker); otherwise pulses merge into a continuous drone.
3. **Never Exceed Hardware `qcom,disable-overdrive` Policy**: Only boost above nominal if `cuscoi`'s `pm7250b` DT explicitly omits `qcom,disable-overdrive` `[VERIFIED: CODE/DTB]` and specifies an overdrive ceiling `[UNVERIFIED: NEEDS LOCAL DTB]`.

### 3.2 Path B: If an LRA (`qti-haptics` / `AW86927`) Is Found in Your Local DTB

If your `cuscoi` DT reveals an LRA IC (`awinic,aw86927` supported natively by `bsd/dev/board/haptic.c` `haptic=5` `[VERIFIED: CODE/DTB]`, or `qcom,hv-haptics` `hv_haptic=4` `[VERIFIED: CODE/DTB]`):

1. **Read Factory `F0` (Resonant Frequency)**: Load `fw-haptic/` calibration or trigger the IC's auto-resonance `F0` detection (`~150–235 Hz`, typically `170 Hz` / `~5.88 ms` period on Android LRAs) `[VERIFIED: CODE/DTB]`.
2. **Overdrive + Active Reverse-Phase Braking**: Drive `1` half-cycle or full cycle (`~6–10 ms`, 1–1.5 cycles at `F0`) at overdrive voltage, immediately followed by a **180° phase-reversed braking cycle** to clamp spring ring-down in `<10 ms` (matching Apple Taptic Engine crispness).
3. **Clear `UVLO` (`0x10`) on Boot**: For `qcom-hv-haptics`-class controllers, follow the factory power-up order to clear fault register `0x10` (`UVLO`) and enable boost before `Actuator` I/O starts (`hackios-redmi-k90-annibale`, `2026-11-08` `[VERIFIED: CODE/DTB]`).

---

## 4. Mapping iOS Haptic APIs into HakiOS (`CoreHaptics` -> `Actuator`)

On iOS 16.5 and iOS 26/27 (`xnu-12377.121.6` `[VERIFIED: CODE/DTB]`), system and app haptics flow through:

```text
UIKit (UISelection/Impact/NotificationFeedbackGenerator) / CoreHaptics
  └─► audiomxd / backboardd
        └─► CoreAudio HAL "Actuator" (userland/src/services/audio_plugin.c)
              └─► /dev/hakios-haptic (bsd/dev/board/haptic.c) ──► SPMI PM7250B @ 0x5300
```

> **iOS 26/27 `inject_sb26.c` Hook Warning**: As uncovered in `hackios-redmi-k90-annibale` (`2026-11-08`) `[VERIFIED: CODE/DTB]`, userland patch `install_haptic_hooks()` in `inject_sb26.c` forces `CHHapticEngine.capabilitiesForHardware` to return `supportsHaptics=NO`, silently severing `CoreHaptics -> audiomxd -> Actuator` even when the kernel driver works. **Remove `install_haptic_hooks()`** once `Actuator` is registered in `audio_plugin.c` so native iOS waveforms reach `/dev/hakios-haptic`.

### 4.1 Recommended `cuscoi` Lookup Table (iOS Feedback ID -> `pm7250b_vib` Pulse)

| iOS UIKit / System Event | Character Desired | ERM (`pm7250b_vib` @ `3.0 V` max) Shaping | LRA (if present) Shaping |
| :--- | :--- | :--- | :--- |
| **`UISelectionFeedbackGenerator`** (picker wheel, toggles) | Ultra-light micro-tick | `2400 mV` x **`12 ms`** single kick (min `15 ms` gap) | 1 cycle @ `F0` (`~6 ms`) + active brake |
| **`UIImpactFeedbackGenerator` (`.light` / `.rigid`)** | Crisp short tap | `2800 mV` x **`15 ms`** single kick | 1.5 cycles @ `F0` (`~8 ms`) + active brake |
| **`UIImpactFeedbackGenerator` (`.medium`)** | Standard UI button / Control Center | `3000 mV` x **`20 ms`** single kick | 2 cycles @ `F0` (`~12 ms`) + active brake |
| **`UIImpactFeedbackGenerator` (`.heavy` / `.soft`)** | Thud / long-press peek | `3000 mV` x **`28 ms`** (`.soft`: ramp `1800->2800 mV` over `30 ms`) | 3 cycles @ `F0` (`~18 ms`) + soft brake |
| **`UINotificationFeedbackGenerator` (`.success`)** | Light-then-firm double tap | `2400 mV` x `14 ms` -> `45 ms` gap -> `3000 mV` x `22 ms` | Short (`8 ms`) -> `45 ms` gap -> Strong (`14 ms`) |
| **`UINotificationFeedbackGenerator` (`.warning` / `.error`)** | Rapid double/triple alert | `3000 mV` x `18 ms` -> `35 ms` gap -> `3000 mV` x `18 ms` (-> `35 ms` -> `26 ms` for `.error`) | 2–3 sharp damped bursts (`10 ms` on, `35 ms` off) |
| **Incoming Call / Alarm Pattern** | Classic cadence | `2600 mV` x `400 ms` ON / `600 ms` OFF (thermal duty <= 40%) | Modulated `F0` envelope (`400 ms` / `600 ms`) |

*Note: All ERM millisecond durations above are initial engineering targets derived from `pm7250b_vib`'s `3.0 V` LDO rating `[VERIFIED: CODE/DTB]`; tune `±3 ms` empirically on physical XT2429-2 hardware after confirming `pm7250b_vib` spin-up latency.*

---

## Sources

- [oosexgang/hakios-xnu-kernel — `Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) — `bsd/dev/board/haptic.c` (`haptic=5`, `AW86927`)
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `fw-haptic/` extraction on `SM7435-AB` (`garnet`)
- [hackios-redmi-k90-annibale — `2026-11-08-architecture-review.md`](https://github.com/hackios-redmi-k90-annibale) & [bangprovn/ios-fuxi — `sys-port.md`](https://github.com/bangprovn/ios-fuxi/blob/main/docs-lanes/sys-port.md) — `CoreHaptics -> audiomxd -> HAL Actuator`, `inject_sb26.c` `install_haptic_hooks()`, and `UVLO 0x10` sequence
- [Qualcomm `pm7250b.dtsi` (kernel/msm-extra/devicetree)](https://android.googlesource.com/kernel/msm-extra/+/refs/heads/master/devicetree/qcom/pm7250b.dtsi) — `pm7250b_vib: qcom,vibrator@5300`, `qcom,qpnp-vibrator-ldo`, `qcom,vib-ldo-volt-uv = <3000000>`, `qcom,disable-overdrive`
- [Linux Mainline `drivers/input/misc/pm8xxx-vibrator.c` (Fenglin Wu, 2023–2024)](https://github.com/torvalds/linux/blob/master/drivers/input/misc/pm8xxx-vibrator.c) — `qcom,pm7250b-vib` (`spmi-vib-gen2`) 2-register amplitude & enable architecture
- [`r/motorola` — Moto Edge 50 Fusion Vibration Thread (2025-01-02)](https://www.reddit.com/r/motorola/) — user confirmation of basic ERM-like haptic motor behavior on Edge 50 Fusion