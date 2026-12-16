import { classifyComments, type Verdict } from "./classify.ts";
import { isDryRun, loadConfig, loadNotifyConfig, stateFilePath, type Config } from "./config.ts";
import { notify } from "./notify.ts";
import { findNgWord } from "./rules.ts";
import { loadState, publishedAt, saveState, type State } from "./state.ts";
import {
  fillVideoTitles,
  getAccessToken,
  getComments,
  listHeldComments,
  listRecentPublishedComments,
  setModerationStatus,
  type HeldComment,
} from "./youtube.ts";

// このリポジトリは公開されているため、Actions のログにはコメント本文や投稿者名を出さず件数だけを出す。

const LABEL: Record<Verdict["decision"], string> = {
  publish: "公開",
  reject: "非公開",
  ask: "要確認",
};

function truncate(text: string, max = 300): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}…` : oneLine;
}

/** 動画を開いてそのコメントの位置に飛べるリンク */
function commentUrl(comment: HeldComment): string {
  return comment.videoId ? `https://www.youtube.com/watch?v=${comment.videoId}&lc=${comment.id}` : "";
}

function formatItem(comment: HeldComment, verdict: Verdict): string {
  return [
    `■ ${comment.author}${comment.isReply ? "（返信）" : ""}`,
    `「${truncate(comment.text)}」`,
    `動画: ${comment.videoTitle || comment.videoId}`,
    `判定: ${LABEL[verdict.decision]}（${verdict.category}）${verdict.reason}`,
    commentUrl(comment),
  ]
    .filter(Boolean)
    .join("\n");
}

function section(title: string, items: [HeldComment, Verdict][]): string {
  if (items.length === 0) return "";
  return [`【${title}】${items.length}件`, ...items.map(([c, v]) => formatItem(c, v))].join("\n\n");
}

// 見回りは前回の時刻より少し前から見る（コメントの反映の遅れや時計のずれの分）
const SWEEP_MARGIN_MS = 5 * 60 * 1000;

/**
 * 承認待ちを通らずに公開された新しいコメントを保留に戻す。
 * 保留に戻したコメントは、このあとの承認待ちの審査でいつもどおり判定される。
 */
async function sweepPublished(config: Config, state: State, accessToken: string, cutoff: number) {
  const startedAt = Date.now();
  const last = state.lastSweepAt ? Date.parse(state.lastSweepAt) : startedAt;
  let since = last - SWEEP_MARGIN_MS;
  if (!Number.isNaN(cutoff)) since = Math.max(since, cutoff);

  const found = await listRecentPublishedComments(accessToken, config.youtube.channelId, since);
  // 自動で公開したもの・承認待ちで見かけたもの（手で承認したものを含む）・通知済みのものは触らない
  const targets = found.filter(
    (c) => !state.published?.[c.id] && !state.seenHeld?.[c.id] && !state.notified[c.id],
  );
  console.log(`見回り: 公開済みの新しいコメント ${found.length}件 / 保留に戻す ${targets.length}件`);

  if (!config.dryRun) {
    await setModerationStatus(accessToken, targets.map((c) => c.id), "heldForReview");
    state.lastSweepAt = new Date(startedAt).toISOString();
    await saveState(config.stateFile, state);
  }
}

