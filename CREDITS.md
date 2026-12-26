# Credits

Jenni's Android floating bubble (`mobile/android/`) is original code. Its
behaviour follows patterns from two open-source libraries; no code was copied
from them. Thank you to their authors.

| Project | Licence | What we learned from it |
|---|---|---|
| [TorryDo/Floating-Bubble-View](https://github.com/TorryDo/Floating-Bubble-View) | Apache-2.0 | Bubble that glides to the screen edge, a close target the bubble is dropped on, running it from a "special use" foreground service on Android 14+, asking for notification permission on Android 13+ |
| [recruit-lifestyle/FloatingView](https://github.com/recruit-lifestyle/FloatingView) | Apache-2.0 | Trash/close target at the bottom while dragging, edge snapping with a small overshoot, keeping the bubble on screen |

The app shell is [Capacitor](https://capacitorjs.com) (MIT).

## Ideas from OpenJarvis

Several patterns in Jenni were studied from [OpenJarvis](https://github.com/open-jarvis/OpenJarvis)
(Stanford Hazy Research, Apache-2.0), among them scoped permission memory (`docs/approvals.js`), sending only
the tools a turn needs (`docs/toolselect.js`), the spoken-briefing style (`docs/briefing.js`) and model fallback as a policy.
The code was written fresh for Jenni; no OpenJarvis code is included. The full ledger is in
[`notes/OPENJARVIS-NOTES.md`](notes/OPENJARVIS-NOTES.md). Thank you to its authors.
