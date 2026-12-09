# APFS Storage Modes, Persistent `/private/var`, and `cuscoi` Anti-Brick UFS Safety

This document covers the three storage modes supported by HakiOS on Qualcomm UFS 2.2 devices (RAM-only ramdisks, mutable `/private/var` via `var_store=1 ufs_write=1`, and dedicated `darwin` partition dual-booting), along with strict anti-brick guardrails tailored to the **Motorola Edge 50 Fusion** (`XT2429-2`, `cuscoi`) 6-LUN UFS layout.

---

## 1. Storage Operating Modes

| Mode | Boot Arguments / Command | Root (`/`) Backing | `/private/var` Backing | Persistence & Risk Profile |
| :--- | :--- | :--- | :--- | :--- |
| **1. Pure RAM-Only** *(Default)* | `./bench enter` → `./bench ramdisk system27-prune.apfs` → `./bench run` | `root26-darwin.apfs` (`/dev/md0`) + staged `system27-prune.apfs` in DRAM `[VERIFIED: CODE/DTB]` | Volatile `1 GiB` memory volume (wiped every reboot) `[VERIFIED: CODE/DTB]` | **Zero OS partition writes.** Rebooting restores stock Android cleanly. |
| **2. RAM System + Persistent `/private/var`** | `ufs=2 ufs_write=1 var_store=1` `[VERIFIED: CODE/DTB]` | Staged in DRAM over USB (`./bench ramdisk`) `[VERIFIED: CODE/DTB]` | Dedicated `darwin` partition (carved from `userdata` tail) `[VERIFIED: CODE/DTB]` | Persists QuartzCore/Metal/Mesa shader caches, Sileo/Procursus packages, and SSH keys across reboots `[VERIFIED: CODE/DTB]`. |
| **3. Installed Dual-Boot** *(Design Model)* | `FLASHBOOT=1`, `tools/darwin-write.py` + inactive A/B boot slot `[VERIFIED: CODE/DTB]` | `darwin` partition on UFS LUN 4 `[VERIFIED: CODE/DTB]` | Journaled data volume inside `darwin` partition `[VERIFIED: CODE/DTB]` | **Not yet validated end-to-end on `cuscoi`.** Requires carving `userdata` and verifying slot switching `[UNVERIFIED: NEEDS LOCAL DTB]`. |

---

## 2. APFS Ramdisk Staging & `var_store=1 ufs_write=1` Mechanics

### 2.1 USB Ramdisk Constraints (`system27-prune.apfs`)
- `root26-darwin.apfs` (~14.6 MiB) is embedded in `XNUP` as `/dev/md0`, while the full Darwin 27 system root (`system27-prune.apfs`, ~4.20 GiB) is uploaded once per session via `./bench ramdisk` `[VERIFIED: CODE/DTB]`.
- **Fastboot 4 GiB Ceiling**: ABL's fastboot download protocol encodes payload size as an 8-hex-digit integer (`0xFFFFFFFF` = `4,294,967,295` bytes). Always build with `mkimage26.py --prune` so `system27-prune.apfs` stays strictly below `4 GiB - 1` (`4.20 GB` decimal) `[VERIFIED: CODE/DTB]`.
- **RAM Requirement**: Staging a 4.2 GiB image + XNU + UEFI + GPU buffers requires `8 GB` or `12 GB` LPDDR4X (`XT2429-2` ships in 8 GB / 12 GB SKUs `[COMMUNITY: REDDIT/XDA]`).

### 2.2 Mutable `/private/var` (`var_store=1 ufs_write=1`)
When `ufs=2` (`UFSDxe` EFI Block I/O proxy) is active alongside `ufs_write=1 var_store=1`:
1. `xnuloader` scans the UFS GPT for a partition **explicitly named `darwin`** `[VERIFIED: CODE/DTB]`.
2. Any write request targeting a partition not named `darwin`—or targeting blocks below `BLOCK_WRITE_FIRST`—is **hard-refused by `loader.c`, the kernel UFS proxy, and `tools/darwin-write.py`** `[VERIFIED: CODE/DTB]`.
3. Every host write via `tools/darwin-write.py` reads blocks back and verifies hashes `[VERIFIED: CODE/DTB]`.
4. Read/write integrity can be audited via `apfs_check=1..8` (which walks every volume entry and compares content hashes) and host tools `tools/ufs-super.py` / `tools/ufs-survey.py` `[COMMUNITY: REDDIT/XDA]`.

### 2.3 Carving the `darwin` Partition (`tools/userdata-carve.py`)
Never use generic partition managers to resize `userdata` blindly:
1. Run `tools/userdata-carve.py` **without `--wipe`** first to print the exact GPT sector geometry and verify what happens to Android's `userdata` `[VERIFIED: CODE/DTB]`.
2. Back up Android `userdata`, GPT header/tail, `boot_a`/`boot_b`, and `vbmeta_a`/`vbmeta_b` off-device and hash twice (`docs/install.md`) `[VERIFIED: CODE/DTB]`.
3. Remember that shrinking Android's `userdata` without reformatting breaks File-Based Encryption (`FBE`) metadata unless executed cleanly with `--wipe` and an Android factory reset `[VERIFIED: CODE/DTB]`.

