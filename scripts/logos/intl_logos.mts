/** Logos for the Capital Map holdings listed outside the U.S. (owner, Dec 6: no wrong logo anywhere, the correct one wherever the company can be
 * identified). Each ACWI row's exchange and local code give its exchange-qualified symbol (lib/research/intl-logo-symbols.ts: "2330.TW",
 * "7203.T", "TSCO.L"); the logo source keys its image by that symbol, so the image is the one of that listing, never of a U.S. company with the
 * same letters. Downloads <dir>/fmp/<SYMBOL>, writes <dir>/tickers.json and <dir>/names.json (symbol → holding name, for the check by eye),
 * then makes the tiles with the same normalizer as every other logo:
 *   node --experimental-strip-types scripts/logos/intl_logos.mts <dir>
 *   python3 -I scripts/logos/normalize_logos.py <dir> public/logos/intl --intl
 * A listing whose image is not the holding's company is added to NOT_LOGOS in normalize_logos.py and keeps its letters. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { intlLogoSymbol } from "../../lib/research/intl-logo-symbols.ts";

/** The company's own domain for listings whose ticker-keyed image is missing, a photo or a placeholder: Twelve Data's logo for that domain is
 * the second candidate (<dir>/td/<SYMBOL>), checked by eye like the first. Only companies identified for certain by exchange, code and name. */
export const INTL_DOMAINS: Record<string, string> = {
  "SHEL.L": "shell.com", "0939.HK": "ccb.com", "601939.SS": "ccb.com", "3988.HK": "boc.cn", "3968.HK": "cmbchina.com", "600036.SS": "cmbchina.com",
  "6367.T": "daikin.com", "7013.T": "ihi.co.jp", "8267.T": "aeon.info", "2503.T": "kirinholdings.com", "9104.T": "mol.co.jp", "6326.T": "kubota.com",
  "3407.T": "asahi-kasei.com", "9735.T": "secom.co.jp", "5019.T": "idemitsu.com", "2801.T": "kikkoman.com", "8473.T": "sbigroup.co.jp",
  "HNR1.DE": "hannover-re.com", "018260.KS": "samsungsds.com", "042660.KS": "hanwhaocean.com", "010950.KS": "s-oil.com", "011200.KS": "hmm21.com",
  "003550.KS": "lgcorp.com", "000333.SZ": "midea.com", "600887.SS": "yili.com", "600019.SS": "baosteel.com", "601857.SS": "petrochina.com.cn",
  "2207.TW": "hotaimotor.com.tw", "2618.TW": "evaair.com", "2603.TW": "evergreen-marine.com", "2615.TW": "wanhai.com", "1339.HK": "picc.com",
  "3328.HK": "bankcomm.com", "601328.SS": "bankcomm.com", "1988.HK": "cmbc.com.cn", "600016.SS": "cmbc.com.cn", "601169.SS": "bankofbeijing.com.cn",
  "601668.SS": "cscec.com", "601818.SS": "cebbank.com", "600000.SS": "spdb.com.cn", "3808.HK": "sinotruk.com", "INVE-B.ST": "investorab.com",
  "PGHN.SW": "partnersgroup.com", "KEY.TO": "keyera.com", "6669.TW": "wiwynn.com", "ADANIENT.NS": "adanienterprises.com", "TSEM.TA": "towersemi.com",
  "KOFUBL.MX": "coca-colafemsa.com", "AVOL.SW": "avolta.com", "POWERINDIA.NS": "hitachienergy.com", "EREGL.IS": "erdemir.com.tr",
  "DOL.TO": "dollarama.com", "WOW.AX": "woolworthsgroup.com.au", "GFI.JO": "goldfields.com", "CCL-B.TO": "cclind.com", "TFII.TO": "tfiintl.com",
  "M&M.NS": "mahindra.com", "MAYBANK.KL": "maybank.com", "PBBANK.KL": "pbebank.com", "CIMB.KL": "cimb.com", "TENAGA.KL": "tnb.com.my",
  "EMBJ3.SA": "embraer.com", "BIP.TO": "brookfield.com", "ICT.PS": "ictsi.com", "DHE1.DE": "deliveryhero.com", "RICHTER.BD": "gedeonrichter.com",
  "IHH.KL": "ihhhealthcare.com", "BDO.PS": "bdo.com.ph", "BPI.PS": "bpi.com.ph", "PE&OLES.MX": "penoles.com.mx", "PETGAS.KL": "petronasgas.com",
  "PCHEM.KL": "petronaschemicals.com", "MAXIS.KL": "maxis.com.my", "TM.KL": "tm.com.my", "HLBANK.KL": "hlb.com.my", "RHBBANK.KL": "rhbgroup.com",
  "COMI.CA": "cibeg.com", "SMPH.PS": "smprime.com", "SM.PS": "sminvestments.com", "AC.PS": "ayala.com", "MBT.PS": "metrobank.com.ph",
  // The largest holdings whose ticker image is a long wordmark (rejected at 5:1) or too faint: their domain's logo, often the square mark.
  "005930.KS": "samsung.com", "005935.KS": "samsung.com", "SIE.DE": "siemens.com", "6758.T": "sony.com", "BATS.L": "bat.com", "6857.T": "advantest.com",
  "OR.PA": "loreal.com", "CFR.SW": "richemont.com", "HDFCBANK.NS": "hdfcbank.com", "6861.T": "keyence.com", "INGA.AS": "ing.com", "BN.TO": "brookfield.com",
  "WBC.AX": "westpac.com.au", "BA.L": "baesystems.com", "ITX.MC": "inditex.com", "DB1.DE": "deutsche-boerse.com", "ABX.TO": "barrick.com",
  "GLEN.L": "glencore.com", "LONN.SW": "lonza.com", "VOLV-B.ST": "volvogroup.com", "6752.T": "panasonic.com", "8002.T": "marubeni.com",
  "8053.T": "sumitomocorp.com", "8591.T": "orix.co.jp", "NOKIA.HE": "nokia.com", "ASSA-B.ST": "assaabloy.com", "009150.KS": "samsungsem.com",
  "ASM.AS": "asm.com", "6954.T": "fanuc.co.jp", "2303.TW": "umc.com", "6723.T": "renesas.com", "AMS.MC": "amadeus.com", "FTS.TO": "fortisinc.com",
  "GFNORTEO.MX": "banorte.com", "8802.T": "mec.co.jp", "086790.KS": "hanafn.com", "8604.T": "nomura.com", "3382.T": "7andi.com",
  "GEBN.SW": "geberit.com", "HO.PA": "thalesgroup.com", "8015.T": "toyota-tsusho.com", "VWS.CO": "vestas.com", "2345.TW": "accton.com",
  "CPI.JO": "capitecbank.co.za", "4543.T": "terumo.com", "CAP.PA": "capgemini.com", "MRK.DE": "merckgroup.com", "6902.T": "denso.com",
  "BXB.AX": "brambles.com", "006400.KS": "samsungsdi.com", "5020.T": "hd.eneos.co.jp", "PST.MI": "posteitaliane.it", "BBD-B.TO": "bombardier.com",
  "MARUTI.NS": "marutisuzuki.com", "0016.HK": "shkp.com", "COL.AX": "colesgroup.com.au", "9766.T": "konami.com", "035420.KS": "navercorp.com",
};

