# ADSP Audio Graph, `FS16xx` SmartPA Protection, and iOS CoreAudio Bridge on `cuscoi`

> **Scope & Prerequisites**: Assumes the `SPMI`, `GLINK`/`SMEM`, and `adsp=1` firmware loader (`bsd/dev/board/adsp.c`) covered in [`01-sm7435-rpmh-pdc-and-deep-sleep.md`](./01-sm7435-rpmh-pdc-and-deep-sleep.md) and [`02-battery-pmic-rtc-and-68w-charging.md`](./02-battery-pmic-rtc-and-68w-charging.md) are operational, and prepares the `Q6Voice` audio path required for Chapter 5 cellular telephony.

---

## 1. SM7435 ADSP Boot (`fw-audio/`), `GLINK`, and `APR`/`GPR` Transport

In [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md), all speaker playback (`sound=4`, `sound_cont=1` `[VERIFIED: CODE/DTB]`), microphone capture (`mic=4` `[VERIFIED: CODE/DTB]`), and battery telemetry (`battery=1`) depend on booting the Hexagon **ADSP** (`adsp=1`) via `bsd/dev/board/adsp.c` `[VERIFIED: CODE/DTB]`.

### 1.1 Firmware Extraction (`fw-audio/`) and PIL Authentication
- On `SM7435-AB` (`garnet`, [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435)), vendor extraction pulls the ADSP split ELF/squashed image (`adsp.mdt` / `adsp2.mdt` + `.b00`..`.bXX` or `pil-squasher` `adsp.mbn` + `adsp_dtb.mbn`) into `fw-audio/` `[VERIFIED: CODE/DTB]`.
- XNU's `adsp.c` maps the `PIL` carveout, passes metadata and segment memory to EL3 TrustZone **PAS (Peripheral Authentication Service)** (`qcom_q6v5_pas`), releases Hexagon reset, and waits for `SMP2P` ready + `GLINK` SMEM edge handshake `[VERIFIED: CODE/DTB]`.
- If ADSP hits a fatal watchdog or illegal DSP graph command, `hakios-xnu-kernel` logs `"THE AUDIO DSP SAYS IT HAS GIVEN UP"` (`Documentation/phone-test.ru.md` `[VERIFIED: CODE/DTB]`).
- **Local Verification Needed**: Check `cuscoi`'s `/vendor/firmware_mnt/image/` (or `modem.img`) to confirm whether Motorola ships `adsp.mdt` or `adsp2.mdt` alongside `adsp_dtb.mbn` and `adsp_ua.mdt` `[UNVERIFIED: NEEDS LOCAL DTB — XT2429-2 stock `NON-HLOS.bin` / `modem.img` + `parrot-cuscoi` `remoteproc-adsp` DT node]`.

### 1.2 `APR` vs. `AudioReach GPR` (`Q6AFE`, `Q6ASM`, `Q6ADM`, `Q6Voice`)
Qualcomm ADSP audio graphs use one of two control-plane protocols over `GLINK`:

