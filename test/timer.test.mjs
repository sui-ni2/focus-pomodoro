import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(path.join(root, "pomodoro.html"), "utf8");
const match = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(match, "inline offline-compatible timer script must exist");

const STORAGE_KEY = "focus-pomodoro.timer.v1";

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

function harness({ initialNow = 0, storage = memoryStorage(), window = { sessionStorage: storage } } = {}) {
  let now = initialNow, monotonic = 0, nextId = 1;
  const timers = new Map(), listeners = new Map();
  const elements = Object.fromEntries(
    ["time", "mode", "prog", "toggle", "count", "reset"].map(id => [id, { textContent: "", style: {}, onclick: null }])
  );
  elements.count.textContent = "Sessions completed: 0";
  const tabs = [25, 5, 15].map(minutes => ({
    dataset: { min: String(minutes) },
    classList: { add() {}, remove() {} },
    attributes: { "aria-pressed": String(minutes === 25) },
    setAttribute(name, value) { this.attributes[name] = value; },
    onclick: null,
  }));
  const document = {
    getElementById(id) { return elements[id]; },
    querySelectorAll(selector) {
      assert.equal(selector, ".tabs button");
      return tabs;
    },
  };
  vm.runInNewContext(match[1], {
    document, window: Object.assign(Object.create(window), {
      addEventListener(name, callback) { listeners.set(name, callback); },
    }),
    Date: { now: () => now },
    performance: { now: () => monotonic },
    setInterval(callback) {
      const id = nextId++;
      timers.set(id, callback);
      return id;
    },
    clearInterval(id) { timers.delete(id); },
  }, { filename: "pomodoro.html" });
  return {
    elements, tabs, storage,
    pagehide() { listeners.get("pagehide")?.(); },
    reload(elapsed = 0) { return harness({ initialNow: now + elapsed, storage, window }); },
    click(id) { elements[id].onclick(); },
    switchTo(minutes) { tabs.find(t => Number(t.dataset.min) === minutes).onclick(); },
    advance(ms) {
      now += ms;
      monotonic += ms;
      for (const callback of [...timers.values()]) callback();
    },
    elapseWithoutCallback(ms) { now += ms; monotonic += Math.max(0, ms); },
    shiftWall(ms) { now += ms; },
    get activeTimers() { return timers.size; },
  };
}

test("background throttling preserves the real 25-minute duration", () => {
  const app = harness();
  assert.equal(app.elements.time.textContent, "25:00");
  app.click("toggle");
  app.advance(90_000);
  assert.equal(app.elements.time.textContent, "23:30");
  app.advance(1_410_000);
  assert.equal(app.elements.time.textContent, "00:00");
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
  assert.equal(app.activeTimers, 0);
  app.click("toggle");
  assert.equal(app.elements.time.textContent, "25:00");
  app.advance(1_000);
  assert.equal(app.elements.time.textContent, "24:59");
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
});

test("pause preserves subsecond time and stops elapsed time", () => {
  const app = harness();
  app.click("toggle");
  app.advance(1_450);
  assert.equal(app.elements.time.textContent, "24:59");
  app.click("toggle");
  assert.equal(app.elements.toggle.textContent, "Resume");
  assert.equal(app.activeTimers, 0);
  app.advance(30_000);
  assert.equal(app.elements.time.textContent, "24:59");
  app.click("toggle");
  app.advance(550);
  assert.equal(app.elements.time.textContent, "24:58");
});

test("a break does not count as a completed focus session", () => {
  const app = harness();
  app.switchTo(5);
  app.click("toggle");
  app.advance(300_000);
  assert.equal(app.elements.time.textContent, "00:00");
  assert.equal(app.elements.count.textContent, "Sessions completed: 0");
  assert.equal(app.elements.mode.textContent, "Break over — back to focus!");
});

