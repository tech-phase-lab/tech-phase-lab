/** Bound SDK work which does not itself accept an AbortSignal. */
export function waitForIdentity<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => { signal.removeEventListener("abort", abort); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
    task.then(value => { signal.removeEventListener("abort", abort); resolve(value); },
      error => { signal.removeEventListener("abort", abort); reject(error); });
    if (signal.aborted) abort();
  });
}

/** Renew the SDK session, waiting while the identity SDK is still loading (its refresh throws "identity-loading" until then).
 * PRO audit, Nov 29: スマホ通知 asked the server before the SDK had loaded; the server's "sign in" answer led to a renewal that threw
 * at once, and the page showed 「通知の状態を確認できませんでした」 (could not check) to a signed-out visitor instead of the sign-in link,
 * and would have done the same to a member whose session cookie had lapsed. `current` returns the latest refresh function, since the
 * one captured when the check started never sees the SDK finish loading. Resolves false when the SDK holds no session. */
export async function renewIdentityWhenReady(current: () => (force?: boolean) => Promise<void | boolean>, signal: AbortSignal,
  { waitMs = 8_000, stepMs = 200 }: { waitMs?: number; stepMs?: number } = {}): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    signal.throwIfAborted();
    try { return (await waitForIdentity(current()(true), signal)) !== false; }
    catch (error) {
      if (signal.aborted || !(error instanceof Error && error.message === "identity-loading") || Date.now() >= deadline) throw error;
    }
    await waitForIdentity(new Promise<void>(resolve => setTimeout(resolve, stepMs)), signal);
  }
}

/** Renew the SDK session before asking the server for entitlements.
 * No browser role claims or token persistence: the server remains authoritative. */
export async function recoverMember(refresh: (force?: boolean) => Promise<void | boolean>, signal: AbortSignal, resume = false) {
  signal.throwIfAborted();
  // `false`: the identity SDK has loaded and holds no session, so a signed-out answer is final (no second /api/research/member read).
  const sdkSignedIn = await waitForIdentity(refresh(resume), signal);
  signal.throwIfAborted();
  async function read() {
    const response = await fetch("/api/research/member", { cache: "no-store", signal });
    return { response, member: await response.json() };
  }
  let result = await read();
  if (result.response.ok && result.member.status === "signed-out" && sdkSignedIn !== false) {
    await waitForIdentity(refresh(true), signal);
    signal.throwIfAborted();
    result = await read();
  }
  return result;
}
