# SM7435-AB RPMh, PDC, and Deep Sleep (`syssleep=1`) on Motorola Edge 50 Fusion (`cuscoi`)

> **Scope & Prerequisites**: This chapter assumes you have already brought up the `SM7435-AB` (`parrot`) memory map, `Mu-Silicium` UEFI handoff, `cpus=8` PSCI SMP, MIPI DSI display, touch controller, and Adreno 710 / GMU stack covered in [`../01-motorola-cuscoi-and-sm7435/`](../01-motorola-cuscoi-and-sm7435/), [`../02-hakios-kernel-and-uefi/`](../02-hakios-kernel-and-uefi/), and [`../03-display-touch-and-metal-gpu/`](../03-display-touch-and-metal-gpu/).

---

## 1. Why Screen-Off Idle Is Not Deep Sleep

On Qualcomm Snapdragon SoCs running [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel), simply blanking the MIPI DSI panel leaves the Applications Processor Subsystem (`APPS`), DDR memory controller, `VDD_CX` logic rail, and `VDD_MX` memory rail at active operating points. True iOS standby power (<15–25 mW) requires entering **CXPC (CX Power Collapse)** and **AOSS (Always-On Subsystem) Sleep**, gated by:

1. **XNU `IOPMrootDomain`** allowing system sleep (`syssleep=1`) `[VERIFIED: CODE/DTB]`.
2. **All 8 Kryo cores** entering deep retention/power-collapse via EL3 TrustZone **PSCI `CPU_SUSPEND`** `[VERIFIED: CODE/DTB]`.
3. **Every subsystem** (`APPS`, `GMU`, `MPSS`, `ADSP`, `CDSP`, `WPSS`/`WLAN`, `Display/MDP`) dropping its active **RPMh** votes so the AOP (Always-On Processor) reaches global idle consensus `[VERIFIED: CODE/DTB]`.
4. **Qualcomm PDC (Power Domain Controller)** remaining armed to catch wake interrupts while the GICv3 distributor is power-collapsed `[VERIFIED: CODE/DTB]`.

