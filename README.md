# Focus Pomodoro

A simple, distraction-free Pomodoro focus timer.

## Status

A working, distraction-free Pomodoro focus timer. Open pomodoro.html directly in a modern browser: no server, account, network, or dependencies needed. The timer is deadline-based, so background-tab throttling doesn't extend a session. Regression tests run on Windows and Ubuntu in GitHub Actions.

## Goals

- Keep the focus workflow minimal and fast.
- Make timing and session state clear.
- Avoid unnecessary UI and distractions.
- Keep the project easy to run, review, and extend.

## Reliable timer behavior

The timer uses a deadline rather than counting interval callbacks. Background
tab throttling does not extend a focus session; the display catches up when
the tab wakes. While the page is open, moving the system clock backwards
does not freeze the countdown. Pause preserves the remaining time, Reset
cancels the previous deadline, and a focus session is counted only once.
Breaks are never counted. Selecting the current duration again keeps your
progress. Use Reset to start it over or select a different duration to switch.

When the browser permits session storage, refreshing the same tab restores
its running or paused timer, selected duration, and completed focus count.
On a normal reload, time already spent on the page is kept even if the
system clock was turned back. This checkpoint needs the browser to fire
`pagehide`; a force-killed tab may not get a chance to save it. An elapsed
deadline is counted on reload, without a repeated count on subsequent
refreshes. New independent tabs start their own timers; this is
not a cross-tab or permanent history. If storage is unavailable or its saved
state is invalid, the timer still works normally for the current page.

Open `pomodoro.html` directly in a modern browser. No server, account,
network, or dependencies are needed; optional audio may be blocked.

Regression tests (Node.js 20+):

```bash
node --test test/timer.test.mjs
```

GitHub Actions runs the tests on Windows and Ubuntu.

## License

MIT