async function moderate(config: Config, state: State) {
  const accessToken = await getAccessToken(config.youtube);
  // 導入前から溜まっていたコメントは対象外にする
  const cutoff = config.ignoreBefore ? Date.parse(config.ignoreBefore) : Number.NaN;

  if (config.sweepPublished) await sweepPublished(config, state, accessToken, cutoff);

  const held = await listHeldComments(accessToken, config.youtube.channelId);
  const target = Number.isNaN(cutoff) ? held : held.filter((c) => Date.parse(c.publishedAt) >= cutoff);

  if (config.sweepPublished && !config.dryRun && target.length > 0) {
    // 承認待ちで見かけたコメントを覚えておく（あとで手で承認されたものを見回りで保留に戻さないため）
    const now = new Date().toISOString();
    state.seenHeld ??= {};
    for (const c of target) state.seenHeld[c.id] ??= now;
    await saveState(config.stateFile, state);
  }

  // すでに通知済み（＝あなたの判断待ち）のコメントは判定し直さない
  const fresh = target.filter((c) => !state.notified[c.id]);
  console.log(
    `承認待ち ${held.length}件（うち対象外の過去分 ${held.length - target.length}件） / 新規 ${fresh.length}件 / モード ${config.mode}${config.dryRun ? " (DRY_RUN)" : ""}`,
  );
  if (fresh.length === 0) return;

  await fillVideoTitles(accessToken, fresh);

  const verdicts = new Map<string, Verdict>();
  const forAi: HeldComment[] = [];
  for (const comment of fresh) {
    const word = findNgWord(comment.text, config.ngWords);
    if (word) {
      verdicts.set(comment.id, { id: comment.id, decision: "reject", category: "NGワード", reason: `「${word}」を含む` });
    } else {
      forAi.push(comment);
    }
  }
  for (const verdict of await classifyComments(config.model, forAi)) {
    verdicts.set(verdict.id, verdict);
  }

  const grouped: Record<Verdict["decision"], [HeldComment, Verdict][]> = { publish: [], reject: [], ask: [] };
  for (const comment of fresh) {
    const verdict = verdicts.get(comment.id)!;
    grouped[verdict.decision].push([comment, verdict]);
  }
  console.log(
    `判定結果: 公開 ${grouped.publish.length}件 / 非公開 ${grouped.reject.length}件 / 要確認 ${grouped.ask.length}件`,
  );

  const studioUrl = `https://studio.youtube.com/channel/${config.youtube.channelId}/comments/inbox`;
  let message: string;
  let notifiedIds: string[];

  if (config.mode === "auto") {
    // NGワードは文字一致で確実なので YouTube 上で非公開にする。
    // AI の「非公開」判定は承認待ちのまま残す（視聴者には見えず、間違っていても Studio から公開し直せる）。
    const ngRejects = grouped.reject.filter(([, v]) => v.category === "NGワード");
    const aiRejects = grouped.reject.filter(([, v]) => v.category !== "NGワード");
    if (!config.dryRun) {
      await setModerationStatus(accessToken, grouped.publish.map(([c]) => c.id), "published");
      await setModerationStatus(accessToken, ngRejects.map(([c]) => c.id), "rejected");
      if (grouped.publish.length > 0) {
        // 夜のまとめメールのために、自動で公開したコメントのIDだけ記録する
        const now = new Date().toISOString();
        state.published ??= {};
        for (const [c] of grouped.publish) state.published[c.id] = { at: now, videoId: c.videoId };
        await saveState(config.stateFile, state);
      }
    }

    // 承認待ちに残したもの（AIの非公開判定・要確認）は、次のチェックで判定し直さないよう記録する
    notifiedIds = [...aiRejects, ...grouped.ask].map(([c]) => c.id);

    // 承認待ちに残したもの（迷ったもの・AIが非公開と判断したもの）があるときはすぐメールする
    if (notifiedIds.length === 0) return;

    const subject =
      grouped.ask.length > 0
        ? `🍭 コメント要確認 ${grouped.ask.length}件・保留 ${aiRejects.length}件`
        : `🍭 コメントを保留にしました ${aiRejects.length}件`;
    message = [
      `${subject}（自動で公開 ${grouped.publish.length}）`,
      section("要確認・YouTube Studio で判断してください", grouped.ask),
      section("AIが非公開と判断・承認待ちに残しました（公開してよければ Studio で承認）", aiRejects),
      `YouTube Studio: ${studioUrl}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  } else {
    message = [
      `🍭 コメント審査の判定案（提案モード：YouTube 側はまだ何も変更していません）`,
      section("要確認", grouped.ask),
      section("非公開にする案", grouped.reject),
      section("公開する案", grouped.publish),
      `YouTube Studio: ${studioUrl}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    notifiedIds = fresh.map((c) => c.id);
  }

  await notify(config, message);

  if (!config.dryRun) {
    const now = new Date().toISOString();
    for (const id of notifiedIds) state.notified[id] = now;
    await saveState(config.stateFile, state);
  }
}

// 一時的な不調で毎回お知らせが飛ばないよう、3回連続で失敗したら知らせる（5〜10分おきの実行で15〜30分）
const ALERT_AFTER_FAILURES = 3;
// 同じ原因のお知らせは6時間に1回まで
const ALERT_INTERVAL_MS = 6 * 60 * 60 * 1000;

function runUrl(): string {
  const { GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID } = process.env;
  return GITHUB_SERVER_URL && GITHUB_REPOSITORY && GITHUB_RUN_ID
    ? `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`
    : "";
}

async function alertIfStuck(state: State, message: string) {
  state.failures = (state.failures ?? 0) + 1;
  if (state.failures < ALERT_AFTER_FAILURES) return;

  const last = state.alert;
  if (last && last.message === message && Date.now() - Date.parse(last.at) < ALERT_INTERVAL_MS) return;

  const text = [
    "⚠️ コメント審査が止まっています",
    `原因: ${message}`,
    "止まっている間に来たコメントは承認待ちのまま残り、直ったあとに審査されます。",
    runUrl() ? `詳細: ${runUrl()}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  try {
    await notify({ dryRun: isDryRun(), notify: loadNotifyConfig() }, text);
    state.alert = { message, at: new Date().toISOString() };
  } catch (notifyError) {
    // Gmail の設定自体が原因のときは知らせようがない。GitHub の「Run failed」メールが頼り
    console.error(`停止のお知らせも送れませんでした: ${notifyError instanceof Error ? notifyError.message : notifyError}`);
  }
}

// 毎日この時刻（日本時間）に、直前24時間に自動で公開したコメントをまとめて送る
const DIGEST_HOUR_JST = 22;
const DIGEST_MINUTE_JST = 30;

/** 直近の「22:30（日本時間）」の日時。 */
function latestDigestCutoff(now: Date): Date {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const cutoff = new Date(
    Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate(), DIGEST_HOUR_JST, DIGEST_MINUTE_JST) -
      9 * 60 * 60 * 1000,
  );
  if (cutoff.getTime() > now.getTime()) cutoff.setUTCDate(cutoff.getUTCDate() - 1);
  return cutoff;
}

async function sendDigestIfDue(config: Config, state: State) {
  if (config.mode !== "auto" || config.dryRun) return;

  const cutoff = latestDigestCutoff(new Date());
  if (!state.lastDigestAt) {
    // 初回はここを起点にして、次の22:30から送る
    state.lastDigestAt = cutoff.toISOString();
    await saveState(config.stateFile, state);
    return;
  }
  const since = Date.parse(state.lastDigestAt);
  if (since >= cutoff.getTime()) return;

  const entries = Object.entries(state.published ?? {}).filter(([, v]) => {
    const at = Date.parse(publishedAt(v));
    return at > since && at <= cutoff.getTime();
  });
  const ids = entries.map(([id]) => id);
  // comments.list は動画IDを返さないことがあるため、公開時に記録した動画IDで補う
  const videoIds = new Map(entries.map(([id, v]) => [id, typeof v === "string" ? "" : v.videoId]));

  if (ids.length > 0) {
    const accessToken = await getAccessToken(config.youtube);
    const comments = await getComments(accessToken, ids);
    for (const c of comments) c.videoId ||= videoIds.get(c.id) ?? "";
    await fillVideoTitles(accessToken, comments);
    if (comments.length > 0) {
      const text = [
        `🍭 今日自動で公開したコメント ${comments.length}件`,
        "気になるものがあれば YouTube Studio から削除してください。",
        ...comments.map((c) =>
          [
            `■ ${c.author}${c.isReply ? "（返信）" : ""}`,
            `「${truncate(c.text, 500)}」`,
            `動画: ${c.videoTitle || c.videoId || "（不明）"}`,
            commentUrl(c),
          ]
            .filter(Boolean)
            .join("\n"),
        ),
        `YouTube Studio: https://studio.youtube.com/channel/${config.youtube.channelId}/comments`,
      ].join("\n\n");
      await notify(config, text);
    }
  }
  console.log(`まとめメール: 対象 ${ids.length}件`);
  state.lastDigestAt = cutoff.toISOString();
  await saveState(config.stateFile, state);
}