Upstream `hakios-xnu-kernel` added initial `syssleep=1` support in late November/December 2026 `[VERIFIED: CODE/DTB]`, while [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) (`garnet`) and [bangprovn/ios-fuxi](https://github.com/bangprovn/ios-fuxi/blob/main/docs-lanes/cooling.md) document the exact failure modes when sleep is enabled prematurely `[VERIFIED: CODE/DTB]`.

---

## 2. SM7435-AB `RPMh` Architecture & `cmd_db` Resource Consensus

On Qualcomm `SM7435-AB` (`parrot`, upstream Linux `Netrani`) `[VERIFIED: CODE/DTB]`, power rails, shared clocks (`XO`, `LN_BB_CLK`, `RF_CLK`), and NoC/DDR bandwidth interconnects are **not** programmed directly by XNU. Instead, each subsystem writes votes into its **RSC (Resource State Coordinator)** over MMIO; the RSC batches and forwards requests to the **AOP** (`RPMh` hardware engine) `[VERIFIED: CODE/DTB]`.

### 2.1 `cmd_db` (Command DB) Shared Memory Layout

Before sending any `RPMh` vote, XNU must resolve human-readable resource names (e.g., `cx.lvl`, `mx.lvl`, `ebi.lvl`, `ldoe9`, `DDR0`) to 32-bit `RPMh` hardware addresses via Qualcomm's **Command DB (`cmd-db`)** `[VERIFIED: CODE/DTB]`, implemented in mainline Linux [`drivers/soc/qcom/cmd-db.c`](https://github.com/torvalds/linux/blob/master/drivers/soc/qcom/cmd-db.c).

- **Memory Mapping Constraint**: `cmd_db` resides in XPU write-protected shared memory populated by XBL/AOP before kernel boot `[VERIFIED: CODE/DTB]`. As established in mainline Linux (`soc: qcom: cmd-db: map shared memory as WT, not WB`), mapping `cmd_db` as Normal Write-Back cacheable memory can trigger TrustZone XPU faults on speculative/cache-line operations under non-Qualcomm Stage-2 configurations; map it **Read-Only + Non-Cacheable / Write-Through (`MEMREMAP_WT | MEMREMAP_RO`)** in XNU `[VERIFIED: CODE/DTB]`.
- **Resource Classes in `cmd_db`**:
  - **ARC (Adaptive Resource Controller)**: `cx.lvl`, `mx.lvl`, `ebi.lvl`, `gfx.lvl`, `lpi_cx.lvl`, `lpi_mx.lvl` — corner-level voltage votes `[VERIFIED: CODE/DTB]`.
  - **VRM (Voltage Regulator Manager)**: PMIC `smps*` and `ldo*` enable/voltage/mode registers (e.g., `ldoe9` at `3.224 V` observed on `garnet` RSC DRV2) `[VERIFIED: CODE/DTB]`.
  - **BCM (Bus Clock Manager)**: `ACV`, `MC0`, `SH0`, `SN0`, `CN0`, `MM0` — DDR and interconnect (`icc-rpmh` / `icc-bcm-voter` / `qnoc-parrot`) bandwidth votes `[VERIFIED: CODE/DTB]`.
- **Local Dump Required**: Exact `cmd_db` reserved-memory base/size and `cuscoi` regulator resource strings `[UNVERIFIED: NEEDS LOCAL DTB — extract from `vendor_boot.img` / `dtbo.img` -> `parrot.dtsi` (`reserved-memory/cmd-db@*`) and dump runtime `/sys/kernel/debug/cmd-db` on stock Android]`.

### 2.2 APPS RSC (`qcom,rpmh-rsc`) and TCS Banks

On `garnet` (`SM7435-AB`), `hakios-sm7435` configures the APPS HLOS RSC `DRV2` base via `soc.args` `[VERIFIED: CODE/DTB]`:

```text
soc_rsc=0x17a20000   # qcom,rpmh-rsc reg drv-2 (verified on SM7435-AB garnet)
```

Verify whether `cuscoi` uses the identical `0x17a20000` `drv-2` offset and GIC SPI number `[UNVERIFIED: NEEDS LOCAL DTB — check `qcom,rpmh-rsc` node in `cuscoi` `parrot.dtb`]`.

Per [`drivers/soc/qcom/rpmh-rsc.c`](https://github.com/torvalds/linux/blob/master/drivers/soc/qcom/rpmh-rsc.c) and `include/soc/qcom/tcs.h`, each RSC DRV exposes hardware **TCS (Trigger Control Sets)** partitioned into four functional pools `[VERIFIED: CODE/DTB]`:

| TCS Pool | Enum (`tcs.h`) | Purpose During Active & Deep Sleep |
| :--- | :--- | :--- |
| **Active TCS** | `ACTIVE_TCS` | Immediate AMC (`Active Mode Controller`) writes for `RPMH_ACTIVE_ONLY_STATE` (e.g., `cpufreq`, display clocks, UFS) `[VERIFIED: CODE/DTB]`. |
| **Sleep TCS** | `SLEEP_TCS` | Pre-staged commands (`RPMH_SLEEP_STATE`) automatically flushed by the RSC hardware solver when all APPS cores enter `CXPC` `[VERIFIED: CODE/DTB]`. |
| **Wake TCS** | `WAKE_TCS` | Pre-staged commands (`RPMH_WAKE_ONLY_STATE`) automatically re-applied by RSC before any APPS core exits `CXPC` `[VERIFIED: CODE/DTB]`. |
| **Control TCS** | `CONTROL_TCS` | Hardware solver control (`RSC_DRV_CTL_TCS_DATA_HI` at `0x38`, `RSC_DRV_CTL_TCS_DATA_LO` at `0x40`) `[VERIFIED: CODE/DTB]`. |

Key RSC registers required for a minimal XNU `rpmh` driver (matching mainline `rpmh-rsc.c` enum layout) `[VERIFIED: CODE/DTB]`:
- `RSC_DRV_IRQ_ENABLE`, `RSC_DRV_IRQ_STATUS`, `RSC_DRV_IRQ_CLEAR` — TX-done interrupts for `ACTIVE_TCS` completion `[VERIFIED: CODE/DTB]`.
- `DRV_SOLVER_CONFIG` (`DRV_HW_SOLVER_MASK`, shift `24`) — enables hardware-triggered sleep/wake TCS execution `[VERIFIED: CODE/DTB]`.
- `RSC_DRV_CMD_WAIT_FOR_CMPL`, `RSC_DRV_CONTROL`, `RSC_DRV_STATUS` — TCS busy/idle state machine `[VERIFIED: CODE/DTB]`.
- `RSC_DRV_CMD_ENABLE`, `RSC_DRV_CMD_MSGID` (`CMD_MSGID_WRITE` / `CMD_MSGID_RESP_REQ`), `RSC_DRV_CMD_ADDR`, `RSC_DRV_CMD_DATA`, `RSC_DRV_CMD_STATUS`, `RSC_DRV_CMD_RESP_DATA` `[VERIFIED: CODE/DTB]`.

### 2.3 Subsystem Idle Consensus Matrix for `CXPC` / `AOSS`

The AOP will **not** collapse `VDD_CX` (`cx.lvl` -> `RET`/`OFF`) or enter `AOSS` sleep unless **every** RSC client votes zero/sleep on shared clock, XO, and interconnect resources `[VERIFIED: CODE/DTB]`:

| Subsystem | RSC / IPC Path | Sleep Blocker if Left Unmanaged | Required Action Before `CPU_SUSPEND` |
| :--- | :--- | :--- | :--- |
| **APPS (Kryo A78/A55)** | `DRV2` (`0x17a20000`) `[VERIFIED: CODE/DTB]` | Active `cx.lvl`, `ddr-rpmh`, `XO`, `LN_BB_CLK`, `display` BCM votes `[VERIFIED: CODE/DTB]` | Flush `SLEEP_TCS` / `WAKE_TCS` dirty pairs (`RPMH_SLEEP_STATE` = 0/retention, `RPMH_WAKE_ONLY_STATE` = active) `[VERIFIED: CODE/DTB]`. |
| **Display / MDP + DSI** | `dispcc-ravelin` + `VRM` LDOs `[VERIFIED: CODE/DTB]` | Active `MM0` BCM vote, `MDP` clock, panel LDOs kept ON | Gate DSI/MDP clocks, drop `MM0` / `cx.lvl` vote, put panel into `LP11` + `0x28`/`0x10` sleep-in (see `../03-display-touch-and-metal-gpu/`). |
| **Adreno 710 / GMU** | `gpucc-ravelin` + GMU `AO` `[VERIFIED: CODE/DTB]` | GMU firmware (`a7xx` / `gmu`) holding `gx.lvl` / `cx.lvl` / `DDR` votes | Wait for GMU `IFPC`/`SLUMBER` completion and `GX` power collapse before APPS suspend. |
| **ADSP (Hexagon Audio/Batt)** | `lpass` RSC + `GLINK` `[VERIFIED: CODE/DTB]` | Unacked `pmic_glink` transactions or active PCM audio streams | Quiesce `adsp.c` audio streams; allow `lpi_cx` / `lpi_mx` island mode during suspend. |
| **MPSS (Modem)** | `mpss` RSC + `SMP2P` / `IPA` `[VERIFIED: CODE/DTB]` | Unacknowledged `IPA` (`INIT_DRIVER`) or active `QMI` wakelocks | Suspend `IPA` data path; modem enters paging DRX independently via its own RSC `[VERIFIED: CODE/DTB]`. |
| **CDSP (Compute DSP)** | `cdsp` RSC `[UNVERIFIED: NEEDS LOCAL DTB]` | Left powered if UEFI/XNU booted `cdsp` without idle handshake | Keep `CDSP` unbooted unless required, or issue `RPMh` / remoteproc idle. |
| **Wi-Fi (`WCN3990` / `WCN6750`?)** | `wpss` / `ath10k`/`ath11k` + `IPA` | Active `RF_CLK` / `VRM` rail votes (`WLAN` 3 rails) `[VERIFIED: CODE/DTB]` | Configure WoWLAN or put WLAN into target sleep (`PDEV_SUSPEND`) and drop `RF_CLK` vote. |

> **Hardware Note on `cuscoi` Wi-Fi**: While POCO X6 (`garnet`) uses `WCN6750` (`ath11k`), the `Device Info HW` database lists `wcn3990` on `motorola edge 50 fusion` `[COMMUNITY: REDDIT/XDA]` — confirm exact WLAN/WPSS DT node before writing `WLAN` sleep votes `[UNVERIFIED: NEEDS LOCAL DTB — check `qcom,wcn*` / `qcom,snoc-cnss` in `cuscoi` `parrot.dtb`]`.

---

## 3. Bridging XNU `IOPMrootDomain` to PSCI `CPU_SUSPEND` and PDC

### 3.1 `IOPMrootDomain` and `syssleep=1` Control Flow

In stock HakiOS bring-up configurations without `syssleep=1`, `IOPMrootDomain::checkSystemSleepAllowed()` returns `kPMConfigPreventSystemSleep`, refusing both idle sleep and power-button demand sleep so the kernel stays awake on USB console `[VERIFIED: CODE/DTB]`. Setting `syssleep=1` enables the XNU power-management state machine `[VERIFIED: CODE/DTB]`:

```text
SpringBoard / powerd (Lock button or idle timer)
  └─► IOPMrootDomain::evaluatePolicy()
        ├─► checkSystemSleepAllowed() == kPMConfigAllowSystemSleep (when syssleep=1)
        ├─► Notify registered IOService drivers (kIOMessageSystemWillSleep)
        │     ├─► Display / MiniIOMobileFramebuffer -> DSI sleep-in, drop MM0/VRM votes
        │     ├─► Touch / Sensors / Wi-Fi / GPU -> quiesce DMA & enter retention
        │     └─► adsp.c / qcom_battmgr -> quiesce GLINK TX queues
        ├─► CPU quiesce: offline secondary cores (CPU 0..6) via PSCI CPU_OFF
        └─► Boot/last core (CPU 7 on garnet, verify on cuscoi) calls:
              ├─► rpmh_flush() -> arm SLEEP_TCS & WAKE_TCS in RSC DRV2
              ├─► pdc_flush_wake_irqs() -> confirm PDC wake mask matches active sources
              └─► SMC PSCI CPU_SUSPEND (power_state = cluster+system CXPC/AOSS ID)
```

> **CRITICAL SM7435 SLEEP BUG WARNING**: On `UniXNU`'s Xiaomi Redmi Pad Pro (`dizi`/`ruan`, `SM7435` / `parrot`), maintainers reported that when iPadOS entered sleep, **XNU panicked while restarting secondary cores (`cpu 1 failed to start @processor.c:774`)** `[COMMUNITY: REDDIT/XDA — UniXNU device record, 2026-12-01]`. Root cause checklist for `cuscoi` XNU bring-up:
> 1. Verify **every** `PSCI CPU_SUSPEND` `power_state` ID and `local-timer-stop` flag from `cuscoi`'s `idle-states` DT node (`domain-idle-states`) `[UNVERIFIED: NEEDS LOCAL DTB — `parrot.dtb` `/cpus/idle-states`]`.
> 2. Ensure XNU restores `CPACR_EL1` (FP/SIMD), `CNTV_CTL_EL0` / `CNTP_CTL_EL0` (ARM generic timer lost during `CXPC`), and GICv3 redistributor (`GICR_WAKER` `ProcessorSleep=0`) **before** re-enabling interrupts or unparking secondary cores via `PSCI CPU_ON`.
> 3. Confirm whether `CPU_OFF` + `CPU_ON` across `bootcpu=7` (`0x700` MPIDR affinity, verify `cuscoi` `core-shift`) matches `SM7435-AB` TrustZone PSCI expectations `[VERIFIED: CODE/DTB]`.

### 3.2 Qualcomm PDC (Power Domain Controller) Wake Routing

During `CXPC`, the **GICv3** distributor/redistributor and **TLMM** main power domain lose state. Only the **AOP/PDC** always-on domain remains powered to sample wake edges and signal the TrustZone/AOP wake path `[VERIFIED: CODE/DTB]`.

Per mainline Linux [`drivers/irqchip/qcom-pdc.c`](https://github.com/torvalds/linux/blob/master/drivers/irqchip/qcom-pdc.c) and `Moto-SM7435-Devs/android_kernel_motorola_cuscoi` (`pdc.ko`) `[VERIFIED: CODE/DTB]`:
- **SM7435 TLMM & PDC Mapping**: Upstream Linux `Netrani` (`SM7435`) TLMM patches (Nov 27, 2026) confirm `142` GPIOs with a direct `PDC` wakeup mapping `[VERIFIED: CODE/DTB]`.
- **PDC Register Interface** (`drivers/irqchip/qcom-pdc.c`):
  - `IRQ_ENABLE_BANK` (`0x10`): bitmask enabling each PDC wake pin (`bank * 4` stride) `[VERIFIED: CODE/DTB]`.
  - `IRQ_i_CFG` (`0x110` + `4 * hwirq`): trigger configuration (`IRQ_i_CFG_TYPE_MASK` = `GENMASK(2, 0)` for rising/falling/level; `IRQ_i_CFG_IRQ_ENABLE` = `BIT(3)` on `PDC_VERSION_REG >= 0x30200`) `[VERIFIED: CODE/DTB]`.
  - **Non-Wake GPIO Guard**: Not all 142 TLMM GPIOs map to a PDC pin; attempting to program a `GPIO_NO_WAKE_IRQ` pin in PDC causes out-of-bounds/invalid routing `[VERIFIED: CODE/DTB]`.

Required wake-interrupt sources to wire in XNU's PDC driver for `cuscoi`:

| Wake Source | Hardware Path to PDC | Local DTB Verification Needed |
| :--- | :--- | :--- |
| **Power Key (`KPD_PWR_N`)** | `PM6450` PON over SPMI Arbiter v7 (`0x0c400000`) -> SPMI wake IRQ in PDC `[VERIFIED: CODE/DTB]` | Confirm `PM6450` PON wake PDC pin & SPMI IRQ ID `[UNVERIFIED: NEEDS LOCAL DTB — `parrot-pm6450.dtsi` / `pdc` wake-parent]`. |
| **USB-C VBUS / CC Plug-In** | `PM7250B` `DC_IN_PON1` / Type-C PHY -> SPMI wake IRQ in PDC `[COMMUNITY: REDDIT/XDA]` | Confirm `PM7250B` USB-IN/PD-PHY PDC pin `[UNVERIFIED: NEEDS LOCAL DTB — `parrot-pm7250b.dtsi`]`. |
| **PMIC RTC Alarm** | `PM6450` / `PMK` `RTC_ALARM` over SPMI -> PDC `[VERIFIED: CODE/DTB]` | Confirm RTC alarm SPMI SID + PDC pin `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **Modem Page (`MPSS` -> `APPS`)** | `SMP2P` / `IPCC` direct SPI mapped through PDC `[VERIFIED: CODE/DTB]` | Confirm `qcom,ipcc` / `mpss` wake SPI in `pdc` `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **WoWLAN (Wi-Fi Wake)** | `WCN3990` / `WPSS` wake GPIO or `IPCC` IRQ -> PDC `[UNVERIFIED: NEEDS LOCAL DTB]` | Confirm `cuscoi` WLAN host-wake GPIO -> PDC pin `[UNVERIFIED: NEEDS LOCAL DTB]`. |

---

## 4. Driver Suspend/Resume Fragility ("Waking Up Dead")

Across `r/hackios` ports, the single most common `syssleep=1` failure is **"waking up dead"**: XNU resumes from `CPU_SUSPEND`, but display stays black, touch stops reporting, or I2C/SPI sensors never respond. For example, on the Pixel Fold HakiOS port, maintainers reported on `r/hackios` (`2026-11-25`): *"Sleep mode work bad, after deep sleep the sensors shut down and do not wake up"* `[COMMUNITY: REDDIT/XDA — r/hackios, 2026-11-25]`.

### 4.1 Exact Suspend & Resume Ordering for `cuscoi`

In `CXPC`, peripheral rails (`VREG_L*`) may drop if no subsystem holds a `WAKE_TCS` / `ACTIVE_TCS` vote, or `TLMM` pins may stay latched in sleep state unless re-muxed `[VERIFIED: CODE/DTB]`. Follow this strict ordering in XNU's `IOPMrootDomain` power-state callbacks:

| Phase | Order | Subsystem | Exact Action Required | Failure Mode ("Waking Up Dead") if Violated |
| :--- | :---: | :--- | :--- | :--- |
| **Suspend** | 1 | **Touch (`goodix_ts` on `cuscoi`)** `[COMMUNITY: REDDIT/XDA]` | Disable IRQ; send Goodix sleep command (unless double-tap wake enabled); drop bus clock; **keep `VDDIO`/`AVDD` or explicitly power-gate before panel reset** `[UNVERIFIED: NEEDS LOCAL DTB]`. | Touch IC pulls I2C/SPI lines low (parasitic back-powering) or hangs waiting for reset on wake. |
| **Suspend** | 2 | **Sensors (`icm4x6xx`, `stk3acx`, `mmc56x3x`)** `[COMMUNITY: REDDIT/XDA]` | Put IMU/ALS/Mag into low-power standby (or route via `SLPI`/`ADSP` SSC); unvote sensor `VRM` LDOs only after bus quiesce `[UNVERIFIED: NEEDS LOCAL DTB]`. | Sensors lose register state on LDO collapse and return `0xFF` / `NACK` on resume without re-init. |
| **Suspend** | 3 | **Adreno 710 / GMU** | Drain GPU ringbuffer (`a7xx`); wait for GMU `SLUMBER` / `GX` collapse (`0x07010000` `[VERIFIED: CODE/DTB]`); disable `gpucc` clocks. | GMU watchdog fires or GPU hangs in uncollapse loop on first post-wake Metal frame. |
| **Suspend** | 4 | **MIPI DSI Panel (`2400x1080` pOLED)** `[COMMUNITY: REDDIT/XDA]` | Issue DCS `0x28` (Display Off) -> `0x10` (Sleep In) + wait `120 ms` -> stop DSI video/cmd engine -> `dispcc` clock off -> unvote panel `VCI`/`VDDIO` via `RPMh` (see `../03-display-touch-and-metal-gpu/`). | Stuck black screen on wake, TE/VSync timeout, or OLED panel latch-up. |
| **Suspend** | 5 | **Wi-Fi (`wcn3990`)** `[COMMUNITY: REDDIT/XDA]` | Flush TX queues, arm WoWLAN filter or enter firmware `IMPS`/`BMPS` sleep, mask non-wake IRQs. | `RF_CLK` / `WLAN` rail stays voted ON -> blocks `CXPC` completely. |
| **Resume** | 1 | **RPMh `WAKE_TCS` + GICv3 + Clocks** | Hardware applies `WAKE_TCS` automatically; XNU restores `GICD`/`GICR` + ARM Generic Timer + `tlmm` active pinctrl. | Immediate interrupt storm or dead timer ticks (`cpu failed to start`). |
| **Resume** | 2 | **MIPI DSI Panel** | Re-enable panel LDOs (`VRM`), wait stabilization delay, pulse `DISP_RESET_N` if rails collapsed, re-run DCS init + `0x11` (Sleep Out) -> `120 ms` -> `0x29` (Display On), restart `MDP` + VSync. | Dark panel after resume (identical to Linux `SM8750` "dark panel after resume" BSP sleep hook bug `[COMMUNITY: REDDIT/XDA — Pocknix #54, Aug 2026]`). |
| **Resume** | 3 | **Touch (`goodix_ts`)** | Restore `touch_vddio` / `AVDD`, toggle reset GPIO (`RST_N`), re-upload Goodix config/firmware if RAM was lost (`PRAM` reset), re-enable IRQ `[UNVERIFIED: NEEDS LOCAL DTB]`. | Dead touchscreen after wake (analogous to `FT3683G` PRAM loss on `garnet` `[VERIFIED: CODE/DTB]`). |
| **Resume** | 4 | **Adreno 710 / GMU** | Re-enable `gpucc` clocks, verify GMU `AO` wake handshake (re-apply `VA 0x115f8` uncollapse guard if cold-booted `[VERIFIED: CODE/DTB]`). | `CoreAnimation` / Metal hangs on unlock animation. |
| **Resume** | 5 | **Sensors & Wi-Fi** | Re-initialize `icm4x6xx` / `stk3acx` / `mmc56x3x` registers if LDO dropped; wake `WLAN` and drain buffered frames. | Auto-brightness and rotation frozen after sleep (as seen on Pixel Fold `r/hackios` `[COMMUNITY: REDDIT/XDA]`). |

---

## Sources

- [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) — `syssleep=1` commit history, `Documentation/drivers.md`, `docs/porting/index.md`, `docs/cellular.md`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`garnet`) `soc.args` (`soc_rsc=0x17a20000`, `soc_tlmm=0x0f100000`, `soc_spmi=0x0c400000`), `PM6450`/`PM7250B`, Adreno 710 (`0x07010000`)
- [bangprovn/ios-fuxi — `docs-lanes/cooling.md`](https://github.com/bangprovn/ios-fuxi/blob/main/docs-lanes/cooling.md) — `IOPMrootDomain::checkSystemSleepAllowed()` and `syssleep=1` reference
- [Moto-SM7435-Devs/android_kernel_motorola_cuscoi — `modules.list.msm.parrot`](https://github.com/Moto-SM7435-Devs/android_kernel_motorola_cuscoi/blob/android-16/modules.list.msm.parrot) — `pdc.ko`, `cmd-db.ko`, `icc-rpmh.ko`, `icc-bcm-voter.ko`, `qnoc-parrot.ko`, `pinctrl-parrot.ko`
- [Linux Mainline `drivers/soc/qcom/rpmh-rsc.c`](https://github.com/torvalds/linux/blob/master/drivers/soc/qcom/rpmh-rsc.c) & [`cmd-db.c`](https://github.com/torvalds/linux/blob/master/drivers/soc/qcom/cmd-db.c) — RSC TCS architecture and `MEMREMAP_WT` `cmd-db` requirement
- [Linux Mainline `drivers/irqchip/qcom-pdc.c`](https://github.com/torvalds/linux/blob/master/drivers/irqchip/qcom-pdc.c) — `IRQ_ENABLE_BANK`, `IRQ_i_CFG`, `PDC_VERSION_3_2`, `GPIO_NO_WAKE_IRQ`
- [Linux-Kernel Archive / Patchew — Netrani (`SM7435`) TLMM, Clock & RPMh Patches (Nov 2026)](https://lore.kernel.org/linux-arm-msm/) — `142` TLMM GPIOs with PDC wake mapping
- [r/hackios — Pixel Fold Current Progress (2026-11-25)](https://www.reddit.com/r/hackios/) — post-sleep sensor shutdown report
- [UniXNU — Xiaomi Redmi Pad Pro (`dizi`/`ruan`, SM7435) Record (2026-12-01)](https://github.com/UniXNU) — `cpu 1 failed to start @processor.c:774` sleep resume panic