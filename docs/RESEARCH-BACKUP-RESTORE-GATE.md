# 研究DBバックアップの完了条件

専用実行環境の構成まで含むソースは[2026-10-24 18:44 JSTの外部保管・実復元](EXTERNAL-SOURCE-BACKUP-2026-10-24.md)で確認済み。
これはソースの記録であり、本番研究DBの保存実績ではない。

[専用コンテナの実検証](RESEARCH-BACKUP-RUNTIME-CHECK-2026-10-24.md)も成功。
初期停止と合成DBの暗号化・隔離復元を確認した。本番への配置・本番データ取得は未実施。

その後、[失敗工程の識別と故障時の検証](RESEARCH-BACKUP-FAILURE-DIAGNOSTICS-2026-10-24.md)を追加。
この変更後のコードは上記18:44の外部ソース保管には含まれない。

[復旧用DBファイルの取り出し](RESEARCH-DATABASE-EXPORT-2026-10-24.md)も追加。
明示指定時だけ検証済みDBを新規ファイルへ残し、既存DBの上書きや本番切替は行わない。

`scripts/tech-phase/external_research_backup.py` は、保存した暗号文を取得し直し、
その取得ファイルから隔離復元できた場合だけ完了manifestを保存する。
従来はサイズとSHAの読み戻し照合までが保存処理で、復号・DB検査は別操作だった。

## 処理順

1. 元DBのWALを含めSQLite online backupで全テーブルを取得。
2. 必須テーブルと整合性を検査し、AES-256-GCMで暗号化。
3. 暗号文を条件付き保存し、同じobjectを上限付きで取得。
4. 取得したファイルのサイズ/SHA、認証タグ、復号後のSHA、DB整合性と必須テーブルを検査。
5. 検査成功後にmanifestを条件付き保存し、その読み戻しも照合して成功を返す。

復元検査に失敗した場合はmanifestを作らず、暗号文を自動削除しない。
manifestの通信・読み戻し失敗でも処理成功にはしない。
一時ファイルはprivateディレクトリ内に置き、通常終了と例外時に片付ける。
追加の取得リクエストはなく、従来の読み戻しバイトをファイルに保存して検査する。
一時領域には元スナップショット、暗号文、取得暗号文、隔離復元DBが共存するため、
DBサイズのおよそ4倍とSQLite検査用の余裕が必要。1GiBの元DB上限は変えていない。

## 証拠の範囲

`restore_verified=true` はその取得バイトからの研究DB復元検査だけを表す。
`full_site_recovery_verified=false` は維持する。会員ログイン、API、外部画像、
PayPal状態、RESOLUTEの削除・通知停止履歴、本番保存開始の受入ではない。
過去のmanifestを書き換えず、過去の保存を検査済みへ格上げしない。

変更の検証には合成SQLiteデータ、実AES暗号化、メモリ内の保存先を使用する。
WAL内の会員メモ復元、保存先から取得したファイルの使用、manifest公開順序、
破損した読み戻し、暗号鍵の不一致、一時ファイルの片付け、manifest照合失敗を確認する。
本番R2への研究DB保存・復元の実績ではない。

## 本番で残る条件

保存先設定は通信前に検査する。HTTPSのCloudflare R2アカウントendpoint（標準・EU・FedRAMP）、
ポート省略または443、既存バケット `resolute-backup-external`、region `auto` の組み合わせだけを受け付ける。
別ホスト、別バケット、URL内の認証情報・パス・query・fragment・制御文字は拒否し、SDK clientを作成しない。
これは設定の取り違え対策であり、正しいCloudflareアカウントか、キーの権限がそのバケットだけかの実証ではない。
実アカウントと最小権限の照合は依然必要。既存キーの再生成や本番変数の変更は行っていない。

[実一覧の記録](EXTERNAL-DATA-INVENTORY-2026-10-24.md)では、既知の研究DB保存先は0件。
元DBを読める環境へのこの処理と既存鍵参照の配置が未完了で、現在のresearchイメージに
自動同梱されない。[専用実行環境](../services/tech-phase-research-backup/README.md)を別に用意し、
通常監視とは依存を分離する。これは本番への配置完了や元DB接続の証拠ではない。
Railway管理への再接続・鍵再入力は試さず、朝ジョブも変更していない。
元データにアクセスできる段階で実行し、実ログと保存結果を確認する必要がある。
保存ゲートはOFF、使用済みAI診断claimは保持。Render待機先は別工程として残す。

## 2026-12-07 追記: モニターの中で毎日実行する(既定 OFF)

公開前のデータ監査で、研究DBの写しが同じ volume 上の約4時間分しかないことを確認した(Railway の volume
バックアップのスケジュールもなし)。volume は1つのサービスにしか付けられず、別サービスからは研究DBを
読めないため、上記の処理をモニターの中で1日1回動かす(`scripts/research/offsite_backup.py`)。