test("reset or mode switch cancels previous timer", () => {
  const app = harness();
  app.click("toggle");
  app.advance(30_000);
  app.click("reset");
  assert.equal(app.elements.time.textContent, "25:00");
  assert.equal(app.activeTimers, 0);
  app.switchTo(15);
  app.click("toggle");
  app.advance(10_000);
  assert.equal(app.elements.time.textContent, "14:50");
  app.switchTo(25);
  assert.equal(app.activeTimers, 0);
  assert.equal(app.elements.time.textContent, "25:00");
});

test("timer status and duration selection are accessible without distracting announcements", () => {
  assert.match(html, /id="mode" role="status" aria-live="polite"/);
  assert.match(html, /id="time" role="timer"/);
  assert.match(html, /<svg[^>]*aria-hidden="true"/);
  assert.match(html, /data-min="25"[^>]*aria-pressed="true"/);
  assert.match(html, /data-min="5"[^>]*aria-pressed="false"/);
  assert.match(html, /button:focus-visible/);
  assert.match(html, /width:min\(340px, calc\(100vw - 24px\)\)/);
  assert.match(html, /flex-wrap:wrap/);
  assert.match(html, /viewBox="0 0 200 200"/);
  assert.match(html, /width:min\(200px, 100%\)/);

  const app = harness();
  app.switchTo(5);
  assert.deepEqual(app.tabs.map(t => t.attributes["aria-pressed"]), ["false", "true", "false"]);
  app.switchTo(25);
  assert.deepEqual(app.tabs.map(t => t.attributes["aria-pressed"]), ["true", "false", "false"]);
  app.click("toggle");
  app.advance(1_500_000);
  assert.equal(app.elements.mode.textContent, "Focus done! Take a break.");
});

test("forced colors keep a visible non-color cue on the pressed duration", () => {
  const selection = html.match(/@media\s*\(forced-colors:\s*active\)\s*\{\s*\.tabs button\[aria-pressed="true"\]\s*\{([^}]+)\}/);
  assert.match(selection?.[1] ?? "", /text-decoration(?:-line)?:\s*underline\b/);
});

test("overdue focus is counted when Reset is clicked before a throttled callback", () => {
  const app = harness();
  app.click("toggle");
  app.elapseWithoutCallback(25 * 60_000 + 1);
  app.click("reset");
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
  assert.equal(app.elements.time.textContent, "25:00");
  assert.equal(app.activeTimers, 0);
  app.advance(1_000);
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
});

test("overdue focus is counted when switching modes before a throttled callback", () => {
  const app = harness();
  app.click("toggle");
  app.elapseWithoutCallback(25 * 60_000 + 1);
  app.switchTo(5);
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
  assert.equal(app.elements.time.textContent, "05:00");
  assert.equal(app.activeTimers, 0);
  app.click("toggle");
  app.advance(300_000);
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
});

test("Reset and mode switching before deadline still cancel, without credit", () => {
  for (const action of ["reset", "switch"]) {
    const app = harness();
    app.click("toggle");
    app.elapseWithoutCallback(25 * 60_000 - 1);
    if (action === "reset") app.click("reset");
    else app.switchTo(5);
    assert.equal(app.elements.count.textContent, "Sessions completed: 0");
    assert.equal(app.activeTimers, 0);
  }
});

test("reload restores an active focus timer and counts completion once", () => {
  const app = harness();
  app.click("toggle");
  app.advance(90_000);
  const restored = app.reload(5_000);
  assert.equal(restored.elements.time.textContent, "23:25");
  assert.equal(restored.elements.toggle.textContent, "Pause");
  assert.equal(restored.activeTimers, 1);
  restored.advance(1_405_000);
  assert.equal(restored.elements.time.textContent, "00:00");
  assert.equal(restored.elements.count.textContent, "Sessions completed: 1");
  assert.equal(restored.activeTimers, 0);
  const completed = restored.reload(10_000);
  assert.equal(completed.elements.time.textContent, "00:00");
  assert.equal(completed.elements.count.textContent, "Sessions completed: 1");
  assert.equal(completed.elements.mode.textContent, "Focus done! Take a break.");
  assert.equal(completed.activeTimers, 0);
  completed.click("toggle");
  completed.advance(1_000);
  assert.equal(completed.elements.time.textContent, "24:59");
  assert.equal(completed.elements.count.textContent, "Sessions completed: 1");
});

