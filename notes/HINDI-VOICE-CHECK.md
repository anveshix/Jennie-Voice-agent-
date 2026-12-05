# Hindi voice — 10 vaakya, 3 device, ek checklist

Unit tests sirf wahi pakadte hain jo unhe bataya gaya ho. Asli phone par Hindi
recogniser kya **sunta** hai — matras, "हाँ" badal kar "हा", "परिपत्र" badal kar
"परिपत्र:" — woh sirf phone par pata chalta hai.

Har device par 10 vaakya bolein. "Suna" me likhein ki screen par transcript
kya aaya. "Kiya" me likhein ki Jenni ne kya kiya. Jo galat ho, woh neeche
"Findings" me likhein — main use `fast.js` / `toolselect.js` ke rules me daal
dunga.

| # | Bolna hai | Kya hona chahiye |
| --- | --- | --- |
| 1 | नमस्ते | turant "Haan sir, ready hoon…" — **model call nahi** |
| 2 | हाँ सर | turant "Ji sir, bataiye." |
| 3 | धन्यवाद | turant "Koi baat nahi sir…" |
| 4 | रुको | turant chup — aur mic band |
| 5 | कैसे हो | turant "Bilkul theek hoon sir…" |
| 6 | कल के लिए नोटिस बनाओ | document bane, tareekh kal ki ho |
| 7 | आज का काम बताओ | tasks ka jawab (briefing), model call ho to bhi theek |
| 8 | मेरा नाम परास है | "yaad rakh liya" — aur Setup → Memory me `name: परास` |
| 9 | हर सोमवार ड्यूटी रोस्टर | task repeat = weekly, weekday = Monday |
| 10 | पहली दिसंबर को कौन सा दिन है | "मंगलवार" |

## Kahan likhna hai

```
Device: ______________ (Android Chrome / iOS Safari / Desktop Chrome)
Browser version: ______________

 #   Suna (transcript)                         Kiya (theek/galat + kya hua)
 1   _______________________________________   ______________________________
 2   _______________________________________   ______________________________
 3   _______________________________________   ______________________________
 4   _______________________________________   ______________________________
 5   _______________________________________   ______________________________
 6   _______________________________________   ______________________________
 7   _______________________________________   ______________________________
 8   _______________________________________   ______________________________
 9   _______________________________________   ______________________________
10   _______________________________________   ______________________________
```

## Pehle se pata cheezein (inhe dobara dekhna zaroori nahi)

- **#1–#5** abhi `fast.js` me hain, aur Devanagari support `4a99706` me juda.
  Agar phone "नमस्ते" ki jagah "नमसते" sunta hai, to woh **recogniser** ka issue
  hai, app ka nahi — us case me `fast.js` me woh spelling bhi daalni padegi.
- **#6, #9, #10** date parser se aate hain, jo ab Devanagari mahine aur
  `हर सोमवार` samajhta hai.
- **#8** memory extractor se aata hai (`agent.js`).

## Jo mile, uske baad

Har naya spelling-variant jo phone sunta hai, `docs/fast.js` ke `RULES` me ya
`docs/brain.js` ke `DEV_MONTHS` / `DEV_DAYS` me ek line ka kaam hai — aur uske
saath `devanagari.test.js` me ek case, taaki dobara na toote.
