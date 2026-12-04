/** Whether the home RIZEL'S DESK shows the covered (advertising) card that links to the PRO introduction page (owner, fixes-1204).
 * Anyone whose effective plan is not PRO gets it once the membership check has answered (FREE members, signed-out visitors, and the owner's
 * FREE preview); the owner's accounts read as PRO by default (AGENTS.md, operator access), so they see the open desk. */
export function deskCovered(plan: "free" | "pro" | null, settled: boolean): boolean {
  return plan !== "pro" && settled;
}
