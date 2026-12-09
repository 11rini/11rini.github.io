# 03 — Qualcomm Venus Hardware Video Codecs & Darwin `VideoToolbox` Bridge

This document specifies how XNU boots and drives the **Qualcomm Venus / VPU 2.0 (`qcom-iris`)** hardware video decoder and encoder on the Motorola Edge 50 Fusion (`cuscoi`, `SM7435-AB` / `parrot`), and how those hardware queues map into iOS 27's **`VideoToolbox.framework`** so `4K` recording, `120/240 fps` slow-motion encoding, HEIC tile snapshots, and hardware video playback run with minimal Kryo CPU load.

Cross-references to earlier chapters:
- `SM7435-AB` TrustZone SCM calls (`qcom_scm_pas_*`), `apps_smmu` IOMMU domains, and `video_cc` clocks: [`../01-motorola-cuscoi-and-sm7435/`](../01-motorola-cuscoi-and-sm7435/)
- `MiniIOSurface` physical memory descriptors and zero-copy buffer sharing: [`../03-display-and-adreno-gpu/`](../03-display-and-adreno-gpu/)
- Thermal throttling (`TSENS`) considerations when offloading video from CPU: [`../04-touch-audio-haptics-and-pmic/`](../04-touch-audio-haptics-and-pmic/)
- Upstream RDI camera frames (`NV12` / `P010`) entering `AVAssetWriter` / `CMPhoto`: [`./01-camera-rdi-frontend-and-sensors.md`](./01-camera-rdi-frontend-and-sensors.md), [`./02-adreno-softisp-hdrplus-and-avfoundation.md`](./02-adreno-softisp-hdrplus-and-avfoundation.md)

---

## 1. Why Hardware `VideoToolbox` Offload Is Mandatory on iOS 27

Community bring-up of iOS 27 on Qualcomm Android hardware (`OneiOS` and `UniXNU` `[VERIFIED: CODE/DTB]`) established two hard userland dependencies on hardware video codecs:

