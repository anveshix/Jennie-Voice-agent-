# Jenni as an Android app (Jenni Android ऐप)

`docs/` (the web app) is wrapped with Capacitor, so the app and the website are
the same Jenni. On top of it, `mobile/android/` adds what only a real Android app
can do:

| Part (हिस्सा) | What it does |
|---|---|
| **Floating bubble (हर ऐप के ऊपर bubble)** | A small round Jenni button that stays over every app, like Wispr Flow. Tap → a panel opens at the bottom and Jenni listens (Hindi or English). Your words show live. Then **Jenni से करवाओ** (hand it to Jenni), **✎ बदलो** (open it to edit) or **Copy** (paste into the app you are in). Drag it anywhere; let go and it glides to the edge. Drag it onto the ✕ at the bottom to turn it off. Long-press opens Jenni. It fades a little when idle and comes back after a restart if it was on. |
| **Home-screen widget (होम स्क्रीन widget)** | A 4×1 card: Jenni's mark, status, and buttons for type, bubble and a big blue mic. Plus a 1×1 one-tap mic. |
| **Quick Settings tile (Jenni बोलो)** | Pull down the notification shade, tap the tile, speak. |
| **New start screen (नई शुरुआत स्क्रीन)** | Greeting, a large living voice orb, status pills (key, PIN, memories, pending work), six one-tap starters, and the bubble/widget switches. |

## Install (इंस्टॉल कैसे करें)

1. Download **Jenni.apk** on the phone (from the release `android-latest`, or from a
   build's artifacts).
2. Open it → if Android asks, allow **Install unknown apps (अनजान ऐप इंस्टॉल)** for
   your browser or Files app → **Install**.
3. Open Jenni → enter PIN / key as before.
4. Bubble: Home screen card → **चालू करें (Turn on)** → Android opens **Display over other
   apps (दूसरे ऐप के ऊपर दिखाना)** → switch Jenni ON → come back. Allow the
   microphone and notifications when asked.
5. Widget: Setup → *Memory, skills, journal, bot, backup* → **Home screen widget jodo**, or long-press the
   home screen → Widgets → Jenni.

**Updating from the old app:** if Android says the app "conflicts" or will not
update, the old APK was signed with a different key. First Setup → *Memory, skills, journal, bot, backup* →
**Export data**, uninstall the old Jenni, install the new one, then import. Your
API key is not in the export, so paste it again.

## How it is built

`.github/workflows/android.yml` runs on every PR and on main:
`npx cap add android` (Capacitor 8.7.1) → `node mobile/android/patch.mjs`
(copies the Java code and resources, patches the manifest, theme, splash and
version) → `./gradlew assembleRelease` (a release build, not debuggable,
signed with the debug key) → artifact **Jenni-apk**. On main a separate small
job, the only one allowed to write, refreshes the **android-latest** release
with `Jenni.apk`.

If the repository secret `JENNI_DEBUG_KEYSTORE` (a base64 debug keystore,
alias `androiddebugkey`, password `android`) is set, every build is signed with
the same key, so each new APK installs over the previous one.

## Safety (सुरक्षा)

- The AI key stays inside the web app's PIN vault. The bubble only **hands over
  words**; if a PIN is set, a request waits for the PIN and runs right after it.
- A request that waited more than 10 minutes is never sent by itself: its words
  land in the message box for you to check (पुरानी बात पहले दिखेगी, खुद नहीं जाएगी).
- No backups (बैकअप नहीं): keys, chats and the Google token are kept out of Google
  cloud backup and phone-to-phone copy. Use Jenni's own Export before changing phones.
- Release build: not debuggable, so a USB cable cannot be used to read Jenni's
  storage.
- The notification's **Speak** button asks for the phone unlock first, and the
  bubble never listens behind the lock screen.
- Widgets, the tile and the notification open Jenni with a random per-install
  token; Jenni ignores any request without it, so other apps cannot make it send
  anything.
- The bubble uses the phone's own speech service only while you are speaking.
  There is no always-on listening and no accessibility service (Jenni cannot
  type into other apps; use **Copy**).

## Honest limits

| Want | Why it is missing | Path |
|---|---|---|
| "Hey Jenni" with the screen off | Needs an always-listening wake word | On-device wake word (e.g. Picovoice Porcupine) inside the bubble service — later |
| Typing straight into other apps | Needs an accessibility service, which Play and many phones treat as high-risk | Use **Copy** from the bubble panel |
| Call / SMS / WhatsApp by voice | Browsers cannot; Android intents can | A small plugin exposing intents to `docs/tools.js` |

Some phones (Xiaomi, Oppo, Vivo, Realme) also need **Autostart** and **Battery →
No restrictions** for Jenni, or they close the bubble in the background.

## Google (Drive / Gmail / Calendar) in the APK
Google blocks sign-in inside an app WebView, so the APK signs in through the phone's browser and returns via `in.jenni.agent://oauth`.
One-time, in Google Cloud → Credentials → your **Web** OAuth client → *Authorized redirect URIs*, add:
`https://anveshix.github.io/Jennie-Voice-agent-/docs/oauth.html`
Then in the app: Drive → paste client ID → Connect Google.

Credits for the bubble patterns: see `CREDITS.md`.
