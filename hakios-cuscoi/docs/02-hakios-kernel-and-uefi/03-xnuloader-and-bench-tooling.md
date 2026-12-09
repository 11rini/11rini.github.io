# `xnuloader` (`arch/arm64/`) and `./bench` Host Test & Bring-Up Tooling

This document specifies the `arch/arm64/` EFI bootloader architecture (`xnuloader`), board-table generation, `XNUP` payload packing, and the host-driven `./bench` / `make qemu` bring-up workflow for porting HakiOS (Darwin 27.2, `24B119`, `xnu-12377.121.6`) to the **Motorola Edge 50 Fusion** (`XT2429-2`, `cuscoi`, `SM7435-AB`).

> **Branch & Layout Note:** [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) maintains the declarative DTS-driven loader and `./bench` harness on its active `common` branch (`arch/arm64/boot/`, `Documentation/porting.md`, `Documentation/phone-test.ru.md`) `[VERIFIED: CODE/DTB]`, replacing earlier standalone `xnuloader/loader.c` and `./xl` scripts from the `main` branch `[VERIFIED: CODE/DTB]`. Both interfaces map to the same underlying `struct platform`, `XNUP` payload, and resident return mechanics.

---

## 1. `arch/arm64/` Loader Reference & `struct platform`

At boot, `loader.efi` runs inside UEFI Boot Services without calling `ExitBootServices()`. It identifies the target phone by matching the active UEFI GOP `FrameBufferBase` against an auto-generated table of `struct platform` descriptors compiled from `arch/arm64/boot/dts/<board>/board.dts` and `soc.dtsi` (or `platforms[]` in legacy `xnuloader/loader.c`) `[VERIFIED: CODE/DTB]`.

### 1.1 `struct platform` Field Reference

```c
struct platform {
    const char *name;          /* Board identifier passed to XNU as darwin-board="<name>" */
    uint64_t    io_base;       /* MUST BE NON-ZERO: start of SoC MMIO peripheral window */
    uint64_t    io_size;       /* Byte span covering all SoC MMIO peripherals */
    uint64_t    gic_dist;      /* GICv3 Distributor (GICD) physical base */
    uint64_t    gic_redist;    /* GICv3 Redistributor (GICR) physical base */
    uint64_t    uart;          /* PL011 UART physical base (QEMU only; 0 on Qualcomm phones) */
    uint8_t     psci_hvc;      /* 0 = SMC (real Qualcomm phone under Gunyah/TZ), 1 = HVC (QEMU) */
    uint8_t     log_other_cpu; /* 1 = poll XNULIVE! heartbeat from resident Core 0 */
    uint32_t    cores;         /* Total CPU count (8 on SM7435-AB) */
    int         core_shift;    /* MPIDR affinity bit shift for CPU ID (8 on Qualcomm, 0 on QEMU) */
    uint32_t    timeout_scale; /* Spinlock watchdog multiplier (20 on QEMU SMP, 1 on silicon) */
    uint32_t    small_cores;   /* Bitmask of little cores (e.g. 0x0f for cores 0..3) */
    uint64_t    fb_base;       /* UEFI GOP FrameBufferBase used for board auto-detection */
};
```

### 1.2 Field-by-Field Mapping: `qemu-virt` vs `redwood` vs `cuscoi` (`SM7435-AB`)

