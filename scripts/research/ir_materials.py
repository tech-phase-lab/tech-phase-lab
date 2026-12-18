"""The company's own earnings materials besides the release (owner, Dec 18: 決算の深掘り at the depth of the MU sample).

The MU sample was written from the release AND Micron's prepared remarks. This module finds and reads that kind of document for each of
the 22 watched companies: prepared remarks, CFO commentary, shareholder letters, earnings presentations. Rules (INSTRUCTIONS 6-2-2):

  - only the company's own documents, from the company's own investor-relations hosts (REGISTRY[ticker]['hosts']), never analysts'
    notes or press coverage;
  - a document is found either at an address the company publishes in a fixed pattern (a template verified against a real quarter)
    or as a link the release itself gives on one of those hosts; nothing is guessed from a search;
  - a company without such a document is analysed from its release alone (nothing breaks).

Reading obeys the monitor's robots check and a size limit; a PDF is read by the monitor's sandboxed extractor. The text goes to the PRO
deep analysis as extra evidence excerpts (deep_analysis.py), in the same single model call (no new call).
"""
import re
from urllib.parse import urlsplit

MAX_BYTES = 6_000_000
MAX_CHARS = 30_000  # about 8k tokens per release: the prepared remarks of the MU sample are 28.5k characters

# kind: what the company calls the material in its release (read from the stored releases, Dec 18). hosts: where the company publishes
# it. templates: an address pattern the company uses every quarter, verified against the quarter named in `verified`.
REGISTRY = {
    'MU': {'kind': 'prepared remarks and slides', 'hosts': ('investors.micron.com', 's25.q4cdn.com'),
           'templates': ('https://s25.q4cdn.com/621799436/files/doc_financials/{fy}/q{q}/Q{q}FY{yy}-Prepared-Remarks.pdf',),
           'verified': 'FQ1 2027'},
    'NVDA': {'kind': 'CFO commentary', 'hosts': ('investor.nvidia.com', 's201.q4cdn.com'), 'templates': ()},
    'AMD': {'kind': 'earnings presentation', 'hosts': ('ir.amd.com', 'd1io3yog0oux5.cloudfront.net'), 'templates': ()},
    'AVGO': {'kind': 'earnings presentation', 'hosts': ('investors.broadcom.com',), 'templates': ()},
    'ARM': {'kind': 'shareholder letter', 'hosts': ('investors.arm.com',), 'templates': ()},
    'TSM': {'kind': 'management report and presentation', 'hosts': ('investor.tsmc.com',), 'templates': ()},
    'ASML': {'kind': 'investor presentation', 'hosts': ('www.asml.com',), 'templates': ()},
    'MRVL': {'kind': 'earnings presentation', 'hosts': ('investor.marvell.com',), 'templates': ()},
    'ANET': {'kind': 'earnings presentation', 'hosts': ('investors.arista.com',), 'templates': ()},
    'CRDO': {'kind': 'management commentary', 'hosts': ('investors.credosemi.com',), 'templates': ()},
    'CRWV': {'kind': 'earnings presentation', 'hosts': ('investors.coreweave.com',), 'templates': ()},
    'SKHY': {'kind': 'earnings presentation', 'hosts': ('www.skhynix.com',), 'templates': ()},
    'SNDK': {'kind': 'earnings presentation', 'hosts': ('investor.sandisk.com',), 'templates': ()},
    'NBIS': {'kind': 'shareholder letter', 'hosts': ('nebius.com', 'nebius.group'), 'templates': ()},
    'VRT': {'kind': 'slide presentation', 'hosts': ('investors.vertiv.com',), 'templates': ()},
    'GEV': {'kind': 'slide presentation', 'hosts': ('www.gevernova.com',), 'templates': ()},
    'BE': {'kind': 'earnings presentation', 'hosts': ('investor.bloomenergy.com',), 'templates': ()},
    'LITE': {'kind': 'earnings presentation', 'hosts': ('investor.lumentum.com',), 'templates': ()},
    'MSFT': {'kind': 'earnings slides', 'hosts': ('www.microsoft.com',), 'templates': ()},
    'GOOGL': {'kind': 'earnings slides', 'hosts': ('abc.xyz',), 'templates': ()},
    'ALAB': {'kind': 'earnings presentation', 'hosts': ('investors.asteralabs.com',), 'templates': ()},
    'PLTR': {'kind': 'investor presentation', 'hosts': ('investors.palantir.com',), 'templates': ()},
}
MATERIAL_WORDS = re.compile(r'prepared[-_ ]?remarks|cfo[-_ ]?commentary|commentary|shareholder[-_ ]?letter|letter[-_ ]to[-_ ]shareholders|'
                            r'presentation|slides|management[-_ ]?report', re.I)
