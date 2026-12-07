import { describe, expect, it } from "vitest";
import { SEEN_AFTER_MS, SEEN_EVERY_MS, startSeenTimer, type SeenClock } from "../seen";

/** A clock the test moves by hand. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; callback: () => void }>();
  const clock: SeenClock = {
    now: () => now,
    setTimeout: (callback, ms) => {
      const id = next++;
      timers.set(id, { at: now + ms, callback });
      return id;
    },
    clearTimeout: (handle) => void timers.delete(handle as number),
  };
  const advance = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].callback();
    }
    now = until;
  };
  return { clock, advance };
}

describe("startSeenTimer", () => {
  it("counts Home as seen after 5 seconds on screen, then every 5 minutes", () => {
    const { clock, advance } = fakeClock();
    let pings = 0;
    startSeenTimer(() => pings++, clock, true);
    advance(SEEN_AFTER_MS - 1);
    expect(pings).toBe(0);
    advance(1);
    expect(pings).toBe(1);
    advance(SEEN_EVERY_MS);
    expect(pings).toBe(2);
  });

  it("doesn't count a quick reload or a glance", () => {
    const { clock, advance } = fakeClock();
    let pings = 0;
    const timer = startSeenTimer(() => pings++, clock, true);
    advance(2_000);
    timer.stop();
    advance(SEEN_EVERY_MS);
    expect(pings).toBe(0);
  });

  it("counts nothing while the tab is hidden, and the full 5 seconds again once it shows", () => {
    const { clock, advance } = fakeClock();
    let pings = 0;
    const timer = startSeenTimer(() => pings++, clock, false);
    advance(SEEN_EVERY_MS);
    expect(pings).toBe(0);
    timer.setVisible(true);
    advance(3_000);
    timer.setVisible(false);
    advance(SEEN_EVERY_MS);
    expect(pings).toBe(0);
    timer.setVisible(true);
    advance(SEEN_AFTER_MS);
    expect(pings).toBe(1);
  });

  it("counts opening something from Home, at most once in a while", () => {
    const { clock, advance } = fakeClock();
    let pings = 0;
    const timer = startSeenTimer(() => pings++, clock, true);
    timer.interacted();
    timer.interacted();
    expect(pings).toBe(1);
    advance(SEEN_AFTER_MS);
    // The dwell still says so: it is a separate look.
    expect(pings).toBe(2);
    advance(1_000);
    timer.interacted();
    expect(pings).toBe(2);
    advance(10_000);
    timer.interacted();
    expect(pings).toBe(3);
  });
});
