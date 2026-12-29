/**
 * langbuildX — Forge Agent (v2 Placeholder)
 * Zero-dependency ES2022 module.
 * Legacy IR-based architect logic has been retired in v2.
 */

export const MAX_REPAIR_RETRIES = 3;

export const FORGE_AGENT_UNAVAILABLE_MSG =
  "Forge Agent is coming soon. Create an Empty Skeleton in Pro IDE or import a .lbx language pack to get started.";

export const STARTER_PROMPTS = Object.freeze([]);

/**
 * Honest Forge Agent placeholder — returns no fake replies and makes no
 * broken imports into removed v1 IR modules.
 */
export async function runArchitectAgent() {
  return {
    ok: false,
    aborted: false,
    attempt: 0,
    error: FORGE_AGENT_UNAVAILABLE_MSG,
    lastDetails: "",
  };
}
