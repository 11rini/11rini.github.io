# End-to-End Boot Chain on SM7435-AB (`cuscoi` / XT2429-2)

This document specifies the complete execution, memory, and binary-contract pipeline from Qualcomm mask ROM (`PBL`) through Darwin `launchd` for porting iOS 27 (Darwin 27.2, build `24B119`, `xnu-12377.121.6`) via HakiOS onto the **Motorola Edge 50 Fusion** (`XT2429-2` EU/Poland, codename `cuscoi`, Qualcomm Snapdragon 7s Gen 2 / `SM7435-AB`, Adreno 710).

> **Verification Policy:** All `SM7435-AB` / `garnet` addresses and HakiOS loader conventions are cross-referenced against [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) and [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435). Any address, partition offset, or firmware invariant specific to Motorola `cuscoi` that has not yet been dumped from the target device is explicitly flagged `[UNVERIFIED: NEEDS LOCAL DTB]`.

---

## 1. Pipeline Overview (`PBL → XBL → ABL → BootShim → UEFI → xnuloader → XNU → launchd`)

HakiOS boots unmodified Darwin userland binaries by replacing Apple's closed-source `iBoot` with a two-stage open UEFI trampoline (`BootShim` + `Mu-Silicium` or `xnu-opencore` `OpenDuet`) and a freestanding ~4,000-line EFI application (`xnuloader`) `[VERIFIED: CODE/DTB]`. Unlike a traditional OS boot, `xnuloader` **never calls `ExitBootServices()`** `[VERIFIED: CODE/DTB]`; it stays resident on a little Cortex-A55 core to service USB fastboot commands, proxy UFS block I/O through Qualcomm's `UFSDxe`, pet the Gunyah/Haven hypervisor watchdog, and capture XNU's ring-buffered logs upon timed return or panic `[VERIFIED: CODE/DTB]`.

```mermaid
flowchart TD
    PBL["Stage 0: PBL (SM7435-AB Mask ROM)<br/>Checks EDL strap, loads xbl_a from UFS LUN 1"] --> XBL["Stage 1: XBL + Split Firmware<br/>LUN 1: xbl_a, xbl_config_a, shrm_a<br/>LUN 3: uefi_a, tz_a, hyp_a, aop_a"]
    XBL --> ABL["Stage 2: ABL (abl_a, MBM-3.0 Fastboot)<br/>fastboot boot img -> RAM decompression<br/>Does NOT write boot_a/boot_b"]
    ABL --> SHIM["Stage 3: BootShim (BootShim.S + hakios.patch)<br/>Relocates SILICIUM_UEFI.fd -> FD_BASE<br/>Copies 'XNUP' container -> PAYLOAD_BASE"]

    SHIM -->|Path A: Per-device Mu-Silicium| MU["Stage 4A: Mu-Silicium UEFI (cuscoiPkg)<br/>Vendor DXEs (DisplayDxe, UFSDxe)<br/>BootManagerLib/XnuLoader.c"]
    ABL -->|Path B: Generic OpenDuet| DUET["Stage 4B: xnu-opencore (OpenDuet)<br/>ADB-dumped EFI/ + config.plist<br/>Boots loader.efi from RAM"]

    MU --> LOADER["Stage 5: xnuloader (loader.efi, Core 0 A55)<br/>Allocates 64 MiB @ PAYLOAD_BASE<br/>Matches fb_base in platforms[]<br/>Saves UEFI ctx, builds Apple DT + boot_args"]
    DUET --> LOADER

    LOADER -->|PSCI CPU_ON: bootcpu=7 A78| XNU["Stage 6: Darwin XNU (xnu-12377.121.6)<br/>MiniIOMobileFramebuffer, MiniIOSurface<br/>apfs/ramfs (md0), NativeAdreno / Mesa"]
    XNU -->|PID 1 exec| LAUNCHD["Stage 7: Darwin 27.2 Userland (24B119)<br/>launchd -> runningboardd -> backboardd -> SpringBoard"]

    XNU -.->|loader_return_after=N / panic<br/>dc cvac + 1:1 MMU off -> loader_return_stub| LOADER
    LOADER -.->|fastboot get_staged / logdump| HOST["Host USB / UFS Diagnostic Log"]
```

