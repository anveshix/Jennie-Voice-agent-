# Jenni — aage kya, aur kyun

Teen galtiyan is baar mili jo pehle se maujood thi (ab theek hain, `656eba9`).
Woh is baat ka saboot hain ki agli priority **nayi feature nahi, bharosa** hai:
jo cheez kaam nahi kar rahi, use pata hona chahiye. Isliye neeche ka kram
"feature" se nahi, "kitna bharosa" se shuru hota hai.

Har item ke saath: kya, kyun, kitna kaam, aur kaise pata chalega ki ho gaya.

---

## 1. Jo abhi theek kiya (sandarbh)

| Galti | Kitni der se thi | Asar |
| --- | --- | --- |
| `norm()` Devanagari matras ko punctuation samajh kar hata raha tha | tab se jab se fast path bana | Hindi me bolne par **koi bhi** instant reply kaam nahi karta tha — har greeting model ko jaati thi |
| `isStopWord()` sirf Latin | tab se | "रुको" bolne par woh rukti nahi thi |
| Ek dropped socket = Live hamesha off | Live launch se | mobile network ki ek jhalak best voice mode hamesha ke liye band kar deti thi |

Sabak: **tests sirf wahi pakadte hain jo unhe bataya gaya ho.** Hindi ke test hi
nahi the. Ab hain.

---

## 2. Agla kaam — isi tarah ke "chup-chaap" bugs dhoondhna (sabse zyada value)

### 2a. Har feature ko do bhashaon me test karo
Abhi jo bhi test hai, woh Hinglish me likha hai. Isliye Devanagari ka pura
surface area **andhera** hai: `fast.js`, `isStopWord`, `verify.js` ke checks,
`brain.js` ke skill patterns, `proactive.js` ke doc hints, email/notice
templates. Ek-ek file me Hindi input ka ek test add karna ~2 ghante ka kaam
hai, aur maza aayega: kaafi jagah asli bug nikalenge.

**Pata chalega:** har module ke tests me Devanagari case, aur jahan fail ho
wahan fix.

### 2b. "Kya bol rahi hoon" ka asli test — Web Speech
Unit tests ek cheez hain; asli phone par Hindi recogniser kya deta hai (matras,
"हाँ" vs "हा", "परिपत्र" vs "परिपत्र:") woh alag hai. Ek chhota manual checklist
banao: 10 vaakya, 3 device (Android Chrome, iOS Safari, desktop), har jagah
dekho ki kya transcript aata hai aur kya reply milta hai. Jo gadbad mile, use
`fast.js` ke rules me daalo.

**Kyun pehle:** kyunki user Hindi bolta hai. Model ka jawab achha ho par
recogniser galat sun le, to sab bekaar.

### 2c. Silence / no-speech ka feeling — ✅ ho gaya
Agar owner kuch na bole to app "so rahi hai" jaisi lagti thi: mic khula,
screen par "Sun rahi hoon…", aur kuch hota hi nahi. Par ulti galti usse bhi
buri hai — har pause par "sir?" bolna, jabki principal notice ke baare me 10
second soch raha hai *jaan-boojh kar* chup hai.

Ab chup **teen darje** me hai (`docs/silence.js`):

| Der | Kya hota hai |
| --- | --- |
| 5 s | ek halka **"Hmm."** — sawaal nahi, sirf ishara ki app zinda hai. Ek hi baar. |
| 12 s | ek saaf sawaal: **"Sir, sun rahi hoon — boliye."** Zyada se zyada do baar. |
| 25 s | mic band, aur bol kar batati hai: **"Theek hai, mic band kar rahi hoon…"** — ghoomta mic chhodna jhooth hai, tap karna faisla hai. |

Do cheezein isse kaam karati hain:
- **Ek hi timer poora silsila chalata hai**, aur turn chal raha ho ya woh khud
  bol rahi ho to ruk jaata hai. 20 s ka model call isliye apne upar "sir?"
  nahi sunta.
- **Uska apna "hmm" ghadi reset nahi karta.** Woh alag dikhne wali galti thi:
  nudge bolne se clock reset ho jaata tha aur woh hamesha nudge karti rehti,
  kabhi rest par nahi jaati. Ab bolne ke baad asli chup wapas rakh di jaati hai.

Saath me: **"hm", "haan", "जी", खाँसी** ab model tak nahi jaate. Wo asli awaaz
hain (timer reset karte hain) par request nahi — pehle har ek par ek bekaar
turn kharch hota tha.

---

## 3. Phir — jo OpenJarvis se abhi bhi lena baaki hai

### 3a. Queued approvals (pending actions) — ✅ ho gaya
OpenJarvis me `pending_actions` table hai: agent kaam *propose* karta hai,
owner baad me dekhta hai. Jenni me har approval foreground me hota tha —
matlab "maine 3 mail draft kiye" par 3 confirm boxes aate the.

**Ab kya hai:** `docs/pending.js` (queue, TTL 24 ghante, 12 item cap),
`tools.js` me batch view, aur bottom nav me **Intezaar** tab with badge.
Ek turn me 2–3 proposal aayein to ek hi list banti hai; "sab kar do" sirf
2–3 items par, kyunki 4+ ek decision nahi, ek sweep ban jaata hai.

