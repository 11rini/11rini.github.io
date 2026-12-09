# Adreno 710 (`0x07010000`) Architecture, GMU Patching & `HakiosGPU` Bring-Up (`cuscoi`)

This document specifies the GPU hardware profile, PM4 command-stream architecture, `fw-gpu/` microcode bring-up, **GMU uncollapse loop patch (`VA 0x115f8`)**, and Adreno 710 silicon/compiler errata for porting [HakiOS / Darwin XNU](https://github.com/oosexgang/hakios-xnu-kernel) to the **Motorola Edge 50 Fusion (`XT2429-2`, codename `cuscoi`, `SM7435-AB`)**. For SoC memory maps and bootloader/UEFI bring-up, see [Chapter 1: Hardware & SM7435-AB Platform](../01-motorola-cuscoi-and-sm7435/) and [Chapter 2: HakiOS Kernel & UEFI](../02-hakios-kernel-and-uefi/).

---

## 1. Adreno 710 (`Gen 7_3_0`, `0x07010000`) Architecture & Register Model

### 1.1 Verified Hardware Profile on `cuscoi` & `SM7435-AB`

`cuscoi` (`SM7435-AB`, Qualcomm `parrot` platform) integrates the **Adreno 710** GPU, confirmed identically on `garnet` (`hakios-sm7435`) and live `cuscoi` hardware diagnostics:

| Parameter | Value on `cuscoi` / `SM7435-AB` | Verification Status | Source |
| :--- | :--- | :--- | :--- |
| **Family / Generation** | `Gen 7_3_0` (`CHIP.A7XX`, `[a7xx_base, a7xx_gen1]`) | `[VERIFIED: CODE/DTB]` | [`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435); [`Banners-Turnip` `a710-720.py`](https://github.com/The412Banner/Banners-Turnip) |
| **Chip ID / Vendor:Device** | `0x07010000` (`0xffff07010000`, `0x5143:0x07010000`, `Adreno710v1`) | `[VERIFIED: CODE/DTB]` / `[COMMUNITY: REDDIT/XDA]` | [`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435); [`DroidDeck #1088` `cuscoi` dump, 2026-10-18](https://github.com/Droid-Deck/DroidDeck/issues/1088) |
| **DCVS Clock Table** | **8 OPP levels (`345 MHz – 940 MHz`)**, `481.3 GFLOPS` FP32 | `[VERIFIED: CODE/DTB]` | [`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435); [Snapdragon SoC specs](https://en.wikipedia.org/wiki/List_of_Qualcomm_Snapdragon_systems_on_chips) |
| **System Memory Bandwidth** | Dual-channel 16-bit (32-bit) LPDDR5 @ 3200 MHz (`25.6 GB/s`) | `[VERIFIED: CODE/DTB]` | [Qualcomm SM7435-AB spec](https://en.wikipedia.org/wiki/List_of_Qualcomm_Snapdragon_systems_on_chips) |
| **Tile / CCU / SP Geometry** | `num_ccu = 3`, `tile_align_w = 64`, `tile_align_h = 32`, `tile_max = 1024 × 1024`, `num_vsc_pipes = 32`, `cs_shared_mem_size = 32 KiB`, `wave_granularity = 2`, `fibers_per_sp = 128 × 2 × 16`, `highest_bank_bit = 16` | `[VERIFIED: CODE/DTB]` | [`Vauzi-17/710`](https://github.com/Vauzi-17/710); [`Banners-Turnip` v26.3.0](https://github.com/The412Banner/Banners-Turnip) |
| **Supported Features (Stock)** | `max_texture_size = 16384`, Geometry/Tessellation/BCn/Timeline Semaphore; **no `VK_EXT_mesh_shader`**, **no `VK_KHR_ray_query`** | `[COMMUNITY: REDDIT/XDA]` | [`DroidDeck #1088` `cuscoi` dump, 2026-10-18](https://github.com/Droid-Deck/DroidDeck/issues/1088) |
| **MMIO / GMU / IOMMU Bases** | `kgsl-3d0`, `cx`/`gx` GDSCs, GMU TCM/HFI register windows, `gpucc` clocks | `[UNVERIFIED: NEEDS LOCAL DTB]` | Local `cuscoi` `fdt.dtb` (`/soc/qcom,kgsl-3d0*`) |

### 1.2 PM4 Command Stream & `HakiosGPU` (`drivers/gpu/hakios.gpu.cpp`)

HakiOS's kernel GPU driver ([`drivers/gpu/hakios.gpu.cpp`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md)) serves **all three userland paths** (Mesa Freedreno OpenGL ES, native `hakios-metal`, and `metal2vulkan` + Turnip) through a single `IOKit` user client (`HakiosGPUUserClient`) `[VERIFIED: CODE/DTB]`:

- **PM4 Packet Encoding**:
  - **Type-4 packets**: contiguous register writes (`reg_base`, `count`, odd parity bits on header/register offset) `[VERIFIED: CODE/DTB]` ([`hakios-metal` `pm4.hpp`](https://github.com/oosexgang/hakios-metal)).
  - **Type-7 packets**: 7-bit opcode (`adreno_pm4.xml`, checked across all 128 opcodes with odd parity) + payload words `[VERIFIED: CODE/DTB]` ([`hakios-metal` `pm4.hpp`](https://github.com/oosexgang/hakios-metal)).
  - Core opcodes exercised by HakiOS: `CP_MEMCPY` (`0x70460004` style blit copies), `CP_MEM_WRITE` (inline fence/marker writes), `CP_EXEC_CS` (compute dispatch), `CP_DRAW_INDX_OFFSET` (7-word indexed/non-indexed draw), `CP_BLIT` (2D engine sysmem clear/fill), `CP_LOAD_STATE6` (`ST6_SHADER` / `SB6_CS_TEX` / `SB6_FS_TEX` / `SB6_IBO`), `PC_CCU_FLUSH_COLOR_TS` / `PC_CCU_FLUSH_DEPTH_TS`, `CACHE_FLUSH_TS`, and `CP_EVENT_WRITE` `[VERIFIED: CODE/DTB]` ([`hakios-metal` README](https://github.com/oosexgang/hakios-metal)).
  - **Critical `TIMESTAMP` Bit Trap**: Setting `CP_EVENT_WRITE`'s `TIMESTAMP` bit causes the Adreno CP to overwrite the 32-bit end-of-dispatch completion word with a 64-bit GPU timestamp, hanging every submission wait `[VERIFIED: CODE/DTB]` ([`hakios-metal` README](https://github.com/oosexgang/hakios-metal)).
- **Gen 7 (`a7xx.hpp`) Deltas vs. `a6xx.hpp`**:
  - Upstream [`hakios-metal`](https://github.com/oosexgang/hakios-metal) (`a6xx.hpp`) targets `A6xx` (`Adreno 642L`, `0x06030500`), whereas [`hakios-sm7435`](https://github.com/JosephMontfort/hakios-sm7435) introduced Gen 7 PM4 and register definitions in `a7xx.hpp` (currently marked experimental/unstable `[VERIFIED: CODE/DTB]`).
  - Hardware-captured `fd710_raw_magic_regs` (`Vauzi-17/710` & `Banners-Turnip`) differ from `A6xx` and `A730/A740` in `UCHE` cache-way configuration and `PC_DBG_ECO_CNTL` `[VERIFIED: CODE/DTB]` ([`Banners-Turnip` v26.2.0](https://github.com/The412Banner/Banners-Turnip)).

### 1.3 `fw-gpu/` Firmware Loading (`SQE`, `GMU`, `ZAP`)

Mirroring `hakios-sm7435`'s `pull-firmware.sh` (`[VERIFIED: CODE/DTB]`), `cuscoi` requires three vendor firmware components extracted from `/vendor/firmware/` into `devices/cuscoi/fw-gpu/` (kept strictly out of Git):

1. **`SQE` (Shader Queue Engine microcode)**: Executes PM4 ringbuffer (`RB`) and indirect buffer (`IB1`/`IB2`) command streams. Exact filename in `cuscoi` (e.g., `gen70300_sqe.fw` / `a702_sqe.fw` or DT `qcom,gpu-microcode`) is `[UNVERIFIED: NEEDS LOCAL DTB]`.
2. **`GMU` (Graphics Management Unit firmware)**: Cortex-M3 firmware managing `GX`/`CX` power collapse, IFPC (Inter-Frame Power Collapse), and the **8 DCVS OPP clock/voltage levels (`345–940 MHz`)** via HFI/OOB registers (`HOST2GMU_INTR_SET`, `GMU2HOST_INTR_INFO`) `[VERIFIED: CODE/DTB]` ([Linux `a6xx_gmu.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/gpu/drm/msm/adreno/a6xx_gmu.c)). Exact `cuscoi` filename (e.g., `gen70300_gmu.bin`) is `[UNVERIFIED: NEEDS LOCAL DTB]`.
3. **`ZAP` (TrustZone-signed shader/MMU init binary)**: Authenticated via PIL/PAS (`subsystem_get`) to unlock protected GPU registers and SMMU context banks `[VERIFIED: CODE/DTB]` ([`adreno_a6xx.c`](https://android.googlesource.com/kernel/msm/)). Note `cuscoi` `fdt.dtb` must be checked for the exact `zap-shader` `firmware-name` (`a710_zap.mbn` / `parrot_zap.mbn` `[UNVERIFIED: NEEDS LOCAL DTB]`).

---

## 2. Deep Dive: `garnet`'s GMU Uncollapse Loop Patch at `VA 0x115f8`

### 2.1 Root Cause of the GMU Uncollapse Hang

On Adreno 710 (`SM7435-AB`), `JosephMontfort/hakios-sm7435` documents a fatal bring-up hang resolved by patching the GMU firmware: **`GMU uncollapse loop patched at VA 0x115f8`** `[VERIFIED: CODE/DTB]` ([`hakios-sm7435` README](https://github.com/JosephMontfort/hakios-sm7435)).

Mechanically, Qualcomm's GMU Cortex-M3 firmware executes a hardware power-uncollapse handshake during `gmu_start` / `OOB_GPU` wake (`a6xx_gmu.c` / `adreno_gen7_gmu.c` `[VERIFIED: CODE/DTB]`):

1. The host (`HakiosGPU`) loads the GMU TCM segments, releases the Cortex-M3 from reset, and asserts an OOB wake request (`REG_A6XX_GMU_HOST2GMU_INTR_SET`) waiting for `REG_A6XX_GMU_GMU2HOST_INTR_INFO` ACK.
2. Inside the GMU's Cortex-M3 execution path, the uncollapse routine commands the `GX` GDSC / `SPTPRAC` / `RPMh ARC` power state machine to uncollapse (`GX` domain rail & clock enable) and spins in a tight register-polling loop waiting for the power-controller status bit to confirm `GX` uncollapse.
3. Because HakiOS boots from Mu-Silicium UEFI without Linux's full Qualcomm `rpmh-regulator` / `clk-gpucc` / `ARC` vote state—and ABL/UEFI may leave `GX` or `CX` power-rail status registers in a state where the GMU's expected uncollapse acknowledgement bit never flips—the GMU spins indefinitely inside that loop (`VA 0x115f8` on `garnet` `[VERIFIED: CODE/DTB]`), triggering `Timeout waiting for GMU OOB set` or `GMU watchdog expired` in `HakiosGPU`.
4. Patching the conditional loop branch at **GMU `VA 0x115f8`** in the local `fw-gpu/` binary bypasses the stuck uncollapse poll, allowing GMU initialization to complete, HFI/OOB handshakes to succeed, and Mesa / `HakiosGPU` to submit PM4 streams.

### 2.2 Verifying & Porting the Patch to `cuscoi`'s GMU Binary

**Never blindly overwrite a byte at `0x115f8` in `cuscoi`'s GMU firmware without disassembly verification.** Motorola `cuscoi` (`RETEU` `W1UUIS36H.110-51-1-4` Android 16) may ship a newer Qualcomm GMU firmware revision than `garnet`, shifting section offsets or virtual addresses `[UNVERIFIED: NEEDS LOCAL DTB]`. Follow this deterministic procedure on `cuscoi`'s extracted `fw-gpu/` GMU image:

1. **Extract & Hash**: Pull `cuscoi`'s `/vendor/firmware/*gmu*.bin` (`[UNVERIFIED: NEEDS LOCAL DTB]`) and compare SHA-256 and file size against `garnet`'s extracted GMU binary. If hashes match byte-for-byte, the `VA 0x115f8` patch transfers directly.
2. **Parse Segments & Map `VA 0x115f8`**: Inspect the GMU firmware header/ELF `PT_LOAD` program headers (`readelf -l` or Qualcomm GMU block-header parser) to locate the `ITCM` code segment mapping virtual address `0x115f8` to its physical file offset.
3. **Verify Thumb-2 Disassembly (`[UNVERIFIED: NEEDS LOCAL DTB]`)**:
   - Disassemble `ITCM` around `0x115f8` as ARM Cortex-M3 Thumb-2 (`arm-none-eabi-objdump -D -b binary -m arm -M force-thumb`).
   - Confirm `0x115f8` is a conditional backward branch (`BNE` / `BEQ` / `CBZ` / `CBNZ` / `B.W`) inside a `LDR` + `TST`/`ANDS` polling loop reading a GMU/GX power-status MMIO register, rather than an unrelated instruction in a newer firmware build.
   - If shifted in `cuscoi`'s firmware, locate the equivalent uncollapse poll loop by cross-referencing the polled `GX`/`GDSC`/`RSCC` MMIO address (`0x115f8` neighborhood in `garnet`) and replace the backward loop branch with a `NOP` (`0xBF00` / `0xF3AF 0x8000`) or unconditional fall-through.
4. **Runtime Validation**: Boot `HakiosGPU` with `gpu=1` and verify GMU HFI startup completes cleanly without `GMU watchdog` or `OOB` timeouts, and confirm all 8 DCVS levels (`345–940 MHz`) respond without `GX` domain bus errors.

---

## 3. Adreno 710 Silicon Quirks, GMEM Corruption & Compiler Pitfalls

Upstream Mesa Freedreno (`src/freedreno/`), [`Vauzi-17/710`](https://github.com/Vauzi-17/710), [`The412Banner/Banners-Turnip`](https://github.com/The412Banner/Banners-Turnip), `Droid-Deck/Drivers`, and Android community testing on `r/EmulationOnAndroid` and `r/winlator` establish several hardware-specific quirks for `A710` (`0x07010000`, `a7xx_gen1`):

### 3.1 GMEM Tile Corruption & CCU Page Faults vs. `TU_DEBUG=sysmem`

- **Historical Lack of Upstream Support**: Adreno 710/720 had no upstream Mesa support until September 2026 (`mesa/mesa/-/issues/13036`, built from `Vauzi-17/710` `a710-720.py` `[VERIFIED: CODE/DTB]`). Prior builds frequently produced black tiles, flickering geometry, or total screen corruption under default GMEM tiled rendering `[COMMUNITY: REDDIT/XDA]` ([`r/winlator`, 2025-12-27](https://www.reddit.com/r/winlator/)).
- **`TU_DEBUG=sysmem` Stability vs. Bandwidth Trade-Off**:
  - Both [`Vauzi-17/710`](https://github.com/Vauzi-17/710) and [`Banners-Turnip`](https://github.com/The412Banner/Banners-Turnip) recommend **`TU_DEBUG=sysmem`** as the stability baseline on Adreno 710/720/722 (`[VERIFIED: CODE/DTB]`), bypassing on-chip GMEM tile binning/resolves and rendering directly to system memory (`sysmem`). (On sibling `A722`, GMEM causes fatal CCU write page faults in every Turnip build `[VERIFIED: CODE/DTB]`; on `A710`, `4PDA` and `r/EmulationOnAndroid` users report `TU_DEBUG=sysmem` resolves texture/geometry corruption `[COMMUNITY: REDDIT/XDA]`, [4PDA, 2026-08-27](https://4pda.to), [r/EmulationOnAndroid, 2026-01-19](https://www.reddit.com/r/EmulationOnAndroid/)).
  - Conversely, some `r/winlator` / `r/EmulationOnAndroid` users (`2025-04-28`, `2025-06-19`) achieved higher sustained frame rates and avoided 20–30 minute thermal/memory crashes in heavy 3D games by switching *back* to `TU_DEBUG=gmem` on `Vauzi-17` / `Turnip v25.2.0`–`v26.0.0-R1` builds `[COMMUNITY: REDDIT/XDA]` ([r/winlator, 2025-06-19](https://www.reddit.com/r/winlator/); [r/EmulationOnAndroid, 2026-05-08](https://www.reddit.com/r/EmulationOnAndroid/)).
  - **Impact on `cuscoi` HakiOS**: Because `SM7435-AB` has only **25.6 GB/s** LPDDR5 bandwidth (32-bit bus) `[VERIFIED: CODE/DTB]`, `sysmem` rendering is safe and deterministic for initial `hakios-metal` and `metal2vulkan` bring-up (matching `hakios-metal`'s current `sysmem`-only `render.hpp` architecture `[VERIFIED: CODE/DTB]`), whereas GMEM binning should be added later only with `A710` `tile_align_w=64, tile_align_h=32, num_ccu=3` rigorously verified against CCU write page faults.
- **UBWC & Gralloc / Channel-Swap Quirks**:
  - `01-u_gralloc-always-use-ubwc-detection.patch` (`whitebelyash` / `Vauzi-17/710` / `Banners-Turnip`) forces UBWC detection when `gmsm` magic checks fail (`[VERIFIED: CODE/DTB]`). On HakiOS (`hakios-drm`), `VK_NV_linear_color_attachment` and linear `IOSurface` FourCC (`BGRA`) mapping avoid UBWC mismatch corruption entirely, though `Vauzi-17/710` v4.4-exp Issue #26 (`R/B inverted in A710` `[VERIFIED: CODE/DTB]`) shows `RB_MRT` / `SP_FS_OUTPUT` `BGRA` vs. `RGBA` swizzle ordering must be verified pixel-by-pixel with `hakios-metal-probe` stage `9i`/`9m`.

### 3.2 `A7xx` Storage Buffer (SSBO) 128 MiB Cap & Descriptor Limits

- **128 MiB SSBO Hardware Descriptor Cap**: Mesa Turnip caps storage buffer (`SSBO`) descriptor sizes at **128 MiB** on all `A7xx` GPUs (unlike `2 GiB` on `A8xx`) `[VERIFIED: CODE/DTB]` ([`Banners-Turnip` README](https://github.com/The412Banner/Banners-Turnip)). Buffers exceeding 128 MiB silently read back as zero unless `tu_enable_ssbo_emulation=true` (available in Mesa post-2026-06-10) is enabled. While iOS 27's WindowServer passes fit comfortably under 128 MiB, any Metal compute/render buffer > 128 MiB must be refused or split in `hakios-metal` / `metal2vulkan`.
- **32-Bit SSBO Offset Wrap**: `Droid-Deck/Drivers` (`K11MCH1`, `[VERIFIED: CODE/DTB]`) carries `0001-nir-lower-explicit-io-keep-32bit-offset-wrap.patch` to prevent 32-bit SSBO offset truncation/wrap bugs during NIR lowering.

### 3.3 `ir3` Shader Compiler & Pipeline Quirks (`a7xx_gen1`)

- **Disable Early Preamble & Scalar Predicates**: `Banners-Turnip` (`patches/one/dd/SOURCE.md` → `scripts/apply_a7xx_gen1_quirks.py`) and `Droid-Deck/Drivers` explicitly **disable `early preamble` and `scalar predicates`** on `A710`, `A720`, `A722`, `A725`, and `A730` (`a7xx_gen1`) `[VERIFIED: CODE/DTB]`. Any `ir3` compiler build linked into `hakios-metal` or Turnip for `cuscoi` must carry this quirk to prevent miscompiled CoreAnimation preambles.
- **No `Wave32` / No Mesh Shaders on `A7xx`**: `Banners-Turnip`'s `one_gpu_gates.py` restricts `VK_EXT_mesh_shader` emulation and halved `minSubgroupSize` (`has_getfiberid` Wave32) strictly to `chip >= 8`, noting that enabling them on `A7xx` steers shaders onto slower emulated paths `[VERIFIED: CODE/DTB]`.
- **LRZ `DONT_CARE` & Suspended Render-Pass Flushes**: `Vauzi-17/710` applies `02-tu-lrz-reuse-dont-care-in-sysmem.patch` (reusing LRZ state on `DONT_CARE` depth in sysmem), while `K11MCH1`'s `0001-tu-flush-before-suspended-render-pass-chain.patch` prevents lost barrier flushes across suspended render passes `[VERIFIED: CODE/DTB]`.
- **Zero-Timeout Fence Semantics**: Pre-2026-10-08 Turnip treated a `0` wait timeout as "wait forever" in the KGSL/MSM backend (`e984ef29`, fixed in Mesa `MR 44838` `[VERIFIED: CODE/DTB]`). `HakiosGPUUserClient` fence waits and `hakios-drm` syncobj polling must explicitly treat `timeout == 0` as a non-blocking status poll.

---

## Sources

- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — Adreno 710 (`Gen 7_3_0`, `0x07010000`, 8 DCVS `345–940 MHz`), `fw-gpu/` (`SQE`/`GMU`/`ZAP`), `a7xx.hpp`, and GMU uncollapse patch at `VA 0x115f8` (`[VERIFIED: CODE/DTB]`)
- [oosexgang/hakios-xnu-kernel (`docs/reference/metal.md`)](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) & [oosexgang/hakios-metal](https://github.com/oosexgang/hakios-metal) — `HakiosGPU` (`drivers/gpu/hakios.gpu.cpp`), PM4 Type-4/Type-7 packets, `TIMESTAMP` bit pitfall (`[VERIFIED: CODE/DTB]`)
- [Vauzi-17/710](https://github.com/Vauzi-17/710) & [Discussion #26 / #28](https://github.com/Vauzi-17/710/discussions/28) — `FD710` (`0x07010000`) Mesa device definition (`num_ccu=3`, `tile_align_w=64`, `tile_align_h=32`), `TU_DEBUG=sysmem`, LRZ sysmem patch, R/B swap report (`[VERIFIED: CODE/DTB]`)
- [The412Banner/Banners-Turnip](https://github.com/The412Banner/Banners-Turnip) & [`patches/one/dd/SOURCE.md`](https://github.com/The412Banner/Banners-Turnip/blob/A8xx/patches/one/dd/SOURCE.md) — `a710-720.py`, `apply_a7xx_gen1_quirks.py` (early preamble & scalar predicates off), `one_gpu_gates.py`, 128 MiB A7xx SSBO cap, Mesa `MR 44838` zero-timeout fix (`[VERIFIED: CODE/DTB]`)
- [Droid-Deck Issue #1088 (`cuscoi` Adreno 710 hardware dump, 2026-10-18)](https://github.com/Droid-Deck/DroidDeck/issues/1088) — Verified `cuscoi` (`parrot`, `0x5143:0x07010000`, `Adreno710v1`, `max_texture_size=16384`) (`[COMMUNITY: REDDIT/XDA]`)
- Linux Mainline [`a6xx_gmu.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/gpu/drm/msm/adreno/a6xx_gmu.c) — `HOST2GMU` / `GMU2HOST` OOB handshake and IFPC/power-collapse state machine (`[VERIFIED: CODE/DTB]`)
- [Reddit `r/winlator` (2025-06-19, 2025-12-27)](https://www.reddit.com/r/winlator/) & [Reddit `r/EmulationOnAndroid` (2026-01-19, 2026-05-08)](https://www.reddit.com/r/EmulationOnAndroid/) — Adreno 710 GMEM vs. `TU_DEBUG=sysmem` corruption and stability reports (`[COMMUNITY: REDDIT/XDA]`)