---

## 3. Anti-Brick Safety Matrix for `cuscoi`'s 6-LUN UFS & Dynamic Partitions

Motorola Edge 50 Fusion (`XT2429-2`) partitions span six UFS LUNs (`SKhynix H9QT1GGCN6X147` 256 GB or `Samsung KM8V9001JM-B813` 128 GB) `[COMMUNITY: REDDIT/XDA]` ([Martview-Forum](https://www.martview-forum.com/), 2026-03-27):

| UFS LUN | Partitions on `cuscoi` (`XT2429-2`) | Protection Tier | Anti-Brick Rule |
| :--- | :--- | :--- | :--- |
| **LUN 0** | `hw`, `ddr`, `gpt` | **CRITICAL (Hard Brick)** | **NEVER WRITE.** Contains DDR training parameters and hardware board info. |
| **LUN 1 & LUN 2** | `xbl_a`/`b`, `xbl_config_a`/`b`, `shrm_a`/`b` | **CRITICAL (EDL Brick)** | **READ-ONLY.** Corrupting both XBL slots forces Qualcomm EDL `0x9008` (which requires signed Motorola firehose programmer). |
| **LUN 3** | `uefi_a`, `tz_a`, `hyp_a`, `abl_a`, `uefisecapp_a`, `vbmeta_a`, `modem_a`, `dsp_a`, `boot_a`, `vendor_boot_a`, `dtbo_a`, `recovery_a` | **HIGH (Slot Brick)** | **NEVER FLASH** during RAM-only bring-up. Always use `fastboot boot`, never `fastboot flash boot_a`. Keep `vbmeta_a` untouched. |
| **LUN 4** | `persist`, `metadata`, `kpan`, `logfs`, `uefivarstore`, `super` (`system_a`/`vendor_a`/`product_a`), `userdata` (`227.88 GiB`), `ramdump` | **MIXED** | **`persist`, `metadata`, `uefivarstore`, `super`: NEVER TOUCH.** `super` holds Android's logical dynamic partitions (`system`, `vendor`, `product`) managed by `lpmake`/fastbootd; writing raw blocks into `super` destroys Android. Only a newly carved `darwin` partition at the tail of `userdata` may ever receive `ufs_write=1`. |
| **LUN 5** | `uefi_b`, `tz_b`, `hyp_b`, `abl_b`, `boot_b`, `vendor_boot_b`, `dtbo_b`, ... | **HIGH (Recovery Fallback)** | **KEEP CLEAN** as your known-good Android fallback slot. |

### `cuscoi`-Specific Flash Safety Checklist
1. **Disable `FlushLog` (`logdump`)**: Upstream HakiOS `XnuLoader.c` writes trailing diagnostic logs to a partition named `logdump` `[VERIFIED: CODE/DTB]`. Because `cuscoi` LUN 4 instead defines `logfs` (FAT16, `8 MiB`), `kpan` (`8 MiB`), and `ramdump` (`128 MiB`) `[COMMUNITY: REDDIT/XDA]`, disable `FlushLog` in `cuscoi`'s `XnuLoader.c` until verified locally `[UNVERIFIED: NEEDS LOCAL DTB]`.
2. **Audit `tools/provenance.allow`**: HakiOS CI enforces a strict allowlist of every binary/script permitted to emit flash-write commands (`tools/provenance.allow`) `[VERIFIED: CODE/DTB]`. Do not introduce ad-hoc `dd` or fastboot flash calls in bring-up scripts.
3. **Never Run `fastboot erase userdata` Without Backup**: `userdata` contains Android apps, photos, and FBE keys; keep `PERSIST=0` (pure RAM-only `./bench`) for all Phase 0–3 kernel bring-up `[VERIFIED: CODE/DTB]`.

---

## Sources

- [oosexgang/hakios-xnu-kernel — `docs/install.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/install.md) — `userdata-carve.py`, `darwin-write.py`, `provenance.allow`, and dual-boot safety model `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `LEGAL.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/LEGAL.md) & [`docs/reference/metal.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/reference/metal.md) — `ufs=2 ufs_write=1 var_store=1` shader cache persistence and write guardrails `[VERIFIED: CODE/DTB]`
- [oosexgang/hakios-xnu-kernel — `Documentation/darwin26-boot.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/darwin26-boot.md) — `mkimage26.py --prune` `4.20 GB` fastboot ceiling `[VERIFIED: CODE/DTB]`
- [JosephMontfort/hakios-sm7435](https://github.com/JosephMontfort/hakios-sm7435) — `SM7435-AB` (`garnet`) `var_store=1 ufs_write=1` mutable `/private/var` verification `[VERIFIED: CODE/DTB]`
- [Martview-Forum — Motorola Edge 50 Fusion Android 15 UFS/GPT Dump](https://www.martview-forum.com/) (2026-03-27) — Exact 6-LUN UFS layout on `XT2429-2` (`cuscoi`) `[COMMUNITY: REDDIT/XDA]`