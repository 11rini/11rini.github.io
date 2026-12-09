# SM7435 TSENS Thermal Zones, EPSS DVFS (`small_cores=0x0f`), and iOS 27 Background Power Tuning

> **Scope & Prerequisites**: Complements [`01-sm7435-rpmh-pdc-and-deep-sleep.md`](./01-sm7435-rpmh-pdc-and-deep-sleep.md) (`syssleep=1`, `RPMh`) and [`02-battery-pmic-rtc-and-68w-charging.md`](./02-battery-pmic-rtc-and-68w-charging.md) (`battery=1`, charging limits). Prevents thermal throttling failures, shallow-idle heat soak, and 3–5%/hr standby battery drain under Darwin 26/27 (`xnu-12377.121.6` `[VERIFIED: CODE/DTB]`).

---

## 1. SM7435 TSENS Thermal Zones & `drivers/board/thermal.c`

In [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel), `drivers/board/thermal.c` (`thermal { }` / `thermal=2` `[VERIFIED: CODE/DTB]`) is the sole kernel thermal governor: *"Reads TSENS; holds CPU groups and the panel back when hot."* `[VERIFIED: CODE/DTB]`

### 1.1 SM7435 (`parrot`) TSENS & BCL Hardware Architecture
- **Upstream `parrot` Thermal Stack**: `LineageOS/android_hardware_qcom_thermal` (`lineage-22.0`, Sep 30, 2024) confirms `SM7435` (`parrot`) uses Qualcomm **TSENS** plus **BCL (Battery Current Limit)** (`thermal-hal: Add support for parrot configuration` `[VERIFIED: CODE/DTB]`). `Moto-SM7435-Devs/android_kernel_motorola_cuscoi` (`modules.list.msm.parrot`) loads `qcom_tsens.ko` and `bcl_pmic5.ko` `[VERIFIED: CODE/DTB]`.
- **Two-Stage Thermal Protection in XNU**:
  1. **TSENS Die Sensors (CPU Gold/Silver, Adreno 710 GPU, Modem, NSP)**: Polled by `drivers/board/thermal.c` (`thermal=2` `[VERIFIED: CODE/DTB]`) to clamp EPSS CPU frequency rows and cap MIPI DSI panel refresh/brightness before reaching `105 °C–115 °C` hardware shutdown.
  2. **PMIC Skin/Battery Thermistors (`PM7250B` ADC-TM + `bcl_pmic5`)**: Must feed both `drivers/board/thermal.c` and the charging envelope in `02-battery-pmic-rtc-and-68w-charging.md` so simultaneous Adreno 710 gaming + USB-C PD charging cannot exceed safe skin (`<= 43–45 °C`) or battery (`<= 45 °C`) limits.
