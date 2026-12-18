package in.jenni.agent;

/** One spoken phone command (फ़ोन आदेश), already understood. Pure Java. */
public final class PhoneCommand {
    public enum Kind { OPEN, BACK, HOME, RECENTS, NOTIFICATIONS, SCROLL_UP, SCROLL_DOWN, READ, TAP, TYPE, STOP, UNSUPPORTED }

    public final Kind kind;
    /** App name for OPEN, button label for TAP, text for TYPE, reason for UNSUPPORTED. */
    public final String arg;
    /** The words exactly as heard; a proof is tied to them. */
    public final String heard;

    PhoneCommand(Kind kind, String arg, String heard) {
        this.kind = kind;
        this.arg = arg == null ? "" : arg.trim();
        this.heard = heard == null ? "" : heard.trim();
    }

    public boolean understood() {
        return kind != Kind.UNSUPPORTED;
    }

    @Override
    public String toString() {
        return kind + (arg.isEmpty() ? "" : "(" + arg + ")");
    }
}
