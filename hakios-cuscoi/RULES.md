# Porting Documentation & Evidence Rules

> **Scope:** iOS 27 (HakiOS / Darwin XNU) → Motorola Edge 50 Fusion (EU/Poland `XT2429-2`, codename `cuscoi`, Snapdragon 7s Gen 2 / `SM7435-AB` / Adreno 710)

All contributors and autonomous agents authoring or updating documentation in this repository MUST strictly adhere to the following rules.

---

## 1. Target Disambiguation

- **Target Hardware:** Strictly target the **EU/Poland `XT2429-2`** variant (codename `cuscoi`, SoC `SM7435-AB`, Snapdragon 7s Gen 2, Adreno 710).
- **Forbidden Cross-Contamination:** **NEVER** confuse, merge, or assume parity with the **Latin America `XT2429-1`** variant (codename `cusco`, SoC `SM6450`, Snapdragon 6 Gen 1).
- Every SoC, DTS, partition, and peripheral reference must explicitly confirm applicability to `cuscoi` (`XT2429-2` / `SM7435-AB`).

---

## 2. 3-Tier Evidence Tagging

Every non-obvious IC, register address, memory map entry, clock/regulator rail, or technical claim **MUST** carry one of the following inline tags:

| Tag | Meaning | Required Provenance |
| :--- | :--- | :--- |
| `[VERIFIED: CODE/DTB]` | Confirmed directly in kernel source, device tree (`.dts`/`.dtsi`), `deviceinfohw` dump, or HakiOS repository | Direct clickable link to commit/file/line or dump artifact |
| `[COMMUNITY: REDDIT/XDA]` | Reported by community in Reddit threads, XDA posts, or GitHub issues | Exact clickable URL **and** post/report date (`YYYY-MM-DD`) |
| `[UNVERIFIED: NEEDS LOCAL DTB]` | Not confirmed in public sources | Exact on-device partition, sysfs node, or file path to inspect locally (e.g., `vendor_boot`, `/proc/device-tree/...`) |

---

## 3. Zero Silent Guessing

- **NEVER** copy a POCO X6 5G (`garnet`) peripheral (display panel, touch IC, audio amplifier, fingerprint IC, haptic driver/motor, PMIC rail, or camera sensor) onto `cuscoi` without explicit proof tagged `[VERIFIED: CODE/DTB]`.
- Shared SoC (`SM7435-AB`) does **not** imply shared board-level BOM, GPIO routing, I2C/SPI bus topology, or panel timings.
- Any unconfirmed peripheral must be explicitly marked `[UNVERIFIED: NEEDS LOCAL DTB]` with the exact inspection target.

---

## 4. Citations & Sources

- **Inline Provenance:** Every table row, register/address block, and major technical claim **MUST** include a clickable Markdown link to its source.
- **Mandatory Footer:** Every documentation file **MUST** end with a `## Sources` section listing all referenced repositories, dumps, datasheets, and threads.

---

## 5. Engineering Density

- **Zero Fluff:** No conversational filler, no introductory platitudes, no speculative prose.
- **Zero TODO Stubs:** Do not leave `TODO`, `TBD`, or empty placeholder prose. Unknowns must be structured as `[UNVERIFIED: NEEDS LOCAL DTB]` entries with concrete verification targets.
- **Structured Formats:** Prefer Markdown tables, register/memory address maps, DTS/C snippets, and Mermaid architecture/sequence diagrams over narrative paragraphs.

---

## Sources

- [Repository Master Hub](./docs/INDEX.md)