const ACWI = fileURLToPath(new URL("../../lib/research/capital-map-acwi.json", import.meta.url));

/** symbol → holding name, for every non-U.S. ACWI holding whose exchange is mapped. */
export function intlHoldings(): Map<string, string> {
  const acwi = JSON.parse(readFileSync(ACWI, "utf8")) as { current: { holdings: { securityId: string; name: string }[] } };
  const out = new Map<string, string>();
  for (const h of acwi.current.holdings) {
    const symbol = intlLogoSymbol(h.securityId);
    if (symbol && !out.has(symbol)) out.set(symbol, h.name);
  }
  return out;
}

async function main(out: string | undefined) {
  if (!out) throw new Error("usage: intl_logos.mts <dir>");
  const holdings = intlHoldings();
  const symbols = [...holdings.keys()];
  mkdirSync(`${out}/fmp`, { recursive: true });
  mkdirSync(`${out}/td`, { recursive: true });
  writeFileSync(`${out}/tickers.json`, JSON.stringify(symbols));
  writeFileSync(`${out}/names.json`, JSON.stringify(Object.fromEntries(holdings), null, 1));
  const blocked = new Map<string, string>();
  let i = 0, got = 0;
  async function get(url: string, path: string) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (r.ok && (r.headers.get("content-type") ?? "").startsWith("image/")) writeFileSync(path, Buffer.from(await r.arrayBuffer()));
      else if (r.status === 403 || r.status === 407) blocked.set(new URL(url).host, `HTTP ${r.status}`);
    } catch (error) { blocked.set(new URL(url).host, error instanceof Error ? error.message : String(error)); }
  }
  async function worker() {
    while (i < symbols.length) {
      const s = symbols[i++];
      if (INTL_DOMAINS[s]) await get(`https://api.twelvedata.com/logo/${INTL_DOMAINS[s]}`, `${out}/td/${s}`);
      const url = `https://financialmodelingprep.com/image-stock/${encodeURIComponent(s)}.png`;
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        if (r.ok && (r.headers.get("content-type") ?? "").startsWith("image/")) { writeFileSync(`${out}/fmp/${s}`, Buffer.from(await r.arrayBuffer())); got++; }
        else if (r.status === 403 || r.status === 407) blocked.set(new URL(url).host, `HTTP ${r.status}`);
      } catch (error) { blocked.set(new URL(url).host, error instanceof Error ? error.message : String(error)); }
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker));
  writeFileSync(`${out}/blocked.json`, JSON.stringify(Object.fromEntries(blocked), null, 1));
  console.log(`${symbols.length} listings, ${got} images`, blocked.size ? `blocked: ${[...blocked].map(([h, w]) => `${h} (${w})`).join(", ")}` : "");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main(process.argv[2]);
