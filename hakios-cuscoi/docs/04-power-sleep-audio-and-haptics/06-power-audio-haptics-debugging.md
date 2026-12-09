# Power, Sleep, Audio & Haptics Debugging Runbook (`cuscoi`)

> **Scope**: Rapid triage matrix for every Chapter 4 failure mode on the Motorola Edge 50 Fusion (`cuscoi`, XT2429-2, `SM7435-AB`), mapping live symptoms to exact kernel files, DT nodes, and hardware registers.

---

## 1. Master Symptom -> Root Cause -> Fix Matrix

| # | Symptom Observed | Root Cause | Exact File / Register / Fix |
| :-: | :--- | :--- | :--- |
| **1** | **Shallow idle burning 3–5%/hr** (screen off, device stays warm; S9+ overheat pattern `[COMMUNITY: REDDIT/XDA]`) | `syssleep=1` not set (`kPMConfigPreventSystemSleep` `[VERIFIED: CODE/DTB]`), **or** an `RPMh` client (`Display` `MM0`, `GMU`, `WLAN` `RF_CLK`, `ADSP`) left an active vote blocking `CXPC` `[VERIFIED: CODE/DTB]`, **or** a rogue daemon (`biomed`, `biometrickitd`, `locationd`, audio BT poller `[COMMUNITY: REDDIT/XDA]`) holds a `powerd` assertion. | 1. Confirm `syssleep=1` in boot-args `[VERIFIED: CODE/DTB]`.<br>2. Dump active `RSC DRV2` (`0x17a20000`) `ACTIVE_TCS` / `SLEEP_TCS` votes before `CPU_SUSPEND` (`rpmh-rsc.c` `[VERIFIED: CODE/DTB]`).<br>3. Check `pmset -g assertions` and apply `mkjobs.py` daemon trims (`05-thermal-and-ios27-background-power-tuning.md`). |
| **2** | **Instant wake loop / won't stay in `CXPC`** | An unmasked level-triggered `PDC` wake IRQ (`IRQ_ENABLE_BANK` `0x10` / `IRQ_i_CFG` `0x110` `[VERIFIED: CODE/DTB]`) is stuck asserted, or `GPIO_NO_WAKE_IRQ` was programmed into PDC `[VERIFIED: CODE/DTB]`. | Read `PDC` `IRQ_ENABLE_BANK` (`0x10`) and `PM6450`/`PM7250B` SPMI pending status; mask non-wake IRQs and verify only `KPD_PWR_N`, `DC_IN_PON1`, `RTC_ALARM`, `MPSS`, and WoWLAN are armed in `PDC` (`01-sm7435-rpmh-pdc-and-deep-sleep.md`). |
| **3** | **Kernel panic on wake: `cpu 1 failed to start @processor.c:774`** | Observed on `UniXNU` `SM7435` (`dizi`/`ruan`, `2026-12-01` `[COMMUNITY: REDDIT/XDA]`). Secondary core (`CPU 0..6`) fails `PSCI CPU_ON` or enters stale `GICR` / timer state after `CXPC`. | Verify `cuscoi` `PSCI CPU_SUSPEND` `power_state` IDs against `parrot.dtb` `/cpus/idle-states` `[UNVERIFIED: NEEDS LOCAL DTB]`; restore `CPACR_EL1`, `CNTV_CTL_EL0`, and `GICR_WAKER` (`ProcessorSleep=0`) before unparking secondaries (`01-sm7435-rpmh-pdc-and-deep-sleep.md`). |
| **4** | **Display wakes up black after `CXPC` resume** | `MM0` BCM / panel LDOs collapsed in `CXPC` (`WAKE_TCS` didn't restore `VRM`), or DSI driver skipped `0x11` Sleep Out / `0x29` Display On re-init on resume (Pocknix dark-panel bug `[COMMUNITY: REDDIT/XDA]`). | Ensure `WAKE_TCS` restores panel `VCI`/`VDDIO` before `MiniIOMobileFramebuffer` resume, pulse `DISP_RESET_N` if rails dropped, and re-run DCS init + `120 ms` delay (`01-sm7435...md` §4.1 & `../03-display-touch-and-metal-gpu/`). |
| **5** | **Touchscreen dead after `CXPC` resume** | `cuscoi` Goodix touch IC (`goodix_ts` `[COMMUNITY: REDDIT/XDA]`, verify `GT9916`/`GT9615` in `dtbo.img` `[UNVERIFIED: NEEDS LOCAL DTB]`) lost PRAM config when `VDDIO`/`AVDD` collapsed, or I2C lines back-powered during suspend. | In suspend: send Goodix sleep + disable IRQ before panel off. In resume: restore `touch_vddio`, toggle `RST_N`, re-upload Goodix PRAM/config firmware, then unmask IRQ (`01-sm7435...md` §4.1). |
| **6** | **Sensors (`icm4x6xx`, ALS, Mag) & Wi-Fi (`wcn3990`) dead after resume** | Pixel Fold `r/hackios` bug (`2026-11-25` `[COMMUNITY: REDDIT/XDA]`): sensor LDOs collapsed in `CXPC` and driver assumed retention; WLAN stayed in target sleep without host wake/re-init. | Re-run sensor I2C/SPI init (`icm4x6xx`, `stk3acx`, `mmc56x3x` `[COMMUNITY: REDDIT/XDA]`) on resume if `VRM` rail dropped, and send `WCN3990` resume / re-arm `IPA` (`01-sm7435...md` §4.1). |
| **7** | **Battery discharges while plugged into USB-C** | `adsp_dtb.mbn` missing/mismatched (ADSP battery auth fails -> `charging_source=0`, `Pocknix #54` `[COMMUNITY: REDDIT/XDA]`), **or** `PMIC_GLINK_OWNER_USBC` (`32779`) / `UCSI` PD handshake unimplemented -> `PM7250B` stuck at `5V @ 100/500 mA` fallback `[COMMUNITY: REDDIT/XDA]`. | 1. Load vendor `adsp_dtb.mbn` alongside `adsp.mbn` in `adsp.c` (`adsp=1` `[VERIFIED: CODE/DTB]`).<br>2. Handle `PMIC_GLINK_OWNER_USBC` (`32779`) PD contract events and verify `BATTMGR_BAT_STATUS` (`0x1` `[VERIFIED: CODE/DTB]`) flips to positive `mA` within `<= 2000 mA` 5V/9V safety cap (`02-battery...md` §3). |
| **8** | **Thermal runaway / kernel panic during GPU + charge** | `cpufreq=1` locked EPSS at `2.40 GHz` without `thermal=2` `[VERIFIED: CODE/DTB]`, or `SMB_EN` enabled without JEITA/TSENS loop. | Enable `thermal=2` (`drivers/board/thermal.c` `[VERIFIED: CODE/DTB]`), disable `SMB_EN` (keep `PM7250B` buck `<= 18 W`), enforce `< 0 °C` / `> 45 °C` charging cutoff (`02-battery...md` §3, `05-thermal...md` §1). |
| **9** | **No sound, stuttering apps, or `AudioQueueStart=-66681`** | Missing `sound_cont=1` `[VERIFIED: CODE/DTB]`, `audio_plugin.bundle` shadowed by real `HAL` dir (`hakios-xaga` `[VERIFIED: CODE/DTB]`), or `FS16xx` SmartPA booted without `Quinary MI2S` `BCLK`/`LRCLK` + preset table `[UNVERIFIED: NEEDS LOCAL DTB]`. | Pass `sound=4 sound_cont=1` `[VERIFIED: CODE/DTB]`; bake `audio_plugin.bundle` into `system.apfs` (verify `bindfs` `[VERIFIED: CODE/DTB]`); start `Q6AFE` clocks **before** `FS16xx` I2C preset init (`03-adsp-audio...md` §2–3). |
| **10** | **Speaker distortion, clipping, or blown voice coil risk** | Digital PCM exceeding `-20 dBFS` without FourSemi VI-sense excursion/thermal protection running `[VERIFIED: CODE/DTB]`. | **Immediately clamp `Q6ASM` digital volume AND `FS16xx` PGA gain to `<= -20 dBFS`** (`03-adsp-audio...md` §2.2). |
| **11** | **ADSP crash: `"THE AUDIO DSP SAYS IT HAS GIVEN UP"`** | Illegal `APR`/`GPR` topology opcode (e.g. sending legacy `APR` to an `AudioReach GPR` `adsp.mbn` or vice versa), or unmapped PIL carveout `[VERIFIED: CODE/DTB]`. | Verify `apr_dlkm.ko` vs `gpr_dlkm.ko` in `cuscoi` `vendor_dlkm` `[UNVERIFIED: NEEDS LOCAL DTB]`; implement ADSP SSR restart handler (`qcom_q6v5_pas` teardown + `Q6AFE`/`FS16xx` re-init). |
| **12** | **Dead or mushy/buzzy haptics** | `haptic=5` (`AW86927`) used instead of `PM7250B` `0x5300` ERM `[VERIFIED: CODE/DTB]`; **or** `inject_sb26.c` `install_haptic_hooks()` forces `supportsHaptics=NO` (`2026-11-08` `[VERIFIED: CODE/DTB]`); **or** ERM driven at low voltage for >35 ms (`r/motorola` `[COMMUNITY: REDDIT/XDA]`). | Verify `qcom,vibrator@5300` in `cuscoi` DTB `[UNVERIFIED: NEEDS LOCAL DTB]`; remove `install_haptic_hooks()` `[VERIFIED: CODE/DTB]`; apply `3.0 V` x `12–20 ms` Kick-and-Cut ERM shaping (`04-haptics...md` §3–4). |

---

## 2. Diagnostic Readout Checklist (Pre-Flight Commands & Probes)

Run these checks on your `cuscoi` test session before declaring Chapter 4 milestone-complete:

1. **RPMh & Sleep Readiness**:
   - Confirm `cmd_db` mapped Read-Only / Write-Through (`MEMREMAP_WT | MEMREMAP_RO` `[VERIFIED: CODE/DTB]`) with zero TZ XPU faults.
   - Verify `cpufreq` (`small_cores=0x0f`) drops all 8 cores to min OPP when idle and `thermal=2` reports live `TSENS` temps (`25–45 °C`).
2. **SPMI & Charging**:
   - Read `PM6450` `RTC_RW` twice consecutively over SPMI `0x0c400000` `[VERIFIED: CODE/DTB]` and verify monotonic seconds advance across a reboot.
   - Plug USB-C 5V/9V PD supply: confirm `BATTMGR_BAT_STATUS` transitions `charging_source != 0`, positive `mA` (`<= 2500 mA` FCC), `T_batt` updates live, and `SMB_EN` remains OFF until Phase 3.
3. **Audio & Haptics**:
   - Play test tone with `-20 dBFS` clamp active (`sound=4 sound_cont=1` `[VERIFIED: CODE/DTB]`) and verify both `FS16xx` speakers + `Hawking` earpiece + `mic=4` privacy gating.
   - Trigger `UIImpactFeedbackGenerator(.light)` and verify a crisp single tap on `PM7250B` `0x5300` with zero `CoreHaptics` `supportsHaptics=NO` suppression `[VERIFIED: CODE/DTB]`.

---

## Sources

- [oosexgang/hakios-xnu-kernel — `Documentation/drivers.md`, `porting.md`, `phone-test.ru.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) — `syssleep=1`, `thermal=2`, `cpufreq=1`, `sound=4`, `mic=4`, `"THE AUDIO DSP SAYS IT HAS GIVEN UP"`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`garnet`) `soc.args`, `PM6450`/`PM7250B`, charging gap
- [hackios-redmi-k90-annibale](https://github.com/iola1999/hackios-redmi-k90-annibale) & [lizi600jin/hakios-xaga](https://github.com/lizi600jin/hakios-xaga) — `install_haptic_hooks()`, `AudioQueueStart=-66681`, `SpringBoard` kernel CPU spin
- [Linux Mainline `drivers/soc/qcom/rpmh-rsc.c`](https://github.com/torvalds/linux/blob/master/drivers/soc/qcom/rpmh-rsc.c), [`qcom-pdc.c`](https://github.com/torvalds/linux/blob/master/drivers/irqchip/qcom-pdc.c), [`qcom_battmgr.c`](https://github.com/torvalds/linux/blob/master/drivers/power/supply/qcom_battmgr.c)
- [UniXNU — Redmi Pad Pro (`SM7435`) `cpu 1 failed to start @processor.c:774` (2026-12-01)](https://github.com/UniXNU) & [`r/hackios` (Oct–Dec 2026)](https://www.reddit.com/r/hackios/) — Pixel Fold post-sleep sensor loss, S9+ sleep overheat, S7 BT-poller CPU burn, `OneiOS v0.1.66` daemon trims