| `struct platform` Field | `platform_qemu_virt` | `platform_redwood` (`SM7325`) | `platform_cuscoi` (`SM7435-AB`) | Architectural Rationale & Source |
| :--- | :--- | :--- | :--- | :--- |
| **`name`** | `"qemu-virt"` | `"redwood"` | `"cuscoi"` | Passed to XNU as `darwin-board="cuscoi"`; kernel verifies against built-in board table `[VERIFIED: CODE/DTB]`. |
| **`io_base`** | `0x08000000` | `0x00400000` | `0x00400000` (7-series candidate) | **Cannot be `0`**: XNU treats `io_base == 0` as "no SoC" and skips clock initialization `[VERIFIED: CODE/DTB]`. `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb` peripheral map). |
| **`io_size`** | `0x08000000` | `0x3FC00000` | `0x3FC00000` (7-series candidate) | Covers `[0x00400000, 0x40000000)` on Qualcomm 7-series SoCs `[VERIFIED: CODE/DTB]`. `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **`gic_dist`** | `0x08000000` | `0x17A00000` | Read `arm,gic-v3` `reg[0]` | Extracted by `tools/boards.py new` from `/sys/firmware/fdt` `[VERIFIED: CODE/DTB]`. `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`). |
| **`gic_redist`** | `0x080A0000` | `0x17A60000` | Read `arm,gic-v3` `reg[2]` | Extracted from `arm,gic-v3` `reg` `[VERIFIED: CODE/DTB]`. `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb`). |
| **`uart`** | `0x09000000` (PL011) | `0` | `0` | Qualcomm phones lack an ARM PL011 MMIO UART `[VERIFIED: CODE/DTB]`. |
| **`psci_hvc`** | `1` (`HVC`) | `0` (`SMC`) | `0` (`SMC`) | `hyp_a` (Gunyah/QHEE) runs at EL2 and expects PSCI over `SMC`; mismatch hangs core 1+ bring-up `[VERIFIED: CODE/DTB]`. |
| **`log_other_cpu`** | `0` | `1` | `1` | Enables Core 0 resident monitoring of `XNULIVE!` heartbeat `[VERIFIED: CODE/DTB]`. |
| **`cores`** | `4` (or `8`) | `8` | `8` | `SM7435-AB`: 4x Cortex-A55 (`1.95 GHz`) + 4x Cortex-A78 (`2.40 GHz`) `[VERIFIED: CODE/DTB]`. |
| **`core_shift`** | `0` | `8` | `8` | Qualcomm encodes core index in `MPIDR_EL1` `Aff1` (`0x000`, `0x100`, `0x200`...), whereas XNU defaults to `Aff0` (`bit 0`) `[VERIFIED: CODE/DTB]`. Verify `reg` on `cpu@` nodes `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **`timeout_scale`** | `20` | `1` | `1` | QEMU vCPUs pause asynchronously, requiring 20x spinlock patience (`24 MHz` timer assumption); real silicon uses `1` `[VERIFIED: CODE/DTB]`. |
| **`small_cores`** | `0` | `0x0f` | `0x0f` (candidate: cores `0..3`) | Bitmask consumed by `ml_choose_slow_core_partners()` in `machine_routines.c` so Darwin schedules on A55s only when A78s saturate `[VERIFIED: CODE/DTB]`. `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb` `/cpus`). |
| **`fb_base`** | `0` (`ramfb` fallback) | `0xE1000000` | Read from `./bench log` | **Primary key** matching `GOP->Mode->FrameBufferBase` `[VERIFIED: CODE/DTB]`. Never hardcode `redwood`'s `0xE1000000` `[UNVERIFIED: NEEDS LOCAL DTB]` (`BENCH_BOARD=cuscoi ./bench log`). |

---

## 2. Board Table Generation (`tools/boards.py`) & Payload Builder

### 2.1 Declarative Board Tables (`arch/arm64/boot/dts/cuscoi/`)
Instead of hand-editing C arrays, `common` generates loader and kernel board tables directly from DTS descriptions at build time `[VERIFIED: CODE/DTB]`:

```bash
# 1. Generate initial cuscoi board.dts + soc.dtsi from rooted Android live FDT
adb shell "su -c 'cat /sys/firmware/fdt'" > fdt.dtb
dtc -I dtb -O dts fdt.dtb > cuscoi.dts
tools/boards.py new cuscoi --soc sm7435 --dts cuscoi.dts --description "Motorola Edge 50 Fusion"

# 2. Validate consistency & regenerate build/boards/ tables
tools/boards.py check
make boards

# 3. Audit board.dts + soc.dtsi against the live phone DTS at any time
tools/boards.py compare cuscoi --dts cuscoi.dts
```

Key sections inside `arch/arm64/boot/dts/cuscoi/board.dts` required by the loader and image packers `[VERIFIED: CODE/DTB]`:
```dts
uefi {
    fd-base = <0xA1000000>; /* [UNVERIFIED: NEEDS LOCAL DTB] Match cuscoiPkg FD_BASE */
    fd-size = <0x200000>;   /* [UNVERIFIED: NEEDS LOCAL DTB] Match SILICIUM_UEFI.fd size */
};

loader {
    fb-base = <0x00000000>; /* [UNVERIFIED: NEEDS LOCAL DTB] Populate from `BENCH_BOARD=cuscoi ./bench log` */
};
```

