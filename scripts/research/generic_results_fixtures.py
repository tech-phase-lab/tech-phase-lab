"""Regression fixtures for the generic exhibit reader (generic_results.py), from the real SEC EX-99 documents (owner, Nov 29).

For every release listed in a sweep manifest (tests/fixtures/latest-releases, tests/fixtures/prior-releases, or a manifest of extra
releases such as the same quarter a year earlier) this downloads the results exhibit from SEC EDGAR, splits it into its tables exactly
as the reader does, checks that the reader gives the same answer on the split document as on the HTML itself, and writes the split
document as tests/fixtures/generic-results/<set>/<TICKER>.json.gz with the reader's answer in <set>/expected.json.
tests/test_generic_results.py then reads every fixture again and compares it with the company-specific parser.

Usage (public data only; at most 2 requests a second; a descriptive User-Agent without a personal address):
  python3 scripts/research/generic_results_fixtures.py --manifest tests/fixtures/latest-releases/manifest.json \
      --out tests/fixtures/generic-results/latest
"""
import argparse
import gzip
import json
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import generic_results as g  # noqa: E402

USER_AGENT = 'TechPhaseResearch/1.0 earnings-regression-fixtures (+https://techphase.app)'


def download(url, pause=0.5):
    request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT, 'Accept-Encoding': 'gzip'})
    with urllib.request.urlopen(request, timeout=30) as response:
        body = response.read()
        if response.headers.get('Content-Encoding') == 'gzip':
            body = gzip.decompress(body)
    time.sleep(pause)
    return body


def answer(read):
    try:
        parsed = read()
    except ValueError as exc:
        return {'refused': str(exc)}
    return {'period': parsed['period'], 'facts': [[f[0], f[1], f[2]] for f in parsed['facts']]}


def split(content):
    """The document as the reader sees it: its tables (cells with digits only) and the start of its text."""
    tables = [t for t in g.html_tables(content) if any(any(ch.isdigit() for ch in c[2]) for row in t['rows'] for c in row)]
    return {'head': g.document_text(content)[:g.HEAD_CHARS],
            'tables': [{'before': t['before'], 'rows': [[list(c) for c in row if c[2]] for row in t['rows']]} for t in tables]}


def from_split(document):
    return [{'before': t['before'], 'rows': [[tuple(c) for c in row] for row in t['rows']]} for t in document['tables']]


def parser_period(path, ticker, url):
    """The company parser's label for the release (its extracted text stored beside the manifest), as the live reader's fallback."""
    import issuer_result_flash as flash
    if not path.exists() or ticker not in flash.PROFILES:
        return None
    try:
        return flash.PROFILES[ticker]['parse'](gzip.decompress(path.read_bytes()).decode(), url)['period']
    except Exception:  # noqa: BLE001
        return None


def build(manifest, out, cache=None, log=print):
    out.mkdir(parents=True, exist_ok=True)
    expected = {}
    for ticker, entry in sorted(json.loads(Path(manifest).read_text()).items()):
        url = entry.get('url')
        if not url or not url.startswith('https://www.sec.gov/Archives/edgar/data/') or not url.lower().endswith(('.htm', '.html')):
            continue
        cached = Path(cache) / f'{ticker}.html' if cache else None
        content = cached.read_bytes() if cached and cached.exists() else download(url)
        accepted = datetime.fromisoformat(entry['accepted'])
        document = split(content)
        fye = g.fiscal_year_end(ticker)
        fallback = parser_period(Path(manifest).parent / f'{ticker}.txt.gz', ticker, entry.get('primary') or url)
        whole = answer(lambda: g.read_release(content, accepted, ticker, fye, fallback))
        parts = answer(lambda: g.read_tables(from_split(document), document['head'], accepted, ticker, fye, fallback))
        if whole != parts:
            raise SystemExit(f'{ticker}: the split document reads differently ({whole} != {parts})')
        (out / f'{ticker}.json.gz').write_bytes(gzip.compress(json.dumps({'url': url, 'accepted': entry['accepted'], **document},
                                                                         ensure_ascii=False).encode(), mtime=0))
        expected[ticker] = whole
        log(ticker, json.dumps(whole, ensure_ascii=False))
    (out / 'expected.json').write_text(json.dumps(expected, ensure_ascii=False, indent=1, sort_keys=True) + '\n')
    return expected


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--manifest', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--cache', help='a directory of already downloaded exhibits (<TICKER>.html)')
    args = parser.parse_args(argv)
    build(args.manifest, Path(args.out), args.cache)


if __name__ == '__main__':
    main()
