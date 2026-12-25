package com.evassistant.mobile;

import java.util.Locale;
import java.util.regex.Pattern;

/** Decides on the phone, from the real app and on-screen label, when the owner must tap Allow. */
final class RiskGate {
    private static final Pattern RISKY = Pattern.compile(
            "\\b(send|reply|post|publish|tweet|comment|share|upload|submit|confirm|approve|allow|accept|agree|ok|yes"
            + "|proceed|delete|remove|erase|clear|reset|uninstall|install|block|unfollow|unsubscribe|deactivate|discard"
            + "|sign ?out|log ?out|pay|buy|purchase|checkout|check out|place order|order now|book|subscribe|upgrade"
            + "|transfer|donate|recharge|add money|call|dial)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern RISKY_INDIC = Pattern.compile(
            "(పంపు|తొలగించు|చెల్లించు|డబ్బు|కొనుగోలు|కొను|ఆర్డర్|నిర్ధారించు|లాగ్ ?అవుట్|సైన్ ?అవుట్|సబ్మిట్|డిలీట్|కాల్|బదిలీ"
            + "|भेज|हटा|मिटा|डिलीट|भुगतान|खरीद|ऑर्डर|लॉग ?आउट|सबमिट|कॉल|ट्रांसफर)");
    private static final Pattern MONEY = Pattern.compile("[₹$€£¥]|\\brs\\.?\\s?\\d", Pattern.CASE_INSENSITIVE);
    private static final Pattern PIN_PROMPT = Pattern.compile(
            "\\b(upi pin|m-?pin|atm pin|transaction pin|card pin|enter (your )?pin)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern OPERATORS = Pattern.compile("[+\\-×÷=.%() ]+");
    /** Matched as fragments of the package name: chat, email, social, shopping, money and system apps. */
    private static final String[] SENSITIVE = {
            "whatsapp", "org.telegram", "securesms", "instagram", "com.facebook", "snapchat", "twitter", "linkedin",
            "discord", "slack", "microsoft.teams", "android.gm", "outlook", "messaging", "dialer",
            "com.android.settings", "com.android.vending", "packageinstaller", "permissioncontroller",
            "bank", "wallet", "upi", "paytm", "phonepe", "nbu.paisa", "com.sbi.", "hdfc", "icici", "axis.mobile",
            "paypal", "zerodha", "groww", "amazon", "flipkart", "myntra", "meesho", "zomato", "swiggy", "zepto",
            "grofers", "bigbasket", "ubercab", "olacabs", "rapido"
    };

    private RiskGate() { }

    static boolean isSensitiveApp(String packageName) {
        String name = packageName == null ? "" : packageName.toLowerCase(Locale.ROOT);
        if (name.isEmpty()) return true;
        for (String part : SENSITIVE) if (name.contains(part)) return true;
        return false;
    }

    static boolean isPinPrompt(String screenText) {
        return PIN_PROMPT.matcher(screenText).find();
    }

    /** Anything unclear counts as risky. */
    static boolean needsConfirmation(String packageName, String label) {
        if (isSensitiveApp(packageName)) return true;
        String raw = label == null ? "" : label.trim();
        if (raw.isEmpty()) return true;
        if (OPERATORS.matcher(raw).matches()) return false; // calculator keys
        String clean = raw.replace('_', ' ').replace('-', ' ');
        if (MONEY.matcher(clean).find()) return true;
        if (RISKY_INDIC.matcher(clean).find()) return true;
        if (clean.codePoints().anyMatch(c -> Character.isLetter(c)
                && Character.UnicodeScript.of(c) != Character.UnicodeScript.LATIN
                && Character.UnicodeScript.of(c) != Character.UnicodeScript.TELUGU
                && Character.UnicodeScript.of(c) != Character.UnicodeScript.DEVANAGARI)) return true;
        if (clean.codePoints().noneMatch(Character::isLetterOrDigit)) return true;
        return RISKY.matcher(clean).find();
    }
}
