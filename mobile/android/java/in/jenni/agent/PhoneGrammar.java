package in.jenni.agent;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Hinglish phone commands (हिंग्लिश आदेश) with no AI model: fixed words only,
 * so the same words always do the same thing. Pure Java, tested in
 * mobile/android/test.
 *
 *   WhatsApp kholo · YouTube चलाओ · पीछे जाओ · home · recent apps ·
 *   notification kholo · neeche / ऊपर scroll · screen padho ·
 *   "Search" pe tap karo · इसमें लिखो नमस्ते · ruko / bas
 *
 * Anything else is UNSUPPORTED and nothing happens.
 */
public final class PhoneGrammar {
    private PhoneGrammar() { }

    private static Set<String> set(String... w) {
        return new HashSet<>(Arrays.asList(w));
    }

    private static final Set<String> FILLER = set("jenni", "jeni", "jennie", "please", "plz", "pls", "zara", "jara",
            "jaraa", "zaraa", "ek", "baar", "bar", "jao", "jaao", "jaaie", "jaie", "jaaiye", "jaiye", "jaaen", "karo", "kro",
            "kariye", "kariie", "kiijie", "kijiye", "kar", "do", "dijiye", "diijie", "dena", "na", "to", "toh", "the",
            "app", "aap", "ap", "wala", "vaala", "vala", "ko", "pe", "par", "per", "on", "me", "men", "mein", "main",
            "screen", "skriin", "skrin", "button", "batan", "option", "go", "now", "abhi", "bhi", "ab", "se", "ki", "ka", "ke");

    private static final Set<String> OPEN = set("kholo", "khol", "kholie", "kholiye", "kholen", "kholna", "kholiie",
            "chalao", "chalaao", "chalaiye", "chalaaiye", "chalaaie", "chalaie", "open", "start", "launch", "lagao", "lagaao");
    private static final Set<String> STOP = set("ruko", "ruk", "rukiye", "rukie", "rukiie", "roko", "bas", "stop", "cancel", "ruko.");
    private static final Set<String> BACK = set("peeche", "piche", "pichhe", "piichhe", "peechhe", "piichhee", "pichhe",
            "wapas", "vaapas", "vapas", "waapas", "vaapis", "wapis", "back");
    private static final Set<String> HOME = set("home", "hom", "hoom", "hom", "hoem");
    private static final Set<String> RECENT = set("recent", "recents", "riisent", "risent", "recently");
    private static final Set<String> DOWN = set("neeche", "niche", "niiche", "niichhe", "nichhe", "down", "niiche");
    private static final Set<String> UP = set("upar", "uupar", "oopar", "uopar", "up", "upr");
    private static final Set<String> SCROLL = set("scroll", "skrol", "skrool", "sarkao", "sarkaao", "khiskao", "khiskaao", "slide");
    private static final Set<String> READ = set("padho", "padhie", "padhiye", "parho", "padh", "read", "sunao", "sunaao", "bolo");
    private static final Set<String> TAP = set("tap", "taip", "taep", "click", "klik", "kliik", "dabao", "dabaao", "dabaie",
            "dabaiye", "dabaaiye", "press", "touch", "chhuo");
    private static final Set<String> CALL = set("call", "kol", "kaal", "phone", "fon", "dial");
    private static final Set<String> NOTI_SKEL = set("ntfktn", "ntfktns", "ntfksn", "ntfksns", "ntfkn");

