# Chapter 5.5 — MPSS-to-CPU Always-On PDC Wake Path and False-Wake Storm Suppression

> **Target:** Motorola Edge 50 Fusion (EU/Poland `XT2429-2`, codename `cuscoi`, Qualcomm Snapdragon 7s Gen 2 / `SM7435-AB`, `parrot` platform) running iOS 27 via HakiOS / Darwin XNU (`xnu-12377.121.6`) `[VERIFIED: CODE/DTB]` ([`hakios-xnu-kernel`](https://github.com/oosexgang/hakios-xnu-kernel)).  
> **Prerequisites:** `CXPC` deep sleep (`syssleep=1` in `osfmk/arm64/psci_smp.c`), RPMh, and Qualcomm always-on **PDC (`0x0b220000`)** registers documented in [Chapter 4: SM7435 RPMh, PDC, and Deep Sleep](../04-power-sleep-audio-and-haptics/01-sm7435-rpmh-pdc-and-deep-sleep.md), plus `SMP2P` / `IPCC` / `IPA v5.2` bring-up in [Chapter 5.2](./02-mpss-transport-ipa-and-multi-apn.md).

---

## 1. End-to-End Hardware Wake Path from MPSS to XNU (`CXPC` -> Active)

When XNU enters `CXPC` via `syssleep=1` (`osfmk/arm64/psci_smp.c` powers secondary cores off via PSCI and parks CPU0 in WFI `[VERIFIED: CODE/DTB]`: [`Documentation/drivers.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md)), `VDD_CX` collapses or drops into retention and the GICv3 distributor stops delivering normal APPS interrupts `[VERIFIED: CODE/DTB]` ([`steam-frame-wowlan/TECHNICAL.md`](https://github.com/theTechGoose/steam-frame-wowlan/blob/master/TECHNICAL.md)). Meanwhile, **MPSS (`remoteproc-mss@04080000`) remains powered in DRX/eDRX standby**, monitoring LTE/NR/2G paging occasions.

For an incoming VoLTE SIP `INVITE`, 2G CSFB page, `QMI_WMS` SMS, or cellular TCP push (APNs/VoIP) to wake XNU out of `CXPC`, the signal must traverse a **PDC-mapped interrupt edge**:

```mermaid
sequenceDiagram
    autonumber
    participant Net as Polish MNO (LTE / NR / 2G)
    participant MPSS as SM7435 MPSS (SDR735 + Hexagon)
    participant IPA as IPA v5.2 / GSI (0x03E00000)
    participant IPCC as IPCC + SMP2P (0x0ED18000)
    participant PDC as Always-On PDC (0x0B220000)
    participant GIC as GICv3 + XNU (psci_smp.c / GenericARMPE)

    Note over GIC: XNU in CXPC (syssleep=1, CPUs 1-7 off, CPU0 in WFI)
    Net->>MPSS: Paging / SIP INVITE / MT-SMS / TCP Push (port 5223)
    alt Control-Plane Event (Call / SMS / IMSA)
        MPSS->>IPCC: Write QMI/GLINK FIFO or flip SMP2P bit -> assert IPCC MPROC IRQ
    else Data-Plane Packet (Filtered IPv4/IPv6 TCP)
        MPSS->>IPA: Deliver QMAP frame to AP RX EP 16 (GSI Ch 7)
        IPA->>PDC: Assert IPA_GSI_IRQ (or wakeup IRQ) if packet passes filter
    end
    IPCC->>PDC: Edge-triggered GIC SPI mapped in qcom,pdc-ranges
    PDC->>PDC: AOSS/RPMh power-on sequence -> restore VDD_CX + clocks
    PDC->>GIC: Latch & forward pending SPI to GICv3 Redistributor
    GIC->>GIC: CPU0 exits WFI -> GenericARMPE.cpp -> IOPMrootDomain resume
    GIC->>MPSS: Drain QRTR / GSI Ch 7 -> deliver to CommCenter / apsd
```

### 1.1 Exact `SM7435` Hardware Blocks & Interrupt Mapping

1. **Always-On PDC (`interrupt-controller@b220000`):**
   - Configured in `MontagueP` DTS with `qcom,pdc-ranges` mapping contiguous PDC pin ranges directly to GICv3 SPIs (`[VERIFIED: CODE/DTB]`: [`MontagueP` DTS](https://gitlab.com/Rama-Firmware-Dumps/Xiaomi/garnet/-/blob/missi-user-16-BP2A.250605.031.A3-OS3.0.2.0.WNRCNXM-release-keys/vendor_bootdts/03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts); [Chapter 4 PDC Map](../04-power-sleep-audio-and-haptics/01-sm7435-rpmh-pdc-and-deep-sleep.md)).
   - Every wake-capable modem/IPC line (`ipcc_mproc` `0x0ed18000` for `GLINK`/`SMP2P` `smp2p-modem`, and `qcom,ipa@3e00000` GSI/BAM wake IRQ) must have its corresponding PDC pin enabled in `PDC_IRQ_ENABLE_BANK` (`0x0b220000`) and rising-edge configured in `PDC_IRQ_i_CFG` before CPU0 enters WFI (`[UNVERIFIED: NEEDS LOCAL DTB]` — extract exact `qcom,pdc-ranges` pin-to-SPI tuples for `ipcc_mproc` and `ipa` from `cuscoi`'s `fdt.dtb`).
2. **IPCC (`0x0ed18000`) & `SMP2P` (`smp2p-modem`) Doorbell Path:**
   - When MPSS enqueues a `QMI_VOICE_ALL_CALL_STATUS` (`0x002E`), `QMI_WMS_EVENT_REPORT` (`0x0001`), or `QMI_IMSA` (`0x002F`) indication onto the `GLINK` `"IPCRTR"` SMEM ring, MPSS rings the APPS `ipcc_mproc` doorbell. Because `ipcc_mproc` is a PDC-backed SPI (`IRQF_NO_SUSPEND` / wake-enabled), PDC wakes AOSS -> `VDD_CX` -> GICv3.
3. **`IPA v5.2` (`0x03e00000`) Data-Plane Wakeup:**
   - During `CXPC`, XNU stops polling GSI Channel `7` (Modem RX) and arms the `IPA`/`GSI` interrupt (mapped in `pdc@b220000`). When an allowed downlink packet arrives on `Mux ID = 1` (`en1`), IPA writes the descriptor to GSI Channel `7` and fires the wake IRQ.
4. **XNU Resume Path (`psci_smp.c` -> `GenericARMPE.cpp` -> `IOPMrootDomain`):**
   - `osfmk/arm64/psci_smp.c` wakes from WFI, `gic_v3_irq.c` restores distributor/redistributor state, `iokit/Kernel/GenericARMPE.cpp` (`"The platform expert: CPUs, the time of day, the wakes powerd asks for"` `[VERIFIED: CODE/DTB]`) logs the PDC wake source for `IOPMrootDomain` / `powerd`, secondary CPUs are brought back online via PSCI, and the `QRTR` / `IPA` worker threads drain the pending QMI indications or `en1` packets.

---

## 2. Preventing False-Wake Storms While Guaranteeing Call & Message Delivery

Leaving all MPSS QMI indications and raw cellular broadcast/multicast traffic unfiltered during `CXPC` causes continuous wake storms (draining battery within hours) without improving call or SMS reliability `[COMMUNITY: REDDIT/XDA]`. Apply four filtering rules on `cuscoi` before entering `syssleep=1`:

| Chatter Source | Root Cause of False Wake Storms | Exact Mitigation in XNU / QMI Before `CXPC` | Guaranteed Delivery Impact |
| :--- | :--- | :--- | :--- |
| **`QMI_NAS` Signal & Cell-Reselection Chatter** | Idle mobility between LTE/NR/2G cells triggers frequent `QMI_NAS_SIGNAL_INFO_IND` and `SERVING_SYSTEM_IND` (`0x0024`) over `GLINK`/`IPCC`. | Before suspend, issue `QMI_NAS` `Config Sig Info2` / `Indication Register` to **disable RSSI/RSRP threshold & Sys Info indications**; re-enable on `IOPMrootDomain` wake. | Zero impact on calls/SMS (`QMI_VOICE`/`QMI_WMS` remain subscribed). |
| **`QMI_WDS` / `QMI_DSD` Idle Traffic** | `QMI_WDS_SET_EVENT_REPORT` periodic byte counters or dormancy indications wake `QRTR`. | Clear `QMI_WDS_SET_EVENT_REPORT` TX/RX byte-count delta reporting while suspended. | Zero impact; `Mux 1`/`Mux 2` PDN handles stay active. |
| **IPv6 Router Advertisements (RA) & Unsolicited Scans** | Carrier networks send periodic IPv6 RAs (`ICMPv6 Type 134`) and random port-scans on public cellular IPs (`en1` / `en2`). | Configure **IPA v5.2 hardware filter rules** (or MPSS modem packet filter / `QMI_WDS` / `QMI_DFS` wake filter) prior to `CXPC`: drop unsolicited UDP/ICMPv6 RAs unless `Router Lifetime` is near expiry, and wake AP only on **established `apsd` TCP `5223`/`443` or VoIP push sockets**. | Eliminates background scan wakeups; APNs TCP pushes wake immediately. |
| **GSI Channel `7` Interrupt Coalescing** | Bursting QMAP ACKs/keepalives fires one IRQ per packet. | Preserve `IPA v5.2` RX aggregation (`12 KB` / `500 us` timer `[VERIFIED: CODE/DTB]`: [`docs/cellular.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/main/docs/cellular.md)) across sleep exit so burst frames coalesce into a single PDC wake. | Reduces IRQ wake count during active push bursts. |

> **Current Upstream Status:** `hakios-xnu-kernel` (`syssleep=1` in `osfmk/arm64/psci_smp.c`) has been verified across seven consecutive sleeps on phone hardware waking from the PMIC power button (`board/buttons.c`) `[VERIFIED: CODE/DTB]`, while PDC wake-mask retention for `ipcc_mproc` and `ipa@3e00000` still needs integration on `SM7435` `[UNVERIFIED: NEEDS LOCAL DTB]`.

---

## Sources

1. [`oosexgang/hakios-xnu-kernel` — `Documentation/drivers.md` (`psci_smp.c` `syssleep=1`, `GenericARMPE.cpp`, `gic_v3_irq.c`) & `docs/cellular.md`](https://github.com/oosexgang/hakios-xnu-kernel/blob/common/Documentation/drivers.md)
2. [`theTechGoose/steam-frame-wowlan/TECHNICAL.md` — Qualcomm `qcom,pdc-ranges` & `CXPC` wake requirements (Dec 2026)](https://github.com/theTechGoose/steam-frame-wowlan/blob/master/TECHNICAL.md)
3. [`Rama-Firmware-Dumps/Xiaomi/garnet` — `03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts` (`pdc@b220000`, `ipcc@ed18000`, `ipa@3e00000`)](https://gitlab.com/Rama-Firmware-Dumps/Xiaomi/garnet/-/blob/missi-user-16-BP2A.250605.031.A3-OS3.0.2.0.WNRCNXM-release-keys/vendor_bootdts/03_dtbdump_Qualcomm_Technologies,_Inc._MontagueP_4Gb_SoC.dts)
4. [Linux `drivers/soc/qcom/smp2p.c` & `drivers/irqchip/qcom-pdc.c`](https://git.kernel.org/pub/scm/linux/kernel/git/torvalds/linux.git/tree/drivers/soc/qcom/smp2p.c)