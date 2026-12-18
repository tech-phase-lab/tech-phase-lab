"""One Japanese spelling per watched company (owner, Oct 16: GE Vernova appeared as GEヴァーノバ, GEベルノバ ...).

The headline translators read this list so the same company is always written the same way.
The spellings match the site's own stock search (lib/research/stock-search.ts).
"""
NAMES = {
    'GE Vernova': 'GEベルノバ', 'Micron': 'マイクロン', 'SK hynix': 'SKハイニックス', 'SanDisk': 'サンディスク',
    'Nebius': 'ネビウス', 'Nvidia': 'エヌビディア', 'Broadcom': 'ブロードコム', 'Arm Holdings': 'アーム',
    'TSMC': 'TSMC', 'Marvell': 'マーベル', 'Arista Networks': 'アリスタ', 'Credo': 'クレド', 'CoreWeave': 'コアウィーブ',
    'Vertiv': 'バーティブ', 'Dell': 'デル', 'Palantir': 'パランティア', 'Microsoft': 'マイクロソフト',
    'Bloom Energy': 'ブルーム・エナジー', 'Alphabet': 'アルファベット', 'Oracle': 'オラクル', 'Lumentum': 'ルメンタム',
    'Astera Labs': 'アステラ・ラボ', 'Applied Optoelectronics': 'アプライド・オプトエレクトロニクス',
    'Applied Materials': 'アプライド・マテリアルズ',
    # Dec 18 (owner approved the Research Note's new official sources): the companies added to providers.json and the SEC-only ones whose
    # newsrooms are now read.
    'Super Micro Computer': 'スーパー・マイクロ・コンピューター', 'Cisco': 'シスコ', 'Ciena': 'シエナ', 'Synopsys': 'シノプシス',
    'Cadence Design Systems': 'ケイデンス・デザイン・システムズ', 'Entegris': 'インテグリス', 'Rambus': 'ラムバス', 'Corning': 'コーニング',
    'Everpure': 'エバーピュア', 'NetApp': 'ネットアップ', 'Equinix': 'エクイニクス', 'Intel': 'インテル', 'KLA': 'KLA',
    'Snowflake': 'スノーフレイク',
}


# PRO audit, Nov 29 (follow-up): one Japanese spelling per person the headlines often name. ハイテク速報 showed both
# 「ジェンセン・ファン」 and 「ジェンセン・フアン」 for Nvidia's CEO; the Japanese press writes ジェンセン・フアン. Each entry is the
# spelling to use and the variants that are rewritten to it (person_spelling) or found in a stored translation (person_variant).
PEOPLE = {
    'Jensen Huang': ('ジェンセン・フアン', ('ジェンセン・ファン', 'ジェンスン・フアン', 'ジェンスン・ファン', 'ジェンセン・ホアン', 'ジェンセン・フワン')),
    'Lisa Su': ('リサ・スー', ()),
    'Satya Nadella': ('サティア・ナデラ', ('サティヤ・ナデラ', 'サトヤ・ナデラ')),
    'Sundar Pichai': ('スンダー・ピチャイ', ('サンダー・ピチャイ', 'スンダル・ピチャイ')),
    'Hock Tan': ('ホック・タン', ()),
    'Alex Karp': ('アレックス・カープ', ()),
    'Sam Altman': ('サム・アルトマン', ('サム・オルトマン',)),
    'Elon Musk': ('イーロン・マスク', ()),
    'Rene Haas': ('ルネ・ハース', ('レネ・ハース',)),
    'Jayshree Ullal': ('ジェイシュリー・ウラル', ('ジャイシュリー・ウラル', 'ジェイシュリー・ウラール')),
    # Owner, Dec 10: Fed Chair Kevin Warsh is always ウォーシュ (注目トピック showed 「ワーシュ」).
    'Kevin Warsh': ('ケビン・ウォーシュ', ('ケビン・ワーシュ', 'ケヴィン・ワーシュ', 'ケヴィン・ウォーシュ')),
}


def people_line():
    pairs = ', '.join(f'{english} = {japanese}' for english, (japanese, _) in PEOPLE.items())
    return (' Always write these people in Japanese exactly as follows (one spelling each; a surname alone keeps the same katakana,'
            ' e.g. Huang = フアン): ' + pairs + '.')


# A surname written alone (「ワーシュ議長」) keeps the surname only (owner, Dec 10).
SURNAMES = {'ワーシュ': 'ウォーシュ', 'ゲルノバ': 'ベルノバ', 'ヴァーノバ': 'ベルノバ', 'ヴェルノバ': 'ベルノバ'}


def person_spelling(ja):
    """``ja`` with every known variant spelling of a listed person's full name replaced by the one spelling."""
    for spelling, variants in PEOPLE.values():
        for variant in variants:
            ja = ja.replace(variant, spelling)
    for variant, spelling in SURNAMES.items():
        ja = ja.replace(variant, spelling)
    return ja


def person_variant(ja):
    """The first variant spelling of a listed person in ``ja``, or None."""
    for _, variants in PEOPLE.values():
        for variant in variants:
            if variant in (ja or ''):
                return variant
    for variant in SURNAMES:
        if variant in (ja or ''):
            return variant
    return None


def policy_line():
    pairs = ', '.join(f'{english} = {japanese}' for english, japanese in NAMES.items())
    return ('Always write these companies in Japanese exactly as follows (one spelling each): ' + pairs + '.' + people_line())