### 2.2 Loader Compilation & Payload Builder (`build.sh`, `conventions.h`, `mkboot.py`)
- **Compiler & Linker**: `arch/arm64/boot/build.sh` (invoked by `make loader`) compiles `loader.efi` as a freestanding PE/COFF ARM64 EFI binary using `clang` and `lld` configured in `build.config.loader` `[VERIFIED: CODE/DTB]`.
- **Shared Memory Contract (`arch/arm64/boot/src/conventions.h`)**:
  Defaults to `PAYLOAD_BASE = 0xF0000000` and `PAYLOAD_MAX_SIZE = 0x04000000` (64 MiB) `[VERIFIED: CODE/DTB]`. If `cuscoi`'s `MemoryMapLib.c` places `PAYLOAD_BASE` at `0xF4000000` (matching `garnet`) or another collision-free 64 MiB DRAM window `[UNVERIFIED: NEEDS LOCAL DTB]`, compile the loader to match `BootShim.bin`:
  ```bash
  LOADER_CFLAGS="-DPAYLOAD_BASE=0xF4000000 -DPAYLOAD_MAX_SIZE=0x04000000" arch/arm64/boot/build.sh
  ```
- **Image & Payload Packing**:
  - `arch/arm64/boot/mkboot.py` / `tools/image.py build` / `mkxnuimg.py` assemble the `XNUP` payload (`kernel`, `ramdisk`, `cmdline`, optional `checkpoint`/`usb`) and prepend `BootShim.bin` + `SILICIUM_UEFI.fd` into a `fastboot boot`-ready Android boot image using artifacts staged in `firmware/cuscoi/uefi/{SILICIUM_UEFI.fd,BootShim.bin,device-tree.dtb}` `[VERIFIED: CODE/DTB]`.
  - `tools/image.py personalize build/images/cuscoi/boot.img --identity DeviceTree.bin` injects Apple's IPSW DeviceTree identity (`xnuloader/identity.h`) on the user's machine `[VERIFIED: CODE/DTB]`.

---

## 3. Host Debugging & `./bench` Phone Test Workflow

All `./bench` runs execute **exclusively from RAM** (`fastboot boot`), leaving `cuscoi`'s A/B partitions untouched; rebooting restores stock Android `[VERIFIED: CODE/DTB]`.

### 3.1 Configuration (`build.config.bench`) & Pre-Flight (`make ready`)
`./bench` reads `build.config.bench` after `build.config.arm64` `[VERIFIED: CODE/DTB]`:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `BENCH_BOARD` | Auto-detected (single board with `uefi { }`) | Explicit board name (`BENCH_BOARD=cuscoi`) `[VERIFIED: CODE/DTB]`. |
| `BENCH_SECS` | `180` | `loader_return_after` timeout in seconds before XNU returns to `xnuloader` (`0` = never return) `[VERIFIED: CODE/DTB]`. |
| `BENCH_FOLLOW` | `10` | Interval (seconds) to poll live kernel logs over USB during a run so a hang still preserves output `[VERIFIED: CODE/DTB]`. |
| `BENCH_DEFCONFIG` | (none) | Selects the staged test defconfig (`phone_first`, `phone_look`, etc.) `[VERIFIED: CODE/DTB]`. |
| `BENCH_CMDLINE` | (empty) | Appends extra boot arguments (e.g., `gpu_private=1`, `bt=1`, `bt_fw=0`) `[VERIFIED: CODE/DTB]`. |

Before connecting `XT2429-2`, run `make ready` (`scripts/phone-ready.py`) `[VERIFIED: CODE/DTB]`:
- Verifies `adb` and `fastboot` availability, UEFI firmware artifacts (`SILICIUM_UEFI.fd`, `BootShim.bin`, `device-tree.dtb`), compiled kernel and loader binaries (flagging `OLD` if artifacts are older than sources), board recognition, iPhone `identity.h`, minimal root image (`root26-darwin.apfs`), and subsystem firmware (`userland/fw-bt/` for `phone_bt`) `[VERIFIED: CODE/DTB]`.
- `MISSING` aborts `./bench`; `NOTE` allows reduced-scope runs `[VERIFIED: CODE/DTB]`.

### 3.2 `./bench` Session Lifecycle Commands

```bash
# 0. Discover GOP fb_base with loader alone (writes logs/loader.log)
BENCH_BOARD=cuscoi ./bench log

# 1. Boot into resident xnuloader over USB fastboot
./bench enter

# 2. Upload pruned Darwin system APFS image into DRAM once per loader session
./bench ramdisk /path/to/system27-prune.apfs

# 3. Execute a specific defconfig profile
BENCH_DEFCONFIG=phone_first ./bench run

# 4. CRITICAL: Restart resident loader & re-stage ramdisk before running a second kernel
./bench fresh
BENCH_DEFCONFIG=phone_look ./bench run

# 5. Capture live framebuffer during a run (writes logs/screen.png)
./bench screenshot
```

> **One-Kernel-Per-Session Invariant:** Booting a second kernel inside the same `xnuloader` session crashes immediately on current builds `[VERIFIED: CODE/DTB]`. Always run `./bench fresh` before launching a subsequent `./bench run` (this is handled automatically by `scripts/phone-day.sh`) `[VERIFIED: CODE/DTB]`.

