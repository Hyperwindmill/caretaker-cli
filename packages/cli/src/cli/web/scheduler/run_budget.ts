/** The wall-clock budget of a run, which stands still while the supervisor
 *  thinks: the wait is not the agent's. */
export interface RunBudget {
  hold(): void;
  resume(): void;
  clear(): void;
}
export function runBudget(ms: number, onEnd: () => void): RunBudget {
  let left = ms;
  let since = Date.now();
  let holds = 0;
  let over = false;
  let timer = setTimeout(onEnd, left);
  return {
    hold() {
      if (holds++ > 0) return;
      clearTimeout(timer);
      left -= Date.now() - since;
    },
    resume() {
      if (--holds > 0 || over) return;
      since = Date.now();
      timer = setTimeout(onEnd, Math.max(0, left));
    },
    clear() {
      over = true;
      clearTimeout(timer);
    },
  };
}