LINK = re.compile(r'https://[^\s"\'<>)]+', re.I)


def fiscal(period):
    """{'fy': 2027, 'q': 1, 'yy': '27'} from "FQ1 2027" / "Q1 FY2027" / "Q3 2026"; None otherwise."""
    m = re.match(r'^F?Q([1-4]) (?:FY)?(20\d\d)$', str(period or '').strip())
    return {'fy': int(m[2]), 'q': int(m[1]), 'yy': m[2][2:]} if m else None


def allowed(ticker, url):
    """True for an https address on one of the company's own IR hosts."""
    entry = REGISTRY.get(ticker)
    try:
        parts = urlsplit(url)
    except ValueError:
        return False
    return bool(entry) and parts.scheme == 'https' and not parts.username and (parts.hostname or '') in entry['hosts']


def candidates(ticker, period, release_text=''):
    """The addresses to try, in order: the company's own template for the period, then links in the release on its IR hosts that
    name a material (prepared remarks, commentary, letter, presentation)."""
    entry = REGISTRY.get(ticker)
    if not entry:
        return []
    out = []
    f = fiscal(period)
    if f and ticker == 'MU':
        import deep_analysis  # Micron's own file names (#1551: remarks_candidates), not a second list
        out += [url for url in getattr(deep_analysis, 'remarks_candidates', lambda *a: [])(ticker, f['fy'], f['q'])][:1]
    if f:
        out += [t.format(**f) for t in entry['templates'] if t.format(**f) not in out]
    for link in LINK.findall(release_text or ''):
        link = link.rstrip('.,;')
        if allowed(ticker, link) and MATERIAL_WORDS.search(link) and link not in out:
            out.append(link)
    return [url for url in out if allowed(ticker, url)]


def monitor_get(ticker):
    """Reading through the monitor's own fetch: only hosts and paths approved for the company in lib/research/providers.json, its robots
    check, courtesy pace and conditional cache. A host not approved there is refused (the material is then not used)."""
    import monitor

    def get(url):
        content, content_type = monitor.fetch(url, ticker)
        return content_type, content
    return get


def read(ticker, url, get=None):
    """The text of one material, or None. Only the company's IR hosts; PDFs through the monitor's sandboxed extractor."""
    if not allowed(ticker, url):
        return None
    try:
        kind, content = (get or monitor_get(ticker))(url)
    except Exception:  # noqa: BLE001 - a material that cannot be read (not published yet, host not approved) is simply not used
        return None
    if not isinstance(content, (bytes, bytearray)) or not content or len(content) > MAX_BYTES:
        return None
    try:
        import monitor
        if bytes(content[:5]) == b'%PDF-':
            text = monitor.extract_pdf_text(bytes(content))
        elif 'html' in (kind or '').lower():
            text = monitor.extract_html_text(bytes(content))
        else:
            return None
    except Exception:  # noqa: BLE001
        return None
    text = (text or '').strip()
    return text[:MAX_CHARS] if len(text) > 500 else None


def materials(ticker, period, release_text='', get=None, limit=2, path=None, ref=None):
    """[{'url', 'title', 'text'}] of at most `limit` materials the company published for this quarter. Micron's prepared remarks come
    from deep_analysis.prepared_remarks when that reader is present (#1551: read once per quarter and kept in the database)."""
    out = []
    if ticker == 'MU' and path and get is None:
        import deep_analysis
        if hasattr(deep_analysis, 'prepared_remarks'):
            f = fiscal(period)
            found = deep_analysis.prepared_remarks(path, ticker, (f['fy'], f['q']) if f else None, ref or '')
            if found.get('state') == 'ok':
                return [{'url': found['url'], 'title': '%s %s %s' % (ticker, period, REGISTRY[ticker]['kind']), 'text': found['text'][:MAX_CHARS]}]
            return []
    for url in candidates(ticker, period, release_text):
        text = read(ticker, url, get=get)
        if text and fiscal_matches(text, period):
            out.append({'url': url, 'title': '%s %s %s' % (ticker, period, REGISTRY[ticker]['kind']), 'text': text})
        if len(out) >= limit:
            break
    return out


def fiscal_matches(text, period):
    """The material names the same quarter (e.g. "Fiscal Q1 2027" for FQ1 2027), so last quarter's document is never used."""
    f = fiscal(period)
    if not f:
        return False
    head = text[:4000]
    return bool(re.search(r'(?:fiscal\s+)?(?:Q%d|%s quarter)\s*(?:of\s+)?(?:fiscal\s+)?(?:FY)?\s*\'?(?:%d|%s)\b' % (
        f['q'], ('first', 'second', 'third', 'fourth')[f['q'] - 1], f['fy'], f['yy']), head, re.I))