### 3.3 Staged First-Day Defconfig Ladder (`tools/defconfig.py --list`)

Executed manually or automated end-to-end via `make day` (`scripts/phone-day.sh`, which stops at the first failure and saves all logs plus `summary.md` under `logs/day-<TIMESTAMP>/`) `[VERIFIED: CODE/DTB]`:

| Order | `BENCH_DEFCONFIG` | Scope & Driver Profile | Pass Criteria (`tools/logcheck.py`) | Diagnostic Action on Failure |
| :--- | :--- | :--- | :--- | :--- |
| **1** | `phone_first` | `cpus=1`, all phone-specific drivers off, console on GOP framebuffer | `kernel: started`; no panic; clean return to `xnuloader` `[VERIFIED: CODE/DTB]` | Inspect `logs/last.log`: failure before drivers indicates `soc.args`, `io_base`, or `MemoryMapLib` conflict. |
| **2** | `phone_look` | Non-mutating probe (`backlight=1`, `thermal=1`, `ddr=1`, `touchscreen=-1`, `bt=-1`, battery, buttons) | `ok` or `said` across probes, zero `STOPPED` lines `[VERIFIED: CODE/DTB]` | Run `tools/logcheck.py --all logs/last.log` to isolate the exact `STOPPED` line. |
| **3** | `phone_ufs_check` | Compares HakiOS's native UFS driver reads against `UFSDxe` baseline | `Storage (own driver) ok` with `0 NOT THE SAME, 0 failed reads` `[VERIFIED: CODE/DTB]` | Any `DIFFERENT` or `STOP` blocks `phone_perf`; check `cuscoi` UFS PHY/clock nodes in `fdt.dtb` `[UNVERIFIED: NEEDS LOCAL DTB]`. |
| **4** | `phone_ufs_bench` | Queue-depth 1–31 read throughput benchmark | Prints MB/s sweep across queue depths `[VERIFIED: CODE/DTB]` | Informational performance baseline. |
| **5** | `phone_perf` | `cpufreq-epss`, native UFS driver, GPU enabled | `CPU frequency ok`; inspect `cpufreq: group N: the rows' core counts...` `[VERIFIED: CODE/DTB]` | `the hardware is not in charge of its clock` indicates EPSS/PSCI mismatch. |
| **6** | `phone_metal` | GPU (`Adreno`) + Metal (`metal=1`) + Wi-Fi | `GPU ok (A PICTURE DRAWN BY THE GPU IS ON THE PANEL)` `[VERIFIED: CODE/DTB]` | **Caveat:** `cuscoi` uses Adreno 710 (`[UNVERIFIED: NEEDS LOCAL DTB]`); check `gpu=0` fallback if Adreno 710 PM4/GMU lacks support. |
| **6a** | `phone_metal` + `gpu_private=1` | Restricts GPU command ring & fence to privileged accesses (Linux parity) | Same pass criteria as step 6 `[VERIFIED: CODE/DTB]` | Compare logs against step 6; defaults off if 6a fails `[VERIFIED: CODE/DTB]`. |
| **7** | `phone_bt` | Bluetooth UART + firmware (`bt=1` probe → `bt=2` full; fallback `bt_fw=0`) | `Bluetooth controller ok`, `Bluetooth service ok`, `Bluetooth for Darwin ok` `[VERIFIED: CODE/DTB]` | Inspect `bt-uart:` and `bt:` lines + `userland/fw-bt/` filenames (`rampatch`, `nvm`) `[VERIFIED: CODE/DTB]`. |

### 3.4 Log Triage (`tools/logcheck.py`)
After every `./bench run`, `tools/logcheck.py` summarizes each subsystem as `ok`, `STOPPED` (with the offending kernel line), or `disabled` `[VERIFIED: CODE/DTB]`:
```bash
make logcheck                                          # Inspect logs/last.log
python3 tools/logcheck.py --all logs/last.log          # Print full per-driver lines
python3 tools/logcheck.py --against logs/old.log logs/last.log # Diff against previous run
```

---

## 4. Host QEMU Verification (`make qemu` & `make check`)

Before touching physical hardware on `XT2429-2`, validate kernel changes and userland bring-up in QEMU (`build.config.qemu`) `[VERIFIED: CODE/DTB]`:

