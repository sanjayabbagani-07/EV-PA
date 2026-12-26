package com.evassistant.mobile;

import android.accessibilityservice.AccessibilityService;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.animation.ValueAnimator;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Floating official EV emblem, drawn as an accessibility overlay (no extra overlay permission).
 * Tap opens EV. Long press stops or resumes phone control. Drag moves it; it snaps smoothly to a side edge.
 * Methods that touch the view must run on the main thread.
 */
final class EVOverlay {
    enum State { IDLE, LISTENING, THINKING, EXECUTING, STOPPED }

    private static final String PREFS = "ev_control";
    private static final String KEY_STOPPED = "stopped";
    private static final String KEY_HIDDEN = "overlay_hidden";
    private static final int BLUE = Color.parseColor("#4F86FF");
    private static final int TEAL = Color.parseColor("#38BDF8");
    private static final int AMBER = Color.parseColor("#F59E0B");
    private static final int RED = Color.parseColor("#FF3B46");

    private final AccessibilityService service;
    private final WindowManager windows;
    private final SharedPreferences prefs;
    private ImageView emblem;
    private WindowManager.LayoutParams params;
    private boolean working;
    private boolean speakingNow;
    private boolean errorNow;
    private boolean approvalNow;
    private String stateBadge = "IDLE";
    private ValueAnimator snapAnimator;
    private State voiceState = State.IDLE;
    private State state = State.IDLE;
    private View panel;
    private TextView pill;
    private final Runnable hidePill = this::hideStatus;
    private static volatile boolean confirming;
    private static volatile boolean talkRequested;
    private static volatile boolean screenAssistRequested;

    EVOverlay(AccessibilityService service) {
        this.service = service;
        this.windows = (WindowManager) service.getSystemService(Context.WINDOW_SERVICE);
        this.prefs = service.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** True after the owner long-pressed the emblem. Survives service restarts. */
    static boolean isStopped(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_STOPPED, false);
    }

