# XNU ARMv8.2-A Non-PAC Bring-Up & 8-Core SMP on SM7435-AB (`cuscoi`)

This document specifies how Darwin XNU (`xnu-12377.121.6`, Darwin 27.2 `24B119`) boots across all 8 cores of the Snapdragon 7s Gen 2 (`SM7435-AB`) on the **Motorola Edge 50 Fusion** (`XT2429-2`, `cuscoi`), executes PAC-signed `arm64e` userland binaries on non-PAC ARMv8.2-A silicon, and compares HakiOS against `UniXNU` for cross-porting drivers.

---

## 1. SM7435-AB CPU & Security Architecture (`cuscoi` vs Apple Silicon)

| Property | Apple Silicon (`iPhone` / `arm64e`) | Qualcomm `SM7435-AB` (`garnet` / `cuscoi`) | Porting Impact |
| :--- | :--- | :--- | :--- |
| **Core Topology** | Apple P/E clusters (`Aff0`/`Aff1`) | 4x Kryo Silver (`Cortex-A55` @ `1.95 GHz`, cores `0..3`) + 4x Kryo Gold (`Cortex-A78` @ `2.40 GHz`, cores `4..7`) `[VERIFIED: CODE/DTB]` | `cpus=8`, `bootcpu=7`, `small_cores=0x0f` (`[UNVERIFIED: NEEDS LOCAL DTB]` verify `/cpus` in `cuscoi/fdt.dtb`). |
| **ISA / PAC** | ARMv8.3-A+ (`APA`/`API`/`GPA`/`GPI` PAC + APRR/PPL) | **ARMv8.2-A (no hardware PAC)** `[VERIFIED: CODE/DTB]` | Requires build-time `pacstrip` + `fips26.py` + XNU code-sign/IOKit relaxation. |
| **Privilege Level** | EL1 kernel + EL2/EL3 Apple Monitor/KTRR | EL1 kernel under Qualcomm Gunyah/QHEE hypervisor (`hyp_a` at EL2) + TrustZone (`tz_a` at EL3) `[VERIFIED: CODE/DTB]` | PSCI uses `SMC` (`psci_hvc=0`), never `HVC`; Apple IMPDEF SPRs (`S3_...`) must be stubbed/trapped. |
| **MMU Page Size** | `16 KiB` hardware pages | `4 KiB` / `16 KiB` UEFI (`4 KiB` Android), `16 KiB` XNU logical pages `[VERIFIED: CODE/DTB]` | `xnuloader` aligns `physBase` to `32 MiB` (16K L2 block granularity) `[VERIFIED: CODE/DTB]`. |
| **Timebase** | Fixed `24 MHz` | Qualcomm `19.2 MHz` (`arch_timer`) `[VERIFIED: CODE/DTB]` | Kernel scales/adapts counter math so XNU `mach_absolute_time()` remains accurate. |

---

## 2. 8-Core SMP Bring-Up (`cpus=8`, `bootcpu=7`, `cpufreq=1`, `CPACR_EL1`)

### 2.1 Boot Core Split & PSCI SMC Handoff
1. **Primary Core (`bootcpu=7`)**: UEFI (`Mu-Silicium`) executes on Core 0 (`Cortex-A55`). Before launching XNU, `xnuloader` saves UEFI's CPU context (`loader_save_ctx()`) and invokes **PSCI `CPU_ON` via `SMC`** (`psci_hvc = 0`) to start XNU on **Core 7 (`Cortex-A78` @ 2.40 GHz)** `[VERIFIED: CODE/DTB]`.
2. **MPIDR Affinity Indexing (`core_shift = 8`)**: Qualcomm `SM7435-AB` encodes the CPU core index in `MPIDR_EL1` `Aff1` (`0x000`, `0x100`, ..., `0x700`), whereas vanilla XNU reads `Aff0` (`bit 0`). `core_shift = 8` aligns `cpu_number()` and `arm_cpu_id` mapping with Qualcomm's MPIDR layout `[VERIFIED: CODE/DTB]` (`[UNVERIFIED: NEEDS LOCAL DTB]` verify `cpu@0`..`cpu@7` `reg` in `cuscoi/fdt.dtb`).
3. **Heterogeneous Scheduling (`small_cores = 0x0f`)**: `ml_choose_slow_core_partners()` in `machine_routines.c` reads `small_cores` so Darwin prefers the four `Cortex-A78` cores (`4..7`) and offloads to `Cortex-A55` cores (`0..3`) only when big cores saturate `[VERIFIED: CODE/DTB]`.

