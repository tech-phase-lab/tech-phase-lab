"""One-off correction of Vertiv's stored Q3 2026 results card (Dec 10, incident earnings-patrol:VRT dive-mismatch). Dry run unless told.

  python3 scripts/research/vrt_outlook_correction.py --db PATH                                   # dry run: prints what would change
  CORRECTION_CONFIRM=VRT python3 scripts/research/vrt_outlook_correction.py --db PATH --apply --backup FILE

The one-time refill (refill-v2) wrote Vertiv's next-quarter outlook as its midpoint, guidance-revenue "$4.413B" (labelled 中央値 /
midpoint), while the release (SEC 8-K exhibit 99.1, 2026-10-28) states the range "Fourth Quarter 2026 Guidance Net sales $4,313M -
$4,513M", which the deep dive (lib/research/dives/VRT.json) holds. This changes exactly that one fact of the VRT Q3 2026 row(s) to the
range, with the label the reader now gives it, and nothing else:

- only rows with ticker VRT and period "Q3 2026" in issuer_result_publications / earnings_prior_releases;
- only when that row's guidance-revenue is exactly "$4.413B" (a row already corrected, or holding any other value, is left alone);
- the payload's other facts, keys and order, and the row's observed_at / published_at, stay as they are (nothing reads as new);
- --apply needs CORRECTION_CONFIRM=VRT and writes the rows as they were to the --backup JSON file first.
Owner approval is required before it is ever run against production.
"""
import argparse
import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

TICKER, PERIOD = 'VRT', 'Q3 2026'
WRONG = '$4.413B'
RIGHT = {'value': '$4.313B-$4.513B', 'ja': '次四半期見通し 売上高', 'en': 'Next-quarter guidance Revenue'}
STORES = ('issuer_result_publications', 'earnings_prior_releases')


def corrected(payload):
    """The payload with the midpoint outlook replaced by the release's range, or None when there is nothing to correct."""
    facts = payload.get('facts') or []
    hits = [i for i, f in enumerate(facts) if isinstance(f, dict) and f.get('key') == 'guidance-revenue']
    if len(hits) != 1 or facts[hits[0]].get('value') != WRONG:
        return None
    fact = {**facts[hits[0]], **RIGHT}
    return {**payload, 'facts': [fact if i == hits[0] else f for i, f in enumerate(facts)]}


def select(db):
    found = []
    for store in STORES:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (store,)).fetchone():
            continue
        for row in db.execute(f'SELECT key, ticker, period, url, payload FROM {store} WHERE ticker=? AND period=?', (TICKER, PERIOD)):
            new = corrected(json.loads(row['payload']))
            if new is not None:
                found.append({'store': store, 'key': row['key'], 'url': row['url'], 'payload': row['payload'],
                              'new': json.dumps(new, ensure_ascii=False)})
    return found


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--db', required=True)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--backup')
    args = parser.parse_args(argv)
    if args.apply:
        if os.environ.get('CORRECTION_CONFIRM', '') != TICKER:
            parser.error('--apply needs CORRECTION_CONFIRM=' + TICKER)
        if not args.backup:
            parser.error('--apply needs --backup FILE')
    db = sqlite3.connect(args.db, timeout=30)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA busy_timeout = 30000')
    try:
        found = select(db)
        if args.apply and found:
            Path(args.backup).write_text(json.dumps({'at': datetime.now(timezone.utc).isoformat(),
                                                     'rows': [{k: r[k] for k in ('store', 'key', 'url', 'payload')} for r in found]},
                                                    ensure_ascii=False))
            with db:
                for r in found:
                    # the same payload as read: a row changed since (another writer) is not touched
                    db.execute(f"UPDATE {r['store']} SET payload=? WHERE key=? AND payload=?", (r['new'], r['key'], r['payload']))
    finally:
        db.close()
    print(json.dumps({'mode': 'apply' if args.apply else 'dry-run',
                      'rows': [{'store': r['store'], 'key': r['key'][:12], 'from': WRONG, 'to': RIGHT['value']} for r in found]},
                     ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