---

## 2. Stage-by-Stage Handoff Mechanics on SM7435-AB

| Stage | Binary / Partition | Execution Core / EL | Primary Responsibilities & Handoff Contract | Verification Tag |
| :--- | :--- | :--- | :--- | :--- |
| **0. PBL** | SM7435-AB Mask ROM | Primary Core / EL3 | Initializes minimal clocks/UFS PHY; checks `USB_BOOT` GPIO for EDL (`0x9008`); verifies signature of `xbl_a` (`LUN 1`) and jumps to XBL. | `[COMMUNITY: REDDIT/XDA]` ([Martview-Forum UFS dump](https://www.martview-forum.com/), 2026-03-27) / `[UNVERIFIED: NEEDS LOCAL DTB]` (`xbl_a.img`) |
| **1. XBL & Split FW** | `xbl_a` (`LUN 1`), `uefi_a`, `tz_a`, `hyp_a`, `aop_a` (`LUN 3`) | Cortex-A55 / EL3→EL2→EL1 | `xbl_a` trains LPDDR4X (`8 GB` or `12 GB` on `cuscoi`), brings up PMICs (`PM6450`/`PM7250B` on `garnet`), loads TrustZone (`tz_a`), Gunyah/QHEE hypervisor (`hyp_a`, Haven WDT), and Motorola's separate `uefi_a` FV before launching `abl_a`. | `[VERIFIED: CODE/DTB]` ([hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435)) / `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi` `fdt.dtb`, `uefi_a.img`) |
| **2. ABL** | `abl_a` (`LUN 3`, `1.00 MiB`, `MBM-3.0-cuscoi`) | EL1 (Qualcomm UEFI client) | Unlocked bootloader exposes `AP Fastboot Flash Mode (Secure)`. On `fastboot boot <image>`, verifies Android boot header (`--header_version`), decompresses gzip kernel payload (`BootShim + UEFI FD + [XNUP]`) into scratch DRAM, appends DTB, and branches to `_Head` with `x0 = DTB_phys`. | `[COMMUNITY: REDDIT/XDA]` ([XDA Edge 50 Fusion Root Thread](https://xdaforums.com/t/motorola-edge-50-fusion-root-xt2429-2.4721162/), 2025-02-27; [Martview-Forum](https://www.martview-forum.com/), 2026-03-27) |
| **3. BootShim** | `BootShim.bin` (~176 B prepended to FD) | EL1 / EL2 (MMU off or 1:1) | Optional Linux ARM64 header (`"ARM\x64"`, `REQUIRES_KERNEL_HEADER=1`) satisfies ABL. Uses PC-relative `adr x1, _Payload` to copy `FD_SIZE` bytes to `FD_BASE` via 16-byte `ldp`/`stp` loops, scans offset `FD_SIZE` for `"XNUP"` (`0x50554E58`), copies `XNUP` to `PAYLOAD_BASE`, cleans D-cache / invalidates I-cache, and executes `br x5` to `FD_BASE`. | `[VERIFIED: CODE/DTB]` ([hakios-uefi/hakios.patch](https://github.com/oosexgang/hakios-uefi/blob/main/hakios.patch), [mkxnuimg.py](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/mkxnuimg.py)) |
| **4A. Mu-Silicium UEFI** | `SILICIUM_UEFI.fd` (`cuscoiPkg`) | Core 0 (A55) / EL1 | Initializes GICv3, Qualcomm timer, USB device controller (`UsbDeviceDxe`), UFS block I/O (`UFSDxe`), and panel GOP (`DisplayDxe`). Patched `BootManagerLib/XnuLoader.c` skips the BDS menu and executes `xnuloader` (`loader.efi`) from memory/FV. | `[VERIFIED: CODE/DTB]` ([Mu-Silicium](https://github.com/Project-Silicium/Mu-Silicium), [docs/uefi-boot.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/uefi-boot.md)) |
| **4B. OpenDuet (`xnu-opencore`)** | `OpenDuet` UEFI + `EFI/` | Core 0 (A55) / EL1 | Alternative host-driven path from [oosexgang/xnu-opencore](https://github.com/oosexgang/xnu-opencore): dumps device metadata over ADB, constructs an Acidanthera-style `EFI/` tree (`config.plist`, `BOOTAA64.EFI`), and boots from RAM without a per-phone `Mu-Silicium` package. | `[VERIFIED: CODE/DTB]` ([oosexgang/xnu-opencore](https://github.com/oosexgang/xnu-opencore)) |
| **5. xnuloader** | `loader.efi` (~68 KiB) | Core 0 (A55) / EL1 (UEFI Boot Services active) | Claims 64 MiB `[PAYLOAD_BASE, PAYLOAD_BASE + 0x04000000)` via `AllocatePages(AllocateAddress)`; identifies `cuscoi` via GOP `fb_base`; saves ~30 UEFI registers via `loader_save_ctx()`; parses Mach-O kernel; builds Apple DT, CHRP NVRAM, and `boot_args`; arms Haven WDT; spawns XNU on `bootcpu=7` (`Cortex-A78`) via PSCI `CPU_ON`. | `[VERIFIED: CODE/DTB]` ([docs/uefi-boot.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/uefi-boot.md), [docs/porting/index.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/porting/index.md)) |
| **6. XNU Kernel** | `mach.development.*` (`xnu-12377.121.6`) | Core 7 (A78 @ 2.40 GHz) → 8 cores (`cpus=8`) | Runs at `KERNEL_VIRT_BASE = 0xFFFFFFF004000000ULL` with `slide = physBase - virtBase`. Initializes `MiniIOMobileFramebuffer`, `MiniIOSurface`, `MiniAppleKeyStore`, `minicrypto`, AMFI (`CS_ADHOC`), APFS/ramfs (`md0`), and `loader_return.c`. | `[VERIFIED: CODE/DTB]` ([hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel), [darwin26-boot.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md)) |
| **7. Userland** | `/sbin/launchd` (Darwin 27.2 `24B119`) | EL0 (`arm64e` / PAC-stripped `arm64` on non-PAC SoCs) | Executes normal boot tasks (`launchd` → `logd`/`notifyd`/`usermanagerd` → `runningboardd` → `backboardd` → `SpringBoard`). Uses `kern.exec_inject` (`DYLD_INSERT_LIBRARIES`) for `libhakios-backlight`, `libhakios-poster`, and `libhakios-sb`. | `[VERIFIED: CODE/DTB]` ([darwin26-boot.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md)) |

### Critical SM7435-AB Architectural Note (PAC & EL2)
Snapdragon 7s Gen 2 (`SM7435-AB`, 4x Cortex-A78 @ 2.40 GHz + 4x Cortex-A55 @ 1.95 GHz `[VERIFIED: CODE/DTB]`) executes Android/UEFI at **EL1** under Qualcomm's Gunyah/QHEE hypervisor (`hyp_a` at EL2) and lacks Apple's ARMv8.3-A Pointer Authentication (`PAC`) runtime keys / PPL integration. Therefore:
1. PSCI calls from `xnuloader` and XNU use `SMC` (`psci_hvc = 0`), never `HVC` `[VERIFIED: CODE/DTB]`.
2. Darwin 27 (`24B119`) `arm64e` Mach-Os and `dyld_shared_cache_arm64e` must be stripped of PAC instructions and re-signed using `arch/arm64/tools/pacstrip` + `darwin/tools/fips26.py` before packaging `[VERIFIED: CODE/DTB]`.

---

## 3. `mkxnuimg.py` Packing & `XNUP` Payload Container Format

### 3.1 Android Boot Image Layout (`mkxnuimg.py`)
`mkxnuimg.py` produces a standard Android boot image (`--header_version 1` on reference `redwood`; check `cuscoi` `vendor_boot_a`/`boot_a` header version `[UNVERIFIED: NEEDS LOCAL DTB]`) structured as `[VERIFIED: CODE/DTB]`:

```text
boot.img (passed to `fastboot boot`)
├── Android Boot Image Header (header_version = 1 or cuscoi-matched)
├── kernel section = gzip(blob, level=6) || device-tree.dtb
│   └── blob:
│       ├── [0x00000000 .. len(BootShim)-1]               BootShim.bin (~176 B)
│       ├── [len(BootShim) .. len(BootShim)+FD_SIZE-1]    SILICIUM_UEFI.fd (exact FD_SIZE)
│       └── [optional]                                    XNUP container (16-byte padded)
└── ramdisk section = empty placeholder ramdisk (from Mu-Silicium/Resources/ramdisk)
```

`mkxnuimg.py` enforces two hard invariants at pack time `[VERIFIED: CODE/DTB]`:
1. `len(fd) == FD_SIZE`
2. `data[:4] == b'XNUP'` and `len(data) <= PAYLOAD_MAX - 0x1000` (Note: `xnuloader` and `docs/uefi-boot.md` reserve the top 1 MiB `0x00100000` of the 64 MiB window for the panic log, bounding practical payloads to **63 MiB** `[VERIFIED: CODE/DTB]`).

### 3.2 `XNUP` Binary Container C Layout
Defined in `xnuloader/mkpayload.py` and parsed by `parse_payload()` in `xnuloader/loader.c` `[VERIFIED: CODE/DTB]`:

```c
#define PAYLOAD_MAGIC 0x50554E58u /* Little-endian "XNUP" */

struct payload_header {
    uint32_t magic; /* Must equal PAYLOAD_MAGIC ("XNUP") */
    uint32_t size;  /* Total byte size of header + all aligned entries + sentinel */
};

struct payload_entry {
    char     name[16]; /* Null-padded ASCII key; name[0] == '\0' terminates list */
    uint32_t size;     /* Exact byte length of entry data */
    uint32_t reserved; /* 0; keeps entry header 24 bytes */
    /* Followed immediately by `size` bytes of data, padded to 16-byte alignment:
     * next_entry_offset = ALIGN_UP(offset + sizeof(struct payload_entry) + size, 16)
     */
};
```

### 3.3 Standard `XNUP` Entry Keys

| `entry.name` | Binary Contents | Consumer & Behavior | Verification Tag |
| :--- | :--- | :--- | :--- |
| `"kernel"` | Uncompressed 64-bit Mach-O XNU kernel (`mach.development.*`) | Parsed for `LC_SEGMENT_64` and `LC_UNIXTHREAD`; copied into `[physBase, physBase + memSize)` with L2 32 MiB alignment. | `[VERIFIED: CODE/DTB]` ([docs/uefi-boot.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/uefi-boot.md)) |
| `"ramdisk"` | Small root APFS image (`root26-darwin.apfs`, ~14.6 MB on Darwin 27) | Placed immediately after kernel segments; attached as `/dev/md0`. (The 4.2 GiB `system27-prune.apfs` is staged separately via `xl ramdisk` or UFS `darwin` partition.) | `[VERIFIED: CODE/DTB]` ([darwin26-boot.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md)) |
| `"cmdline"` | Null-terminated ASCII boot-args string | Copied into `boot_args.commandLine[608]` (e.g., `cpus=8 bootcpu=7 cpufreq=1 gpu=0`). | `[VERIFIED: CODE/DTB]` ([docs/uefi-boot.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/uefi-boot.md)) |
| `"checkpoint"` | ASCII/integer checkpoint ID (e.g., `999` = selftest) | Causes `loader_checkpoint()` in XNU to return early to `xnuloader` for bisection testing. | `[VERIFIED: CODE/DTB]` |
| `"usb"` | Presence flag (empty or 1-byte marker) | Instructs `xnuloader` to enter its resident USB fastboot server (`fb_command()`) instead of immediately one-shot booting `kernel`. | `[VERIFIED: CODE/DTB]` ([docs/install.md](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/install.md)) |

---

## 4. 64 MiB Payload Region + 1 MiB Panic Log Layout

`BootShim` and `xnuloader` coordinate via a shared physical base `PAYLOAD_BASE` and total reservation size `PAYLOAD_MAX_SIZE = 0x04000000` (64 MiB) `[VERIFIED: CODE/DTB]`.

| Address Offset from `PAYLOAD_BASE` | Size | Region | Ownership & Safety Semantics |
| :--- | :--- | :--- | :--- |
| `+0x00000000` .. `+0x03EFFFFF` | `63 MiB` (`0x03F00000`) | **Primary `XNUP` Payload Window** | Initialized by `BootShim` (from `boot.img`), loaded from `\EFI\hakios\payload.bin` on ESP, or overwritten via `fastboot stage payload.bin`. If a file read fails mid-transfer, `xnuloader` wipes the `"XNUP"` magic so a truncated payload never boots `[VERIFIED: CODE/DTB]`. |
| `+0x03F00000` .. `+0x03FFFFFF` | `1 MiB` (`0x00100000`) | **Panic & Return Log Region** | Reserved at the tail of the 64 MiB allocation for panic dumps and return-path diagnostics across resets/returns `[VERIFIED: CODE/DTB]`. |

### 4.1 `PAYLOAD_BASE` Placement Across Devices

| Device / SoC | `FD_BASE` | `FD_SIZE` | `PAYLOAD_BASE` | Status & Verification Tag |
| :--- | :--- | :--- | :--- | :--- |
| POCO X5 Pro 5G (`redwood`, `SM7325`) | `0x9FD00000` | `0x00200000` (2 MiB) | `0xF0000000` | `[VERIFIED: CODE/DTB]` ([mkxnuimg.py](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/mkxnuimg.py)) |
| POCO X6 5G (`garnet`, `SM7435-AB`) | `0xA1000000` | Verify in `garnetPkg` | `0xF4000000` | `[VERIFIED: CODE/DTB]` ([hakios-sm7435 README](https://github.com/JosephMontfort/hakios-sm7435)) |
| Motorola Edge 50 Fusion (`cuscoi`, `SM7435-AB`) | **TBD** (`0xA1000000` candidate) | **TBD** (`0x200000`–`0x300000`) | **TBD** (`0xF0000000` or `0xF4000000` candidate) | `[UNVERIFIED: NEEDS LOCAL DTB]` (`cuscoi/fdt.dtb` `memory` & `reserved-memory` nodes + `uefi_a.img`) |

> **Critical Allocation Rule:** `xnuloader` calls `gBS->AllocatePages(AllocateAddress, EfiLoaderData, 0x04000000 / 4096, &payload_base)` for the **entire 64 MiB** even if the initial `XNUP` is smaller or absent `[VERIFIED: CODE/DTB]`. If `Mu-Silicium` `MemoryMapLib.c` marks `[PAYLOAD_BASE, PAYLOAD_BASE + 64 MiB)` as reserved (instead of `EfiConventionalMemory`), `AllocatePages` fails and `xnuloader` refuses to load the payload `[VERIFIED: CODE/DTB]`.

---

## 5. `xnuloader` → XNU Handoff Contract & Resident Return Architecture

### 5.1 XNU Memory Window & `boot_args`
`choose_window()` scans the UEFI Memory Map for the largest contiguous `EfiConventionalMemory` region **excluding** `[PAYLOAD_BASE, PAYLOAD_BASE + 64 MiB)` and aligns `physBase` to **32 MiB** (matching ARM64 16 KiB-page L2 block translation granularity) `[VERIFIED: CODE/DTB]`.

```c
/* Contract shared between xnuloader/loader.c and XNU pexpert/arm64 */
#define KERNEL_VIRT_BASE 0xFFFFFFF004000000ULL

struct boot_video {
    uint64_t v_baseAddr;  /* UEFI GOP Mode->FrameBufferBase (must match platforms[].fb_base) */
    uint64_t v_display;   /* Display state flag (1 = active) */
    uint64_t v_rowBytes;  /* PixelsPerScanLine * 4 (32-bpp BGRA/RGBA) */
    uint64_t v_width;     /* 1080 on cuscoi [UNVERIFIED: NEEDS LOCAL DTB] */
    uint64_t v_height;    /* 2400 on cuscoi [UNVERIFIED: NEEDS LOCAL DTB] */
    uint64_t v_depth;     /* 32 (plus rotation/scale metadata) */
};

struct boot_args {
    uint16_t revision;
    uint16_t version;
    uint64_t virtBase;         /* KERNEL_VIRT_BASE */
    uint64_t physBase;         /* 32 MiB-aligned physical base of XNU window */
    uint64_t memSize;          /* Allocated XNU physical window size */
    uint64_t topOfKernelData;  /* End of Mach-O + ramdisk + Apple DT + NVRAM + boot_args */
    struct boot_video Video;
    uint32_t machineType;
    void    *deviceTreeP;      /* Physical pointer to Apple flat Device Tree */
    uint32_t deviceTreeLength;
    char     commandLine[608]; /* Boot arguments (board=, cpus=8, bootcpu=7, etc.) */
    uint64_t bootFlags;
    uint64_t memSizeActual;
};
```

Key synthetic structures placed after the Mach-O segments at `topOfKernelData` `[VERIFIED: CODE/DTB]`:
1. **Apple Flat Device Tree (`deviceTreeP`)**: Constructed using 32-byte property names, 4-byte lengths, and 4-byte aligned values (not Linux FDT). Injects target identity from `xnuloader/identity.h` (e.g., `iPhone10,3` / `D22AP` / `t8015` on non-PAC targets) and overrides `artwork-display-gamut` to `sRGB` (preventing Darwin 10-bit P3 rendering bugs that turn WebViews black) `[VERIFIED: CODE/DTB]`.
2. **Synthetic CHRP NVRAM (`build_nvram_image()`)**: Generates a minimal NVRAM partition with a valid Adler-32 checksum so `IODTNVRAM` initializes cleanly `[VERIFIED: CODE/DTB]`.
3. **Return Ticket (`XNULDRST`) & Heartbeat (`XNULIVE!`)**: `xnuloader` scans the loaded kernel image for the 4-slot magic `XNULDRST` and patches in `loader_return_stub` physical address, checkpoint target, and `slide = physBase - virtBase` `[VERIFIED: CODE/DTB]`.

### 5.2 Multi-Core Resident Supervision & Watchdog Handoff
1. **Core Split**: On Qualcomm SM7435-AB, UEFI boots on Core 0 (`Cortex-A55`). `xnuloader` saves ~30 UEFI CPU/GIC registers (`TTBR0`, `TCR`, `SCTLR`, `MAIR`, `VBAR`, `TPIDR`, `x18`–`x30`) via `loader_save_ctx()`, then calls PSCI `CPU_ON` (`SMC`) to launch XNU on Core 7 (`bootcpu=7`, `Cortex-A78` @ 2.40 GHz) `[VERIFIED: CODE/DTB]`.
2. **Haven Virtual Watchdog (`hv_wdt_pet`)**: Before jumping to XNU, `xnuloader` extends the Qualcomm Haven hypervisor virtual watchdog timeout (`SMC 0x86000007`) to 60 s and appends `hv_wdt_pet=1` to `commandLine` `[VERIFIED: CODE/DTB]`. XNU's `hv_wdt_pet()` thread increments `loader_live.heartbeat` and pets the WDT every 10 s; Core 0 polls `heartbeat` and flags `OTHER_CPU_HUNG` after 50 s of silence (`SILENCE_SECONDS = 50`) `[VERIFIED: CODE/DTB]`.
3. **Orderly Return (`loader_return.c`)**: When `loader_return_after=N` expires (or on kernel panic / host `xl stop`), XNU shuts down secondary cores via PSCI `CPU_OFF`, quiesces peripherals (UFS, Adreno, DSPs, DDR votes), linearizes the 1.5 MiB log buffer (`256 KiB` head + `1 MiB` ring + `dmesg` + panic buffer), flushes D-cache lines with `dc cvac`, enables a 2-level 1:1 page table, disables MMU, and branches to `loader_return_stub`, restoring UEFI so logs can be pulled via `fastboot get_staged log.txt` or flushed to UFS `logdump` `[VERIFIED: CODE/DTB]`.

### 5.3 Darwin 27 (`24B119`) Userland Boot Contract
Once XNU starts PID 1 (`/sbin/launchd`), Darwin 27 requires specific kernel patches (`0013`–`0019`, `0022` in `hakios-xnu-kernel`) `[VERIFIED: CODE/DTB]`:
- **7 GiB Shared Region Ceiling (`0013`)**: Darwin 27's `dyld_shared_cache` ends at `0x30794C000` (+512 MiB slide), requiring a 7 GiB virtual ceiling (up from 6 GiB) `[VERIFIED: CODE/DTB]`.
- **`rd=md0` Concealment (`0009`)**: Hides `rd=md0` from `kern.bootargs` so `launchd` executes normal boot tasks (`keybagd --init`, `usermanagerd --init`) instead of restore mode `[VERIFIED: CODE/DTB]`.
- **`lockdown_mode_state_public` (`0014`) & `posix_spawnattr` (`0016`)**: Satisfies `os_lockdown_mode_enabled()` and Darwin 27's expanded `0x100`-byte `posix_spawnattr` (`logd` crash fix) `[VERIFIED: CODE/DTB]`.
- **`ATTR_CMN_FULLPATH` (`0019`) & `kern.exec_inject` (`0022`)**: Enables canonical paths for LaunchServices (`SpringBoard`) and raises `kern.exec_inject` from 512 to 4096 bytes so `libhakios-backlight`, `libhakios-poster`, and `libhakios-sb` (`STUIStatusBarVisualProvider_Split1125`) load into userland `[VERIFIED: CODE/DTB]`.

---

## 6. How RAM-Only `fastboot boot` Protects Android A/B Partitions

Running HakiOS via `fastboot boot` guarantees zero persistent modification to Android's A/B OS slots (`boot_a`/`boot_b`, `init_boot_a`/`init_boot_b`, `vendor_boot_a`/`vendor_boot_b`, `super`, `vbmeta_a`/`vbmeta_b`) `[VERIFIED: CODE/DTB]`:

1. **Volatile Execution**: `fastboot boot xnu-cuscoi.img` uploads the boot image exclusively into ABL's DRAM scratch buffer without invoking UFS write commands or toggling `active_slot` (`_a`/`_b`) `[VERIFIED: CODE/DTB]`.
2. **In-Memory Root & System Images**: `root26-darwin.apfs` (~14.6 MiB) resides inside the `XNUP` container (`/dev/md0`), while the pruned Darwin 27 system image (`system27-prune.apfs`, ~4.20 GiB, trimmed below fastboot's `0xFFFFFFFF` 8-hex-digit download ceiling) is staged into RAM over USB via `./xl ramdisk` (requires 8 GB or 12 GB RAM SKU on `cuscoi`) `[VERIFIED: CODE/DTB]`.
3. **Reboot Recovery**: Any hard reboot (`Power + Vol-`, `fastboot oem hang` WDT reset, or `./xl reboot`) clears DRAM and immediately restores stock Android from the untouched `boot_a`/`boot_b` slot `[VERIFIED: CODE/DTB]`.
4. **Explicit Write Guardrails (`tools/provenance.allow`)**:
   - **Default RAM-only session**: Zero writes to Android partitions; the only optional flash write is `xnuloader` flushing its few-KB diagnostic log to `logdump` (note: `cuscoi` uses `logfs` / `kpan` / `ramdump` on LUN 4 rather than a partition named `logdump` — verify/disable `FlushLog` in `XnuLoader.c` before first boot `[UNVERIFIED: NEEDS LOCAL DTB]` / `[COMMUNITY: REDDIT/XDA]` ([Martview-Forum](https://www.martview-forum.com/), 2026-03-27)).
   - **Optional Persistent `/private/var` (`ufs_write=1 var_store=1`)**: Blocked by a 3-layer check (`loader.c`, kernel UFS proxy, and `tools/darwin-write.py`) to **only** write to a dedicated partition explicitly named `darwin` (carved from the end of `userdata` via `tools/userdata-carve.py`) and strictly past `BLOCK_WRITE_FIRST` `[VERIFIED: CODE/DTB]`.

---

## Sources

- [oosexgang/hakios-xnu-kernel](https://github.com/oosexgang/hakios-xnu-kernel) — Common XNU Darwin 26/27 kernel port, `xnuloader`, and porting architecture `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `docs/uefi-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/uefi-boot.md) — `XNUP` payload delivery, 64 MiB + 1 MiB panic log region, and `AllocatePages(AllocateAddress)` contract `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `docs/install.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/install.md) — RAM-only `fastboot boot` safety model and A/B partition isolation `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `mkxnuimg.py`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/mkxnuimg.py) — `gzip(BootShim + UEFI FD + XNUP) + DTB` packing logic `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `Documentation/darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md) — Darwin 26 & Darwin 27.2 (`24B119`) bring-up patches (`0013`–`0022`) and `4.20 GB` fastboot ceiling `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-uefi — `hakios.patch`](https://github.com/oosexgang/hakios-uefi/blob/main/hakios.patch) — Shared `BootShim.S` `"XNUP"` relocation and `BootManagerLib/XnuLoader.c` patches `[VERIFIED: CODE/DTB]`
- [oosexgang/xnu-opencore](https://github.com/oosexgang/xnu-opencore) — `OpenDuet` OpenCore-style RAM bootloader alternative `[VERIFIED: CODE/DTB]`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`garnet`) hardware bring-up reference, `0xA1000000` / `0xF4000000` memory window, and `hv_wdt` / `cpus=8` flags `[VERIFIED: CODE/DTB]`
- [Project-Silicium/Mu-Silicium](https://github.com/Project-Silicium/Mu-Silicium) — Upstream Project Mu UEFI framework and `BootShim` `[VERIFIED: CODE/DTB]`
- [XDA Forums — Motorola Edge 50 Fusion `[ROOT] [xt2429-2]`](https://xdaforums.com/t/motorola-edge-50-fusion-root-xt2429-2.4721162/) (2025-02-27) — `XT2429-2` (`cuscoi`) bootloader unlock & `fastboot boot` behavior `[COMMUNITY: REDDIT/XDA]`
- [Martview-Forum — Motorola Edge 50 Fusion Android 15 UFS/GPT Dump](https://www.martview-forum.com/) (2026-03-27) — `cuscoi` UFS LUN 0–5 layout (`xbl_a` on LUN 1, `uefi_a` / `abl_a` on LUN 3, `userdata` / `ramdump` on LUN 4) `[COMMUNITY: REDDIT/XDA]`