test("paused break retains mode and exact subsecond remaining time after reload", () => {
  const app = harness();
  app.switchTo(5);
  app.click("toggle");
  app.advance(1_450);
  app.click("toggle");
  const restored = app.reload(30_000);
  assert.equal(restored.elements.time.textContent, "04:59");
  assert.equal(restored.elements.toggle.textContent, "Resume");
  assert.equal(restored.elements.mode.textContent, "Break paused");
  assert.deepEqual(restored.tabs.map(t => t.attributes["aria-pressed"]), ["false", "true", "false"]);
  assert.equal(restored.activeTimers, 0);
  restored.click("toggle");
  restored.advance(550);
  assert.equal(restored.elements.time.textContent, "04:58");
  restored.advance(298_000);
  assert.equal(restored.elements.time.textContent, "00:00");
  assert.equal(restored.elements.count.textContent, "Sessions completed: 0");
  assert.equal(restored.reload().elements.mode.textContent, "Break over — back to focus!");
});

test("overdue reload settles stored deadline exactly once without an interval callback", () => {
  const app = harness();
  app.click("toggle");
  const restored = app.reload(25 * 60_000 + 25_000);
  assert.equal(restored.elements.time.textContent, "00:00");
  assert.equal(restored.elements.count.textContent, "Sessions completed: 1");
  assert.equal(restored.activeTimers, 0);
  const again = restored.reload(999_000);
  assert.equal(again.elements.count.textContent, "Sessions completed: 1");
  assert.equal(again.activeTimers, 0);
});

test("reset and duration change persist without resurrecting a cancelled deadline", () => {
  const app = harness();
  app.click("toggle");
  app.advance(1_500_000);
  app.click("toggle");
  app.advance(10_000);
  app.click("reset");
  const reset = app.reload(2_000_000);
  assert.equal(reset.elements.time.textContent, "25:00");
  assert.equal(reset.activeTimers, 0);
  assert.equal(reset.elements.count.textContent, "Sessions completed: 1");
  reset.switchTo(15);
  const switched = reset.reload(1_000);
  assert.equal(switched.elements.time.textContent, "15:00");
  assert.equal(switched.activeTimers, 0);
  assert.deepEqual(switched.tabs.map(t => t.attributes["aria-pressed"]), ["false", "false", "true"]);
  assert.equal(switched.elements.count.textContent, "Sessions completed: 1");
});

test("an independent tab does not share this tab's timer state", () => {
  const app = harness();
  app.click("toggle");
  app.advance(1_500_000);
  const fresh = harness();
  assert.equal(fresh.elements.time.textContent, "25:00");
  assert.equal(fresh.elements.count.textContent, "Sessions completed: 0");
  assert.equal(fresh.activeTimers, 0);
});

test("invalid stored state fails softly and is replaced by the next valid action", () => {
  const valid = { version: 1, minutes: 25, phase: "running", sessions: 1, remainingMs: 1_500_000, deadlineMs: 1_500_001 };
  for (const raw of [
    "{", "null", "[]",
    JSON.stringify({ ...valid, version: 2 }),
    JSON.stringify({ ...valid, minutes: 60 }),
    JSON.stringify({ ...valid, phase: "unknown" }),
    JSON.stringify({ ...valid, sessions: -1 }),
    JSON.stringify({ ...valid, remainingMs: -1 }),
    JSON.stringify({ ...valid, remainingMs: 1_500_001 }),
    JSON.stringify({ ...valid, deadlineMs: null }),
    JSON.stringify({ ...valid, deadlineMs: "1500001" }),
    JSON.stringify({ ...valid, phase: "paused" }),
    JSON.stringify({ ...valid, phase: "finished", deadlineMs: null }),
    JSON.stringify({ ...valid, phase: "idle", deadlineMs: null, remainingMs: 10 }),
  ]) {
    const storage = memoryStorage();
    storage.setItem(STORAGE_KEY, raw);
    const app = harness({ storage });
    assert.equal(app.elements.time.textContent, "25:00", raw);
    assert.equal(app.elements.count.textContent, "Sessions completed: 0", raw);
    assert.equal(app.activeTimers, 0, raw);
    app.click("toggle");
    const recovered = app.reload(1_000);
    assert.equal(recovered.elements.time.textContent, "24:59", raw);
    assert.equal(recovered.activeTimers, 1, raw);
  }
});