**Jo queue nahi hota (jaan-boojh kar):** koi bhi *tainted* turn (mail/calendar/
GitHub se aaya content), aur woh tools jo apna context chhod ke bekaar hain —
`calendar_create_event`, `delegate_nevermind`, `forget`, `correct_memory`,
`complete_task`. Sirf `gmail_draft`, `make_document`, `remember`, `add_task`
queue hote hain. Ek hi tool call wala turn ab bhi turant puchta hai.

**Tests:** `pending.test.js` (11) + 11 browser checks.

### 3b. Skill import jo asli me kaam kare — ✅ ho gaya
Pehle `parseSkillMd` sirf `name` aur `description` padhta tha, aur baaki sab
chhod deta tha — isliye ek Hermes/OpenClaw pack `version`, `author`, `tags`,
`required_capabilities` ke saath install hota tha aur un sab ka koi asar nahi
hota tha. Ab OpenJarvis jaisa **do-pass** hai:

1. **Strict** — `name` chahiye, string, ≤64, lowercase-alnum-hyphen; `description`
   chahiye, ≤1024. Fail hone par pack chhoda jaata hai.
2. **Tolerant** — baki fields `FIELD_MAPPING` table se apni jagah jaate hain
   (`title`/`summary`/`when-to-use` → description, `tags` → matching me use,
   `version`/`author` → list me dikhte hain, `required_capabilities` → `requires`).
   Anjaan fields `meta` me **preserve** hote hain, delete nahi.

Ek cheez OpenJarvis se **zyada** sakht rakhi: naam me `/`, `\` ya `.` ho to
pack **reject** hota hai, saaf nahi kiya jaata. Warna `../app.js` "appjs" ban
kar kisi doosri skill ka roop le leta. Aur install ab batata hai kitne pack
chhode gaye, chupchaap kam nahi karta.

**Tests:** `skillpack.test.js` (17).

### 3c. Idle-time fact extraction — ✅ ho gaya (par jo nikla, woh alag tha)
Roadmap ka aarop tha: "memory extraction reply ke beech me hoti hai, isliye
hatao." **Naapa, aur aarop galat tha.**

| Kaam | Asli cost |
| --- | --- |
| `memory.observe()` | **0.05 ms** |
| `memory.compact()` | 0.002 ms |
| `AGENT.skillFrom()` | 0.025 ms |
| `VERIFY.check()` | 0.05 ms |

Yani 0.05 ms hataane ke liye `requestIdleCallback` lagana **kuch bhi nahi**
bachata — aur maine pehle wahi kiya tha. Usse do existing tests toot gaye:
defer hone se fact agle render par nahi dikhta, playbook 600 ms baad bhi nahi
banta. "Optimisation" ne correctness ki qeemat chukai. Teenon wapas
synchronous kar diye.

**Asli 3.4 second kahin aur tha:**

`verifyReply()` ka repair round-trip — draft tayyar hone ke baad ek aur model
call — **tayyar jawab ko chhupa kar** chalta tha. Screen par tab tak khaali
"Jenni soch rahi hai…". Naapa: draft 200 ms par tayyar, owner ko 3.4 s baad
dikha.

Ab draft **turant** paint hota hai (`onDraft`), repair parallel chalta hai aur
aane par text ko wahin replace karta hai. Owner wait nahi karta — jo likha ja
chuka hai, uske behtar version ka intezaar bekaar hai.

**Jo sach me defer hona chahiye tha** (aur ab hai): `saveNotes()` par har baar
IndexedDB reminder index likhna — jo owner ko app band hone tak dikhta hi nahi.
Ab coalesced + idle par, aur `pagehide`/`visibilitychange` par `flush()` taaki
kuch chhoote na. (`docs/idle.js`: queue, priority, tainted refusal, caps,
timeout backstop — kyunki Chrome idle callback ko seconds tak rok sakta hai,
aur Safari me wo hota hi nahi.)

**Tests:** `idle.test.js` (11), plus 5 browser checks (draft timing, deferred
write, pagehide flush).

---

## 4. Jo main **nahi** karna chahta (aur kyun)

| Idea | Kyun nahi |
| --- | --- |
| OpenJarvis ko andar daalna / Ollama | Phone par local LLM = 4 GB+ download, 3–10 s per reply. Jenni ki poori pehchaan "instant" hai. |
| 13,700 skills import | 99% is kaam se related nahi; prompt bharta hai aur attack surface badhata hai. |
| MCP / A2A | Ek owner, ek phone. Protocol ka fayda fleet me hai, yahan nahi. |
| Shell/file/browser tools | Har tool ek darwaza hai. Jenni ke 15 tools hi kaafi hain. |
| Naya UI / redesign | Abhi UX me dard voice aur trust hai, rang-roop nahi. |

---

## 5. Suggested order (mere hisaab se)

1. ~~**2a**~~ — Devanagari tests har module me ✅ (`4a99706`)
2. ~~**2b**~~ — asli phone par Hindi checklist ✅ (`f41e2d2`)
3. ~~**3a**~~ — queued approvals, Intezaar tab ✅
4. ~~**3b**~~ — skill parser (strict + tolerant) ✅
5. ~~**2c**~~ ✅, ~~**3c**~~ ✅ — roadmap poora

Har step ke baad `node --test` + `node tools/phone-app.test.js` — abhi 120/120
aur 352/352 hain.