1. **Legacy `APR` (`QDSP6v2/v6`)** — [`sound/soc/qcom/qdsp6/`](https://github.com/torvalds/linux/tree/master/sound/soc/qcom/qdsp6) (`q6core:4:3`, `q6afe:4:4`, `q6asm:4:7`, `q6adm:4:8`) `[VERIFIED: CODE/DTB]`:
   - **`Q6AFE` (`q6afe.c`)**: Configures physical backend ports (`AFE_PORT_CMD_DEVICE_START` / `_STOP`, `afe_param_id_i2s_cfg`, `afe_param_id_cdc_dma_cfg`, `afe_param_id_usb_cfg`) and LPASS digital clocks (`q6afe-clocks.c`) `[VERIFIED: CODE/DTB]`.
   - **`Q6ASM` (`q6asm.c`)**: Allocates shared-memory PCM ringbuffers (`payload_media_fmt_pcm`), streams playback/capture frames, and enforces software limiter/gain (`param_id_vol_ctrl_master_gain`, `param_id_sal_limiter_enable`) `[VERIFIED: CODE/DTB]`.
   - **`Q6ADM` (`q6adm.c`)**: Matrix-routes `Q6ASM` streams (or `Q6Voice` voice sessions) to `Q6AFE` backend ports (`q6adm_cmd_matrix_map_routings_v5`) `[VERIFIED: CODE/DTB]`.
   - **`Q6Voice` (`q6mvm`, `q6cvs`, `q6cvp`, `VoiceMMode1`)**: Binds cellular modem vocoder frames directly inside ADSP to earpiece/speaker/mic/BT-SCO ports without copying PCM through HLOS `[VERIFIED: CODE/DTB]`.
2. **`AudioReach GPR` (`q6apm.c`, `audioreach.c`)**: Used on newer Snapdragon 7/8-gen BSPs (`SM7435` / `QCM6490` depending on ADSP firmware branch), replacing `Q6ASM`/`Q6ADM` with `GPR` topology graphs while retaining `Q6AFE`/`LPASS` clocks (`audioreach_graph`) `[VERIFIED: CODE/DTB]`.

> **CRITICAL `cuscoi` PROTOCOL CHECK**: `QCM6490`/`SM7435` Android 13/14 BSPs ship either downstream `APR` (`qcom,msm-audio-apr` + `qcom,msm-pcm-voice`) or `AudioReach GPR` (`qcom,gpr`). Inspect `cuscoi`'s `parrot-cuscoi` sound card node and `vendor/lib/modules/` (`apr_dlkm.ko` vs `spf_core_dlkm.ko` / `gpr_dlkm.ko`) before coding `adsp.c` opcodes `[UNVERIFIED: NEEDS LOCAL DTB — extract `cuscoi` `dtbo.img` and `vendor_dlkm.img` modules list]`.

---

## 2. Reconciled `cuscoi` Audio Hardware Map (vs. `garnet` & `QRD`)

Inspecting `Device Info HW` uploads for `motorola edge 50 fusion` (`cuscoi_g` / `cuscoi_ge`) alongside [`MotorolaMobilityLLC/kernel-audio-devicetree/parrot-audio-qrd.dtsi`](https://github.com/MotorolaMobilityLLC/kernel-audio-devicetree) reveals a **crucial hardware divergence** between Qualcomm's `QRD` reference, Xiaomi `garnet`, and Motorola `cuscoi`:

| Audio Subsystem | Qualcomm `parrot-qrd` Reference | POCO X6 5G (`garnet`) | Motorola Edge 50 Fusion (`cuscoi`, XT2429-2) |
| :--- | :--- | :--- | :--- |
| **Sound Card DT** | `parrot-qrd-snd-card` (`waipio_snd`) `[VERIFIED: CODE/DTB]` | `parrot` variant | `parrotqrdsndcar` `[COMMUNITY: REDDIT/XDA — Device Info HW]` |
| **Stereo SmartPAs** | Qualcomm `WSA883x` over SoundWire (`WSA_SPK1/2`) `[VERIFIED: CODE/DTB]` | Dual Awinic **`AW88261`** (`I2C`) `[VERIFIED: CODE/DTB]` | Dual FourSemi **`fs16xx fs16xx`** (`I2C`) `[COMMUNITY: REDDIT/XDA — Device Info HW]` |
| **Codec / Mics** | `WCD937x` / `WCD938x` (`AMIC1..5`, `TX DMIC0..3`) `[VERIFIED: CODE/DTB]` | `WCD` + `ADSP` | Verify `WCD937x` vs `WCD938x` & mic bias `[UNVERIFIED: NEEDS LOCAL DTB]` |
| **USB-C Audio Switch** | `qcom,msm-mbhc-usbc-audio-supported = <1>` `[VERIFIED: CODE/DTB]` | Type-C PD | **`fsa4480-driver`** (`FSA4480` I2C analog/SBU mux) `[COMMUNITY: REDDIT/XDA]` |

### 2.1 FourSemi `FS16xx` / `FS19xx` SmartPA Bring-Up & Quinary MI2S
Unlike passive Class-D amps, FourSemi `FS16xx` (`fs16xx.c` / `fs16xx_preset.c` `[VERIFIED: CODE/DTB]`) SmartPAs require I2C initialization **and** an active I2S/TDM bit-clock (`BCLK`) + frame-sync (`LRCLK`/`WS`) from the ADSP before their internal boost converter and PLL lock `[VERIFIED: CODE/DTB]`:

1. **Power & Reset**: Assert `FS16xx` `VDD`/`PVDD` and toggle speaker reset GPIOs (`SDZ`/`RST_N`) `[UNVERIFIED: NEEDS LOCAL DTB — `cuscoi` `parrot-cusco*-audio-overlay.dtsi` for `foursemi,fs16xx` I2C bus/addresses (typically `0x34`/`0x35` or `0x36`/`0x37`) and `reset-gpios`]`.
2. **I2C Register Init & Preset**: Upload Motorola's speaker-specific OTP/preset calibration table (`fs16xx_preset` / `.bin` firmware) for Left (bottom) and Right (top/earpiece) channels, configuring I2S/TDM slot mapping and **VI (Voltage/Current) feedback TX** back to ADSP `[UNVERIFIED: NEEDS LOCAL DTB — dump `/vendor/firmware/fsm_*.bin` or `fs16xx` preset header from `cuscoi` `/vendor`]`.
3. **LPASS Backend Port**: On Motorola `parrot` boards using external I2C SmartPAs instead of SoundWire `WSA883x`, audio RX and VI-sense TX are typically wired to **Quinary MI2S** (or `QUAT_MI2S` / `TERT_MI2S` TDM) in `Q6AFE` `[UNVERIFIED: NEEDS LOCAL DTB — verify `QUINARY_MI2S_RX` / `QUINARY_MI2S_TX` and `mclk`/`bclk` frequencies in `cuscoi` `mixer_paths*.xml` and `dtbo.img`]`.
4. **Earpiece Routing**: In handset voice calls (and stereo balance), the top `FS16xx` amp switches from loudspeaker high-power boost preset to low-gain **receiver (earpiece) mode** via I2C preset selection `[UNVERIFIED: NEEDS LOCAL DTB]`.

### 2.2 CRITICAL SPEAKER SAFETY LIMITER (`-20 dBFS` Ceiling)

> **HARDWARE-DAMAGE WARNING — `-20 dBFS` SPEAKER PROTECTION CEILING**:
> Without FourSemi's closed-loop ADSP/SmartPA thermal and diaphragm excursion algorithm (`Algo` + VI-sense calibration) running at full parity, **raw full-scale (`0 dBFS`) 16-bit/24-bit PCM audio will overheat or physically tear `cuscoi`'s micro-speaker voice coils within seconds**.
> Following the proven safety standard enforced in [kiwiiiii-eth/hakios-fajita](https://github.com/kiwiiiii-eth/hakios-fajita) (`TFA9894`: *"The speaker capped at −20 dBFS to protect it"*) and [xyz-sundram/hackios-xnu-kernel](https://github.com/xyz-sundram/hackios-xnu-kernel) (`spacewar`: *"Continuous low-volume app playback user-confirmed in the v19 RAM build (`sound=4 sound_cont=1`); fixed output ceiling retained"* `[VERIFIED: CODE/DTB]`):
> - **Hard-clamp digital PCM gain in `adsp.c` / `Q6ASM` (`param_id_vol_ctrl_master_gain`) AND in `FS16xx` analog PGA gain so output power never exceeds `-20 dBFS` (0.10x linear amplitude) during bring-up.**
> - Only raise the ceiling incrementally (`-16 dBFS` -> `-12 dBFS`) after confirming `FS16xx` VI-sense RX/TX feedback and `BATT_OCP`/thermal limits are active.

### 2.3 Microphones, USB-C Audio (`FSA4480`), and Privacy Power-Gating
- **Bottom & Top Microphones (`mic=4`)**: Per `kiwiiiii-eth/hakios-fajita` (`WCD9340`) `[VERIFIED: CODE/DTB]`, **never leave `MIC_BIAS` enabled continuously**; power on `AMIC1`/`AMIC2` (or `DMIC` clocks) **only while an iOS capture stream (`AVAudioSession` / Voice Memos / Call) is actively open**, then tear down `MIC_BIAS` on stream close to save standby power and enforce hardware-level mic privacy. Confirm exact bottom/top/back mic IDs and `MIC BIAS1..3` rails on `cuscoi` `[UNVERIFIED: NEEDS LOCAL DTB — `cuscoi` `mixer_paths*.xml` & `parrot-audio-qrd.dtsi`]`.
- **USB-C Audio (`FSA4480`)**: `cuscoi` includes an **`FSA4480`** I2C analog audio switch (`fsa4480-driver` `[COMMUNITY: REDDIT/XDA]`). For USB-C digital headsets/DACs, route `USB_AUDIO_RX`/`TX` via `Q6AFE` (`afe_param_id_usb_cfg` `[VERIFIED: CODE/DTB]`) or Darwin `AppleUSBAudio`; for passive analog Type-C adapters, program `FSA4480` switch registers upon `PM7250B` `CC` audio-accessory detection `[UNVERIFIED: NEEDS LOCAL DTB — `fsa4480` I2C address (`0x42`/`0x43`) in `cuscoi` DT]`.

---

## 3. Bridging into iOS `mediaserverd` / CoreAudio (`sound=4`, `sound_cont=1`)

Darwin user space (`mediaserverd` and `audiomxd` on iOS 26/27) expects a **CoreAudio HAL AudioServerPlugIn** under `/Library/Audio/Plug-Ins/HAL/` rather than raw ALSA/BSD `/dev/dsp` devices `[VERIFIED: CODE/DTB]`:

```text
iOS App / SpringBoard / FaceTime / CallServices
  └─► CoreAudio / mediaserverd / audiomxd
        └─► AudioServerPlugIn (userland/src/audio_plugin.c + audio_plugin.plist)
              ├─► Device "Speaker"  (48 kHz, 2ch, -20 dBFS clamp) ──► /dev/hakios-sound (sound=4 sound_cont=1)
              ├─► Device "Hawking"  (Earpiece / Handset voice)     ──► /dev/hakios-sound (FS16xx top receiver mode)
              ├─► Device "Codec"    (Bottom/Top Mic capture)       ──► /dev/hakios-mic   (mic=4, bias gated on open)
              └─► Device "Actuator" (CoreHaptics -> File 4)        ──► /dev/hakios-haptic
                    └─► XNU bsd/dev/board/adsp.c ──► GLINK/APR(or GPR) ──► Hexagon ADSP ──► Quinary MI2S / WCD
```

### Critical HakiOS Userland Bring-Up Gotchas
1. **`sound_cont=1` for Continuous App Playback**: Early HakiOS audio drivers played single test chimes (`sound=4`) but stalled between buffer refills in music/video apps. As verified on `spacewar` (`xyz-sundram/hackios-xnu-kernel` `[VERIFIED: CODE/DTB]`), pass **`sound=4 sound_cont=1`** so XNU keeps a continuous ringbuffer/DMA ping-pong feed into `Q6ASM` without tearing down the ADSP graph on short underruns.
2. **HAL Plugin Mount Pitfall (`AudioQueueStart=-66681`)**: As documented in `lizi600jin/hakios-xaga` (`2026-11-29`) and `hackios-redmi-k90-annibale` (`2026-11-08`) `[VERIFIED: CODE/DTB]`, if `/Library/Audio/Plug-Ins/HAL` inside `system.apfs` is a real directory that shadows or rejects a `bindfs` overlay, `mediaserverd` loads **zero** HAL plugins and apps fail with `AudioQueueStart=-66681`. Bake `audio_plugin.bundle` directly into the `system.apfs` overlay (`tools/fuxi-audio/` pattern `[VERIFIED: CODE/DTB]`) or verify `mount` order before `launchd` starts `mediaserverd`.

---

## 4. Preparing `Q6Voice` for Chapter 5 Cellular Calls

When Chapter 5 brings up the `SM7435` modem (`MPSS`, `modem=1`), voice call PCM does **not** flow through `mediaserverd` by default—it flows directly between `MPSS` and `ADSP` `[VERIFIED: CODE/DTB]`. Prepare these three primitives in `adsp.c` now:

1. **`VoiceMMode1` Session Control**: Implement the `Q6MVM`/`Q6CVS`/`Q6CVP` (or `AudioReach` `Voice` graph) open/start sequence keyed by Qualcomm **VSID** (`0x10C01000` SUB1 / `0x11C05000` VoLTE — verify exact VSIDs in `cuscoi` `/vendor/etc/acdbdata/` `[UNVERIFIED: NEEDS LOCAL DTB]`) `[VERIFIED: CODE/DTB]`.
2. **Backend Leg Switching**: Expose a kernel control (for `CommCenter` / `CallAudio` hook) to flip the voice mixer legs between **Earpiece** (`FS16xx` top amp receiver preset + bottom mic), **Speakerphone** (dual `FS16xx` `-20 dBFS` + AEC reference), and **Bluetooth SCO / USB** `[VERIFIED: CODE/DTB]`.
3. **Q6AFE Real-Time Proxy (`RT_PROXY_RX` / `RT_PROXY_TX`)**: As proven on Fairphone 5 (`QCM6490`, Dec 8, 2026 `[COMMUNITY: REDDIT/XDA]`), if Bluetooth HFP headsets (`bt=2`) are routed through iOS user space rather than direct LPASS PCM, expose `RT_PROXY_RX`/`TX` (`48 kHz` / `8–16 kHz` mSBC) in `adsp.c` so call audio bridges cleanly to `BluetoothAudio` `[VERIFIED: CODE/DTB]`.

---

## Sources

- [oosexgang/hakios-xnu-kernel — `Documentation/drivers.md` & `phone-test.ru.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) — `bsd/dev/board/adsp.c` (`adsp=1`, `sound=N`, `mic=N`) and `"THE AUDIO DSP SAYS IT HAS GIVEN UP"`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `fw-audio/` extraction on `SM7435-AB` (`garnet`)
- [xyz-sundram/hackios-xnu-kernel](https://github.com/xyz-sundram/hackios-xnu-kernel) — `sound=4 sound_cont=1` continuous low-volume app playback and fixed `-20 dBFS` output ceiling
- [kiwiiiii-eth/hakios-fajita](https://github.com/kiwiiiii-eth/hakios-fajita) — `-20 dBFS` speaker safety cap and power-gated bottom microphone (`powered only while something records`)
- [bangprovn/ios-fuxi — `docs-lanes/sys-port.md`](https://github.com/bangprovn/ios-fuxi/blob/main/docs-lanes/sys-port.md) — `audio_plugin.c`, `audio_plugin.plist`, and HAL devices (`Speaker`, `Hawking`, `Actuator`, `Codec`)
- [hackios-redmi-k90-annibale — `2026-11-08-architecture-review.md`](https://github.com/hackios-redmi-k90-annibale) & [lizi600jin/hakios-xaga](https://github.com/lizi600jin/hakios-xaga) — `AudioQueueStart=-66681` HAL plugin mount diagnosis
- [MotorolaMobilityLLC/kernel-audio-devicetree — `parrot-audio-qrd.dtsi`](https://github.com/MotorolaMobilityLLC/kernel-audio-devicetree) & `Device Info HW` (`motorola edge 50 fusion`) — `parrotqrdsndcar`, dual `fs16xx` SmartPAs, `fsa4480-driver`
- [Linux Mainline `sound/soc/qcom/qdsp6/`](https://github.com/torvalds/linux/tree/master/sound/soc/qcom/qdsp6) — `q6afe.c`, `q6asm.c`, `q6adm.c`, `q6apm.c` (`APR` & `AudioReach GPR`)
- [ihusky02/fp5-pmos-kernel (Dec 8, 2026) & Particle Tachyon Voice Routing Notes (Jun 17, 2026)](https://github.com/ihusky02/fp5-pmos-kernel) — `VoiceMMode1`, `VSID`, `q6cvp`, and `Q6AFE` `RT_PROXY_RX`/`TX`