    private static final Pattern TYPE_A = Pattern.compile(
            "^(?:jenni[,\\s]+)?(?:इसमें|इसमे|इस में|यहाँ|यहां|यहा|isme|ismein|isame|yahan|yahaan|here)\\s+"
            + "(?:लिखो|लिखिए|लिखें|लिख दो|likho|likhiye|likh do|type karo|type kar do|type|write)\\s*[:,\\-–]?\\s*(.+)$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern TYPE_B = Pattern.compile(
            "^(?:jenni[,\\s]+)?(?:type|टाइप)\\s+(?:karo|करो|kar do|कर दो)?\\s*[:,\\-–]?\\s*(.+)$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern TYPE_C = Pattern.compile(
            "^(.+?)\\s+(?:इसमें|इसमे|यहाँ|यहां|isme|ismein|yahan|yahaan)\\s+(?:लिखो|लिखिए|likho|likhiye|type karo|type)$",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** Understand one final sentence. Never guesses: unknown words give UNSUPPORTED. */
    public static PhoneCommand parse(String heardRaw) {
        String heard = heardRaw == null ? "" : heardRaw.trim();
        if (heard.isEmpty()) return new PhoneCommand(PhoneCommand.Kind.UNSUPPORTED, "empty", heard);

        String typed = typedText(heard);
        if (typed != null) return new PhoneCommand(PhoneCommand.Kind.TYPE, typed, heard);

        List<String> all = tokens(heard);
        List<String> words = new ArrayList<>();
        for (String t : all) if (!FILLER.contains(t)) words.add(t);
        if (words.isEmpty()) return new PhoneCommand(PhoneCommand.Kind.UNSUPPORTED, "empty", heard);

        if (words.size() <= 2 && anyIn(words, STOP)) return new PhoneCommand(PhoneCommand.Kind.STOP, "", heard);

        String last = words.get(words.size() - 1);
        String first = words.get(0);
        if (CALL.contains(last) || (CALL.contains(first) && words.size() > 1)) {
            return new PhoneCommand(PhoneCommand.Kind.UNSUPPORTED, "call", heard);
        }

        // TAP: "<label> pe tap karo", "tap <label>", "<label> dabao"
        if (TAP.contains(last) && words.size() >= 2) {
            return new PhoneCommand(PhoneCommand.Kind.TAP, original(heard, words.subList(0, words.size() - 1)), heard);
        }
        if (TAP.contains(first) && words.size() >= 2) {
            return new PhoneCommand(PhoneCommand.Kind.TAP, original(heard, words.subList(1, words.size())), heard);
        }

        if (words.size() <= 2 && anyIn(words, BACK)) return new PhoneCommand(PhoneCommand.Kind.BACK, "", heard);
        if (words.size() <= 2 && anyIn(words, HOME)) return new PhoneCommand(PhoneCommand.Kind.HOME, "", heard);
        if (words.size() <= 3 && anyIn(words, RECENT)) return new PhoneCommand(PhoneCommand.Kind.RECENTS, "", heard);
        for (String w : words) {
            if (NOTI_SKEL.contains(skeleton(w)) && words.size() <= 3) {
                return new PhoneCommand(PhoneCommand.Kind.NOTIFICATIONS, "", heard);
            }
        }
        boolean scrollWord = anyIn(words, SCROLL);
        if (words.size() <= 3 && anyIn(words, DOWN) && (scrollWord || words.size() == 1)) {
            return new PhoneCommand(PhoneCommand.Kind.SCROLL_DOWN, "", heard);
        }
        if (words.size() <= 3 && anyIn(words, UP) && (scrollWord || words.size() == 1)) {
            return new PhoneCommand(PhoneCommand.Kind.SCROLL_UP, "", heard);
        }
        if (words.size() <= 3 && anyIn(words, READ)) return new PhoneCommand(PhoneCommand.Kind.READ, "", heard);

        // OPEN: "<app> kholo" or "open <app>"
        if (OPEN.contains(last) && words.size() >= 2) {
            return new PhoneCommand(PhoneCommand.Kind.OPEN, original(heard, words.subList(0, words.size() - 1)), heard);
        }
        if (OPEN.contains(first) && words.size() >= 2) {
            return new PhoneCommand(PhoneCommand.Kind.OPEN, original(heard, words.subList(1, words.size())), heard);
        }
        return new PhoneCommand(PhoneCommand.Kind.UNSUPPORTED, "unknown", heard);
    }

    private static String typedText(String heard) {
        for (Pattern p : new Pattern[]{TYPE_A, TYPE_B, TYPE_C}) {
            Matcher m = p.matcher(heard);
            if (m.matches()) {
                String t = m.group(1).trim();
                if (!t.isEmpty()) return t;
            }
        }
        return null;
    }

    private static boolean anyIn(List<String> words, Set<String> s) {
        for (String w : words) if (s.contains(w)) return true;
        return false;
    }

    /** Rebuild the original-script words for an argument, matching token by token. */
    private static String original(String heard, List<String> wanted) {
        String[] raw = heard.trim().split("\\s+");
        List<String> out = new ArrayList<>();
        int j = 0;
        for (String r : raw) {
            if (j >= wanted.size()) break;
            List<String> rt = tokens(r);
            if (!rt.isEmpty() && rt.get(0).equals(wanted.get(j))) {
                out.add(r.replaceAll("^[\"'“‘(]+|[\"'”’),.!?।]+$", ""));
                j++;
            }
        }
        if (out.size() != wanted.size()) return String.join(" ", wanted);
        return String.join(" ", out);
    }

    /* ── text helpers, also used to match app names and on-screen labels ── */

    /** Lower-case Latin words; Devanagari is spelled out in Latin first. */
    public static List<String> tokens(String s) {
        String t = translit(s == null ? "" : s).toLowerCase(Locale.ROOT);
        t = t.replaceAll("[^a-z0-9]+", " ").trim();
        List<String> out = new ArrayList<>();
        if (t.isEmpty()) return out;
        out.addAll(Arrays.asList(t.split(" ")));
        return out;
    }

    /** Consonant outline of a word so "WhatsApp", "watsapp" and "व्हाट्सएप" agree. */
    public static String skeleton(String word) {
        String w = word.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
        w = w.replace("ph", "f").replace("w", "v").replace("z", "s").replace("q", "k")
                .replace("x", "ks").replace("ch", "k").replace("c", "k");
        StringBuilder b = new StringBuilder();
        char prev = 0;
        for (int i = 0; i < w.length(); i++) {
            char c = w.charAt(i);
            if ("aeiouy".indexOf(c) >= 0) { prev = 0; continue; }
            if (c == 'h' && prev != 0) continue;              // kh→k, th→t, vh→v
            if (c == prev) continue;                         // pp→p
            b.append(c);
            prev = c;
        }
        return b.toString();
    }

    /** Skeleton of a whole phrase, words joined. */
    public static String phraseSkeleton(String s) {
        StringBuilder b = new StringBuilder();
        for (String t : tokens(s)) {
            if (FILLER.contains(t)) continue;
            b.append(skeleton(t));
        }
        return b.toString();
    }

    /**
     * How well a spoken name matches an on-screen or app name: 3 exact words,
     * 2 same outline, 1 near outline (one letter off, long names only), 0 none.
     */
    public static int match(String spoken, String shown) {
        if (spoken == null || shown == null) return 0;
        String a = String.join(" ", tokens(spoken)), b = String.join(" ", tokens(shown));
        if (a.isEmpty() || b.isEmpty()) return 0;
        if (a.equals(b)) return 3;
        String sa = phraseSkeleton(spoken), sb = phraseSkeleton(shown);
        if (sa.isEmpty() || sb.isEmpty()) return 0;
        if (sa.equals(sb)) return 2;
        if (sa.length() >= 4 && sb.length() >= 4 && lev(sa, sb) <= 1) return 1;
        return 0;
    }

    static int lev(String a, String b) {
        int[] prev = new int[b.length() + 1], cur = new int[b.length() + 1];
        for (int j = 0; j <= b.length(); j++) prev[j] = j;
        for (int i = 1; i <= a.length(); i++) {
            cur[0] = i;
            for (int j = 1; j <= b.length(); j++) {
                int c = a.charAt(i - 1) == b.charAt(j - 1) ? 0 : 1;
                cur[j] = Math.min(Math.min(cur[j - 1] + 1, prev[j] + 1), prev[j - 1] + c);
            }
            int[] t = prev; prev = cur; cur = t;
        }
        return prev[b.length()];
    }

    /* ── Devanagari → Latin (rough, enough for matching) ─────────────────── */

    private static final String[][] CONS = {
            {"क", "k"}, {"ख", "kh"}, {"ग", "g"}, {"घ", "gh"}, {"ङ", "n"}, {"च", "ch"}, {"छ", "chh"}, {"ज", "j"},
            {"झ", "jh"}, {"ञ", "n"}, {"ट", "t"}, {"ठ", "th"}, {"ड", "d"}, {"ढ", "dh"}, {"ण", "n"}, {"त", "t"},
            {"थ", "th"}, {"द", "d"}, {"ध", "dh"}, {"न", "n"}, {"प", "p"}, {"फ", "ph"}, {"ब", "b"}, {"भ", "bh"},
            {"म", "m"}, {"य", "y"}, {"र", "r"}, {"ल", "l"}, {"व", "v"}, {"श", "sh"}, {"ष", "sh"}, {"स", "s"},
            {"ह", "h"}, {"क़", "q"}, {"ख़", "kh"}, {"ग़", "g"}, {"ज़", "z"}, {"ड़", "r"}, {"ढ़", "rh"}, {"फ़", "f"}};
    private static final String[][] VOW = {
            {"अ", "a"}, {"आ", "aa"}, {"इ", "i"}, {"ई", "ii"}, {"उ", "u"}, {"ऊ", "uu"}, {"ए", "e"}, {"ऐ", "ai"},
            {"ओ", "o"}, {"औ", "au"}, {"ऋ", "ri"}, {"ऑ", "o"}, {"ॉ", "o"}};
    private static final String[][] MATRA = {
            {"ा", "aa"}, {"ि", "i"}, {"ी", "ii"}, {"ु", "u"}, {"ू", "uu"}, {"े", "e"}, {"ै", "ai"}, {"ो", "o"},
            {"ौ", "au"}, {"ृ", "ri"}, {"ॉ", "o"}, {"ॅ", "e"}};

    private static String lookup(String[][] table, String s) {
        for (String[] e : table) if (e[0].equals(s)) return e[1];
        return null;
    }

    public static String translit(String s) {
        StringBuilder out = new StringBuilder();
        int n = s.length();
        for (int i = 0; i < n; i++) {
            char c = s.charAt(i);
            String ch = String.valueOf(c);
            if (i + 1 < n && s.charAt(i + 1) == '\u093C') {    // nukta
                String withNukta = ch + "\u093C";
                if (lookup(CONS, withNukta) != null) { ch = withNukta; i++; }
            } else if (c == '\u0958' || c == '\u0959' || c == '\u095A' || c == '\u095B' || c == '\u095C'
                    || c == '\u095D' || c == '\u095E') {
                ch = String.valueOf(new char[]{"कखगजडढफ".charAt("\u0958\u0959\u095A\u095B\u095C\u095D\u095E".indexOf(c)), '\u093C'});
            }
            String cons = lookup(CONS, ch);
            if (cons != null) {
                out.append(cons);
                char next = i + 1 < n ? s.charAt(i + 1) : 0;
                String m = next == 0 ? null : lookup(MATRA, String.valueOf(next));
                if (m != null) { out.append(m); i++; }
                else if (next == '\u094D') { i++; }              // virama: no vowel
                else if (isDeva(next)) { out.append('a'); }      // inherent a inside a word
                continue;
            }
            String v = lookup(VOW, ch);
            if (v != null) { out.append(v); continue; }
            String m = lookup(MATRA, ch);
            if (m != null) { out.append(m); continue; }
            if (c == '\u0902' || c == '\u0901') { out.append('n'); continue; }   // anusvara, chandrabindu
            if (c == '\u0903') { out.append('h'); continue; }
            if (c == '\u094D' || c == '\u093C') continue;
            if (c == '\u0964' || c == '\u0965') { out.append(' '); continue; }   // danda
            if (c >= '\u0966' && c <= '\u096F') { out.append((char) ('0' + (c - '\u0966'))); continue; }
            out.append(c);
        }
        return out.toString();
    }

    private static boolean isDeva(char c) {
        return c >= '\u0900' && c <= '\u097F' && c != '\u0964' && c != '\u0965';
    }
}
