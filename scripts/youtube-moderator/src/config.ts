export type Mode = "suggest" | "auto";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`GitHub の Secrets に ${name} が登録されていません。`);
  }
  return value;
}

function optional(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

const DEFAULT_NG_WORDS = ["詐欺", "ドル箱", "ゼウス"];

export function loadConfig() {
  const rawMode = optional("MODERATION_MODE") ?? "suggest";
  if (rawMode !== "suggest" && rawMode !== "auto") {
    throw new Error(`MODERATION_MODE は "suggest" か "auto" を指定してください（現在: ${rawMode}）。`);
  }

  return {
    // suggest: YouTube 側は何も変更せず、判定案だけ通知する
    // auto:    公開・非公開を自動で反映し、迷うものだけ通知する
    mode: rawMode as Mode,
    dryRun: isDryRun(),
    youtube: {
      clientId: required("YT_CLIENT_ID"),
      clientSecret: required("YT_CLIENT_SECRET"),
      refreshToken: required("YT_REFRESH_TOKEN"),
      channelId: required("YT_CHANNEL_ID"),
    },
    ngWords: (optional("NG_WORDS")?.split(",") ?? DEFAULT_NG_WORDS)
      .map((word) => word.trim())
      .filter(Boolean),
    model: optional("OPENAI_MODEL") ?? "gpt-5.6-terra",
    // この日時より前に投稿されたコメントは審査も通知もせず、承認待ちのまま放置する
    ignoreBefore: optional("IGNORE_BEFORE"),
    // true のとき、承認待ちを通らずに公開された新しいコメントを毎回探して保留に戻す
    // （Zernio など API で投稿した動画は Studio の「すべて保留」が効かないため）
    sweepPublished: optional("SWEEP_PUBLISHED") === "true",
    notify: loadNotifyConfig(),
    stateFile: stateFilePath(),
  };
}

/** 通知先の設定。必須の項目がなくても例外を投げない（停止のお知らせを送るときにも使うため）。 */
export function loadNotifyConfig() {
  return {
    gmailUser: optional("GMAIL_USER"),
    gmailAppPassword: optional("GMAIL_APP_PASSWORD")?.replace(/\s/g, ""),
    mailTo: optional("MAIL_TO") ?? optional("GMAIL_USER"),
    discordWebhookUrl: optional("DISCORD_WEBHOOK_URL"),
    lineChannelAccessToken: optional("LINE_CHANNEL_ACCESS_TOKEN"),
    lineUserId: optional("LINE_USER_ID"),
    // 複数チャンネルを見張るとき、どのチャンネルの通知か件名で分かるようにする
    channelLabel: optional("CHANNEL_LABEL"),
  };
}

export function isDryRun(): boolean {
  return optional("DRY_RUN") === "1";
}

export function stateFilePath(): string {
  return optional("STATE_FILE") ?? ".state/state.json";
}

export type Config = ReturnType<typeof loadConfig>;