test("unavailable or unwritable storage does not interrupt the in-memory timer", () => {
  for (const window of [
    {},
    { get sessionStorage() { throw new Error("blocked"); } },
    { sessionStorage: { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } } },
    { sessionStorage: { getItem() { return null; }, setItem() { throw new Error("quota"); } } },
  ]) {
    const app = harness({ window });
    app.click("toggle");
    app.advance(1_500_000);
    assert.equal(app.elements.time.textContent, "00:00");
    assert.equal(app.elements.count.textContent, "Sessions completed: 1");
    assert.equal(app.activeTimers, 0);
  }
});

test("a backwards clock at reload cannot restore more than the last stored remainder", () => {
  const app = harness({ initialNow: 100_000 });
  app.click("toggle");
  app.advance(30_000);
  const mid = app.reload();
  assert.equal(mid.elements.time.textContent, "24:30");
  const resetClock = mid.reload(-100_000);
  assert.equal(resetClock.elements.time.textContent, "24:30");
  resetClock.advance(1_000);
  assert.equal(resetClock.elements.time.textContent, "24:29");
});

test("failed state update discards a stale running deadline when removal is available", () => {
  for (const action of ["pause", "reset", "finish"]) {
    const backing = memoryStorage();
    let failWrites = false;
    const storage = {
      getItem(key) { return backing.getItem(key); },
      setItem(key, value) {
        if (failWrites) throw new Error("quota");
        backing.setItem(key, value);
      },
      removeItem(key) { backing.removeItem(key); },
    };
    const app = harness({ storage });
    app.click("toggle");
    assert.equal(JSON.parse(backing.getItem(STORAGE_KEY)).phase, "running");
    app.advance(1_000);
    failWrites = true;
    if (action === "pause") app.click("toggle");
    else if (action === "reset") app.click("reset");
    else app.advance(1_499_000);
    assert.equal(backing.getItem(STORAGE_KEY), null);
    assert.equal(app.activeTimers, 0);
    assert.equal(app.reload().activeTimers, 0);
  }
});

test("pausing after a backwards system clock change does not save an invalid remainder", () => {
  const app = harness({ initialNow: 200_000 });
  app.click("toggle");
  app.advance(30_000);
  app.elapseWithoutCallback(-100_000);
  app.click("toggle");
  assert.equal(app.elements.time.textContent, "24:30");
  const paused = app.reload();
  assert.equal(paused.elements.time.textContent, "24:30");
  assert.equal(paused.elements.toggle.textContent, "Resume");
  assert.equal(paused.activeTimers, 0);
});

test("running countdown keeps advancing after the OS clock is set back", () => {
  const app = harness({ initialNow: 10_000_000 });
  app.click("toggle");
  app.advance(10_000);
  app.shiftWall(-3_600_000);
  app.advance(15_000);
  assert.equal(app.elements.time.textContent, "24:35");
  app.advance(1_475_000);
  assert.equal(app.elements.mode.textContent, "Focus done! Take a break.");
  app.advance(3_600_000);
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
  assert.equal(app.activeTimers, 0);
});

