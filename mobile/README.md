# Jenni as an Android app

`docs/` (the PWA) is wrapped with Capacitor; no UI is duplicated.

**Build:** GitHub → Actions → *android-apk* → Run workflow → download `jenni-debug-apk` → sideload.
*Status: the workflow is written but has not been run yet — expect to fix a line or two on its first run.*

**Works in the wrapper:** everything the PWA does, with a real Android mic permission prompt,
installed icon, no browser chrome, Gemini Live voice, Drive, tools.

**Does not exist yet (honest limits):**
| Want | Why it is missing | Path |
|---|---|---|
| Hears "Hey Jenni" with the screen off | A WebView is suspended when the app is backgrounded | Foreground service with a microphone type (`FOREGROUND_SERVICE_MICROPHONE`) + on-device wake word (Picovoice Porcupine, free personal key + custom "Hey Jenni" model) — native Kotlin, needs a device to test |
| Call / SMS / alarm / WhatsApp by voice | Browsers cannot; Android intents can | A small Capacitor plugin exposing intents to `docs/tools.js` |
| Works when the phone is off or locked | — | Already covered by the server: Telegram voice notes → scheduler/automation (see `AUTOMATION.md`) |

Until the foreground service exists, the realistic hands-free setup is: wrapper app open + screen on
(wake lock is held) for Live voice, and Telegram for everything else.

## Google (Drive / Gmail / Calendar) in the APK
Google blocks sign-in inside an app WebView, so the APK signs in through the phone's browser and returns via `in.jenni.agent://oauth`.
One-time, in Google Cloud → Credentials → your **Web** OAuth client → *Authorized redirect URIs*, add:
`https://anveshix.github.io/Jennie-Voice-agent-/docs/oauth.html`
Then in the app: Drive → paste client ID → Connect Google.
