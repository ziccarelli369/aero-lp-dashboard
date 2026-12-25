/**
 * Runs `pull` now and then `ms` after each run ends. In a background tab it waits, and runs when the tab is shown.
 * `pull` returns the wait before the next run, or nothing for the usual one.
 */
export function repeat(pull: () => Promise<number | void>, ms: number): () => void {
  let stop = false;
  let timer = 0;
  let due = false;
  const run = async () => {
    due = false;
    const wait = (await pull()) ?? ms;
    if (!stop) timer = window.setTimeout(next, wait);
  };
  const next = () => {
    if (document.visibilityState === "hidden") due = true;
    else void run();
  };
  const shown = () => {
    if (due && document.visibilityState !== "hidden") void run();
  };
  document.addEventListener("visibilitychange", shown);
  void run();
  return () => {
    stop = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", shown);
  };
}