- 元: 毎時のローカルスナップショット(`persistence.create_backup` がDBロック下で作成・検証済み)の最新
  (3時間以内)。DBロック下で `RESEARCH_DATA_DIR/offsite-staging/` にハードリンクしてから写すので、
  毎時の世代整理で途中に消えない。稼働中のDBへの追加のロックはない。
- 処理: `external_research_backup.backup()` をそのまま使う(暗号化 → 条件付き保存 → 取得し直し →
  サイズ/SHA → 認証付き復号・隔離復元・整合性 → 完了manifest → manifest の読み戻し)。保存先は
  `resolute-backup-external` の `tech-phase/research/v1/dumps/`。バケット内のものは消さない。
- 通信: boto3 を入れず、`voice_inbox.py` と同じく署名(AWS Signature V4)を自前で付ける。署名は AWS の
  公開例でテストしている。
- 時刻: 毎日 `RESEARCH_OFFSITE_BACKUP_HOUR_UTC`(既定 07 UTC = 16:00 JST)。失敗した日は3時間ごとに
  再試行。結果は `RESEARCH_DATA_DIR/offsite-backup-state.json`(時刻・サイズ・失敗工程のみ)に残し、
  再起動後も引き継ぐ。
- 失敗時: ログ `TECH_PHASE_RESEARCH_EXTERNAL_BACKUP_FAILED`(stage と HTTP 状態のみ)、運用インシデント
  `backup:offsite`(critical)、任意の Healthchecks(`RESEARCH_OFFSITE_BACKUP_PING_URL`、未実行も検知)。
- /health: `offsiteBackup`(enabled, hourUtc, lastAttemptAt, lastSuccessAt, lastError, lastHttpStatus,
  lastBytes, restoreVerified, status, overdue)。26時間成功がなければ `offsite-backup-overdue`。
  バケット名・endpoint・オブジェクト名・鍵は出さない。
- 一時領域: 写し・暗号文・取得した暗号文・隔離復元が同時にあるため、スナップショットの約4.2倍が必要
  (現在 約360MB → 約1.5GB)。既定はコンテナの一時領域で、足りなければ volume 上の非公開フォルダー
  `RESEARCH_DATA_DIR/offsite-work`(中断した回の残りは次の回の前に消す)を使う。どちらも足りなければ
  `capacity` で止まる。`RESEARCH_OFFSITE_BACKUP_WORKDIR` を設定するとその場所だけを使う。
- 上限: 元DB 1GiB、SQLite のコピーは120秒(現状の約360MBで約40秒)。
- `Dockerfile.research-monitor` に `scripts/tech-phase/external_research_backup.py` の COPY を追加。
  Railway の watch パターンは `scripts/research/**` のため、このファイルだけの変更では再ビルドされない。

### 本番で有効にする手順(オーナー承認が必要。未実施)

研究モニター(env `research-staging` / `research-monitor-staging`)に次を設定する(値はチャットに出さない):

| 変数 | 内容 |
| --- | --- |
| `TECH_PHASE_EXTERNAL_BACKUP_ENABLED` | `true` |
| `MIRROR_DESTINATION_ENDPOINT` | R2 のアカウント endpoint(`https://<account>.r2.cloudflarestorage.com`) |
| `MIRROR_DESTINATION_BUCKET` | `resolute-backup-external`(これ以外は拒否) |
| `MIRROR_DESTINATION_REGION` | `auto` |
| `MIRROR_DESTINATION_ACCESS_KEY_ID` / `MIRROR_DESTINATION_SECRET_ACCESS_KEY` | 研究DB専用の R2 APIトークン(このバケットの Object Read & Write のみ。削除は不要) |
| `TECH_PHASE_EXTERNAL_KEY_HEX` | 研究DB専用の 32 バイト乱数(64桁16進)。写しを Railway の外に保管 |
| `RESEARCH_OFFSITE_BACKUP_PING_URL`(任意・新規) | Healthchecks の新しいチェック(日次、猶予3時間) |
| `RESEARCH_OFFSITE_BACKUP_HOUR_UTC` / `RESEARCH_OFFSITE_BACKUP_WORKDIR`(任意・新規) | 実行時刻 / 一時領域 |

R2 側: `tech-phase/research/v1/dumps/` にライフサイクル(例: 90日で削除)を設定する。1日約360MBなので、
90日で約32GB(R2 Standard で月0.5ドル未満)。Railway の volume バックアップはこのワークスペースのプランでは
使えないため、これが研究DBの唯一の外部コピーになる。設定後の最初の起動で1回実行され、`TECH_PHASE_RESEARCH_EXTERNAL_BACKUP_OK`
(`restore_verified: true`)と /health の `offsiteBackup.status: ok` を確認する。本番データの隔離復元
(取り出したファイルからの手元復元)は別作業。