```bash
# Offline static checks (lint, boards, Kconfig, boot-arg docs, host driver unit tests)
make check

# Boot built kernel in QEMU (runs boot, POST, and SMP tests)
make qemu
# Runs:
#   workbench/qemu_boot_test.sh $(KERNEL)
#   workbench/qemu_post_test.sh $(KERNEL)
#   workbench/qemu_smp_test.sh $(KERNEL)

# Capture QEMU framebuffer (strips QEMU's 4-byte PPM row padding)
tools/qemu/screendump.sh
```

Note that QEMU validates XNU scheduling, APFS/ramfs (`md0`), AMFI (`CS_ADHOC`), `launchd` → lock screen (~12 min in software `gpu=0` `[VERIFIED: CODE/DTB]`), and host driver logic, but has no Qualcomm Adreno GPU, UFS host controller, SPMI, or Haven WDT (`timeout_scale = 20`, `psci_hvc = 1`) `[VERIFIED: CODE/DTB]`.

---

## 5. `return-to-loader` Path & Log / Panic Retrieval

HakiOS eliminates blind reboots by preserving a bidirectional memory/execution bridge between `xnuloader` and XNU (`osfmk/arm64/loader_return.c`) `[VERIFIED: CODE/DTB]`:

```text
XNU (Core 7 A78)                              xnuloader (Core 0 A55, UEFI active)
────────────────                              ────────────────────────────────────
1. Heartbeat loop:
   hv_wdt_pet() ticks XNULIVE!.heartbeat
   every 10 s (SMC 0x86000007 -> 60 s)   ───> Core 0 polls XNULIVE! & streams live logs
                                              every BENCH_FOLLOW=10 s -> <RUN>.live.log
2. Return trigger:
   - loader_return_after=N expires, OR
   - kernel panic() invoked, OR
   - host sends stop command
3. Teardown (loader_return.c):
   - PSCI CPU_OFF on secondary cores
   - Quiesce UFS, GPU, DSPs, DDR votes
   - Linearize 1.5 MiB kernel log buffer
     + panic payload -> PAYLOAD_BASE+0x3F00000
   - dc cvac D-cache clean to PoC
   - Switch to 2-level 1:1 table, MMU off
   - Branch to XNULDRST.loader_return_stub ──> Restores saved UEFI registers (loader_save_ctx)
                                              & returns to USB fastboot server
                                              Host pulls logs/last.log via get_staged
```

### Panic & Hard-Hang Recovery Rules
- **Silent Kernel Hang**: Because `build.config.bench` sets `BENCH_FOLLOW=10` by default `[VERIFIED: CODE/DTB]`, Core 0 periodically harvests the ring buffer over USB into `<RUN>.live.log` (or detects 50 s of heartbeat silence as `OTHER_CPU_HUNG`) `[VERIFIED: CODE/DTB]`.
- **`logdump` Partition Warning on `cuscoi`**: In `Mu-Silicium` (`BootManagerLib/XnuLoader.c`), `FlushLog` attempts to write trailing diagnostic logs to a UFS partition named `logdump` `[VERIFIED: CODE/DTB]`. Motorola `cuscoi` LUN 4 instead uses `logfs` (FAT16, `8 MiB`), `kpan` (`8 MiB`), and `ramdump` (`128 MiB`) `[COMMUNITY: REDDIT/XDA]` ([Martview-Forum](https://www.martview-forum.com/), 2026-03-27). Disable UFS `FlushLog` (or rely strictly on USB `get_staged` / the 1 MiB RAM panic buffer at `PAYLOAD_BASE + 0x03F00000`) until `cuscoi`'s partition table is verified locally `[UNVERIFIED: NEEDS LOCAL DTB]`.

---

## Sources

- [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) — Common kernel, `./bench`, `Kconfig`, and `Makefile` `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `Documentation/porting.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/porting.md) — `tools/boards.py`, `board.dts`/`soc.dtsi`, `conventions.h`, and `make ready`/`./bench` bring-up `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `Documentation/phone-test.ru.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/phone-test.ru.md) — `phone_first` → `phone_bt` test ladder, `./bench fresh` rule, `scripts/phone-day.sh`, and `tools/logcheck.py` `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `build.config.bench`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/build.config.bench) & [`Makefile`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Makefile) — `BENCH_BOARD`, `BENCH_SECS`, `BENCH_FOLLOW`, `make qemu`, `make check` `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `Documentation/darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md) — QEMU lock screen timing and `tools/qemu/screendump.sh` `[VERIFIED: CODE/DTB]`
- [Martview-Forum — Motorola Edge 50 Fusion Android 15 UFS/GPT Dump](https://www.martview-forum.com/) (2026-03-27) — `cuscoi` LUN 4 `logfs` / `kpan` / `ramdump` layout `[COMMUNITY: REDDIT/XDA]`