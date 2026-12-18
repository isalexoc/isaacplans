/**
 * The agent's live-listening preferences, kept in this browser (localStorage): nothing personal,
 * just how he likes to listen. Safe to call during server rendering (falls back to the default).
 */

const MIC_KEY = "liveListen.captureMic";

/** Also transcribe the agent's own voice? On by default: it is what makes a bare "no" usable. */
export function readCaptureMic(): boolean {
  try {
    return typeof window === "undefined" ? true : window.localStorage.getItem(MIC_KEY) !== "false";
  } catch {
    return true;
  }
}

export function writeCaptureMic(value: boolean): void {
  try {
    window.localStorage.setItem(MIC_KEY, value ? "true" : "false");
  } catch {
    /* private mode: the default applies next time */
  }
}
