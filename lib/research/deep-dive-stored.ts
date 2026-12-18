/** The committed 決算の深掘り facts of each watched company (scripts/research/deep_dive_facts.py) and the hand-written words the owner approved (lib/research/deep-dive/authored, docs/DEEP-DIVE-AUTHORING-GUIDE.md).
 * Static imports, so the server bundle carries them without file tracing. */
import f_mu from "./deep-dive/facts/MU.json" with { type: "json" };
import f_skhy from "./deep-dive/facts/SKHY.json" with { type: "json" };
import f_sndk from "./deep-dive/facts/SNDK.json" with { type: "json" };
import f_nbis from "./deep-dive/facts/NBIS.json" with { type: "json" };
import f_nvda from "./deep-dive/facts/NVDA.json" with { type: "json" };
import f_amd from "./deep-dive/facts/AMD.json" with { type: "json" };
import f_avgo from "./deep-dive/facts/AVGO.json" with { type: "json" };
import f_arm from "./deep-dive/facts/ARM.json" with { type: "json" };
import f_tsm from "./deep-dive/facts/TSM.json" with { type: "json" };
import f_asml from "./deep-dive/facts/ASML.json" with { type: "json" };
import f_mrvl from "./deep-dive/facts/MRVL.json" with { type: "json" };
import f_anet from "./deep-dive/facts/ANET.json" with { type: "json" };
import f_crdo from "./deep-dive/facts/CRDO.json" with { type: "json" };
import f_crwv from "./deep-dive/facts/CRWV.json" with { type: "json" };
import f_vrt from "./deep-dive/facts/VRT.json" with { type: "json" };
import f_gev from "./deep-dive/facts/GEV.json" with { type: "json" };
import f_be from "./deep-dive/facts/BE.json" with { type: "json" };
import f_lite from "./deep-dive/facts/LITE.json" with { type: "json" };
import f_msft from "./deep-dive/facts/MSFT.json" with { type: "json" };
import f_googl from "./deep-dive/facts/GOOGL.json" with { type: "json" };
import f_alab from "./deep-dive/facts/ALAB.json" with { type: "json" };
import f_pltr from "./deep-dive/facts/PLTR.json" with { type: "json" };
import a_alab from "./deep-dive/authored/ALAB.json" with { type: "json" };
import a_amd from "./deep-dive/authored/AMD.json" with { type: "json" };
import a_anet from "./deep-dive/authored/ANET.json" with { type: "json" };
import a_arm from "./deep-dive/authored/ARM.json" with { type: "json" };
import a_asml from "./deep-dive/authored/ASML.json" with { type: "json" };
import a_avgo from "./deep-dive/authored/AVGO.json" with { type: "json" };
import a_be from "./deep-dive/authored/BE.json" with { type: "json" };
import a_crdo from "./deep-dive/authored/CRDO.json" with { type: "json" };
import a_crwv from "./deep-dive/authored/CRWV.json" with { type: "json" };
import a_gev from "./deep-dive/authored/GEV.json" with { type: "json" };
import a_googl from "./deep-dive/authored/GOOGL.json" with { type: "json" };
import a_lite from "./deep-dive/authored/LITE.json" with { type: "json" };
import a_mrvl from "./deep-dive/authored/MRVL.json" with { type: "json" };
import a_msft from "./deep-dive/authored/MSFT.json" with { type: "json" };
import a_mu from "./deep-dive/authored/MU.json" with { type: "json" };
import a_nbis from "./deep-dive/authored/NBIS.json" with { type: "json" };
import a_nvda from "./deep-dive/authored/NVDA.json" with { type: "json" };
import a_pltr from "./deep-dive/authored/PLTR.json" with { type: "json" };
import a_skhy from "./deep-dive/authored/SKHY.json" with { type: "json" };
import a_sndk from "./deep-dive/authored/SNDK.json" with { type: "json" };
import a_tsm from "./deep-dive/authored/TSM.json" with { type: "json" };
import a_vrt from "./deep-dive/authored/VRT.json" with { type: "json" };

export const STORED_FACTS: Record<string, unknown> = { MU: f_mu, SKHY: f_skhy, SNDK: f_sndk, NBIS: f_nbis, NVDA: f_nvda, AMD: f_amd, AVGO: f_avgo, ARM: f_arm, TSM: f_tsm, ASML: f_asml, MRVL: f_mrvl, ANET: f_anet, CRDO: f_crdo, CRWV: f_crwv, VRT: f_vrt, GEV: f_gev, BE: f_be, LITE: f_lite, MSFT: f_msft, GOOGL: f_googl, ALAB: f_alab, PLTR: f_pltr };
/** The hand-written words of a quarter, by ticker: { period, copy }. Every figure is tied to a quoted source line
 * (scripts/research/check_deep_dive_authored.py fails otherwise). For their quarter they come before any model's words; who sees them is
 * still decided by deep-dive-access.ts (deep-dive/release.json). Add a company: import its file here and list it. */
export const STORED_AUTHORED: Record<string, { period: string; copy: unknown }> = { ALAB: a_alab, AMD: a_amd, ANET: a_anet, ARM: a_arm, ASML: a_asml, AVGO: a_avgo, BE: a_be, CRDO: a_crdo, CRWV: a_crwv, GEV: a_gev, GOOGL: a_googl, LITE: a_lite, MRVL: a_mrvl, MSFT: a_msft, MU: a_mu, NBIS: a_nbis, NVDA: a_nvda, PLTR: a_pltr, SKHY: a_skhy, SNDK: a_sndk, TSM: a_tsm, VRT: a_vrt };