- **iOS Userland Thermal Pressure Bridge**: Per [bangprovn/ios-fuxi](https://github.com/bangprovn/ios-fuxi), adapting the MIT `thermald` bridge (`hackios-xnu-userland` `fcc3214 + a79ff07` `[VERIFIED: CODE/DTB]`) notifies iOS `thermalmonitord` / `SpringBoard` of `OSThermalNotificationLevel` (Nominal -> Moderate -> Heavy -> Trapping), allowing Metal/WebKit/background daemons to back off gracefully rather than hitting hard kernel traps.

> **CRITICAL THERMAL WARNING — NEVER RUN `cpufreq=1` WITHOUT `thermal=2`**:
> As documented in `hakios-xnu-kernel/Documentation/darwin26-boot.md` and `porting.md`, boot-arg **`cpufreq=1` forces every CPU group onto its top EPSS row (`2.40 GHz` Kryo Gold / `1.95 GHz` Kryo Silver `[VERIFIED: CODE/DTB]`) without thermal capping** (`cpufreq=1 raises every group to its top row and leaves it there` `[VERIFIED: CODE/DTB]`). Always pair `cpufreq=1` with `thermal=2` (and dynamic DVFS scaling), and verify exact `SM7435` `qcom,tsens` MMIO bases, calibration `nvmem` cells, and `thermal-zones` sensor IDs from `cuscoi` `[UNVERIFIED: NEEDS LOCAL DTB — extract `qcom,tsens@*` and `thermal-zones` from `cuscoi` `parrot.dtb` / `dtbo.img`]`.

---

## 2. Hunting Down Rogue iOS 27 Background Daemons Blocking Sleep

Even with a working `syssleep=1` + `RPMh` + `PDC` stack, **unmodified iOS 26/27 userland ships dozens of daemons that assume Apple Silicon hardware (`AppleSEPManager`, `aop`, `fairplayd`, `baseband`, `Watch`)**. When those subsystems are absent or stubbed, `launchd` enters crash-respawn storms or tight IPC/socket retry loops that hold `IOPMrootDomain` power assertions and turn "sleep" into a 100%-duty-cycle pocket heater (as seen on `r/hackios` S9+, Nov 7, 2026: *"let it go to sleep for like 20-25 minutes it became burning hot"* `[COMMUNITY: REDDIT/XDA]`).

### 2.1 Vetted iOS 26/27 Daemon Triage Table

Derived directly from `hakios-xnu-userland`'s `tools/mkjobs.py` deny list (`ios-fuxi/docs-lanes/sys-port.md` `[VERIFIED: CODE/DTB]`), `hackios-redmi-k90-annibale` (`2026-11-05` & `platform.md` `[VERIFIED: CODE/DTB]`), and `OneiOS v0.1.66` real-hardware iOS 27 telemetry (`r/hackios`, Dec 8, 2026 `[COMMUNITY: REDDIT/XDA]`):

| Daemon / Job Label | Failure Mode on Android Hardware | Recommended Action in `mkjobs.py` / `launchd` |
| :--- | :--- | :--- |
| **`com.apple.biometrickitd`** | Polls/crashes waiting for `AppleSEPManager` hardware key enclave (`cuscoi` FP lives in Qualcomm TZ/QSEE, not Apple SEP `[VERIFIED: CODE/DTB]`). | **DISABLE** (until an explicit TZ bridge exists). |
| **`com.apple.biomed`** | Observed burning **`~6%` steady CPU** on real iOS 27 hardware (`OneiOS v0.1.66`, Dec 8, 2026 `[COMMUNITY: REDDIT/XDA]`). | **DISABLE** (`oneios-disable-jobs-add`). |
| **`com.apple.apsd`** (Push) & **`com.apple.cloudd`** | Spins on Apple Push / CloudKit TLS/activation tokens (`weatherd` logs invalid `apsd` connections `[VERIFIED: CODE/DTB]`; `cloudd` hits sandbox entitlements). | **DISABLE** (unless activation/APNs shim is actively tested). |
| **`com.apple.locationd`** & **`com.apple.routined`** | `locationd` / `weatherd` retry `com.apple.locationd.synchronous` when GNSS (`/dev/hakios-gnss`) is unimplemented `[VERIFIED: CODE/DTB]`. | **DISABLE** until Chapter 5/6 GNSS (`gnssd`) is online. |
| **`com.apple.duetexpertd`** & **`com.apple.photoanalysisd`** | `mkjobs.py` denies both (`start, crash and are requested again` `[VERIFIED: CODE/DTB]`); heavy ML/CPU background indexing. | **DISABLE** (note: `OneiOS` kept `duetexpertd` when stable, test A/B `[VERIFIED: CODE/DTB]`). |
| **`com.apple.nanotimekitcompaniond`** | Watch faces companion; observed **exec'd 55 times per boot** triggered by `notifyd` with no Watch paired `[VERIFIED: CODE/DTB]`. | **DISABLE**. |
| **`com.apple.homed`**, **`com.apple.dmd`**, **`syncdefaultsd`**, **`avconferenced`** | Core `mkjobs.py` crash-respawn deny list `[VERIFIED: CODE/DTB]`. | **DISABLE**. |
| **`analyticsd`**, **`spotlightknowledged.updater`**, **`tipsd`**, **`mediaanalysisd`**, **`intelligenceflowd`**, **`intelligenceplatformd`**, **`PerfPowerServices`** | Observed hitting `top`, crashing, or tripping `ioslog` watchdogs on iOS 26/27 (`r/hackios`, Dec 8, 2026 `[COMMUNITY: REDDIT/XDA]`). | **DISABLE** (`-20%`+ idle heat reduction observed `[COMMUNITY: REDDIT/XDA]`). |
| **Audio HAL polling missing BT daemon** | Caused **`>300%` idle CPU** (dropped to `<25%` of `800%` when removed, `r/hackios` Oct 31, 2026 `[COMMUNITY: REDDIT/XDA]`). | Ensure `audio_plugin.c` never busy-polls `bluetoothd` when `bt=0`. |
| **`com.apple.timed`** & **`CommCenter`** | **TRAP**: Denying `timed` breaks NTP sync; removing `CommCenter` without `CommCenter-noncellular` broke auto-lock/idle timer (`annibale` `platform.md` Nov 23, 2026 `[VERIFIED: CODE/DTB]`). | **KEEP `timed`** and keep `CommCenter-noncellular` stub until Chapter 5 modem bring-up `[VERIFIED: CODE/DTB]`. |

### 2.2 Hunting Sleep Blockers Live
1. **Check XNU Power Assertions (`pmset -g assertions` / `powerd` log)**: Any daemon holding `PreventUserIdleSystemSleep` or `NoIdleSleepAssertion` prevents `IOPMrootDomain::evaluatePolicy()` from reaching `CPU_SUSPEND`.
2. **Sample Kernel-State Spinners**: Watch for `SpringBoard` or widget extensions burning kernel CPU (e.g., `SpringBoard` accumulated `42.71 s` kernel CPU time in `annibale`'s `2026-11-11` trace `[VERIFIED: CODE/DTB]`; a single broken iOS 16 widget burned `2 full cores` on `r/hackios` Nov 7, 2026 `[COMMUNITY: REDDIT/XDA]`). Enable `launchd-on-demand.py` (`tools/` in `ios-fuxi` `[VERIFIED: CODE/DTB]`) so non-critical jobs never auto-launch at boot.

---

## 3. Cluster Scheduling (`small_cores=0x0f`) & EPSS DVFS (`cpufreq`)

### 3.1 Parking Background Daemons on the 4x Cortex-A55 Efficiency Cores
On `SM7435-AB`, cores `0–3` are **4x Kryo Silver Cortex-A55 (`1.95 GHz`)** and cores `4–7` are **4x Kryo Gold Cortex-A78 (`2.40 GHz`)** (`garnet` `[VERIFIED: CODE/DTB]`).

In `hakios-xnu-kernel` (`xnuloader/loader.c` and `common/devices/<codename>.platform.c`), the platform descriptor encodes Qualcomm's heterogeneous topology `[VERIFIED: CODE/DTB]`:

```c
.cores       = 8,
.core_shift  = 8,      /* Qualcomm MPIDR Aff1 core IDs: 0x000..0x700 */
.small_cores = 0x0f,   /* Bitmask: cores 0-3 = Cortex-A55, 4-7 = Cortex-A78 */
```

- **How XNU Uses `small_cores=0x0f`**: `osfmk/arm64/machine_routines.c::ml_choose_slow_core_partners()` reads `small_cores=0x0f` so the Mach scheduler treats bits `0–3` as efficiency partners rather than SMT siblings `[VERIFIED: CODE/DTB]`.
- **Foreground vs. Background Thread Placement**:
  - Pin latency-critical UI threads (`SpringBoard`, `backboardd`, `Metal` render thread, `fb_threads`) to the Cortex-A78 cluster (`4–7`) during touch bursts (`cpu-ui-hold-ms=100` pattern `[COMMUNITY: REDDIT/XDA]`), and let them migrate down when idle.
  - Constrain `THROTTLE` / `BACKGROUND` / `UTILITY` QoS classes (all background iOS daemons, `mds`, `cloudd`, `duetexpertd`, `logd`) exclusively to the `small_cores=0x0f` A55 mask so background wakeups never power up the `2.40 GHz` Cortex-A78 cluster or boost shared L3/DDR clocks.

### 3.2 EPSS DVFS Governor Tuning (Eliminating 4%/hr Shallow-Idle Drain)
`SM7435-AB` exposes Qualcomm **EPSS (Energy-aware Performance State Scaling)** MMIO tables (`cpufreq-epss` `[VERIFIED: CODE/DTB]`; verify exact `qcom,cpufreq-epss` base in `cuscoi` `parrot.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`).

To eliminate the `3–5%/hr` shallow-idle drain seen when `cpufreq=1` locks clocks at max OPP `[VERIFIED: CODE/DTB]`:
1. **Dynamic Load Governor**: Replace static `cpufreq=1` max-row pinning with a utilization-driven EPSS selector (matching `r/hackios` Nov 15, 2026 findings where dropping idle big cores to min OPP halved idle CPU and cut SoC temp by `~5 °C` `[COMMUNITY: REDDIT/XDA]`, and `OneiOS` Dec 8, 2026 where `thermal-cap-uclamp-max=320` + `dwell=60000` dropped 120 Hz temperature from `51 °C -> 43.5 °C` `[COMMUNITY: REDDIT/XDA]`).
2. **Park Idle Clusters at Lowest OPP + `WFI` / Retention**: When screen is off or `util < 10%`, request EPSS row `0` (`300–576 MHz` — verify exact `cuscoi` EPSS LUT rows `[UNVERIFIED: NEEDS LOCAL DTB]`) and drop `ddr-rpmh` (`ACV`/`MC0` BCM votes) to lowest retention floor before entering `PSCI CPU_SUSPEND`.
3. **Timer Coalescing On**: Keep XNU timer coalescing **enabled** during normal/standby operation (only disable during 120 Hz Metal benchmarking `[VERIFIED: CODE/DTB]`) so periodic Mach timers batch into single wake windows instead of waking cores every millisecond.

---

## Sources

- [oosexgang/hakios-xnu-kernel — `Documentation/drivers.md`, `porting.md`, `darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md) — `drivers/board/thermal.c` (`thermal=2`), `cpufreq=1` (`cpufreq-epss`), `ddr-rpmh`, `small_cores=0x0f`, `core_shift=8`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`garnet`) `4x A78 @ 2.40 GHz` + `4x A55 @ 1.95 GHz`, `bootcpu=7`, `cpus=8`
- [LineageOS/android_hardware_qcom_thermal (`lineage-22.0`)](https://github.com/LineageOS/android_hardware_qcom_thermal) & [Moto-SM7435-Devs/android_kernel_motorola_cuscoi](https://github.com/Moto-SM7435-Devs/android_kernel_motorola_cuscoi/blob/android-16/modules.list.msm.parrot) — `parrot` TSENS + BCL thermal HAL and `qcom_tsens.ko` / `bcl_pmic5.ko`
- [bangprovn/ios-fuxi — `docs-lanes/sys-port.md` & `cooling.md`](https://github.com/bangprovn/ios-fuxi/blob/main/docs-lanes/sys-port.md) — `mkjobs.py` deny list, `launchd-on-demand.py`, `thermald` MIT bridge (`hackios-xnu-userland fcc3214 + a79ff07`)
- [hackios-redmi-k90-annibale — `docs/progress/2026-11-05-defaults-and-charging.md`, `2026-11-11-multimedia-validation.md`, `platform.md`](https://github.com/iola1999/hackios-redmi-k90-annibale) — `locationd`/`apsd`/`syncdefaultsd`, `biometrickitd` SEP boundary, `CommCenter-noncellular` auto-lock fix, `SpringBoard` kernel spin
- [`r/hackios` — `OneiOS v0.1.66` Galaxy S26 Real Hardware Telemetry (2026-12-08)](https://www.reddit.com/r/hackios/) — `com.apple.biomed` (~6% CPU), `analyticsd`, `spotlightknowledged.updater`, `tipsd`, `51 °C -> 43.5 °C` thermal trim
- [`r/hackios` — Galaxy S7 (`2026-10-31`, `2026-11-07`), S9+ (`2026-11-07`), Note FE (`2026-11-15`)](https://www.reddit.com/r/hackios/) — audio plugin BT polling (>300% CPU), runaway widget (2 cores), S9+ sleep-overheat report, dynamic DVFS idle cooling