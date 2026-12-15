// The notification card's device state as shown and reported (owner, Dec 15: RESOLUTE's 「スマホ通知がオフです」 showed for a moment and
// went away). iPhone's home-screen app sometimes drops the push subscription; the check then answers "off" (no subscription, or the
// server no longer knows it) and the card registers the device again quietly. Until that has run, "off" is not settled.

/** A quiet re-registration is due: the check says off, this device was on last time, the permission is still granted and it has not run this visit. */
export function healDue(input: { state: string; key: string; wasOn: boolean | null; healed: boolean; permission: string | undefined }): boolean {
  return input.state === "off" && !!input.key && input.wasOn === true && !input.healed && input.permission === "granted";
}

/** The state this device shows and reports: "off" while a re-registration is due or running reads "checking". */
export function settledDeviceState<S extends string>(state: S, healPending: boolean): S | "checking" {
  return healPending && state === "off" ? "checking" : state;
}