/** 1回分のチェック。成功したら true を返す。 */
async function checkOnce(stateFile: string, state: State): Promise<boolean> {
  try {
    const config = loadConfig();
    await moderate(config, state);
    await sendDigestIfDue(config, state);
    if (state.failures || state.alert) {
      state.failures = 0;
      delete state.alert;
      if (!isDryRun()) await saveState(stateFile, state);
    }
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    await alertIfStuck(state, message);
    if (!isDryRun()) await saveState(stateFile, state);
    return false;
  }
}

function minutesFromEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

async function main() {
  const stateFile = stateFilePath();
  const state = await loadState(stateFile);

  // GitHub の定期実行は15〜30分遅れることがあるため、1回の起動の中で LOOP_MINUTES の間、
  // INTERVAL_MINUTES おきにチェックを繰り返す。0 なら1回だけ（手動実行用）。
  const loopMs = minutesFromEnv("LOOP_MINUTES", 0) * 60_000;
  const intervalMs = Math.max(minutesFromEnv("INTERVAL_MINUTES", 2), 0.5) * 60_000;
  const deadline = Date.now() + loopMs;

  let ok = await checkOnce(stateFile, state);
  while (Date.now() + intervalMs < deadline) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
    ok = await checkOnce(stateFile, state);
  }

  if (!ok) process.exitCode = 1;
}

await main();