    /** True when the owner chose to hide/dismiss the floating EV emblem. */
    static boolean isHidden(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_HIDDEN, false);
    }

    void setHidden(boolean hidden) {
        prefs.edit().putBoolean(KEY_HIDDEN, hidden).apply();
        if (hidden) remove();
        else show();
    }

    void show() {
        if (emblem != null || windows == null || isHidden(service)) return;
        ImageView view = new ImageView(service);
        view.setImageResource(R.drawable.ev_logo);
        view.setScaleType(ImageView.ScaleType.FIT_CENTER);
        view.setPadding(dp(8), dp(8), dp(8), dp(8));
        view.setClickable(true);
        view.setOnClickListener(v -> togglePanel());
        view.setOnLongClickListener(v -> {
            toggleStopped();
            return true;
        });
        view.setOnTouchListener(new DragListener());

        params = new WindowManager.LayoutParams(dp(56), dp(56),
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.LEFT;
        params.x = prefs.getBoolean("right", true) ? screenWidth() - dp(56) : 0;
        params.y = clampY(prefs.getInt("y", screenHeight() / 3));
        try {
            windows.addView(view, params);
            emblem = view;
            render();
        } catch (RuntimeException ignored) {
            emblem = null;
        }
    }

    void remove() {
        if (snapAnimator != null) { snapAnimator.cancel(); snapAnimator = null; }
        closePanel();
        hideStatus();
        if (emblem == null) return;
        try {
            windows.removeView(emblem);
        } catch (RuntimeException ignored) {
            // The window is already gone.
        }
        emblem = null;
    }

    /** Updates EV floating emblem visual state (idle, listening, thinking, executing, stopped). */
    void setState(State next) {
        state = next == null ? State.IDLE : next;
        working = state == State.EXECUTING;
        stateBadge = state.name();
        render();
    }

    void setVoiceState(State next) {
        voiceState = next == null ? State.IDLE : next;
        if (!working) {
            state = voiceState;
            stateBadge = state.name();
            render();
        }
    }

    /** Maps detailed WakeWordService, app TTS, and agent lifecycle states into truthful floating emblem badges and ring colors. */
    void setVoiceDetail(String rawState) {
        String s = rawState == null ? "" : rawState;
        speakingNow = "speaking".equals(s);
        errorNow = "wake_error".equals(s) || "permission_revoked".equals(s) || "recognizer_unavailable".equals(s)
                || "tts_error".equals(s) || "failed".equals(s);
        if ("listening_command".equals(s) || "listening_wake".equals(s)) {
            voiceState = State.LISTENING;
            stateBadge = "listening_command".equals(s) ? "LISTENING" : "READY";
        } else if ("command_captured".equals(s) || "understanding".equals(s)) {
            voiceState = State.THINKING;
            stateBadge = "understanding".equals(s) ? "UNDERSTANDING" : "PROCESSING";
        } else if ("planning".equals(s)) {
            voiceState = State.THINKING;
            stateBadge = "PLANNING";
        } else if (speakingNow) {
            voiceState = State.EXECUTING;
            stateBadge = "SPEAKING";
        } else if ("completed".equals(s) || "success".equals(s)) {
            voiceState = State.IDLE;
            stateBadge = "COMPLETE";
        } else if ("cancelled".equals(s)) {
            voiceState = State.IDLE;
            stateBadge = "CANCELLED";
        } else if ("failed".equals(s)) {
            voiceState = State.IDLE;
            stateBadge = "FAILED";
        } else if ("tts_error".equals(s)) {
            voiceState = State.IDLE;
            stateBadge = "TTS ERROR";
        } else if ("tts_lang_missing".equals(s)) {
            voiceState = State.IDLE;
            stateBadge = "VOICE PACK";
        } else if ("permission_revoked".equals(s)) {
            voiceState = State.IDLE;
            stateBadge = "MIC REVOKED";
        } else if ("recognizer_unavailable".equals(s)) {
            voiceState = State.IDLE;
            stateBadge = "NO VOICE SVC";
        } else if ("wake_error".equals(s)) {
            voiceState = State.IDLE;
            stateBadge = "VOICE ERROR";
        } else {
            voiceState = State.IDLE;
            stateBadge = "IDLE";
        }
        if (!working) {
            state = voiceState;
            render();
        }
    }

    State getState() {
        return isStopped(service) ? State.STOPPED : state;
    }

    /** Thicker ring while a command is running. */
    void setWorking(boolean value) {
        working = value;
        state = value ? State.EXECUTING : voiceState;
        if (value) stateBadge = "EXECUTING";
        render();
    }

    /** Temporarily moves emblem to the opposite edge if it covers a target tap coordinate. */
    boolean moveAsideFrom(float x, float y) {
        if (emblem == null || params == null || !covers(x, y)) return false;
        int width = emblem.getWidth() > 0 ? emblem.getWidth() : dp(56);
        boolean currentlyRight = params.x + width / 2 > screenWidth() / 2;
        params.x = currentlyRight ? 0 : Math.max(0, screenWidth() - width);
        updateLayout(emblem, params);
        return !covers(x, y);
    }

    /** True while the Allow card is up. No other command may run then. */
    static boolean isConfirming() {
        return confirming;
    }

    /** Set by the Talk button; only this process can set it. */
    static boolean takeTalkRequest() {
        boolean requested = talkRequested;
        talkRequested = false;
        return requested;
    }

    /** Set by the Inspect screen button in the floating EV emblem panel. */
    static boolean takeScreenAssistRequest() {
        boolean requested = screenAssistRequested;
        screenAssistRequested = false;
        return requested;
    }

    boolean covers(float x, float y) {
        if (emblem == null) return false;
        int[] at = new int[2];
        emblem.getLocationOnScreen(at);
        return new Rect(at[0], at[1], at[0] + emblem.getWidth(), at[1] + emblem.getHeight())
                .contains(Math.round(x), Math.round(y));
    }

    /** Short progress line at the top of the screen. It never takes touches. */
    void showStatus(String message) {
        if (windows == null) return;
        if (pill == null) {
            TextView view = text(message, 14, Color.WHITE);
            view.setBackground(box(BLUE));
            WindowManager.LayoutParams at = window(WindowManager.LayoutParams.WRAP_CONTENT,
                    Gravity.TOP | Gravity.CENTER_HORIZONTAL,
                    WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE);
            at.y = dp(40);
            if (!add(view, at)) return;
            pill = view;
        }
        pill.setText(message);
        pill.removeCallbacks(hidePill);
        pill.postDelayed(hidePill, 4_000L);
    }

    void hideStatus() {
        if (pill != null) pill.removeCallbacks(hidePill);
        removeView(pill);
        pill = null;
    }

    /**
     * Blocks a background thread until the owner answers or time runs out (which means no).
     * Never call this on the main thread.
     */
    boolean confirm(Handler main, String question, long timeoutMs) {
        CountDownLatch answered = new CountDownLatch(1);
        final boolean[] allowed = {false};
        final View[] card = {null};
        confirming = true;
        main.post(() -> {
            approvalNow = true;
            render();
            closePanel();
            LinearLayout root = column(RED);
            root.addView(text(question, 16, Color.WHITE));
            root.addView(button("Allow", BLUE, v -> {
                allowed[0] = true;
                answered.countDown();
            }));
            root.addView(button("Cancel", RED, v -> answered.countDown()));
            WindowManager.LayoutParams at = window(screenWidth() - dp(32),
                    Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL, 0);
            at.y = dp(72);
            if (add(root, at)) card[0] = root;
            else answered.countDown();
        });
        try {
            answered.await(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } finally {
            confirming = false;
            main.post(() -> {
                approvalNow = false;
                render();
                removeView(card[0]);
            });
        }
        return allowed[0] && !isStopped(service);
    }

    private void togglePanel() {
        if (panel != null) {
            closePanel();
            return;
        }
        boolean stopped = isStopped(service);
        String badge = stopped ? "STOPPED" : approvalNow ? "APPROVAL" : stateBadge;
        int accent = stopped || errorNow ? RED : approvalNow ? AMBER : BLUE;
        LinearLayout root = column(accent);
        TextView header = text("EV · " + badge, 12, accent);
        header.setGravity(Gravity.CENTER);
        root.addView(header);
        root.addView(button("Talk", BLUE, v -> {
            closePanel();
            talkRequested = true;
            openEv();
        }));
        if (speakingNow) {
            root.addView(button("Stop speaking", AMBER, v -> {
                closePanel();
                try {
                    service.startService(new Intent(service, WakeWordService.class).setAction(WakeWordService.ACTION_CANCEL_SPEECH));
                } catch (RuntimeException ignored) { }
            }));
        }
        root.addView(button("Inspect screen", TEAL, v -> {
            closePanel();
            screenAssistRequested = true;
            openEv();
        }));
        root.addView(button("Open EV", BLUE, v -> {
            closePanel();
            openEv();
        }));
        root.addView(button(stopped ? "Resume phone control" : "Stop phone control", RED, v -> {
            closePanel();
            toggleStopped();
        }));
        root.addView(button("Hide emblem", AMBER, v -> {
            closePanel();
            setHidden(true);
            Toast.makeText(service, "EV floating emblem hidden. Re-enable it inside EV.", Toast.LENGTH_SHORT).show();
        }));
        WindowManager.LayoutParams at = window(dp(220), Gravity.TOP | Gravity.LEFT, 0);
        int maxX = Math.max(dp(8), screenWidth() - dp(228));
        int desiredX = prefs.getBoolean("right", true) ? screenWidth() - dp(284) : dp(64);
        at.x = Math.max(dp(8), Math.min(desiredX, maxX));
        int maxPanelY = Math.max(dp(32), screenHeight() - dp(320));
        at.y = Math.max(dp(32), Math.min(params != null ? params.y : dp(80), maxPanelY));
        if (add(root, at)) panel = root;
    }

    private void closePanel() {
        removeView(panel);
        panel = null;
    }

    private WindowManager.LayoutParams window(int width, int gravity, int extraFlags) {
        WindowManager.LayoutParams result = new WindowManager.LayoutParams(width,
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | extraFlags,
                PixelFormat.TRANSLUCENT);
        result.gravity = gravity;
        return result;
    }

    private boolean add(View view, WindowManager.LayoutParams at) {
        try {
            windows.addView(view, at);
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private void removeView(View view) {
        if (view == null) return;
        try {
            windows.removeView(view);
        } catch (RuntimeException ignored) {
            // The window is already gone.
        }
    }

    private GradientDrawable box(int stroke) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(service.getColor(R.color.ev_logo_background));
        shape.setCornerRadius(dp(12));
        shape.setStroke(dp(1), stroke);
        return shape;
    }

    private LinearLayout column(int stroke) {
        LinearLayout layout = new LinearLayout(service);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(12), dp(12), dp(12), dp(12));
        layout.setBackground(box(stroke));
        return layout;
    }

    private TextView text(String value, int sp, int color) {
        TextView view = new TextView(service);
        view.setText(value);
        view.setTextSize(sp);
        view.setTextColor(color);
        view.setPadding(dp(12), dp(8), dp(12), dp(8));
        return view;
    }

    private TextView button(String label, int color, View.OnClickListener action) {
        TextView view = text(label, 16, color);
        view.setGravity(Gravity.CENTER);
        view.setMinHeight(dp(48));
        view.setClickable(true);
        view.setFocusable(true);
        view.setFilterTouchesWhenObscured(true);
        view.setOnClickListener(action);
        return view;
    }

    private void updateLayout(View view, WindowManager.LayoutParams layoutParams) {
        if (view == null || windows == null || layoutParams == null) return;
        try {
            windows.updateViewLayout(view, layoutParams);
        } catch (RuntimeException ignored) {
            // Window may have been detached during rotation or accessibility revocation.
        }
    }

    /** Keeps the emblem on screen after rotation. */
    void reposition() {
        if (emblem == null || params == null) return;
        closePanel();
        params.x = prefs.getBoolean("right", true) ? Math.max(0, screenWidth() - dp(56)) : 0;
        params.y = clampY(params.y);
        updateLayout(emblem, params);
    }

    private void animateSnapToX(View view, int targetX) {
        if (view == null || params == null) return;
        if (snapAnimator != null) snapAnimator.cancel();
        int startX = params.x;
        if (startX == targetX) return;
        snapAnimator = ValueAnimator.ofInt(startX, targetX);
        snapAnimator.setDuration(180L);
        snapAnimator.setInterpolator(new DecelerateInterpolator());
        snapAnimator.addUpdateListener(anim -> {
            if (emblem == null || params == null) return;
            params.x = (Integer) anim.getAnimatedValue();
            updateLayout(emblem, params);
        });
        snapAnimator.start();
    }

    private void render() {
        if (emblem == null) return;
        boolean stopped = isStopped(service);
        State active = stopped ? State.STOPPED : state;
        int strokeColor;
        int strokeDp;
        String desc;
        if (stopped) {
            strokeColor = RED;
            strokeDp = 2;
            desc = "EV, phone control stopped. Tap for controls. Long press to resume.";
        } else if (approvalNow) {
            strokeColor = AMBER;
            strokeDp = 4;
            desc = "EV is awaiting your approval.";
        } else if (errorNow) {
            strokeColor = RED;
            strokeDp = 3;
            desc = "EV voice issue: " + stateBadge + ". Tap for controls.";
        } else if (speakingNow) {
            strokeColor = RED;
            strokeDp = 4;
            desc = "EV is speaking. Tap for controls or stop speaking.";
        } else switch (active) {
            case LISTENING:
                strokeColor = TEAL;
                strokeDp = 4;
                desc = "EV is listening. Tap for controls. Long press to stop phone control.";
                break;
            case THINKING:
                strokeColor = AMBER;
                strokeDp = 4;
                desc = "EV is thinking. Tap for controls. Long press to stop phone control.";
                break;
            case EXECUTING:
                strokeColor = BLUE;
                strokeDp = 4;
                desc = "EV is executing a command. Tap for controls. Long press to stop phone control.";
                break;
            default:
                strokeColor = BLUE;
                strokeDp = 2;
                desc = "EV idle. Tap for controls. Long press to stop phone control.";
                break;
        }
        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        circle.setColor(service.getColor(R.color.ev_logo_background));
        circle.setStroke(dp(strokeDp), strokeColor);
        emblem.setBackground(circle);
        emblem.setAlpha(stopped ? 0.75f : 1f);
        emblem.setContentDescription(desc);
    }

    private void toggleStopped() {
        boolean stopped = !isStopped(service);
        prefs.edit().putBoolean(KEY_STOPPED, stopped).apply();
        render();
        emblem.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
        Toast.makeText(service, stopped ? "EV phone control stopped" : "EV phone control resumed",
                Toast.LENGTH_SHORT).show();
    }

    private void openEv() {
        Intent intent = new Intent(service, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        service.startActivity(intent);
    }

    private int dp(int value) {
        return Math.round(value * service.getResources().getDisplayMetrics().density);
    }

    private int screenWidth() {
        return service.getResources().getDisplayMetrics().widthPixels;
    }

    private int screenHeight() {
        return service.getResources().getDisplayMetrics().heightPixels;
    }

    private int clampY(int y) {
        return Math.max(dp(32), Math.min(y, screenHeight() - dp(104)));
    }

    private final class DragListener implements View.OnTouchListener {
        private float downX;
        private float downY;
        private int startX;
        private int startY;
        private boolean dragging;
        private boolean longPressed;
        private Runnable longPress;

        @Override public boolean onTouch(View view, MotionEvent event) {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    if (snapAnimator != null) { snapAnimator.cancel(); snapAnimator = null; }
                    downX = event.getRawX();
                    downY = event.getRawY();
                    startX = params.x;
                    startY = params.y;
                    dragging = false;
                    longPressed = false;
                    longPress = () -> {
                        longPressed = true;
                        view.performLongClick();
                    };
                    view.postDelayed(longPress, ViewConfiguration.getLongPressTimeout());
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = event.getRawX() - downX;
                    float dy = event.getRawY() - downY;
                    int slop = ViewConfiguration.get(service).getScaledTouchSlop();
                    if (!dragging && !longPressed && Math.hypot(dx, dy) > slop) {
                        dragging = true;
                        closePanel();
                        view.removeCallbacks(longPress);
                    }
                    if (dragging) {
                        int maxX = Math.max(0, screenWidth() - view.getWidth());
                        params.x = Math.max(0, Math.min(startX + Math.round(dx), maxX));
                        params.y = clampY(startY + Math.round(dy));
                        updateLayout(view, params);
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                    view.removeCallbacks(longPress);
                    if (dragging) {
                        boolean right = params.x + view.getWidth() / 2 > screenWidth() / 2;
                        int targetX = right ? Math.max(0, screenWidth() - view.getWidth()) : 0;
                        animateSnapToX(view, targetX);
                        prefs.edit().putBoolean("right", right).putInt("y", params.y).apply();
                    } else if (!longPressed) {
                        view.performClick();
                    }
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    view.removeCallbacks(longPress);
                    return true;
                default:
                    return false;
            }
        }
    }
}