test("time already elapsed during system sleep is not lost on a later wall-clock correction", () => {
  const app = harness({ initialNow: 10_000_000 });
  app.switchTo(5);
  app.click("toggle");
  // On some systems the monotonic clock stops during sleep; the wall deadline catches up.
  app.shiftWall(290_000);
  app.advance(1_000);
  assert.equal(app.elements.time.textContent, "00:09");
  app.shiftWall(-3_600_000);
  app.advance(9_000);
  assert.equal(app.elements.mode.textContent, "Break over — back to focus!");
  assert.equal(app.elements.count.textContent, "Sessions completed: 0");
  assert.equal(app.activeTimers, 0);
});

test("pausing and resuming after a backwards adjustment preserves actual remaining time", () => {
  const app = harness({ initialNow: 10_000_000 });
  app.click("toggle");
  app.advance(250);
  app.shiftWall(-3_600_000);
  app.elapseWithoutCallback(1_250);
  app.click("toggle");
  assert.equal(JSON.parse(app.storage.getItem(STORAGE_KEY)).remainingMs, 1_498_500);
  app.advance(60_000);
  app.click("toggle");
  app.advance(500);
  assert.equal(app.elements.time.textContent, "24:58");
});

test("selecting the running duration leaves its original deadline and interval intact", () => {
  const app = harness();
  app.click("toggle");
  app.advance(60_000);
  app.switchTo(25);
  assert.equal(app.elements.time.textContent, "24:00");
  assert.equal(app.elements.toggle.textContent, "Pause");
  assert.equal(app.activeTimers, 1);
  app.advance(1_440_000);
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
});

test("selecting the paused duration keeps the exact remainder for Resume and reload", () => {
  const app = harness();
  app.switchTo(5);
  app.click("toggle");
  app.advance(20_450);
  app.click("toggle");
  app.switchTo(5);
  assert.equal(app.elements.toggle.textContent, "Resume");
  assert.equal(app.activeTimers, 0);
  const restored = app.reload(10_000);
  assert.equal(restored.elements.time.textContent, "04:40");
  restored.click("toggle");
  restored.advance(550);
  assert.equal(restored.elements.time.textContent, "04:39");
});

test("reselecting after a throttled deadline settles the session once without resetting it", () => {
  const app = harness();
  app.click("toggle");
  app.elapseWithoutCallback(1_500_001);
  app.switchTo(25);
  app.switchTo(25);
  assert.equal(app.elements.time.textContent, "00:00");
  assert.equal(app.elements.count.textContent, "Sessions completed: 1");
  assert.equal(app.activeTimers, 0);
  app.click("reset");
  assert.equal(app.elements.time.textContent, "25:00");
});

test("normal reload after a backwards clock adjustment preserves elapsed running time", () => {
  const app = harness({ initialNow: 10_000_000 });
  app.click("toggle");
  app.advance(300_000);
  app.shiftWall(-3_600_000);
  app.advance(60_000);
  assert.equal(app.elements.time.textContent, "19:00");
  app.pagehide();
  const restored = app.reload();
  assert.equal(restored.elements.time.textContent, "19:00");
  restored.advance(1_140_000);
  assert.equal(restored.elements.count.textContent, "Sessions completed: 1");
});

test("leaving a page with a delayed overdue callback settles focus once, silently", () => {
  let audioCalls = 0;
  const storage = memoryStorage();
  const window = { sessionStorage: storage, get AudioContext() { audioCalls++; } };
  const app = harness({ initialNow: 10_000_000, storage, window });
  app.click("toggle");
  app.advance(1_490_000);
  app.shiftWall(-3_600_000);
  app.elapseWithoutCallback(10_000);
  app.pagehide();
  const restored = app.reload();
  assert.equal(restored.elements.time.textContent, "00:00");
  assert.equal(restored.elements.count.textContent, "Sessions completed: 1");
  restored.pagehide();
  assert.equal(restored.reload().elements.count.textContent, "Sessions completed: 1");
  assert.equal(audioCalls, 0);
});

test("a pagehide checkpoint does not pause a running timer during time away", () => {
  const app = harness({ initialNow: 10_000_000 });
  app.click("toggle");
  app.advance(300_000);
  app.pagehide();
  assert.equal(app.reload(20_000).elements.time.textContent, "19:40");
});
