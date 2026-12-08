import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Speed audit, Dec 8: a signed-out visitor waited ~10 s (three 401 retries) for the RESOLUTE sign-in message.
test("RESOLUTE says 'please sign in' at the first 401 only when the identity SDK has loaded with no session", () => {
  const identity = read("app/resolute/identity.tsx");
  // Before the SDK has loaded, only a browser the server saw with no session cookie at all (server-identity.tsx `visitor`).
  assert.match(identity, /<SignedOutProvider value=\{isLoaded \? !sessionId : visitor\}><Screens \{\.\.\.props\}\/><\/SignedOutProvider>/);
  const shell = read("app/resolute/tool-shell.tsx");
  assert.match(shell, /const signedOut=useKnownSignedOut\(\);/);
  // A session that is still refreshing keeps the retries.
  assert.match(shell, /const retryLater=\(\)=>\{ if\(failures>=3\) return false;/);
  assert.match(shell, /\},\[identityReady,attempt,reviewing,signedOut\]\);/);
  // Without the identity provider (membership not configured) nothing changes.
  assert.match(read("app/resolute/identity-state.ts"), /const SignedOut = createContext\(false\);/);
});