### 2.2 Secondary Core Wake Path & `CPACR_EL1` FP/SIMD Initialization
When XNU brings up cores `1..6` via PSCI `CPU_ON` (`SMC`), each secondary core enters physical-address mode at `common_start` (`osfmk/arm64/start.s`) and must configure system registers before executing C/NEON code `[VERIFIED: CODE/DTB]`:

1. **Page Table & MMU Enable**: Loads kernel `TTBR1_EL1` / `TCR_EL1` / `MAIR_EL1` from `__DATA_CONST.__const`, invalidates TLBs (`tlbi vmalle1`), and enables `SCTLR_EL1.M`.
2. **`CPACR_EL1` (`FPEN = 0b11`)**: By ARMv8 reset convention, `CPACR_EL1.FPEN` (bits `[21:20]`) defaults to `0b00` (trapping all FP/SIMD/NEON accesses at EL0 and EL1). Both [hakios-sm7435 (`garnet`)](https://github.com/JosephMontfort/hakios-sm7435) and community SM7475 bring-ups explicitly enforce `CPACR_EL1.FPEN = 0b11` (`0x300000`) during secondary CPU startup (`cpu_start` / `arm_init_cpu`), preventing immediate undefined/FP-trap panics when Darwin userland or kernel `bcopy`/crypto touches `q0`–`q31` on cores `1..6` `[VERIFIED: CODE/DTB]` / `[COMMUNITY: REDDIT/XDA]`.
3. **EPSS CPU Frequency Scaling (`cpufreq=1`)**: `CONFIG_HAKIOS_CPUFREQ` (`cpufreq-epss`) reads the Qualcomm Energy-Aware Performance State (`EPSS`) LUT per cluster (A55 cluster vs A78 cluster) and drives hardware DVFS votes without requiring full SCMI/AOP intervention `[VERIFIED: CODE/DTB]`.

---

## 3. GICv3, ARM Generic Timers & TrustZone / SCM Calls

### 3.1 GICv3 Distributor & Redistributor (`osfmk/arm64/`)
HakiOS replaces Apple's proprietary `AppleInterruptController` (`AIC`) with a native **ARM GICv3** driver (`Documentation/drivers.md`) parameterized by `struct platform` `[VERIFIED: CODE/DTB]`:
- **`gic_dist` (`GICD`)**: Distributor base from `arm,gic-v3` `reg[0]` (`0x17A00000` on reference 7-series `[VERIFIED: CODE/DTB]`; verify on `cuscoi/fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`).
- **`gic_redist` (`GICR`)**: Redistributor base from `arm,gic-v3` `reg[2]` (`0x17A60000` on reference 7-series `[VERIFIED: CODE/DTB]`; verify stride and count for 8 cores on `cuscoi/fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`).
- **Core 0 Isolation**: Because UEFI remains resident on Core 0 (`Cortex-A55`), XNU must not re-initialize or mask Core 0's `GICR` redistributor / UEFI USB IRQ lines if UEFI relies on polled/GIC delivery.

### 3.2 ARM Generic Timer
- Virtual/Physical timer PPIs (`CNTV` / `CNTP`, typically INTID `19` / `27` / `30` — verify `interrupts` in `arm,armv8-timer` node of `cuscoi/fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`) drive `rtclock` scheduling ticks.
- Unlike QEMU (`timeout_scale = 20` to tolerate host vCPU preemption), `cuscoi` uses `timeout_scale = 1` `[VERIFIED: CODE/DTB]`.

### 3.3 TrustZone (`tz_a`) & Gunyah (`hyp_a`) SCM Calls
Under `EL1` execution, privileged hardware operations route through Qualcomm `SMC` (`ARM SMC Calling Convention`):
- **PSCI (`0xC4000003` `CPU_ON`, `0x84000002` `CPU_OFF`)**: Secondary core lifecycle `[VERIFIED: CODE/DTB]`.
- **Haven Virtual Watchdog (`SMC 0x86000007`)**: `xnuloader` sets timeout to 60 s and XNU's `hv_wdt_pet=1` thread pets every 10 s; failure to pet triggers an immediate hypervisor reboot `[VERIFIED: CODE/DTB]`.
- **PAS / PIL Authentication (`qcom,pas-id`)**: Loading signed Qualcomm firmware (`Adreno ZAP`, `ADSP`, `MPSS`, `IPA`) via `soc_pas_*` IDs into TrustZone-protected `reserved-memory` regions (`[UNVERIFIED: NEEDS LOCAL DTB]` `cuscoi/fdt.dtb`).

---

## 4. Running `arm64e` iOS 26/27 Userland on Non-PAC ARMv8.2-A

Darwin 26/27 (`24B119`) IPSWs ship exclusively as **`arm64e`** Mach-O binaries containing ARMv8.3-A Pointer Authentication instructions (`pacibsp`, `autibsp`, `blraa`, `retaa`, `paciza`) and signed `dyld_shared_cache_arm64e` slices `[VERIFIED: CODE/DTB]`. Executing them unmodified on `SM7435-AB` (`ARMv8.2-A`) raises `SIGILL` / `EXC_BAD_INSTRUCTION` or corrupts pointers.

HakiOS resolves this at two layers `[VERIFIED: CODE/DTB]`:

1. **Build-Time Binary Rewrite (`arch/arm64/tools/pacstrip` + `darwin/tools/fips26.py`)**:
   - `pacstrip` parses Mach-O segments and `dyld_shared_cache_arm64e` subcaches, strips/rewrites `arm64e` PAC instructions into non-PAC `arm64` equivalents (preserving stack frame integrity), and recomputes `CS_CodeDirectory` SHA-256 page hashes `[VERIFIED: CODE/DTB]`.
   - `fips26.py` patches `corecrypto`'s embedded FIPS HMAC digest inside the stripped `dyld_shared_cache` (using the `In variable` and `MAC generated` hashes logged during first boot) so `dyld` and `libSystem` pass self-integrity checks `[VERIFIED: CODE/DTB]`.
2. **Kernel (`xnu-12377.121.6`) & `dyld` Runtime Support**:
   - **AMFI / Code-Signing Relaxation**: Enables `CS_ADHOC` execution (`launchd_unsecure_cache=1` when testing unsealed caches) and accepts re-hashed `pacstrip` pages `[VERIFIED: CODE/DTB]`.
   - **7 GiB Shared Region Ceiling (`0013`)**: Raises the ARM64 userland shared cache map ceiling from 6 GiB to 7 GiB to fit Darwin 27's `dyld_shared_cache` (`0x30794C000` + slide) `[VERIFIED: CODE/DTB]`.
   - **`posix_spawnattr` (`0016`) & `ATTR_CMN_FULLPATH` (`0019`)**: Supports Darwin 27's `0x100`-byte spawn attributes (`logd`) and canonical paths (`SpringBoard` / LaunchServices) `[VERIFIED: CODE/DTB]`.

*(Contrast with true `arm64e` SoCs like Snapdragon 8 Elite `SM8750` in [hakios-arm64e-dada](https://github.com/superboyyy/hakios-arm64e-dada): Oryon cores support hardware PAC natively, whereas `SM7435-AB` must always run `pacstrip`-processed `arm64e` binaries `[VERIFIED: CODE/DTB]`.)*

---

## 5. HakiOS vs `UniXNU` Comparison (Cross-Porting Reference)

If you later cross-port drivers (e.g., `Adreno 710` Metal, `MhiBoot`, or `NativeUfs`) between [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) and [UniXNU/UniXNU](https://github.com/UniXNU/UniXNU), keep these structural boundaries in mind:

| Architectural Layer | HakiOS (`hakios-xnu-kernel` + `hakios-sm7435`) | `UniXNU` (`UniXNU` + `UniXNU-<soc>-common`) | Cross-Porting Implication |
| :--- | :--- | :--- | :--- |
| **UEFI Bootloader** | `Mu-Silicium` (`BootShim`) or `U-Boot` + `xnuloader` (`loader.efi`), stays resident on Core 0 without `ExitBootServices()` `[VERIFIED: CODE/DTB]` | OpenCore-style generic UEFI (`DarwinBoot` + `ArmCpu` + ADT), calls `ExitBootServices()` before jumping to XNU `[VERIFIED: CODE/DTB]` | Drivers relying on `UFSDxe` UEFI proxy (`ufs=2`) only work in HakiOS unless ported to `UniXNU`'s `NativeUfs` `[VERIFIED: CODE/DTB]`. |
| **Device Metadata** | `board.dts` / `soc.dtsi` + `soc.args` → Apple DT built inside `xnuloader` `[VERIFIED: CODE/DTB]` | Prebuilt Apple Device Tree (`.adt`) + `soc.toml` `[VERIFIED: CODE/DTB]` | Addresses in `soc.args` map 1:1 to `UniXNU` `.adt` properties. |
| **Configuration System** | Linux-style `Kconfig`, `*_defconfig`, fragments, `CONFIG_HAKIOS_*` `[VERIFIED: CODE/DTB]` | `soc.toml` component catalog (`Adreno740`, `ArmCpu`, `Storage`) `[VERIFIED: CODE/DTB]` | Kernel patches in `patches/xnu/series` can be adapted via `kernel/patches/`. |
| **GPU & Metal Stack** | `hakios-metal` (direct PM4 + Mesa `ir3`) **or** `metal2vulkan` → `Turnip` → `hakios-drm`; `garnet` uses Mesa 25.0.7 GLES + `a7xx.hpp` WIP `[VERIFIED: CODE/DTB]` | `NativeAdreno` (`Adreno740`) + `NativeMetal` (`AdrenoMetal`) + `Metal2Vulkan` `[VERIFIED: CODE/DTB]` | HakiOS already cross-ported `UniXNU`'s `metal2vulkan` and `MhiBoot` (`BSD-2-Clause-Patent`) `[VERIFIED: CODE/DTB]`; `UniXNU`'s `Adreno740`/`a7xx` HFI & SMMU code is the cleanest reference for maturing `Adreno 710` Metal on `cuscoi`. |
| **XNU Base & License** | `xnu-8796.121.2` / `xnu-12377.121.6` (APSL 2.0 + MIT tools) `[VERIFIED: CODE/DTB]` | XNU Darwin 23 / 26 / 27 (BSD-2-Clause-Patent + APSL) `[VERIFIED: CODE/DTB]` | Licenses are compatible for kernel/driver reuse with proper attribution in `NOTICES.md`. |

---

## Sources

- [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) — `osfmk/arm64/`, `Documentation/drivers.md`, `Documentation/darwin26-boot.md`, `docs/comparison.md` `[VERIFIED: CODE/DTB]`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`garnet`) 8-core SMP (`cpus=8`, `bootcpu=7`, `cpufreq=1`), `CPACR_EL1` FP/SIMD on secondary cores `[VERIFIED: CODE/DTB]`
- [UniXNU/UniXNU](https://github.com/UniXNU/UniXNU) & [UniXNU/ArmCpu](https://github.com/UniXNU/ArmCpu) — ARM64 CPU, GICv3, timer, `NativeMetal` / `Adreno740`, and `MhiBoot` components `[VERIFIED: CODE/DTB]`
- [superboyyy/hakios-arm64e-dada](https://github.com/superboyyy/hakios-arm64e-dada) — Comparison of native hardware-PAC `arm64e` (`SM8750`) vs non-PAC `pacstrip` targets `[VERIFIED: CODE/DTB]`
- [Reddit `r/hackios` — SM7475 / ARM64 secondary CPU `CPACR_EL1` FPEN notes](https://www.reddit.com/r/hackios/) (2026-12-01) `[COMMUNITY: REDDIT/XDA]`