1. **HEIC Widget & Snapshot Rendering (`CMPhoto` Error `-12900`)**:
   iOS 27 renders home-screen widgets and app switcher snapshots as HEIC images via `CMPhoto`, which invokes `VideoToolbox` for a hardware **HEVC (`'hvc1'`)** encoder (`[VERIFIED: CODE/DTB]`, [OneiOS / iOSOnAnd `video-encode` notes](https://github.com/akshaynexus/OneiOS)). Without a working hardware HEVC `VTCompressionSession` (including iOS 27's **tile session** selectors `ests`, `epti`, `etil`, `ecti`), `CMPhotoCompressionSessionAddImage` fails with `-12900` and widgets stay solid white `[VERIFIED: CODE/DTB]`.
2. **Thermal & Real-Time `120/240 fps` Recording Headroom**:
   Falling back to software `libx264`/HEVC decode/encode on `SM7435-AB`'s `4× Cortex-A78 + 4× Cortex-A55` cores (`[VERIFIED: CODE/DTB]`) cannot keep up with `1080p@120` or `720p@240` slow-motion capture and causes severe SoC heating (as measured on OneiOS `v0.1.40` before enabling hardware video decode, where software decode contributed to `95 °C` thermal throttling `[VERIFIED: CODE/DTB]`, [`akshaynexus/OneiOS`](https://github.com/akshaynexus/OneiOS)).

---

## 2. Booting Qualcomm `SM7435-AB` (`parrot`) Venus / VPU 2.0 Firmware

### 2.1 `parrot` Video Subsystem Topology & Firmware (`vpu20_1v.mbn`)

Qualcomm `SM7435-AB` / `SM6450` (`parrot`) shares the VPU 2.0 (`Iris 2` / `vpu-2.0`) video engine family used on `SM7325` (`sc7280`) and `QCS6490` `[VERIFIED: CODE/DTB]` ([Qualcomm Linux Video Guide](https://docs.qualcomm.com/), [`sm7325-nothing-spacewar.dts`](https://git.zx2c4.com/wireguard-linux/tree/arch/arm64/boot/dts/qcom/sm7325-nothing-spacewar.dts)):
- **Downstream Motorola Driver**: Built out-of-tree from [`MotorolaMobilityLLC/vendor-qcom-opensource-video-driver`](https://github.com/MotorolaMobilityLLC/vendor-qcom-opensource-video-driver) with `CONFIG_MSM_VIDC_V4L2=m` and `mmrm-driver/Module.symvers` (`[VERIFIED: CODE/DTB]`, [`W1VT36H.22-20.txt`](https://github.com/MotorolaMobilityLLC/readme/blob/master/W1VT36H.22-20.txt)), including `parrot`-specific commits (such as `video: driver: parrot: add 120fps support for VP9 decoder` `[VERIFIED: CODE/DTB]`).
- **Firmware Binary**: Qualcomm VPU 2.0 platforms load the unified signed ELF/MBN **`vpu20_1v.mbn`** (or split `venus.mdt` + `.b00`–`.b0n` on older Venus gens) from `/vendor/firmware/` (`[VERIFIED: CODE/DTB]`, [Qualcomm Linux Video Guide](https://docs.qualcomm.com/)). The exact `cuscoi` firmware filename (`vpu20_1v.mbn` vs `vpu20_4v.mbn`), MMIO base address (typically `0xaa00000` on `sc7280`/`qcm6490`/`parrot` `[VERIFIED: CODE/DTB]`), IRQ number, and `video_cc` clock/GDSC list must be verified locally `[UNVERIFIED: NEEDS LOCAL DTB]` (from `cuscoi` `dtbo.img` / `parrot-video.dtsi` and `/vendor/firmware/vpu20_*.mbn`).

### 2.2 TrustZone PAS Authentication & Bring-Up Sequence

Modeled directly on mainline Linux [`drivers/media/platform/qcom/venus/core.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/media/platform/qcom/venus/core.c) and [`firmware.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/media/platform/qcom/venus/firmware.c) (`[VERIFIED: CODE/DTB]`), XNU's `hakios.venus` kext executes the following bring-up sequence:

```text
┌──────────────────┐   1. Load MDT/MBN    ┌─────────────────────────────────┐
│ vpu20_1v.mbn     │─────────────────────▶│ XNU carveout (phys_base, size)  │
│ (/vendor/fw/)    │                      └────────────────┬────────────────┘
└──────────────────┘                                       │ 2. SMC PAS Calls
                                                           ▼
┌──────────────────┐   3. Ungate Clocks   ┌─────────────────────────────────┐
│ QTEE TrustZone   │◀─────────────────────│ qcom_scm_pas_init_image(pas_id) │
│ (Auth & Reset)   │                      │ qcom_scm_pas_mem_setup()        │
└────────┬─────────┘                      │ qcom_scm_pas_auth_and_reset()   │
         │ 4. Core Ready                  └─────────────────────────────────┘
         ▼
┌──────────────────┐   5. HFI Handshake   ┌─────────────────────────────────┐
│ Venus VPU 2.0    │◀────────────────────▶│ IFACEQ_CMD / MSG / DBG + SFR    │
│ (0xaa00000 MMIO) │   AXI + apps_smmu    │ HFI_CMD_SYS_INIT (0x10001)      │
└──────────────────┘                      └─────────────────────────────────┘
```

1. **Power & Clock Ungating (`core_power_on`)**:
   Enable the `VENUS_GDSC` / `MVDO_GDSC` power domains, ungate `video_cc_venus_ctl_clk`, `video_cc_vcodec0_clk`, and AHB/AXI NOC clocks (`[VERIFIED: CODE/DTB]`, `venus/pm_helpers.c`).
2. **ELF/MBN Loading & TZ PAS Verification**:
   Map a physically contiguous carveout region (must align with `cuscoi` reserved-memory `venus_region` in DTB `[UNVERIFIED: NEEDS LOCAL DTB]`), parse the ELF program headers from `vpu20_1v.mbn`, copy `PT_LOAD` segments into the carveout, and execute Qualcomm SCM PAS calls:
   - `qcom_scm_pas_init_image(pas_id, mdt_phys)` (typically `pas_id = 9` for Venus `[VERIFIED: CODE/DTB]`; verify exact `pas_id` in `cuscoi` `parrot-video.dtsi` `[UNVERIFIED: NEEDS LOCAL DTB]`).
   - `qcom_scm_pas_mem_setup(pas_id, mem_phys, mem_size)`
   - `qcom_scm_pas_auth_and_reset(pas_id)` `[VERIFIED: CODE/DTB]`.
3. **`apps_smmu` Context Bank Attachment**:
   Configure the Venus/Iris `apps_smmu` context bank (`[VERIFIED: CODE/DTB]`, [`UniXNU-sheng`](https://github.com/UniXNU)) so the VPU reads/writes `MiniIOSurface` YUV planes and compressed bitstream buffers by IOVA rather than physical contiguous addresses.
   *(Note: Exact `cuscoi` `iommus` stream IDs and `qcom,cb` bank descriptors must be dumped from `cuscoi` `dtbo.img` `[UNVERIFIED: NEEDS LOCAL DTB]`.)*

### 2.3 HFI (Host Firmware Interface) Queues & Session State Machine

Once `auth_and_reset` succeeds, XNU initializes the shared-memory HFI ring queues defined in mainline [`hfi_venus.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/media/platform/qcom/venus/hfi_venus.c) and [`hfi_cmds.h`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/media/platform/qcom/venus/hfi_cmds.h) `[VERIFIED: CODE/DTB]`:

- **4 Shared Ring Queues + Subsystem Failure Reason (`SFR`)**:
  - `IFACEQ_CMD_IDX` (Host → VPU commands: `HFI_CMD_SYS_INIT` `0x10001`, `HFI_CMD_SYS_SESSION_INIT`, `ETB` / `FTB` buffer submissions) `[VERIFIED: CODE/DTB]`.
  - `IFACEQ_MSG_IDX` (VPU → Host responses & `EBD` / `FBD` frame completion events triggered via VPU IRQ).
  - `IFACEQ_DBG_IDX` (Firmware diagnostic strings).
  - `SFR` buffer (captures fatal VPU exception messages on watchdog timeout).
- **Initialization Sequence**:
  `hfi_core_resume(core, true)` (writes queue table base IOVA to Venus wrapper/CSR registers and unmasks HFI IRQ) → `HFI_CMD_SYS_INIT` (`0x10001`) → `HFI_CMD_SYS_SET_RESOURCE` (registering internal scratch/persist buffers) → `HFI_CMD_SYS_GET_PROPERTY` (enumerating H.264, HEVC, VP9 codec profiles & max macroblocks/sec) `[VERIFIED: CODE/DTB]`.

---

## 3. Mapping Venus Queues into Darwin `VideoToolbox`

### 3.1 Darwin Video Acceleration Surface (`AppleVXD393`, `AppleAVE2`, & `AppleVideoToolboxParavirtualizationDriver`)

On iOS, `VideoToolbox.framework` (`VTDecompressionSession` / `VTCompressionSession`) communicates with hardware codecs through two possible IOKit driver interfaces:

1. **Native Apple Silicon IOUserClient Interface**:
   - **Decoder (`AppleVXD393` / `AppleD5500`)**: Accepts compressed `CMBlockBuffer` packets (`AVCC`/`HVCC` NAL units), maps `IOSurface` decode targets (`kAllocMapTypeIOSurface` `[VERIFIED: CODE/DTB]`, [Phrack `AppleVXD393`/`AppleD5500` analysis](https://phrack.org/)), and returns decoded NV12/P010 `IOSurface` frames.
   - **Encoder (`AppleAVE2`)**: Used by `VTCompressionSession` (`Camera.app` video recording, `AVAssetWriter`, `CMPhoto` HEIC). Reference UniXNU `RK3588` reverse-engineering documents that `Open` passes codec type at word offset `+0x10`, `Prepare` carries average bitrate at `+0x1b0`, and `Encode` takes 16-row-aligned NV12 `IOSurface` inputs (`[VERIFIED: CODE/DTB]`, [`UniXNU-orangepi5`](https://github.com/UniXNU)). *(Exact iOS 27 private `AppleAVE2` / `AppleVXD393` struct layouts are not public and must not be assumed without local `VideoToolbox.framework` disassembly `[UNVERIFIED]`.)*
2. **Paravirtualized `VideoToolbox` Interface (`AppleVideoToolboxParavirtualizationDriver`)**:
   - Used cleanly by [`UniXNU-sheng`](https://github.com/UniXNU) (`drivers/QcomIris/kernel/VtHost.cpp` + `IrisMedia.cpp` `[VERIFIED: CODE/DTB]`) and [`OneiOS`](https://github.com/akshaynexus/OneiOS) (`kernel/patches/oneios-hosted/codec/README.md` + `runtime/bridges/encoder` `[VERIFIED: CODE/DTB]`).
   - Apple's own `VideoToolbox.framework` natively probes `AppleVideoToolboxParavirtualizationDriver` in IORegistry (`[VERIFIED: CODE/DTB]`) and speaks a clean, versioned packet protocol (`sendToGuest`) over shared ring queues—avoiding fragile reverse-engineering of undocumented `AppleVXD393`/`AppleAVE2` register blobs!
   - **iOS 27 Tile-Session Requirement**: In iOS 27 (`24A446` / `24B156`), `AppleVideoToolboxParavirtualizationDriver` **must** also advertise and handle VideoToolbox's tile session selectors (**`ests`, `epti`, `etil`, `ecti`**) so `CMPhoto` HEIC grid encoding (`SpringBoard` widgets & `Camera.app` stills) succeeds without `-12900` (`[VERIFIED: CODE/DTB]`, [OneiOS `codec` notes](https://github.com/akshaynexus/OneiOS)).

### 3.2 End-to-End `VideoToolbox` ↔ Venus Translation Layer

Whether implemented via `AppleVideoToolboxParavirtualizationDriver` (recommended for iOS 27 stability) or native `AppleAVE2`/`AppleVXD393` IOUserClient shims, the translation layer (`hakios.venus` + `VtHost`) maps Darwin sessions onto Venus HFI sessions as follows:

#### A. Decode Path (`VTDecompressionSession` → Venus `HFI_SESSION_TYPE_DEC`)

| Darwin `VideoToolbox` Step | Venus HFI / `apps_smmu` Action |
| :--- | :--- |
| `VTDecompressionSessionCreate` (`kCMVideoCodecType_H264` / `kCMVideoCodecType_HEVC`) | Send `HFI_CMD_SYS_SESSION_INIT` (`HFI_VIDEO_DOMAIN_DECODER`, `HFI_VIDEO_CODEC_H264` / `HEVC`). Query `HFI_CMD_SESSION_GET_SEQUENCE_INFO` for DPB count & scratch buffer size. |
| `CMVideoFormatDescription` extradata (`avcC` / `hvcC`) | Convert length-prefixed NALUs to **Annex-B start codes (`00 00 00 01`)** (SPS/PPS/VPS) and submit as first `HFI_CMD_SESSION_EMPTY_BUFFER` (`ETB`). Ensure `dcache` clean/invalidate on extradata & bitstream pages to avoid zeroed ring bytes (`[VERIFIED: CODE/DTB]`, `UniXNU-orangepi5` `d5500` finding). |
| `VTDecompressionSessionDecodeFrame` (`CMSampleBuffer`) | Rewrite frame NALUs to Annex-B, submit `ETB` with `time_stamp_hi/lo` = `CMTime` (µs). Ensure IDR + PPS/SPS precede seek points to prevent blocky I-frames (`[COMMUNITY: REDDIT/XDA]`, [`r/hackios` Nov 7, 2026](https://www.reddit.com/r/hackios/)). |
| Venus `MSG_EVT_SESSION_PORT_SETTINGS_CHANGED` | Reallocate `MiniIOSurface` `DPB` output pool (`NV12` / `P010` 10-bit UBWC/linear, 128-byte aligned), map into `apps_smmu`, and submit `HFI_CMD_SESSION_FILL_BUFFER` (`FTB`). |
| Venus `MSG_SESSION_FILL_BUFFER_DONE` (`FBD`) | Deliver `CVPixelBuffer` (`IOSurface`-backed) straight to `AVSampleBufferDisplayLayer` / CoreAnimation / WebKit with zero CPU copy. |

#### B. Encode Path (`VTCompressionSession` → Venus `HFI_SESSION_TYPE_ENC`)

| Darwin `VideoToolbox` / `Camera.app` Step | Venus HFI / `apps_smmu` Action |
| :--- | :--- |
| `VTCompressionSessionCreate` (`4K@30`, `1080p@60`, `1080p@120`, `720p@240`, or `CMPhoto` HEIC tile) | Open `HFI_SESSION_TYPE_ENC` (`H264` or `HEVC` Main/Main10). Set `HFI_PROPERTY_PARAM_VENC_RATE_CONTROL` (`CBR`/`VBR`), `TARGET_BITRATE`, `PROFILE_LEVEL`, and `HFI_PROPERTY_CONFIG_OPERATING_RATE` (`30` / `60` / `120` / `240`) + `FRAME_RATE` (`[VERIFIED: CODE/DTB]`, `hfi_cmds.h`). |
| Input `CVPixelBuffer` (`'420v'` / `'420f'` `MiniIOSurface` from SoftISP Path A) | Verify 16-row alignment (`ALIGN16(height)`) and `apps_smmu` IOVA mapping; queue directly as `ETB` (`HFI_CMD_SESSION_EMPTY_BUFFER`). |
| Output Bitstream Buffer (`FTB`) | Venus emits Annex-B H.264/HEVC NALUs; `VtHost` converts Annex-B back to length-prefixed `AVCC`/`HVCC` `CMBlockBuffer` (with `kCMSampleAttachmentKey_NotSync` set on non-IDR frames) for `AVAssetWriter` / `mediaserverd` `.mov` muxing. |
| `CMPhoto` HEIC Tile Session (`ests`, `epti`, `etil`, `ecti`) | Open transient `512×512` HEVC Main Intra (`I-frame`, `GOP = 1`) Venus encode session per grid tile, returning raw `hvc1` bitstream tiles directly into `CMPhoto`'s `heic` container `[VERIFIED: CODE/DTB]`. |

### 3.3 Hardening the Shared `VideoToolbox` Queue Against Common Port Bugs

1. **Shared Queue 24-Byte Header Bounds**: Guard all `sendToGuest` / `recvFromHost` queue descriptors against out-of-bounds reads past the 24-byte ring header (fixed in OneiOS `kernel patch 0110`, `51464afb` `[VERIFIED: CODE/DTB]`).
2. **Dynamic Power/Clock Scaling (`HFI_PROPERTY_CONFIG_VENC_PERF_MODE`)**: At `1080p@120` and `720p@240` slow-mo recording, bump `video_cc` OPP to Turbo/Nominal during active encode and drop cleanly to `SVS` / power-collapse (`HFI_CMD_SYS_PC_PREP` `0x10002` `[VERIFIED: CODE/DTB]`) when idle to keep `SM7435-AB` within battery and thermal budgets.

---

## Sources

- **Mainline Linux Qualcomm Venus & Qualcomm Video Docs**: [`drivers/media/platform/qcom/venus/core.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/media/platform/qcom/venus/core.c), [`firmware.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/media/platform/qcom/venus/firmware.c), [`hfi_venus.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/media/platform/qcom/venus/hfi_venus.c), [`hfi_cmds.h`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/media/platform/qcom/venus/hfi_cmds.h), [Qualcomm Linux Video Guide (`vpu20_1v.mbn`)](https://docs.qualcomm.com/), [`sm7325-nothing-spacewar.dts`](https://git.zx2c4.com/wireguard-linux/tree/arch/arm64/boot/dts/qcom/sm7325-nothing-spacewar.dts).
- **Motorola `parrot` Video Driver**: [MotorolaMobilityLLC/vendor-qcom-opensource-video-driver](https://github.com/MotorolaMobilityLLC/vendor-qcom-opensource-video-driver), [MotorolaMobilityLLC/kernel-video-devicetree](https://github.com/MotorolaMobilityLLC/kernel-video-devicetree), [MotorolaMobilityLLC/readme (`W1VT36H.22-20.txt`)](https://github.com/MotorolaMobilityLLC/readme/blob/master/W1VT36H.22-20.txt).
- **Darwin `VideoToolbox` / `AppleVXD393` / `AppleAVE2` / `VTPV`**: [akshaynexus/OneiOS (`docs/releases.md`, `kernel/patches/oneios-hosted/codec/`)](https://github.com/akshaynexus/OneiOS), [UniXNU (`sheng` QcomIris `VtHost.cpp` & `orangepi5` `AppleAVE2`/`D5500`)](https://github.com/UniXNU), [SimRun (`docs/remote.md` `VideoToolbox` H.264)](https://github.com/unixzii/SimRun/blob/main/docs/remote.md), [Phrack Magazine: `AppleVXD393` / `AppleD5500`](https://phrack.org/), [`r/hackios` Nov 7, 2026 VideoToolbox H.265 I-frame discussion](https://www.reddit.com/r/hackios/).