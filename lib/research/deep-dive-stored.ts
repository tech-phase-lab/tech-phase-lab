/** The committed 決算の深掘り facts of each watched company (scripts/research/deep_dive_facts.py) and the reviewed drafts of its words.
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
import d_mu from "./deep-dive/drafts/MU.json" with { type: "json" };

export const STORED_FACTS: Record<string, unknown> = { MU: f_mu, SKHY: f_skhy, SNDK: f_sndk, NBIS: f_nbis, NVDA: f_nvda, AMD: f_amd, AVGO: f_avgo, ARM: f_arm, TSM: f_tsm, ASML: f_asml, MRVL: f_mrvl, ANET: f_anet, CRDO: f_crdo, CRWV: f_crwv, VRT: f_vrt, GEV: f_gev, BE: f_be, LITE: f_lite, MSFT: f_msft, GOOGL: f_googl, ALAB: f_alab, PLTR: f_pltr };
/** Drafts of the words, by ticker: { period, copy }. Shown to the owner only until the switch (deep-dive/release.json) is on. */
export const STORED_DRAFTS: Record<string, { period: string; copy: unknown }> = { MU: d_mu };
