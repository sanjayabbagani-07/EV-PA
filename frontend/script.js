/* Carry saved settings over from the pre-EV storage key names (runs once, then removes the old keys). */
(function migrateLegacySettingsKeys(){try{[["kalki.preferences","ev.preferences"],["kalki.conversation","ev.conversation"],["kalki.wakeEnabled","ev.wakeEnabled"]].forEach(function(p){var v=localStorage.getItem(p[0]);if(v===null)return;if(localStorage.getItem(p[1])===null)localStorage.setItem(p[1],v);localStorage.removeItem(p[0]);});}catch(e){}})();
window.evAssistantState = window.evAssistantState || "idle";
window.evVoiceState = window.evVoiceState || { active: false, listening: false, processing: false, status: "" };
function publishEVAssistantState(state) {
    window.evAssistantState = state;
    window.dispatchEvent(new CustomEvent("ev:assistant-state", { detail: { state } }));
    if (state === "solving") window.ensureEVEffects?.();
}

document.addEventListener("DOMContentLoaded", () => {
    const chatBox = document.getElementById("chat");
    const messageInput = document.getElementById("msg");
    const sendButton = document.getElementById("send");
    const clearButton = document.getElementById("clear-btn");
    const micButton = document.getElementById("mic-btn");
    const settingsToggle = document.getElementById("settings-toggle");
    const voiceSettings = document.getElementById("voice-settings");
    const ttsAutoRead = document.getElementById("tts-auto-read");
    const ttsStopButton = document.getElementById("tts-stop-button");
    const ttsStatus = document.getElementById("tts-status");
    const ttsVoiceSelect = document.getElementById("tts-voice-select");
    const ttsVoiceHelp = document.getElementById("tts-voice-help");
    const voiceInputLanguage = document.getElementById("voice-input-language");
    const voiceModeStatus = document.getElementById("voice-mode-status");
    const desktopPairCodeInput = document.getElementById("desktop-pair-code");
    const desktopPairButton = document.getElementById("desktop-pair-button");
    const desktopUnpairButton = document.getElementById("desktop-unpair-button");
    const desktopAgentStatus = document.getElementById("desktop-agent-status");
    const androidOwnerPassphrase = document.getElementById("android-owner-passphrase");
    const androidOwnerSignInButton = document.getElementById("android-owner-sign-in");
    const androidCreatePairingButton = document.getElementById("android-create-pairing");
    const androidPairingCode = document.getElementById("android-pairing-code");
    const androidPairDeviceButton = document.getElementById("android-pair-device");
    const androidDisconnectButton = document.getElementById("android-disconnect-device");
    const androidRefreshDevicesButton = document.getElementById("android-refresh-devices");
    const androidDeviceStatus = document.getElementById("android-device-status");
    const androidAccessibilityStatus = document.getElementById("android-accessibility-status");
    const androidAccessibilitySettingsButton = document.getElementById("android-accessibility-settings");
    const androidDeviceList = document.getElementById("android-device-list");
    const androidAgentCommand = document.getElementById("android-agent-command");
    const androidAgentRunButton = document.getElementById("android-agent-run");
    const androidAgentStatus = document.getElementById("android-agent-status");
    const androidAgentApproval = document.getElementById("android-agent-approval");
    const personalMemoryStatus = document.getElementById("personal-memory-status");
    const personalMemoryList = document.getElementById("personal-memory-list");
    const appNotePackage = document.getElementById("app-note-package");
    const appNoteText = document.getElementById("app-note-text");
    const appNoteSaveButton = document.getElementById("app-note-save");
    const appNoteList = document.getElementById("app-note-list");
    const scheduleTitleInput = document.getElementById("schedule-title");
    const schedulePromptInput = document.getElementById("schedule-prompt");
    const scheduleCreateButton = document.getElementById("schedule-create");
    const scheduleTickButton = document.getElementById("schedule-tick");
    const scheduleList = document.getElementById("schedule-list");
    const routineTitleInput = document.getElementById("routine-title");
    const routineStepsInput = document.getElementById("routine-steps");
    const routineSaveButton = document.getElementById("routine-save");
    const routineList = document.getElementById("routine-list");
    const notifOptInToggle = document.getElementById("notif-opt-in");
    const notifList = document.getElementById("notif-list");
    const commandHistoryList = document.getElementById("command-history-list");
    const contactCallButton = document.getElementById("ev-contact-call");
    const contactCallStatus = document.getElementById("ev-contact-call-status");
    const providerRefreshButton = document.getElementById("ev-provider-refresh");
    const providerStatus = document.getElementById("ev-provider-status");
    const providerList = document.getElementById("ev-provider-list");
    const visionFileInput = document.getElementById("ev-vision-file");
    const visionPromptInput = document.getElementById("ev-vision-prompt");
    const visionAnalyzeButton = document.getElementById("ev-vision-analyze");
    const visionStatus = document.getElementById("ev-vision-status");
    const visionResult = document.getElementById("ev-vision-result");
    const onboardingPanel = document.getElementById("ev-onboarding");
    const onboardingDismiss = document.getElementById("ev-onboarding-dismiss");
    const onboardingSettings = document.getElementById("ev-onboarding-settings");
    const onboardingDone = document.getElementById("ev-onboarding-done");
    const floatingTask = document.getElementById("ev-floating-task");
    const floatingTaskStatus = document.getElementById("ev-floating-task-status");
    const floatingTaskText = document.getElementById("ev-floating-task-text");
    const floatingTaskProgress = document.getElementById("ev-floating-task-progress");
    const floatingTaskReview = document.getElementById("ev-floating-task-review");
    const floatingTaskCancel = document.getElementById("ev-floating-task-cancel");
    const overlayToggle = document.getElementById("ev-overlay-toggle");
    const permRefreshButton = document.getElementById("ev-perm-refresh");
    const permStatusText = document.getElementById("ev-perm-status");
    const openNotifSettingsButton = document.getElementById("ev-open-notif-settings");
    const openBatterySettingsButton = document.getElementById("ev-open-battery-settings");
    const openAppSettingsButton = document.getElementById("ev-open-app-settings");
    const ownerVoiceSensitivity = document.getElementById("ev-owner-voice-sensitivity");
    const ownerVoiceEnrollButton = document.getElementById("ev-owner-voice-enroll");
    const ownerVoiceClearButton = document.getElementById("ev-owner-voice-clear");
    const ownerVoiceStatusText = document.getElementById("ev-owner-voice-status");
    const conversationStorageStatus = document.getElementById("conversation-storage-status");
    function setAndroidAccessibilityStatus(device) {
        if (!androidAccessibilityStatus) return;
        if (!device) {
            androidAccessibilityStatus.textContent = "Accessibility status is not available until a paired phone reports in.";
            androidAccessibilityStatus.classList.remove("is-saved", "is-error");
            return;
        }
        androidAccessibilityStatus.textContent = device.accessibilityEnabled
            ? "EV Accessibility Service is enabled on the paired phone."
            : "EV Accessibility Service is disabled. App launch and URL opening remain available; UI interaction is unavailable.";
        androidAccessibilityStatus.classList.toggle("is-saved", device.accessibilityEnabled === true);
        androidAccessibilityStatus.classList.remove("is-error");
    }
    if (sendButton) sendButton.addEventListener("click", sendMessage);
    let lastNativeVoiceAttribution = null;
    let pendingNativeVoiceCommand = false;
    window.addEventListener("ev-native-voice-attribution", (event) => {
        try {
            lastNativeVoiceAttribution = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail;
            window.evLastVoiceAttribution = lastNativeVoiceAttribution;
        } catch (_) {
            lastNativeVoiceAttribution = null;
        }
    });
    window.addEventListener("ev-native-owner-voice", (event) => {
        try {
            const info = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail;
            window.evOwnerVoiceProfile = info;
            if (info?.message && typeof setVoiceModeStatus === "function") {
                setVoiceModeStatus(info.message, info.ok === false);
            }
        } catch (_) { /* ignore malformed bridge payload */ }
    });
    window.addEventListener("ev-native-screen-assist", () => {
        if (!messageInput || !sendButton) return;
        messageInput.value = "What is on my screen?";
        sendButton.click();
    });
    window.addEventListener("ev-native-command", (event) => {
        const command = String(event.detail || "").trim();
        if (!command || !messageInput || !sendButton) return;
        if (lastNativeVoiceAttribution?.speaker === "background_speaker" && typeof setVoiceModeStatus === "function") {
            setVoiceModeStatus("Background voice detected; privileged phone actions remain restricted to the owner.", false);
        }
        pendingNativeVoiceCommand = true;
        messageInput.value = command;
        sendButton.click();
    });
    const CONVERSATION_ID_KEY = "ev_current_conversation_id_v1";
    const conversationStorage = window.EVConversationStorage.createStorage({
        getItem: (key) => window.localStorage.getItem(key),
        setItem: (key, value) => window.localStorage.setItem(key, value),
        removeItem: (key) => window.localStorage.removeItem(key)
    });
    let conversationStorageBlocked = false;
    let currentConversationId = null;
    let conversationSyncQueue = Promise.resolve();
    const TTS_AUTO_READ_KEY = "ev.tts.autoRead";
    const TTS_VOICE_KEY = "ev.tts.voiceURI";
    const VOICE_INPUT_LANGUAGE_KEY = "ev.voice.inputLanguage";
    const VOICE_STOP_PHRASES = new Set([
        "stop", "stop voice", "stop voice chat", "stop voice mode", "stop listening", "stop talking", "end voice chat", "end conversation", "voice off", "turn off voice", "turn off voice chat", "pause voice", "pause voice chat", "cancel voice", "cancel voice chat", "quit voice", "quit voice chat", "goodbye", "that's all", "that's enough",
        "aapu", "aapeyi", "aapey", "aapandi", "voice aapu", "voice aapeyi", "voice aapey", "voice aapandi", "chaalu", "chalu",
        "ఆపు", "ఆపేయి", "ఆపండి", "చాలు", "వాయిస్ ఆపు", "వాయిస్ ఆపేయి", "వాయిస్ ఆపండి", "మాట్లాడటం ఆపు", "మాట్లాడడం ఆపండి", "వినడం ఆపు", "వినడం ఆపండి"
    ]);
    const DESKTOP_AGENT_URL = "http://127.0.0.1:43187";
    let desktopSessionToken = null;
    let activeUtterance = null;
    let activeSpeakButton = null;
    let voiceConversationActive = false;
    let voiceTurnPending = false;
    let recognitionStarting = false;
    let voiceRestartTimer = null;
    // PUT YOUR REAL RENDER URL HERE (copy it from the top of your Render service page, no trailing slash).
    const EV_BACKEND_BASE = "https://ev-pa-backend.onrender.com";
    const BACKEND_HEALTH_URL = `${EV_BACKEND_BASE}/api/health`;
    const BACKEND_COMMAND_URL = `${EV_BACKEND_BASE}/api/command`;
    const INTERACTION_URL = `${EV_BACKEND_BASE}/api/interaction/analyze`;
    const BACKEND_CHAT_URL = `${EV_BACKEND_BASE}/api/chat`;
    let androidOwnerToken = null;
    let voiceErrorStreak = 0;
    function addressName() { return String(conversationPreferences().name || "").trim().slice(0, 40) || "Boss"; }
    // Voice mode switches itself off after this many ms with no speech while the mic is open.
    const VOICE_IDLE_TIMEOUT_MS = 5000;
    let voiceIdleTimer = null;
    function clearVoiceIdleTimer() { window.clearTimeout(voiceIdleTimer); voiceIdleTimer = null; }
    function armVoiceIdleTimer() {
        // Starts once per silent stretch: Chrome restarting the mic does NOT reset the countdown.
        if (voiceIdleTimer || !voiceConversationActive) return;
        voiceIdleTimer = window.setTimeout(() => {
            voiceIdleTimer = null;
            if (!voiceConversationActive || voiceTurnPending || window.speechSynthesis?.speaking) return;
            stopVoiceConversation(false, `No speech for ${VOICE_IDLE_TIMEOUT_MS / 1000} seconds, so I stopped listening. Tap the mic to talk again.`);
        }, VOICE_IDLE_TIMEOUT_MS);
    }

    // ---------------- "Hey EV" wake word (web, foreground only) ----------------
    // A browser can only listen while this page is open and on screen. It cannot listen from the
    // background or with the tab closed; that needs the Android app. Same storage key as Settings.
    const WAKE_KEY = "ev.wakeEnabled";
    // Say it as two letters: "Hey E V" (heard as ev / e v / e.v. / e-v / ee vee). The name-like "Eve" / "Evie" is NOT accepted.
    const WAKE_PHRASE = /(?:^|[\s,.!?])(?:hey|hay|hai|hi|ok|okay|హే|హాయ్)[\s,.!?]+(?:e[\s'’.\-]*v|ee[\s'’.\-]*vee?|evee|ఈవీ|ఈవి|ఎవి)(?=$|[\s,.:;!?-])[\s,.:;!?-]*(.*)$/i;
    const WAKE_NEAR_MISS = /(?:^|[\s,.!?])(?:hey|hay|hai|hi|ok|okay)[\s,.!?]+(?:eve|evie|eeve|eva)(?=$|[\s,.:;!?-])/i;
    let wakeRecognition = null;
    let wakeEnabled = false;
    let wakeRunning = false;
    let wakeRestartTimer = null;
    let wakeFireTimer = null;
    let wakePendingCommand = "";
    function conversationPreferences() { try { return Object.assign({}, JSON.parse(localStorage.getItem("ev.preferences") || "{}"), JSON.parse(localStorage.getItem("ev.conversation") || "{}")); } catch (_) { return {}; } }
    async function analyzeInteraction(text) {
        try { const prefs = conversationPreferences(); const r = await fetch(INTERACTION_URL, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({text, messages:readMemory().slice(-12), profile:{displayName:prefs.name||"", language:prefs.language||"auto", responseStyle:prefs.style||"short"}, preferences:{askFollowUps:prefs.followUps !== false}})}); return r.ok ? await r.json() : null; } catch (_) { return null; }
    }

    async function sendBackendCommand(text) {
        const response = await fetch(BACKEND_COMMAND_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) {
            throw new Error(data.message || "Backend command bridge unavailable.");
        }
        return data.result || {};
    }

    async function androidAgentRequest(path, { method = "GET", token = "", body, timeoutMs = 15000 } = {}) {
        const headers = { "Content-Type": "application/json" };
        if (token) headers.Authorization = `Bearer ${token}`;
        const response = await fetch(`${EV_BACKEND_BASE}/api/agent${path}`, {
            method,
            headers,
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            signal: AbortSignal.timeout(timeoutMs)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) {
            const error = new Error(data.message || data.code || "Android device request failed.");
            error.code = data.code || "";
            throw error;
        }
        return data;
    }

    function showConversationPersistenceError(error) {
        if (!conversationStorageStatus) return;
        const detail = error?.message ? ` (${error.message})` : "";
        conversationStorageStatus.textContent = `This conversation remains saved on this device, but EV could not sync it to the backend${detail}.`;
        conversationStorageStatus.hidden = false;
    }

    function getCurrentConversationId() {
        if (currentConversationId) return currentConversationId;
        try {
            const saved = localStorage.getItem(CONVERSATION_ID_KEY);
            if (typeof saved === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved)) {
                currentConversationId = saved;
                return saved;
            }
        } catch (error) {
            conversationStorageBlocked = true;
            console.warn("Unable to read the current EV conversation id:", error);
        }
        currentConversationId = crypto.randomUUID();
        try {
            localStorage.setItem(CONVERSATION_ID_KEY, currentConversationId);
        } catch (error) {
            conversationStorageBlocked = true;
            console.warn("Unable to save the current EV conversation id:", error);
        }
        return currentConversationId;
    }

    async function ensureBackendConversation() {
        const response = await androidAgentRequest("/conversations", {
            method: "POST",
            token: androidOwnerToken,
            body: { id: getCurrentConversationId(), title: "EV conversation" }
        });
        if (!response.persistence?.durable && conversationStorageStatus) {
            conversationStorageStatus.textContent = "EV is signed in, but backend storage is temporary. This conversation is saved on this device only until PostgreSQL is configured.";
            conversationStorageStatus.hidden = false;
        }
        return response.conversation;
    }

    async function persistConversationMessage(entry) {
        if (!androidOwnerToken || !entry?.id || !["user", "ai"].includes(entry.type) || entry.sender === "SYSTEM") return;
        await ensureBackendConversation();
        await androidAgentRequest(`/conversations/${encodeURIComponent(getCurrentConversationId())}/messages`, {
            method: "POST",
            token: androidOwnerToken,
            body: {
                id: entry.id,
                role: entry.type === "user" ? "user" : "assistant",
                text: entry.text
            }
        });
    }

    async function syncCurrentConversation() {
        if (!androidOwnerToken) return;
        await ensureBackendConversation();
        const local = readMemory().filter((item) => item.type === "user" || (item.type === "ai" && item.sender !== "SYSTEM"));
        for (const entry of local) await persistConversationMessage(entry);
        const { conversation } = await androidAgentRequest(`/conversations/${encodeURIComponent(getCurrentConversationId())}`, {
            token: androidOwnerToken
        });
        const current = readMemory();
        const known = new Set(current.map((item) => item.id));
        const restored = conversation.messages
            .filter((message) => !known.has(message.id))
            .map((message) => ({
                id: message.id,
                createdAt: message.createdAt,
                sender: message.role === "user" ? "YOU" : "EV",
                type: message.role === "user" ? "user" : "ai",
                text: message.text
            }));
        if (!restored.length) return;
        const merged = [...current, ...restored].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
        if (saveMemory(merged)) {
            for (const entry of restored) showMessage(entry.sender, entry.text, entry.type, false);
        }
    }

    async function archiveBackendConversation(id) {
        if (!androidOwnerToken) return;
        await syncCurrentConversation();
        await androidAgentRequest(`/conversations/${encodeURIComponent(id)}/archive`, {
            method: "POST",
            token: androidOwnerToken,
            body: {}
        });
    }

    let activeFloatingTaskId = "";
    let activeFloatingTaskCard = null;
    function syncFloatingTask(task, card) {
        if (!floatingTask || !task) return;
        const terminal = ["completed", "failed", "cancelled", "timed_out", "unverified", "blocked", "partial", "expired"].includes(task.canonicalStatus || task.status);
        activeFloatingTaskId = task.id || activeFloatingTaskId;
        activeFloatingTaskCard = card || activeFloatingTaskCard;
        floatingTask.hidden = false;
        if (floatingTaskStatus) floatingTaskStatus.textContent = task.canonicalStatus || task.status || "running";
        if (floatingTaskText) floatingTaskText.textContent = String(task.text || "").slice(0, 140);
        if (floatingTaskProgress) {
            const detail = task.progress?.detail ? ` · ${task.progress.detail}` : "";
            floatingTaskProgress.textContent = `${task.progress?.phase || task.status}${detail}`;
        }
        if (floatingTaskCancel) {
            floatingTaskCancel.hidden = terminal;
            floatingTaskCancel.disabled = terminal;
        }
        const outcome = task.canonicalStatus || task.status;
        if (Array.isArray(task.stepPlan) && task.stepPlan.length > 0 && Array.isArray(task.receipts)) {
            window.evTaskProgress = Math.max(0, Math.min(1, task.receipts.length / task.stepPlan.length));
        } else {
            window.evTaskProgress = null;
        }
        const phase = task.progress?.phase || "";
        if (task.status === "awaiting_approval") window.evAssistantState = "approval";
        else if (phase === "running_tool" || phase === "resuming" || phase === "verifying" || outcome === "running") window.evAssistantState = "executing";
        else if (task.canonicalStatus === "planning" || phase === "planned") window.evAssistantState = "planning";
        else if (phase === "queued" || phase === "thinking") window.evAssistantState = "understanding";
        else if (outcome === "failed" || outcome === "timed_out" || outcome === "expired") window.evAssistantState = "failed";
        else if (outcome === "blocked") window.evAssistantState = "blocked";
        else if (outcome === "unverified") window.evAssistantState = "unverified";
        else if (outcome === "cancelled") window.evAssistantState = "cancelled";
        else if (terminal && (outcome === "succeeded" || outcome === "completed")) window.evAssistantState = "success";
        else if (terminal) window.evAssistantState = "idle";
        else window.evAssistantState = "solving";
        window.dispatchEvent(new CustomEvent("ev:assistant-state", { detail: window.evAssistantState }));
    }

    function renderMainAgentTask(card, task) {
        syncFloatingTask(task, card);
        const status = card.querySelector(".agent-task-status");
        const events = card.querySelector(".agent-task-events");
        const approval = card.querySelector(".agent-task-approval");
        const cancel = card.querySelector(".agent-task-cancel");
        if (status) {
            const detail = task.progress?.detail ? ` · ${task.progress.detail}` : "";
            status.textContent = `EV task: ${task.progress?.phase || task.status}${detail}`;
        }
        if (events) {
            events.replaceChildren();
            for (const event of (task.events || []).slice(-5)) {
                const line = document.createElement("p");
                line.textContent = `${event.kind}: ${event.message}`;
                events.appendChild(line);
            }
            if (Array.isArray(task.receipts) && task.receipts.length) {
                for (const r of task.receipts.slice(-3)) {
                    const line = document.createElement("p");
                    const vStatus = r.verificationStatus || r.data?.verificationStatus || (r.verified === true ? "VERIFIED" : (r.status === "blocked" ? "BLOCKED" : (r.status === "partial" ? "PARTIAL" : (r.status === "unverified" ? "UNVERIFIED" : (r.status === "failed" ? "FAILED" : r.status)))));
                    line.textContent = `receipt (${r.toolId}): ${vStatus}${r.summary ? ` — ${r.summary}` : ""}`;
                    events.appendChild(line);
                }
            }
            if (task.clocks && typeof task.clocks.totalMs === "number" && task.clocks.totalMs > 0) {
                const line = document.createElement("p");
                line.textContent = `timing: total ${task.clocks.totalMs}ms (model ${task.clocks.inferenceMs || 0}ms · device ${task.clocks.appResponseMs || 0}ms)`;
                events.appendChild(line);
            }
        }
        if (cancel) cancel.hidden = ["completed", "failed", "cancelled", "timed_out", "unverified", "blocked", "partial", "expired"].includes(task.canonicalStatus || task.status);
        if (approval) {
            approval.replaceChildren();
            if (task.status === "awaiting_approval" && task.pendingApproval) {
                const prompt = document.createElement("p");
                prompt.textContent = `${task.pendingApproval.summary}. ${task.pendingApproval.reason || "This action needs your approval."}`;
                approval.appendChild(prompt);
                for (const [decision, label] of [["approve", "Approve once"], ["reject", "Decline"]]) {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = decision === "approve" ? "api-key-save" : "api-key-clear";
                    button.textContent = label;
                    button.addEventListener("click", async () => {
                        if (!androidOwnerToken || (decision === "approve" && !window.confirm("Allow this action to run once?"))) return;
                        approval.querySelectorAll("button").forEach((item) => { item.disabled = true; });
                        if (status) status.textContent = decision === "approve" ? "Running the approved action…" : "Declining the action…";
                        try {
                            await androidAgentRequest(`/approvals/${encodeURIComponent(task.pendingApproval.id)}`, {
                                method: "POST",
                                token: androidOwnerToken,
                                body: { decision }
                            });
                        } catch (error) {
                            if (status) status.textContent = error.message;
                            approval.querySelectorAll("button").forEach((item) => { item.disabled = false; });
                        }
                    });
                    approval.appendChild(button);
                }
            }
        }
    }

    async function runMainAgentTask(text) {
        if (!androidOwnerToken) throw new Error("Sign in with the EV owner passphrase in Settings before running agent tasks.");
        const speakTaskResult = Boolean(voiceConversationActive || pendingNativeVoiceCommand);
        let ackTimer = null;
        if (speakTaskResult) {
            ackTimer = window.setTimeout(() => {
                ackTimer = null;
                speak(/[\u0C00-\u0C7F]/.test(text) ? "చూస్తున్నాను." : "On it.");
            }, 1200);
        }
        messageInput.disabled = true;
        sendButton.disabled = true;
        const card = document.createElement("div");
        card.className = "msg agent-task-card";
        const title = document.createElement("strong");
        title.textContent = "EV agent task";
        const status = document.createElement("p");
        status.className = "agent-task-status";
        status.textContent = "Starting task…";
        const events = document.createElement("div");
        events.className = "agent-task-events";
        const approval = document.createElement("div");
        approval.className = "agent-task-approval";
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "api-key-clear agent-task-cancel";
        cancel.textContent = "Cancel task";
        cancel.hidden = true;
        let taskId = "";
        cancel.addEventListener("click", async () => {
            if (!taskId || !androidOwnerToken) return;
            cancel.disabled = true;
            try {
                await androidAgentRequest(`/tasks/${encodeURIComponent(taskId)}/cancel`, {
                    method: "POST",
                    token: androidOwnerToken
                });
                status.textContent = "Cancellation requested.";
            } catch (error) {
                status.textContent = error.message;
                cancel.disabled = false;
            }
        });
        card.append(title, status, events, approval, cancel);
        chatBox?.appendChild(card);
        if (chatBox) chatBox.scrollTop = chatBox.scrollHeight;
        try {
            const transcript = readMemory().filter((item) => item.type === "user" || item.type === "ai").slice(-21, -1);
            const prefs = conversationPreferences();
            const created = await androidAgentRequest("/tasks", {
                method: "POST",
                token: androidOwnerToken,
                body: {
                    text,
                    idempotencyKey: crypto.randomUUID(),
                    history: transcript.map((item) => ({ role: item.type === "user" ? "user" : "model", text: item.text })),
                    profile: { name: prefs.name || "", language: prefs.language || "auto", style: prefs.style || "short" },
                    context: {
                        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                        voice: speakTaskResult,
                        ...(lastNativeVoiceAttribution ? { voiceAttribution: lastNativeVoiceAttribution } : {}),
                        fastRoute: true
                    }
                }
            });
            let task = created.task;
            taskId = task.id;
            const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled", "timed_out", "unverified", "blocked", "partial", "expired"]);
            async function followTaskViaSse() {
                const res = await fetch(`${EV_BACKEND_BASE}/api/agent/tasks/${encodeURIComponent(taskId)}/stream`, {
                    headers: { Authorization: `Bearer ${androidOwnerToken}`, Accept: "text/event-stream" }
                });
                if (!res.ok || !res.body) return false;
                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let buf = "";
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buf += decoder.decode(value, { stream: true });
                    let sep;
                    while ((sep = buf.indexOf("\n\n")) !== -1) {
                        const frame = buf.slice(0, sep);
                        buf = buf.slice(sep + 2);
                        const dataLine = frame.split("\n").find((l) => l.startsWith("data:"));
                        if (!dataLine) continue;
                        try {
                            task = JSON.parse(dataLine.slice(5).trim());
                            renderMainAgentTask(card, task);
                            if (TERMINAL_STATUSES.has(task.status)) return true;
                        } catch (_) { /* ignore partial frame */ }
                    }
                }
                return TERMINAL_STATUSES.has(task.status);
            }
            let streamedDone = false;
            try { streamedDone = await followTaskViaSse(); } catch (_) { streamedDone = false; }
            while (!streamedDone) {
                renderMainAgentTask(card, task);
                if (TERMINAL_STATUSES.has(task.status)) break;
                await new Promise((resolve) => window.setTimeout(resolve, 1200));
                const latest = await androidAgentRequest(`/tasks/${encodeURIComponent(taskId)}`, { token: androidOwnerToken });
                task = latest.task;
            }
            if (ackTimer !== null) { window.clearTimeout(ackTimer); ackTimer = null; }
            const reply = task.status === "completed"
                ? task.result?.text || "EV completed the task."
                : task.result?.text || task.error?.message || `EV task ${task.status}.`;
            showMessage("EV", reply, "ai");
            if (speakTaskResult && !ttsAutoRead?.checked && !voiceConversationActive) {
                speak(reply);
            }
        } catch (error) {
            if (ackTimer !== null) { window.clearTimeout(ackTimer); ackTimer = null; }
            status.textContent = error.message || "EV could not complete this task.";
            showMessage("SYSTEM", status.textContent, "ai");
            if (speakTaskResult) speak(status.textContent);
        } finally {
            if (ackTimer !== null) { window.clearTimeout(ackTimer); ackTimer = null; }
            messageInput.disabled = false;
            sendButton.disabled = false;
            if (!voiceConversationActive) messageInput.focus();
        }
    }

    function setAndroidDeviceStatus(message, state = "") {
        if (!androidDeviceStatus) return;
        androidDeviceStatus.textContent = message;
        androidDeviceStatus.classList.toggle("is-saved", state === "connected");
        androidDeviceStatus.classList.toggle("is-error", state === "error");
    }

    function renderAndroidDevices(devices = []) {
        if (!androidDeviceList) return;
        androidDeviceList.replaceChildren();
        if (!devices.length) {
            androidDeviceList.textContent = "No Android devices are paired to this owner account.";
            setAndroidAccessibilityStatus(null);
            return;
        }
        for (const device of devices) {
            const row = document.createElement("div");
            row.className = "android-device-row";
            const label = document.createElement("span");
            const connection = device.connected ? "connected" : device.status === "active" ? "offline" : "revoked";
            label.textContent = `${device.name} · ${connection} · apps ${device.appDiscoveryAvailable ? "available" : "unavailable"} · Accessibility ${device.accessibilityEnabled ? "enabled" : "disabled"}`;
            row.appendChild(label);
            if (device.status === "active") {
                const revoke = document.createElement("button");
                revoke.type = "button";
                revoke.className = "api-key-clear";
                revoke.textContent = "Revoke";
                revoke.addEventListener("click", async () => {
                    if (!androidOwnerToken || !window.confirm(`Revoke EV access for ${device.name}?`)) return;
                    revoke.disabled = true;
                    try {
                        await androidAgentRequest(`/devices/${encodeURIComponent(device.id)}/revoke`, { method: "POST", token: androidOwnerToken, body: {} });
                        setAndroidDeviceStatus(`${device.name} was revoked.`);
                        await loadAndroidDevices();
                    } catch (error) {
                        setAndroidDeviceStatus(error.message, "error");
                        revoke.disabled = false;
                    }
                });
                row.appendChild(revoke);
            }
            androidDeviceList.appendChild(row);
        }
        setAndroidAccessibilityStatus(devices.find((device) => device.connected) || devices.find((device) => device.status === "active") || null);
    }

    async function loadAndroidDevices() {
        if (!androidOwnerToken) {
            if (androidDeviceList) androidDeviceList.textContent = "Sign in with the owner passphrase to view and revoke paired devices.";
            return;
        }
        try {
            const data = await androidAgentRequest("/devices", { token: androidOwnerToken });
            renderAndroidDevices(data.devices || []);
        } catch (error) {
            if (error.code === "UNAUTHORIZED") androidOwnerToken = null;
            throw error;
        }
    }

    async function loadPersonalMemories() {
        if (!androidOwnerToken || !personalMemoryList || !personalMemoryStatus) return;
        personalMemoryStatus.textContent = "Loading owner-approved memories…";
        personalMemoryList.replaceChildren();
        try {
            const data = await androidAgentRequest("/memory", { token: androidOwnerToken });
            const memEnabled = data.settings?.enabled !== false;
            personalMemoryStatus.textContent = !memEnabled
                ? "Personal memory is currently disabled by owner settings."
                : data.persistence?.durable
                    ? "Saved memories are stored durably and separately from this conversation."
                    : "Persistent storage is not configured. EV will not save new personal memories.";
            const toggleBtn = document.createElement("button");
            toggleBtn.type = "button";
            toggleBtn.className = "api-key-clear";
            toggleBtn.textContent = memEnabled ? "Disable personal memory" : "Enable personal memory";
            toggleBtn.addEventListener("click", async () => {
                if (!androidOwnerToken) return;
                toggleBtn.disabled = true;
                try {
                    await androidAgentRequest("/memory/settings", {
                        method: "POST",
                        token: androidOwnerToken,
                        body: { enabled: !memEnabled }
                    });
                    await loadPersonalMemories();
                } catch (error) {
                    personalMemoryStatus.textContent = error.message;
                    toggleBtn.disabled = false;
                }
            });
            personalMemoryList.appendChild(toggleBtn);
            for (const memory of data.memories || []) {
                const row = document.createElement("div");
                row.className = "android-device-row";
                const meta = document.createElement("small");
                meta.textContent = `${memory.type || "fact"} · ${memory.source || "user"} · importance ${memory.importance ?? 5}/10${memory.expiresAt ? ` · expires ${new Date(memory.expiresAt).toLocaleDateString()}` : ""}`;
                row.appendChild(meta);
                const editor = document.createElement("textarea");
                editor.className = "api-key-input";
                editor.rows = 2;
                editor.maxLength = 300;
                editor.value = memory.text;
                editor.setAttribute("aria-label", "Edit saved memory");
                const actions = document.createElement("div");
                actions.className = "api-key-actions";
                const save = document.createElement("button");
                save.type = "button";
                save.className = "api-key-save";
                save.textContent = "Save edit";
                save.addEventListener("click", async () => {
                    if (!androidOwnerToken) return;
                    save.disabled = true;
                    try {
                        await androidAgentRequest("/memory/update", {
                            method: "POST",
                            token: androidOwnerToken,
                            body: { id: memory.id, text: editor.value }
                        });
                        personalMemoryStatus.textContent = "Memory updated.";
                        await loadPersonalMemories();
                    } catch (error) {
                        personalMemoryStatus.textContent = error.message;
                    } finally {
                        save.disabled = false;
                    }
                });
                const remove = document.createElement("button");
                remove.type = "button";
                remove.className = "api-key-clear";
                remove.textContent = "Delete";
                remove.addEventListener("click", async () => {
                    if (!androidOwnerToken || !window.confirm("Delete this saved EV memory?")) return;
                    remove.disabled = true;
                    try {
                        await androidAgentRequest("/memory/delete", {
                            method: "POST",
                            token: androidOwnerToken,
                            body: { id: memory.id }
                        });
                        personalMemoryStatus.textContent = "Memory deleted.";
                        await loadPersonalMemories();
                    } catch (error) {
                        personalMemoryStatus.textContent = error.message;
                        remove.disabled = false;
                    }
                });
                actions.append(save, remove);
                row.append(editor, actions);
                personalMemoryList.appendChild(row);
            }
            if (!data.memories?.length) personalMemoryList.textContent = "No personal memories have been approved yet.";
        } catch (error) {
            personalMemoryStatus.textContent = error.message;
        }
    }

    function refreshAndroidCompanion() {
        if (!window.EVNative?.refreshAndroidDeviceStatus) {
            setAndroidDeviceStatus("Open EV in the Android companion to check its device connection.");
            return;
        }
        setAndroidDeviceStatus("Checking paired Android device…");
        window.EVNative.refreshAndroidDeviceStatus();
    }

    async function signInAndroidOwner() {
        const passphrase = androidOwnerPassphrase?.value || "";
        if (androidOwnerPassphrase) androidOwnerPassphrase.value = "";
        if (!passphrase) {
            setAndroidDeviceStatus("Enter the EV owner passphrase to view and manage paired devices.", "error");
            androidOwnerPassphrase?.focus();
            return;
        }
        androidOwnerSignInButton.disabled = true;
        setAndroidDeviceStatus("Authenticating with the EV backend…");
        try {
            const login = await androidAgentRequest("/login", { method: "POST", body: { passphrase } });
            androidOwnerToken = login.token;
            try { window.EVNative?.setTtsSessionToken?.(androidOwnerToken); } catch (_) { /* optional native bridge */ }
            try {
                await loadAndroidDevices();
            } catch (_) {
                setAndroidDeviceStatus("Signed in, but the device list could not be loaded.");
                return;
            }
            await loadPersonalMemories();
            await loadOwnerAutomationControls();
            try {
                await syncCurrentConversation();
                setAndroidDeviceStatus("Signed in. This owner session stays in page memory only.");
            } catch (error) {
                showConversationPersistenceError(error);
                setAndroidDeviceStatus("Signed in, but this conversation could not be synced to backend storage.");
            }
        } catch (error) {
            androidOwnerToken = null;
            try { window.EVNative?.setTtsSessionToken?.(""); } catch (_) { /* optional native bridge */ }
            setAndroidDeviceStatus(error.message, "error");
        } finally {
            androidOwnerSignInButton.disabled = false;
        }
    }

    async function createAndroidPairingCode() {
        if (!androidOwnerToken) {
            setAndroidDeviceStatus("Sign in with the owner passphrase before creating a pairing code.", "error");
            androidOwnerPassphrase?.focus();
            return;
        }
        androidCreatePairingButton.disabled = true;
        setAndroidDeviceStatus("Creating a single-use pairing code…");
        try {
            const pairing = await androidAgentRequest("/devices/pairings", { method: "POST", token: androidOwnerToken, body: {} });
            if (androidPairingCode) androidPairingCode.value = pairing.code;
            setAndroidDeviceStatus("Pairing code created. It expires in five minutes and can be used once.");
        } catch (error) {
            if (error.code === "UNAUTHORIZED") {
                androidOwnerToken = null;
                try { window.EVNative?.setTtsSessionToken?.(""); } catch (_) { /* optional native bridge */ }
            }
            setAndroidDeviceStatus(error.message, "error");
        } finally {
            androidCreatePairingButton.disabled = false;
        }
    }

    function pairAndroidCompanion() {
        const code = androidPairingCode?.value.trim().toLowerCase() || "";
        if (!/^[a-f0-9]{48}$/.test(code)) {
            setAndroidDeviceStatus("Enter the complete 48-character one-time pairing code.", "error");
            androidPairingCode?.focus();
            return;
        }
        if (!window.EVNative?.pairAndroidDevice) {
            setAndroidDeviceStatus("Open this page in the EV Android companion to exchange the pairing code.", "error");
            return;
        }
        setAndroidDeviceStatus("Pairing this Android companion over HTTPS…");
        window.EVNative.pairAndroidDevice(code);
    }

    function disconnectAndroidCompanion() {
        if (!window.EVNative?.disconnectAndroidDevice) {
            setAndroidDeviceStatus("Disconnect this device from the EV Android companion app.", "error");
            return;
        }
        setAndroidDeviceStatus("Revoking this device credential…");
        window.EVNative.disconnectAndroidDevice();
    }

    function renderAndroidAgentTask(task) {
        if (!androidAgentStatus) return;
        androidAgentApproval?.replaceChildren();
        if (androidAgentApproval) androidAgentApproval.hidden = true;
        const canonical = task?.taskState || task?.canonicalStatus || task?.status || "unknown";
        if (task?.status === "awaiting_approval" && task.pendingApproval) {
            const approval = task.pendingApproval;
            androidAgentStatus.textContent = `EV paused (${canonical}) for your approval: ${approval.summary}.`;
            if (!androidAgentApproval) return;
            androidAgentApproval.hidden = false;
            const explanation = document.createElement("p");
            explanation.textContent = approval.reason || "This Android action requires your explicit approval.";
            androidAgentApproval.appendChild(explanation);
            const detail = document.createElement("small");
            detail.textContent = `Tool: ${approval.tool}${approval.target ? ` · Target: ${approval.target}` : ""}${approval.expiresAt ? ` · Expires: ${new Date(approval.expiresAt).toLocaleTimeString()}` : ""}`;
            androidAgentApproval.appendChild(detail);
            for (const [decision, label] of [["approve", "Approve once"], ["reject", "Decline"]]) {
                const button = document.createElement("button");
                button.type = "button";
                button.className = decision === "approve" ? "api-key-save" : "api-key-clear";
                button.textContent = label;
                button.addEventListener("click", () => resolveAndroidAgentApproval(approval.id, decision));
                androidAgentApproval.appendChild(button);
            }
        } else if (task?.status === "completed") {
            const prefix = canonical === "unverified" ? "[Unverified outcome] " : canonical === "partial" ? "[Partial] " : "";
            androidAgentStatus.textContent = prefix + (task.result?.text || "EV completed the Android task without a text response.");
        } else if (task?.status === "failed" || task?.status === "unverified") {
            androidAgentStatus.textContent = `[${canonical}] ${task.error?.message || "The Android task did not complete."}`;
        } else {
            androidAgentStatus.textContent = `Android task status: ${canonical}.`;
        }
        if (androidAgentApproval && Array.isArray(task?.receipts) && task.receipts.length) {
            const list = document.createElement("div");
            list.className = "android-receipts";
            for (const r of task.receipts.slice(-6)) {
                const item = document.createElement("small");
                item.style.display = "block";
                item.textContent = `• ${r.toolId}: ${r.status}${r.summary ? ` — ${r.summary}` : ""}`;
                list.appendChild(item);
            }
            androidAgentApproval.hidden = false;
            androidAgentApproval.appendChild(list);
        }
    }

    async function resolveAndroidAgentApproval(id, decision) {
        if (!androidOwnerToken) return;
        if (decision === "approve" && !window.confirm("Allow this Android action to run once?")) return;
        androidAgentApproval?.querySelectorAll("button").forEach((button) => { button.disabled = true; });
        if (androidAgentStatus) androidAgentStatus.textContent = decision === "approve" ? "Running the approved Android action…" : "Declining the Android action…";
        try {
            const data = await androidAgentRequest(`/approvals/${encodeURIComponent(id)}`, {
                method: "POST",
                token: androidOwnerToken,
                body: { decision, wait: true },
                timeoutMs: 70000
            });
            renderAndroidAgentTask(data.task);
        } catch (error) {
            if (androidAgentStatus) androidAgentStatus.textContent = error.message;
            androidAgentApproval?.querySelectorAll("button").forEach((button) => { button.disabled = false; });
        }
    }

    async function runAndroidAgentTask() {
        const text = androidAgentCommand?.value.trim() || "";
        if (!androidOwnerToken) {
            if (androidAgentStatus) androidAgentStatus.textContent = "Sign in with the EV owner passphrase before running Android tasks.";
            androidOwnerPassphrase?.focus();
            return;
        }
        if (!text) {
            if (androidAgentStatus) androidAgentStatus.textContent = "Enter an instruction for the paired Android phone.";
            androidAgentCommand?.focus();
            return;
        }
        androidAgentRunButton.disabled = true;
        if (androidAgentStatus) androidAgentStatus.textContent = "EV is planning and executing the Android task. Keep the paired phone connected.";
        androidAgentApproval?.replaceChildren();
        if (androidAgentApproval) androidAgentApproval.hidden = true;
        try {
            const data = await androidAgentRequest("/tasks", {
                method: "POST",
                token: androidOwnerToken,
                body: { text, wait: true },
                timeoutMs: 70000
            });
            if (androidAgentCommand) androidAgentCommand.value = "";
            renderAndroidAgentTask(data.task);
        } catch (error) {
            if (androidAgentStatus) androidAgentStatus.textContent = error.message;
        } finally {
            androidAgentRunButton.disabled = false;
        }
    }

    async function checkBackendStatus() {
        try {
            await fetch(BACKEND_HEALTH_URL, { cache: "no-store" });
        } catch (_) {
            // Keep connection diagnostics out of the conversation surface.
        }
    }

    // Fallback models: first one busy ayithe next model try avutundi
    const MODEL_NAMES = [
        "gemini-3.6-flash",
        "gemini-3.5-flash",
        "gemini-3.1-flash-lite"
    ];

    let recognition = null;
    let isListening = false;

    function readMemory() {
        try {
            return conversationStorage.readMessages();
        } catch (error) {
            console.warn("Unable to read or migrate saved chat memory:", error);
            conversationStorageBlocked = true;
            return [];
        }
    }

    function readConversationArchive() {
        try {
            return conversationStorage.readArchive();
        } catch (error) {
            conversationStorageBlocked = true;
            console.error("Unable to safely read or migrate the EV conversation archive:", error);
            throw new Error("EV could not safely read the archived conversations. Existing archive data was left untouched.");
        }
    }

    function saveConversationArchive(archive) {
        try {
            conversationStorage.saveArchive(archive);
            return true;
        } catch (error) {
            console.error("Unable to save the EV conversation archive:", error);
            return false;
        }
    }

    function saveMemory(memory) {
        if (conversationStorageBlocked) return false;
        try {
            conversationStorage.saveMessages(memory);
            return true;
        } catch (error) {
            console.error("Unable to save EV conversation history:", error);
            conversationStorageBlocked = true;
            if (conversationStorageStatus) {
                conversationStorageStatus.textContent = "EV could not save this conversation on this device. Existing saved data was left untouched.";
                conversationStorageStatus.hidden = false;
            }
            return false;
        }
    }

    function addToMemory(sender, text, type) {
        const memory = readMemory();
        if (conversationStorageBlocked) return false;
        const entry = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), sender, text, type };
        memory.push(entry);
        if (!saveMemory(memory)) return false;
        if (androidOwnerToken && (type === "user" || (type === "ai" && sender !== "SYSTEM"))) {
            conversationSyncQueue = conversationSyncQueue
                .then(() => persistConversationMessage(entry))
                .catch((error) => {
                    console.error("EV conversation sync failed:", error);
                    showConversationPersistenceError(error);
                });
        }
        return true;
    }

    function showMessage(sender, text, type, save = true) {
        if (!chatBox) return;

        const message = document.createElement("div");
        message.className = type === "user" ? "msg user" : "msg";

        const senderElement = document.createElement("strong");
        const displaySender = sender === "J.A.R.V.I.S" ? "EV" : sender;
        senderElement.textContent = `${displaySender}: `;

        message.appendChild(senderElement);
        message.appendChild(document.createTextNode(text));
        const canSpeak = type === "ai" && sender !== "SYSTEM" && sender !== "YOU";
        let speakButton = null;
        if (canSpeak) {
            speakButton = document.createElement("button");
            speakButton.type = "button";
            speakButton.className = "speak-button";
            speakButton.textContent = "🔊 Read aloud";
            speakButton.setAttribute("aria-label", `Read ${displaySender}'s reply aloud`);
            speakButton.setAttribute("aria-pressed", "false");
            speakButton.addEventListener("click", () => {
                if (activeSpeakButton === speakButton && window.speechSynthesis?.speaking) stopSpeaking();
                else speak(text, speakButton);
            });
            message.appendChild(speakButton);
        }

        chatBox.appendChild(message);
        document.body.classList.toggle("has-conversation", chatBox.children.length > 0);
        chatBox.scrollTop = chatBox.scrollHeight;

        if (save) addToMemory(sender, text, type);
        if (save && canSpeak && (ttsAutoRead?.checked || voiceConversationActive)) speak(text, speakButton);
    }

    function loadSavedChat() {
        getCurrentConversationId();
        const memory = readMemory();
        if (conversationStorageBlocked && conversationStorageStatus) {
            conversationStorageStatus.textContent = "EV could not safely read or migrate local conversation data. Existing data was not removed; new messages may not be saved.";
            conversationStorageStatus.hidden = false;
        }
        const transientStatus = new Set([
            "System online. AI brain ready.",
            "Secure backend and WhatsApp bridge online. Explicit commands only.",
            "Backend online. WhatsApp bridge is not connected.",
            "Backend connection unavailable. Local AI mode active."
        ]);
        memory.forEach((item) => {
            if (transientStatus.has(String(item.text || "").trim())) return;
            const sender = item.sender === "J.A.R.V.I.S" ? "EV" : item.sender;
            showMessage(sender || "EV", item.text || "", item.type || "ai", false);
        });
    }

async function askGemini(interaction = null) {
    const messages = readMemory()
        .filter(item => item.type === "user" || item.type === "ai")
        .slice(-20)
        .map(item => ({
            role: item.type === "user" ? "user" : "model",
            text: String(item.text || "").trim()
        }))
        .filter(item => item.text);

    if (!messages.length) {
        throw new Error("No conversation messages available.");
    }

    // Render's free plan puts the server to sleep. "Failed to fetch" usually means it is still waking up,
    // so ping /api/health and retry a couple of times before giving up.
    const chatPrefs = conversationPreferences();
    let response = null;
    const waits = [0, 5000, 10000];
    for (let attempt = 0; attempt < waits.length; attempt++) {
        if (waits[attempt]) {
            if (attempt === 1) showMessage("SYSTEM", "Waking up EV's server… this can take up to a minute.", "ai", false);
            await new Promise((resolve) => window.setTimeout(resolve, waits[attempt]));
        }
        try {
            response = await fetch(BACKEND_CHAT_URL, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    ...(androidOwnerToken ? { Authorization: `Bearer ${androidOwnerToken}` } : {})
                },
                body: JSON.stringify({
                    messages,
                    profile: { name: String(chatPrefs.name || "").trim(), language: chatPrefs.language || "auto", style: chatPrefs.style || "short" },
                    context: { voice: voiceConversationActive, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
                }),
                signal: AbortSignal.timeout(40000)
            });
            break;
        } catch (_) {
            fetch(BACKEND_HEALTH_URL, { cache: "no-store" }).catch(() => {});
        }
    }
    if (!response) {
        throw new Error(`Can't reach the EV backend at ${EV_BACKEND_BASE}. Check that the URL is your real Render URL, that the service is Live, and that ALLOWED_ORIGIN matches this site's address.`);
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(data.message || "EV backend chat failed.");
    }

    if (!data.reply || typeof data.reply !== "string") {
        throw new Error("EV received an empty AI response.");
    }

    return data.reply.trim();
}
    
    let activeTtsAudio = null;
    let activeTtsAbort = null;
    let activeTtsUrl = "";
    let activeTtsGen = 0;

    function cleanupWebTtsAudio() {
        if (activeTtsAbort) {
            try { activeTtsAbort.abort(); } catch (_) { /* ignore */ }
            activeTtsAbort = null;
        }
        if (activeTtsAudio) {
            try { activeTtsAudio.pause(); activeTtsAudio.src = ""; } catch (_) { /* ignore */ }
            activeTtsAudio = null;
        }
        if (activeTtsUrl) {
            try { URL.revokeObjectURL(activeTtsUrl); } catch (_) { /* ignore */ }
            activeTtsUrl = "";
        }
    }

    function resetSpeakButton() {
        if (activeSpeakButton?.isConnected) {
            activeSpeakButton.textContent = "🔊 Read aloud";
            activeSpeakButton.setAttribute("aria-pressed", "false");
        }
        activeSpeakButton = null;
        activeUtterance = null;
    }

    function stopSpeaking(resumeVoice = true) {
        activeTtsGen++;
        cleanupWebTtsAudio();
        if ("speechSynthesis" in window) window.speechSynthesis.cancel();
        try { window.EVNative?.cancelSpeech?.(); } catch (_) { /* Optional native bridge. */ }
        if (window.evVoiceState?.speaking) {
            window.evVoiceState = { ...window.evVoiceState, speaking: false };
            window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: window.evVoiceState }));
        }
        resetSpeakButton();
        if (resumeVoice && voiceConversationActive) scheduleVoiceListening(350);
    }

    function cleanTextForSpeech(raw) {
        return String(raw || "")
            .replace(/```[\s\S]*?```/g, " code block omitted. ")
            .replace(/\[([^\]]+)]\([^)]+\)/g, "$1")
            .replace(/`([^`]+)`/g, "$1")
            .replace(/https?:\/\/\S+/gi, " link ")
            .replace(/^\s*(?:[-*+•]|\d+[.)])\s+/gm, "")
            .replace(/[*_~#>]+/g, " ")
            .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]+/gu, " ")
            .replace(/\bEV\b/g, "E V")
            .replace(/\s+/g, " ")
            .trim();
    }

    function scoreSpeechVoice(voice, targetLanguage) {
        if (!voice) return -1000;
        const lang = (voice.lang || "").toLowerCase();
        const name = (voice.name || "").toLowerCase();
        let score = 0;
        if (lang === targetLanguage.toLowerCase()) score += 120;
        else if (lang.startsWith(targetLanguage.toLowerCase().slice(0, 2))) score += 60;
        else return -500;
        if (voice.localService) score += 40;
        if (/neural|natural|wavenet|studio|enhanced|google/.test(name)) score += 50;
        if (/espeak|pico|compact|legacy/.test(name)) score -= 120;
        return score;
    }

    function speakWithBrowserSynthesis(speechText, button = null, fallbackNote = "") {
        if (!("speechSynthesis" in window) || !("SpeechSynthesisUtterance" in window)) {
            if (ttsStatus) ttsStatus.textContent = fallbackNote || "Text-to-speech is not supported by this browser.";
            if (voiceConversationActive) scheduleVoiceListening(500);
            return;
        }
        if (fallbackNote && ttsStatus) ttsStatus.textContent = fallbackNote;
        if (voiceConversationActive && isListening && recognition) {
            try { recognition.stop(); } catch (_) { /* Already stopped by the browser. */ }
        }
        const utterance = new SpeechSynthesisUtterance(speechText);
        const voices = window.speechSynthesis.getVoices();
        const isTelugu = /[\u0C00-\u0C7F]/.test(speechText);
        const targetLanguage = isTelugu ? "te-IN" : (voiceInputLanguage?.value === "hi-IN" ? "hi-IN" : (voiceInputLanguage?.value === "en-US" ? "en-US" : "en-IN"));
        const selectedVoice = getSelectedTtsVoice(voices);
        const matchingVoice =
            selectedVoice?.lang?.toLowerCase().startsWith(targetLanguage.slice(0, 2).toLowerCase())
                ? selectedVoice
                : [...voices].sort((a, b) => scoreSpeechVoice(b, targetLanguage) - scoreSpeechVoice(a, targetLanguage))
                    .find((voice) => scoreSpeechVoice(voice, targetLanguage) > 0);
        if (matchingVoice) utterance.voice = matchingVoice;
        utterance.lang = targetLanguage;
        utterance.rate = preferredTtsRate;
        utterance.pitch = preferredTtsPitch;
        activeUtterance = utterance;
        activeSpeakButton = button;
        if (button) {
            button.textContent = "⏹ Stop";
            button.setAttribute("aria-pressed", "true");
        }
        utterance.onstart = () => {
            if (activeUtterance !== utterance) return;
            window.evVoiceState = { ...(window.evVoiceState || {}), speaking: true, status: "speaking" };
            window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: window.evVoiceState }));
        };
        utterance.onend = () => {
            if (activeUtterance !== utterance) return;
            window.evVoiceState = { ...(window.evVoiceState || {}), speaking: false };
            window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: window.evVoiceState }));
            resetSpeakButton();
            if (voiceConversationActive) scheduleVoiceListening(550);
        };
        utterance.onerror = () => {
            if (activeUtterance !== utterance) return;
            window.evVoiceState = { ...(window.evVoiceState || {}), speaking: false };
            window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: window.evVoiceState }));
            resetSpeakButton();
            if (voiceConversationActive) scheduleVoiceListening(700);
        };
        window.speechSynthesis.speak(utterance);
    }

    async function speakWithElevenLabsWeb(speechText, button, gen) {
        const controller = new AbortController();
        activeTtsAbort = controller;
        const timer = window.setTimeout(() => controller.abort(), 20000);
        try {
            const res = await fetch(`${EV_BACKEND_BASE}/api/tts`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${androidOwnerToken}`,
                    "Accept": "audio/mpeg",
                },
                body: JSON.stringify({ text: speechText }),
                signal: controller.signal,
            });
            window.clearTimeout(timer);
            if (gen !== activeTtsGen) return;
            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                const note = errData?.code === "ELEVENLABS_NOT_CONFIGURED"
                    ? "ElevenLabs key not set on backend; using browser voice fallback."
                    : (errData?.message ? `${errData.message} Using browser voice fallback.` : "ElevenLabs unavailable; using browser voice fallback.");
                speakWithBrowserSynthesis(speechText, button, note);
                return;
            }
            const blob = await res.blob();
            if (gen !== activeTtsGen) return;
            if (!blob || blob.size < 256) {
                speakWithBrowserSynthesis(speechText, button, "ElevenLabs returned empty audio; using browser voice fallback.");
                return;
            }
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audio.preload = "auto";
            activeTtsUrl = url;
            activeTtsAudio = audio;
            activeSpeakButton = button;
            if (button) {
                button.textContent = "⏹ Stop";
                button.setAttribute("aria-pressed", "true");
            }
            audio.onplay = () => {
                if (gen !== activeTtsGen) return;
                if (ttsStatus) ttsStatus.textContent = "Speaking with ElevenLabs voice.";
                window.evVoiceState = { ...(window.evVoiceState || {}), speaking: true, status: "speaking" };
                window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: window.evVoiceState }));
            };
            audio.onended = () => {
                if (gen !== activeTtsGen) return;
                cleanupWebTtsAudio();
                window.evVoiceState = { ...(window.evVoiceState || {}), speaking: false };
                window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: window.evVoiceState }));
                resetSpeakButton();
                if (voiceConversationActive) scheduleVoiceListening(550);
            };
            audio.onerror = () => {
                if (gen !== activeTtsGen) return;
                cleanupWebTtsAudio();
                window.evVoiceState = { ...(window.evVoiceState || {}), speaking: false };
                window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: window.evVoiceState }));
                resetSpeakButton();
                speakWithBrowserSynthesis(speechText, button, "ElevenLabs playback failed; using browser voice fallback.");
            };
            await audio.play();
        } catch (_) {
            window.clearTimeout(timer);
            if (gen !== activeTtsGen) return;
            cleanupWebTtsAudio();
            speakWithBrowserSynthesis(speechText, button, "Could not play ElevenLabs audio; using browser voice fallback.");
        } finally {
            if (activeTtsAbort === controller) activeTtsAbort = null;
        }
    }

    function speak(text, button = null) {
        const speechText = cleanTextForSpeech(text);
        if (!speechText) return;
        stopSpeaking(false);
        clearVoiceIdleTimer();
        const gen = activeTtsGen;
        if (window.EVNative?.speakText && (!("speechSynthesis" in window) || wakeEnabled || /Android/i.test(navigator.userAgent || ""))) {
            try { window.EVNative.setTtsSessionToken?.(androidOwnerToken || ""); } catch (_) { /* optional */ }
            try { window.EVNative.speakText(speechText); } catch (_) { /* ignore */ }
            return;
        }
        if (androidOwnerToken) {
            speakWithElevenLabsWeb(speechText, button, gen);
            return;
        }
        speakWithBrowserSynthesis(speechText, button);
    }

    // Skill router: no background actions. A skill runs only after an explicit command.
    const SKILL_REGISTRY = {
        whatsapp: { name: "WhatsApp", keywords: /\bwhatsapp|message|reply|chat\b/i },
        youtube: { name: "YouTube", keywords: /\b(youtube|video)\b/i },
        search: { name: "Web Search", keywords: /\b(search|google|web|news|weather)\b/i },
        email: { name: "Email", keywords: /\b(email|mail|gmail|outlook)\b/i },
        calendar: { name: "Calendar", keywords: /\b(calendar|schedule|meeting|event)\b/i },
        tasks: { name: "Tasks and Reminders", keywords: /\b(task|reminder|todo)\b/i },
        drive: { name: "Cloud Files", keywords: /\b(drive|file|folder|upload|download)\b/i },
        documents: { name: "Documents", keywords: /\b(pdf|word|docx|excel|xlsx|spreadsheet|powerpoint|pptx)\b/i },
        travel: { name: "Travel", keywords: /\b(flight|hotel|travel|trip)\b/i },
        places: { name: "Places and Restaurants", keywords: /\b(restaurant|place|shop|directions)\b/i },
        prices: { name: "Price Comparison", keywords: /\b(price|cost|cheap|compare|buy)\b/i },
        media: { name: "Image and Media", keywords: /\b(image|photo|picture|edit)\b/i },
        automation: { name: "Multi-step Automation", keywords: /\b(automate|automation|workflow)\b/i },
        memory: { name: "Personal Memory", keywords: /\b(remember|memory|save this)\b/i }
    };

    function detectSkill(text) {
        return Object.entries(SKILL_REGISTRY)
            .find(([, skill]) => skill.keywords.test(text))?.[0] || null;
    }
    function normalizeVoiceStopPhrase(text) {
        return String(text || "").normalize("NFC").toLowerCase()
            .replace(/^\s*(?:ev|e\s+v)[,\s]*/i, "")
            .replace(/[.,!?;:…]+/g, " ")
            .replace(/\s+/g, " ").trim()
            .replace(/\s+(?:please|now)$/i, "").trim();
    }
    function detectEverydayTool(text) {
        if (/\b(time|what time|samayam)\b/i.test(text)) return "time";
        if (/\b(weather|temperature|varsham)\b/i.test(text)) return "weather";
        if (/\b(timer|countdown|alarm)\b/i.test(text)) return "timer";
        if (/\b(dice|roll|coin|flip|head|tail)\b/i.test(text)) return "dice";
        if (/\b(joke|funny)\b/i.test(text)) return "joke";
        if (/\b(motivat|inspire|quote)\b/i.test(text)) return "motivation";
        if (/\b(tech news|ai news)\b/i.test(text)) return "techNews";
        if (/\b(translate|telugu lo)\b/i.test(text)) return "translate";
        if (/\b(currency|convert|exchange rate|rupees?|inr|dollar)\b/i.test(text)) return "currency";
        if (/\b(meaning|define|dictionary)\b/i.test(text)) return "meaning";
        if (/\b(password)\b/i.test(text)) return "password";
        if (/\b(wikipedia|wiki)\b/i.test(text)) return "wikipedia";
        if (/\b(open|launch)\s+(youtube|yt)\b/i.test(text)) return "openYouTube";
        if (/\b(open|launch)\s+google\b/i.test(text)) return "openGoogle";
        if (/\b(youtube)\b.*\b(song|search|play)\b/i.test(text)) return "youtubeSearch";
        if (/\b(bitcoin|btc)\b/i.test(text)) return "bitcoin";
        return null;
    }

    // Normalize common English–Telugu (and Telugu transliteration) phrases before routing.
    function normalizeCommand(text) {
        return text.trim()
            .replace(/\b(chey|cheyyi|cheyyandi|kavali)\b/gi, "do")
            .replace(/\b(teruvu|open\s+chey|open\s+cheyyi)\b/gi, "open")
            .replace(/\b(pampu|pampinch(u|andi)?|send\s+chey)\b/gi, "send")
            .replace(/\b(cheppu|chepp(u|andi)?|teliyajey)\b/gi, "tell me")
            .replace(/\b(latest)\s+AI\s+(news|vishayalu)\b/gi, "search latest AI news")
            .replace(/\s+/g, " ").trim();
    }

    function isExplicitAction(text) {
        return /\b(open|launch|start|send|reply|message|tell|search|find|create|add|schedule|show|read|do)\b/i.test(text)
            || /చెప్పు|పంపు|చూడు|వెతుకు|తెరువు|చేయి|చెయ్/i.test(text);
    }

    function openWhatsApp() {
        // Non-HTTP scheme is handled by the Android wrapper and cannot send a message.
        const whatsappUrl = "whatsapp://send";
        showMessage("EV", "Opening WhatsApp. No message was sent.", "ai");
        window.location.href = whatsappUrl;
    }
    function handleLocalCommand(text) {
        const command = normalizeCommand(text);
        if (/\b(open|launch|start)\s+(the\s+)?whatsapp\b/i.test(command)
            || /\bwhatsapp\s+(open|launch|start)\b/i.test(command)) {
            if (voiceConversationActive) stopVoiceConversation(true, "Voice chat stopped while opening WhatsApp.");
            openWhatsApp();
            return true;
        }
        return false;
    }

    function setDesktopAgentStatus(message, state = "") {
        if (!desktopAgentStatus) return;
        desktopAgentStatus.textContent = message;
        desktopAgentStatus.classList.toggle("is-saved", state === "connected");
        desktopAgentStatus.classList.toggle("is-error", state === "error");
    }

    function openVoiceSettingsPanel() {
        if (voiceSettings) voiceSettings.hidden = false;
        if (settingsToggle) settingsToggle.setAttribute("aria-expanded", "true");
        document.body.classList.add("menu-open");
    }

    async function pairDesktopAgent() {
        const code = desktopPairCodeInput?.value.trim() || "";
        if (code.length !== 8 || Array.from(code).some((character) => character < "0" || character > "9")) {
            setDesktopAgentStatus("Enter the 8-digit one-time code shown in the desktop agent terminal.", "error");
            desktopPairCodeInput?.focus();
            return;
        }
        if (!window.isSecureContext) {
            setDesktopAgentStatus("Open EV over HTTPS on the same computer as the agent.", "error");
            return;
        }
        setDesktopAgentStatus("Connecting to the local desktop agent…");
        try {
            const response = await fetch(`${DESKTOP_AGENT_URL}/v1/pair`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ code })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.ok || !data.token) throw new Error(data.message || "Pairing failed.");
            desktopSessionToken = data.token;
            if (desktopPairCodeInput) desktopPairCodeInput.value = "";
            setDesktopAgentStatus("Paired for this browser session. Each desktop action still needs approval.", "connected");
            refreshPendingDesktopApprovals(true);
        } catch (error) {
            const message = error?.message && error.message !== "Failed to fetch"
                ? error.message
                : "Could not reach the agent. Start it on this computer, allow local-network access, and try again.";
            setDesktopAgentStatus(message, "error");
        }
    }

    function refreshPendingDesktopApprovals(connected) {
        chatBox?.querySelectorAll('.desktop-action-card[data-desktop-state="pending"]').forEach((card) => {
            const approve = card.querySelector(".desktop-approve-button");
            const status = card.querySelector(".desktop-action-status");
            if (approve) approve.disabled = !connected;
            if (status) status.textContent = connected
                ? "Nothing happens until you approve."
                : "Pair the desktop in Settings before approving.";
        });
    }

    function detectDesktopAction(text) {
        const normalized = normalizeCommand(text).replace(/[.!?]+$/g, "").trim();
        const names = "calculator|calc|notes|notepad|text editor|browser|web browser";
        const forward = normalized.match(new RegExp(`^(?:please\\s+)?(?:open|launch|start)\\s+(?:the\\s+)?(${names})(?:\\s+please)?$`, "i"));
        const reverse = normalized.match(new RegExp(`^(${names})\\s+(?:open|launch|start)$`, "i"));
        const requested = (forward?.[1] || reverse?.[1] || "").toLowerCase();
        if (!requested) return null;
        if (requested === "calculator" || requested === "calc") return { id: "calculator", label: "Calculator" };
        if (requested === "notes" || requested === "notepad" || requested === "text editor") return { id: "notes", label: "the text editor" };
        return { id: "browser", label: "a blank tab in your default browser" };
    }

    async function executeDesktopAction(action) {
        if (!desktopSessionToken) throw new Error("Pair this desktop in Settings first.");
        const response = await fetch(`${DESKTOP_AGENT_URL}/v1/command`, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Authorization": `Bearer ${desktopSessionToken}`
            },
            body: JSON.stringify({ action })
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) {
            if (response.status === 401) {
                desktopSessionToken = null;
                setDesktopAgentStatus("This browser lost its pairing. Restart the agent to create a fresh code.", "error");
                refreshPendingDesktopApprovals(false);
            }
            throw new Error(data.message || "Desktop action was not completed.");
        }
        return data.message || "Desktop action completed.";
    }

    function showDesktopApprovalCard(action) {
        if (!chatBox) return;
        const card = document.createElement("div");
        card.className = "msg desktop-action-card";
        card.dataset.desktopState = "pending";
        const title = document.createElement("strong");
        title.textContent = "EV desktop action";
        const copy = document.createElement("p");
        copy.textContent = `Open ${action.label} on the paired computer?`;
        const status = document.createElement("p");
        status.className = "desktop-action-status";
        status.textContent = desktopSessionToken ? "Nothing happens until you approve." : "Pair the desktop in Settings before approving.";
        const actions = document.createElement("div");
        actions.className = "desktop-action-buttons";
        const approve = document.createElement("button");
        approve.type = "button";
        approve.className = "desktop-approve-button";
        approve.textContent = "Approve & open";
        approve.disabled = !desktopSessionToken;
        const cancel = document.createElement("button");
        cancel.type = "button";
        cancel.className = "desktop-cancel-button";
        cancel.textContent = "Cancel";
        actions.append(approve, cancel);
        card.append(title, copy, status, actions);
        if (!desktopSessionToken) {
            const settingsButton = document.createElement("button");
            settingsButton.type = "button";
            settingsButton.className = "desktop-settings-button";
            settingsButton.textContent = "Open Settings to pair";
            settingsButton.addEventListener("click", openVoiceSettingsPanel);
            card.appendChild(settingsButton);
        }
        cancel.addEventListener("click", () => { card.dataset.desktopState = "cancelled"; status.textContent = "Cancelled. Nothing was opened."; actions.remove(); });
        approve.addEventListener("click", async () => {
            approve.disabled = true;
            cancel.disabled = true;
            status.textContent = "Waiting for the local agent…";
            try {
                const result = await executeDesktopAction(action.id);
                card.dataset.desktopState = "completed";
                status.textContent = result;
            } catch (error) {
                status.textContent = error.message || "Desktop action failed. Nothing else was attempted.";
            }
        });
        chatBox.appendChild(card);
        document.body.classList.add("has-conversation");
        chatBox.scrollTop = chatBox.scrollHeight;
    }

    async function sendMessage() {
        if (!messageInput || !sendButton) return;

        const userText = messageInput.value.trim();
        if (!userText) return;
        if (voiceConversationActive) {
            voiceTurnPending = true;
            clearVoiceIdleTimer();
            if (isListening && recognition) {
                try { recognition.stop(); } catch (_) { /* Recognition may already have ended. */ }
            }
        }

        showMessage("YOU", userText, "user");
        messageInput.value = "";

        const commandText = normalizeCommand(userText);
        const spokenControl = normalizeVoiceStopPhrase(userText);
        if (voiceConversationActive && VOICE_STOP_PHRASES.has(spokenControl)) {
            stopVoiceConversation(true);
            showMessage("EV", "Voice conversation stopped.", "ai");
            if (!ttsAutoRead?.checked) speak("Voice conversation stopped.");
            return;
        }
        if (/\b(?:remember|save (?:this|that)|keep in mind)\b/i.test(commandText)) {
            if (!androidOwnerToken) {
                pendingNativeVoiceCommand = false;
                lastNativeVoiceAttribution = null;
                showMessage("EV", "Sign in with the EV owner passphrase in Settings before saving personal memory.", "ai");
                finishVoiceTurn();
                return;
            }
            try {
                await runMainAgentTask(userText);
            } finally {
                pendingNativeVoiceCommand = false;
                lastNativeVoiceAttribution = null;
            }
            finishVoiceTurn();
            return;
        }
        const isTeluguDeviceCommand = /(?:వెనక్కి|బ్యాక్|హోమ్|స్క్రీన్|వాల్యూమ్|ఓపెన్|తెరువు|వెతుకు|యూట్యూబ్|సెట్టింగ్స్)/.test(userText);
        if (androidOwnerToken && (
            pendingNativeVoiceCommand ||
            isTeluguDeviceCommand ||
            /\b(?:search (?:the )?web|web search|find current|open|launch|start|list|show|tap|click|long press|scroll|swipe|go back|go home|recents|notifications|quick settings|settings|volume|mute|unmute|play|pause|next track|previous track|capture screen|what(?:'s| is) on (?:my )?screen|read (?:my )?screen|youtube|weather|news|time|schedule|routine|again|a little more)\b/i.test(commandText)
        )) {
            try {
                await runMainAgentTask(userText);
            } finally {
                pendingNativeVoiceCommand = false;
                lastNativeVoiceAttribution = null;
            }
            finishVoiceTurn();
            return;
        }
        pendingNativeVoiceCommand = false;
        const desktopAction = detectDesktopAction(commandText);
        if (desktopAction) {
            showDesktopApprovalCard(desktopAction);
            if (voiceConversationActive) {
                showMessage("EV", "I paused voice listening. Please approve this desktop action on screen before it opens.", "ai");
                stopVoiceConversation(true, "Waiting for your on-screen approval.");
            }
            return;
        }
        const everydayTool = detectEverydayTool(commandText);
        const requestedSkill = detectSkill(commandText);
        if ((everydayTool || requestedSkill) && isExplicitAction(commandText)) {
            if (requestedSkill === "whatsapp" && handleLocalCommand(commandText)) return;
            try {
                const result = await sendBackendCommand(commandText);
                showMessage("EV", result.message || "Command received.", "ai");
                if (result.url && result.executed && (result.tool === "openYouTube" || result.tool === "openGoogle" || result.tool === "youtubeSearch" || result.tool === "wikipedia")) window.open(result.url, "_blank", "noopener");
                if (result.notify && result.seconds) {
                    window.setTimeout(() => { const text = "⏰ Timer complete!"; showMessage("EV", text, "ai"); if (!ttsAutoRead?.checked && !voiceConversationActive) speak(text); if (window.Notification && Notification.permission === "granted") new Notification("EV", { body: text }); }, result.seconds * 1000);
                    if (window.Notification && Notification.permission === "default") Notification.requestPermission().catch(() => {});
                } else if (result.speak && !ttsAutoRead?.checked && !voiceConversationActive) speak(result.message || "Done");
            } catch (error) {
                console.error("EV backend bridge error:", error);
                showMessage("SYSTEM", "Backend command bridge unavailable. Nothing was executed.", "ai");
                if (voiceConversationActive) stopVoiceConversation(true, "Voice chat paused because the backend failed. Tap the mic to retry.");
            } finally {
                finishVoiceTurn();
            }
            return;
        }

        if (handleLocalCommand(userText)) {
            finishVoiceTurn();
            return;
        }
        messageInput.disabled = true;
        sendButton.disabled = true;
        sendButton.textContent = "...";
        publishEVAssistantState("solving");

        try {
            const interaction = await analyzeInteraction(userText);
            if (interaction?.clarification?.question) { showMessage("EV", interaction.clarification.question, "ai"); return; }
            const reply = await askGemini(interaction);
            showMessage("EV", reply, "ai");
        } catch (error) {
            console.error("EV AI Error:", error);
            showMessage("SYSTEM", error.message, "ai");
            if (voiceConversationActive) stopVoiceConversation(true, "Voice chat paused because EV could not answer. Tap the mic to retry.");
        } finally {
            publishEVAssistantState("idle");
            messageInput.disabled = false;
            sendButton.disabled = false;
            sendButton.textContent = "SEND";
            finishVoiceTurn();
            if (!voiceConversationActive) messageInput.focus();
        }
    }

    async function clearChat() {
        if (!window.confirm("Delete the current conversation from this device and EV's saved conversation history? This does not delete personal memories.")) return;
        await deleteCurrentConversation({ deleteRemote: true });
    }

    async function deleteCurrentConversation({ deleteRemote = false } = {}) {
        stopSpeaking();
        if (deleteRemote && androidOwnerToken) {
            try {
                await androidAgentRequest(`/conversations/${encodeURIComponent(getCurrentConversationId())}`, {
                    method: "DELETE",
                    token: androidOwnerToken
                });
            } catch (error) {
                if (error.code !== "CONVERSATION_NOT_FOUND") {
                    showConversationPersistenceError(error);
                    return false;
                }
            }
        }
        try {
            conversationStorage.deleteCurrentConversation();
            localStorage.removeItem(CONVERSATION_ID_KEY);
            conversationStorageBlocked = false;
            currentConversationId = null;
            if (conversationStorageStatus) conversationStorageStatus.hidden = true;
        } catch (error) {
            console.error("Unable to delete saved EV conversation:", error);
            if (conversationStorageStatus) {
                conversationStorageStatus.textContent = "EV could not delete the saved conversation. Existing data was left untouched.";
                conversationStorageStatus.hidden = false;
            }
            return false;
        }
        if (chatBox) chatBox.replaceChildren();
        document.body.classList.remove("has-conversation");
        if (messageInput) messageInput.value = "";
        getCurrentConversationId();
        return true;
    }

async function startNewConversation() {
    const newChatButton = document.getElementById("new-chat-btn");
    const transcript = readMemory()
        .filter(item =>
            (item.type === "user" || item.type === "ai") &&
            String(item.text || "").trim()
        )
        .slice(-30);

    if (!transcript.length) {
        if (conversationStorageBlocked) {
            if (conversationStorageStatus) {
                conversationStorageStatus.textContent = "EV could not safely read the current conversation, so it was left untouched. Resolve the storage issue before starting a new conversation.";
                conversationStorageStatus.hidden = false;
            }
            return;
        }
        await deleteCurrentConversation();
        return;
    }

    if (newChatButton) newChatButton.disabled = true;

    if (voiceConversationActive) {
        stopVoiceConversation(false, "Saving the previous conversation...");
    } else {
        stopSpeaking(false);
    }

    showMessage("SYSTEM", "EV is summarizing this conversation before starting a new one...", "ai", false);

    try {
        const messages = transcript.map(item => ({
            role: item.type === "user" ? "user" : "model",
            text: String(item.text || "").trim()
        }));

        messages.push({
            role: "user",
            text: "Create a concise but useful memory summary of the conversation above. Preserve important facts, decisions, preferences, unfinished tasks, and next steps. Do not invent details. Return only the summary."
        });

        const response = await fetch(BACKEND_CHAT_URL, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(androidOwnerToken ? { Authorization: `Bearer ${androidOwnerToken}` } : {})
            },
            body: JSON.stringify({
                messages,
                profile: { name: "", language: "auto", style: "short" },
                context: {
                    task: "conversation_summary",
                    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone
                }
            }),
            signal: AbortSignal.timeout(40000)
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || typeof data.reply !== "string" || !data.reply.trim()) {
            throw new Error(data.message || "EV could not create the conversation summary.");
        }

        const archive = readConversationArchive();

        archive.push({
            id: crypto.randomUUID(),
            summary: data.reply.trim(),
            savedAt: new Date().toISOString(),
            messageCount: transcript.length,
            messages: transcript.map(({ id, createdAt, sender, text, type }) => ({ id, createdAt, sender, text, type }))
        });

        if (!saveConversationArchive(archive)) throw new Error("EV could not save the archive. Your current conversation was not cleared.");
        await archiveBackendConversation(getCurrentConversationId());

        if (!await deleteCurrentConversation()) throw new Error("The current conversation could not be safely cleared.");
        showMessage("SYSTEM", "Previous conversation summarized and saved. EV is ready for a fresh conversation.", "ai", false);

    } catch (error) {
        console.error("[EV conversation archive]", error);
        showMessage("SYSTEM", "I couldn't save the summary. Your previous conversation is still here. Please try again.", "ai", false);
    } finally {
        if (newChatButton) newChatButton.disabled = false;
    }
}
    
    function setVoiceModeStatus(message, active = voiceConversationActive, updateState = true) {
        if (updateState) {
            const voiceState = {
                active: Boolean(active),
                listening: Boolean(active && isListening && !voiceTurnPending),
                processing: Boolean(active && voiceTurnPending),
                status: String(message || "")
            };
            window.evVoiceState = voiceState;
            window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: voiceState }));
        }
        if (active) window.ensureEVEffects?.();
        if (voiceModeStatus) {
            voiceModeStatus.textContent = message;
            voiceModeStatus.classList.toggle("is-active", active);
        }
        if (micButton) {
            micButton.textContent = active ? "⏹" : "🎙";
            micButton.setAttribute("aria-label", active ? "Stop voice conversation" : "Start voice conversation");
            micButton.setAttribute("title", active ? "Stop voice conversation" : "Start voice conversation");
            micButton.setAttribute("aria-pressed", String(active));
            micButton.classList.toggle("is-voice-active", active);
        }
    }

    function scheduleVoiceListening(delay = 500) {
        window.clearTimeout(voiceRestartTimer);
        if (!voiceConversationActive || voiceTurnPending || document.hidden) return;
        voiceRestartTimer = window.setTimeout(beginVoiceListening, delay);
    }

    function beginVoiceListening() {
        if (!voiceConversationActive || !recognition || isListening || recognitionStarting || voiceTurnPending || document.hidden) return;
        if (window.speechSynthesis?.speaking || window.speechSynthesis?.pending) {
            scheduleVoiceListening(450);
            return;
        }
        if (voiceInputLanguage && recognition.lang !== voiceInputLanguage.value) recognition.lang = voiceInputLanguage.value;
        recognitionStarting = true;
        try {
            recognition.start();
        } catch (_) {
            recognitionStarting = false;
            stopVoiceConversation(false, "Could not start the microphone. Check permission, then tap the mic to retry.");
        }
    }

    function finishVoiceTurn() {
        voiceTurnPending = false;
        if (!voiceConversationActive) return;
        if (window.speechSynthesis?.speaking || window.speechSynthesis?.pending) return;
        scheduleVoiceListening(550);
    }

    function startVoiceConversation() {
        if (!recognition) {
            setVoiceModeStatus("Voice input is not supported in this browser. Try Chrome or Edge.", false);
            return;
        }
        if (voiceConversationActive) return;
        pauseWake();
        stopSpeaking(false);
        voiceErrorStreak = 0;
        voiceConversationActive = true;
        voiceTurnPending = false;
        if ("speechSynthesis" in window && "SpeechSynthesisUtterance" in window) {
            setVoiceModeStatus("Voice chat is on. Listening after the greeting…", true);
            speak(`EV online. I’m listening, ${addressName()}.`, null);
        } else {
            setVoiceModeStatus("Voice chat is on. Speak after the microphone starts.", true);
            beginVoiceListening();
        }
    }

    function stopVoiceConversation(keepSpeech = false, statusMessage = "Voice conversation stopped.") {
        const recognitionMayBeActive = isListening || recognitionStarting;
        voiceConversationActive = false;
        voiceTurnPending = false;
        recognitionStarting = false;
        window.clearTimeout(voiceRestartTimer);
        clearVoiceIdleTimer();
        if (recognition && recognitionMayBeActive) {
            try { recognition.stop(); } catch (_) { /* Already stopped by the browser. */ }
        }
        if (!keepSpeech) stopSpeaking(false);
        setVoiceModeStatus(statusMessage, false);
        if (wakeEnabled) scheduleWakeListening(900);
    }

    function toggleVoice() {
        if (voiceConversationActive) stopVoiceConversation();
        else startVoiceConversation();
    }

    function setupVoice() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            setVoiceModeStatus("Voice chat needs a browser with speech recognition, such as Chrome or Edge.", false);
            return;
        }

        recognition = new SpeechRecognition();
        recognition.lang = voiceInputLanguage?.value || "en-IN";
        recognition.continuous = false;
        recognition.interimResults = true; // interim results prove you are still talking, so the 8s timer never cuts a long sentence

        recognition.onstart = () => {
            recognitionStarting = false;
            isListening = true;
            if (!voiceConversationActive) {
                try { recognition.stop(); } catch (_) { /* Stop a late start after the user has exited voice mode. */ }
                return;
            }
            armVoiceIdleTimer();
            setVoiceModeStatus(`Listening… speak naturally. Stops after ${VOICE_IDLE_TIMEOUT_MS / 1000}s of silence.`, true);
        };

        recognition.onspeechstart = () => { clearVoiceIdleTimer(); };
  recognition.onspeechend = () => {
    if (!voiceTurnPending) armVoiceIdleTimer();
};
        recognition.onresult = (event) => {
            clearVoiceIdleTimer(); // any result (even interim) means speech is happening
            const text = Array.from(event.results || [])
                .filter((result) => result.isFinal)
                .map((result) => result[0]?.transcript || "")
                .join(" ").trim();
            if (!text || !messageInput || !voiceConversationActive) return;
            voiceErrorStreak = 0;
            messageInput.value = text;
            voiceTurnPending = true;
            setVoiceModeStatus("Heard you. EV is thinking…", true);
            sendMessage();
        };

        recognition.onerror = (event) => {
            recognitionStarting = false;
            isListening = false;
            const code = event?.error || "unknown";
            if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture") {
                stopVoiceConversation(false, "Microphone unavailable. Check the browser permission and tap the mic to retry.");
                return;
            }
            if (voiceConversationActive) {
                if (code !== "no-speech") voiceErrorStreak += 1;
                if (code === "network" || code === "language-not-supported") {
                    stopVoiceConversation(false, "This browser can't reach its speech service (Brave and some browsers block it). Use Chrome or Edge, then tap the mic.");
                    return;
                }
                if (voiceErrorStreak >= 3) {
                    stopVoiceConversation(false, code === "no-speech" ? "I didn’t hear anything, so I stopped listening. Tap the mic when you're ready." : "Voice input keeps failing, so I stopped. Tap the mic to retry.");
                    return;
                }
                setVoiceModeStatus(code === "no-speech" ? "I didn’t hear anything. Listening again…" : "Voice input paused briefly. Trying again…", true);
                scheduleVoiceListening(850);
            }
        };

        recognition.onend = () => {
            recognitionStarting = false;
            isListening = false;
            if (!voiceConversationActive || voiceTurnPending || window.speechSynthesis?.speaking) return;
            setVoiceModeStatus("Listening again…", true);
            scheduleVoiceListening(500);
        };

        document.addEventListener("visibilitychange", () => {
            if (document.hidden && voiceConversationActive) {
                stopVoiceConversation(false, "Voice chat stopped because EV is in the background.");
            }
        });
        window.addEventListener("pagehide", () => {
            if (voiceConversationActive) stopVoiceConversation(false, "Voice chat stopped.");
        });
    }

    function updateWakeButton() {
        const button = document.getElementById("wake-btn");
        if (!button) return;
        button.textContent = wakeEnabled ? "👂 “Hey EV” is on" : "👂 Turn on “Hey EV”";
        button.setAttribute("aria-pressed", String(wakeEnabled));
    }

    function scheduleWakeListening(delay = 500) {
        window.clearTimeout(wakeRestartTimer);
        if (!wakeEnabled) return;
        wakeRestartTimer = window.setTimeout(beginWakeListening, delay);
    }

    function beginWakeListening() {
        if (!wakeEnabled || !wakeRecognition || wakeRunning || voiceConversationActive || document.hidden) return;
        if (window.speechSynthesis?.speaking || window.speechSynthesis?.pending) {
            scheduleWakeListening(600); // don't listen while EV is talking, so it can't wake itself
            return;
        }
        try {
            wakeRecognition.start();
        } catch (_) { /* already started */ }
    }

    function pauseWake() {
        window.clearTimeout(wakeRestartTimer);
        window.clearTimeout(wakeFireTimer);
        wakeFireTimer = null;
        wakePendingCommand = "";
        if (wakeRecognition && wakeRunning) {
            try { wakeRecognition.abort(); } catch (_) { /* already stopped */ }
        }
        wakeRunning = false;
    }

    function setWakeEnabled(on, message = "") {
        wakeEnabled = Boolean(on);
        try { localStorage.setItem(WAKE_KEY, String(wakeEnabled)); } catch (_) { /* storage blocked */ }
        updateWakeButton();
        if (window.EVNative?.enableWakeWord && window.EVNative?.disableWakeWord) {
            try {
                if (wakeEnabled) window.EVNative.enableWakeWord();
                else window.EVNative.disableWakeWord();
            } catch (_) { /* ignore */ }
        }
        if (wakeEnabled) {
            if (!wakeRecognition) {
                if (!window.EVNative?.enableWakeWord) {
                    wakeEnabled = false;
                    updateWakeButton();
                    setVoiceModeStatus("Wake word needs Chrome, Edge, or the EV Android app.", false);
                    return;
                }
                setVoiceModeStatus("Native “Hey EV” listener active.", false);
                return;
            }
            if (!voiceConversationActive) beginWakeListening(); // called from a tap so the mic permission prompt can show
        } else {
            pauseWake();
            if (!voiceConversationActive) setVoiceModeStatus(message || "“Hey EV” is off. Tap 🎙 to talk.", false);
        }
    }

    function startVoiceFromWake(command) {
        if (!recognition || voiceConversationActive) return;
        stopSpeaking(false);
        voiceErrorStreak = 0;
        voiceConversationActive = true;
        voiceTurnPending = false;
        if (command) {
            // "Hey EV what's the time": the command was said in the same breath
            setVoiceModeStatus("Heard “Hey EV”. Working on it…", true);
            messageInput.value = command;
            voiceTurnPending = true;
            sendMessage();
            return;
        }
        setVoiceModeStatus("Yes? I'm listening…", true);
        if ("speechSynthesis" in window && "SpeechSynthesisUtterance" in window) speak(`Yes, ${addressName()}?`, null);
        else beginVoiceListening();
    }

    function fireWake() {
        window.clearTimeout(wakeFireTimer);
        wakeFireTimer = null;
        if (!wakeEnabled || voiceConversationActive) return;
        const command = wakePendingCommand.trim();
        pauseWake();
        startVoiceFromWake(command.length >= 2 ? command : "");
    }

    function setupWake() {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        const button = document.getElementById("wake-btn");
        if (button) button.addEventListener("click", () => setWakeEnabled(!wakeEnabled));
        if (!SpeechRecognition) {
            if (button) { button.disabled = true; button.textContent = "👂 “Hey EV” needs Chrome or Edge"; }
            return;
        }

        wakeRecognition = new SpeechRecognition();
        wakeRecognition.lang = "en-IN";
        wakeRecognition.continuous = true;
        wakeRecognition.interimResults = true;

        wakeRecognition.onstart = () => {
            wakeRunning = true;
            if (!wakeEnabled || voiceConversationActive) { try { wakeRecognition.abort(); } catch (_) { /* late start */ } return; }
            setVoiceModeStatus("Say “Hey EV” any time. Keep this tab open and on screen.", false);
        };

        wakeRecognition.onresult = (event) => {
            if (!wakeEnabled || voiceConversationActive || !event.results?.length) return;
            const latest = event.results[event.results.length - 1];
            const transcript = String(latest?.[0]?.transcript || "");
            const match = WAKE_PHRASE.exec(transcript);
            if (!match) {
                if (latest.isFinal && WAKE_NEAR_MISS.test(transcript)) {
                    setVoiceModeStatus("Heard “" + transcript.trim().slice(0, 40) + "”. Say it as two letters: “Hey E V”.", false);
                }
                return;
            }
            wakePendingCommand = String(match[1] || "");
            window.clearTimeout(wakeFireTimer);
            // Wait a moment for the rest of the sentence, unless the recogniser already finished it.
            if (latest.isFinal) fireWake();
            else wakeFireTimer = window.setTimeout(fireWake, 1100);
        };

        wakeRecognition.onerror = (event) => {
            wakeRunning = false;
            const code = event?.error || "unknown";
            if (code === "not-allowed" || code === "service-not-allowed" || code === "audio-capture") {
                setWakeEnabled(false, "Microphone blocked, so “Hey EV” is off. Allow the mic for this site, then tap 👂.");
            } else if (code === "network" || code === "language-not-supported") {
                setWakeEnabled(false, "This browser can't reach its speech service (Brave and some browsers block it). Use Chrome or Edge.");
            }
            // no-speech / aborted are normal; onend restarts the listener
        };

        wakeRecognition.onend = () => {
            wakeRunning = false;
            if (wakeEnabled && !voiceConversationActive && !wakeFireTimer) scheduleWakeListening(400);
        };

        document.addEventListener("visibilitychange", () => {
            if (document.hidden) pauseWake();
            else if (wakeEnabled && !voiceConversationActive) scheduleWakeListening(500);
        });
        window.addEventListener("pagehide", pauseWake);

        let saved = false;
        try { saved = localStorage.getItem(WAKE_KEY) === "true"; } catch (_) { /* storage blocked */ }
        wakeEnabled = saved;
        updateWakeButton();
        if (wakeEnabled) scheduleWakeListening(800); // if the browser needs a tap first, onerror turns it off cleanly
    }

    function installAndroidSharePreview() {
        const preview = document.getElementById("ev-share-preview");
        const summary = document.getElementById("share-summary");
        const files = document.getElementById("share-files");
        const dismiss = document.getElementById("share-dismiss");
        if (!preview) return;
        let shared = null;
        function clearPreview() { shared = null; preview.hidden = true; if (files) files.replaceChildren(); }
        dismiss?.addEventListener("click", clearPreview);
        document.querySelectorAll("[data-share-action]").forEach((button) => button.addEventListener("click", () => {
            if (!shared) return;
            const action = button.dataset.shareAction;
            const subject = shared.title ? `\nTitle: ${shared.title}` : "";
            const body = shared.text ? `\nContent: ${shared.text}` : "\nContent: Shared file content is available for review in the originating app.";
            if (messageInput) { messageInput.value = `${action} this shared content.${subject}${body}\n\n[Draft — review and press Send to approve]`; messageInput.focus(); }
            showMessage("EV", `${action} draft prepared. Review it in the composer; no action was sent or executed.`, "ai");
        }));
        window.addEventListener("ev-share", (event) => {
            shared = event.detail || {};
            const type = shared.mimeType || "shared content";
            const text = shared.text ? shared.text : `Received ${type}`;
            if (summary) summary.textContent = text;
            if (files) {
                files.replaceChildren(...(Array.isArray(shared.files) ? shared.files.map((file) => {
                    const row = document.createElement("div");
                    row.textContent = `📎 ${file.name || "Shared item"} · ${file.mimeType || type}`;
                    return row;
                }) : []));
            }
            preview.hidden = false;
            preview.scrollIntoView({ behavior: "smooth", block: "nearest" });
        });
    }

    function voiceOptionValue(voice) {
        return voice.voiceURI || `${voice.name}::${voice.lang}`;
    }

    function getSelectedTtsVoice(voices) {
        const selected = ttsVoiceSelect?.value || "auto";
        if (selected === "auto") return null;
        return voices.find((voice) => voiceOptionValue(voice) === selected) || null;
    }

    function populateTtsVoiceOptions() {
        if (!ttsVoiceSelect) return;
        if (!("speechSynthesis" in window)) {
            const option = document.createElement("option");
            option.value = "auto";
            option.textContent = "Browser default voice";
            ttsVoiceSelect.replaceChildren(option);
            ttsVoiceSelect.value = "auto";
            return;
        }

        const voices = window.speechSynthesis.getVoices();
        let saved = "";
        try { saved = localStorage.getItem(TTS_VOICE_KEY) || ""; } catch (_) { /* Use a session-only choice. */ }
        const previous = ttsVoiceSelect.value;
        const autoOption = document.createElement("option");
        autoOption.value = "auto";
        autoOption.textContent = "Automatic by reply language";
        const options = [autoOption, ...voices.map((voice) => {
            const option = document.createElement("option");
            option.value = voiceOptionValue(voice);
            option.textContent = `${voice.name} · ${voice.lang || "device voice"}`;
            return option;
        })];
        ttsVoiceSelect.replaceChildren(...options);
        if (saved === "auto") {
            ttsVoiceSelect.value = "auto";
            if (ttsVoiceHelp) ttsVoiceHelp.textContent = "EV will follow the browser’s language-based voice choice.";
            return;
        }

        const chosen = voices.find((voice) => voiceOptionValue(voice) === saved)
            || voices.find((voice) => voiceOptionValue(voice) === previous)
            || voices.find((voice) => voice.lang?.toLowerCase() === (voiceInputLanguage?.value || "en-IN").toLowerCase())
            || voices.find((voice) => voice.lang?.toLowerCase().startsWith("en-in"))
            || voices.find((voice) => voice.lang?.toLowerCase().startsWith("en-"))
            || voices.find((voice) => voice.default)
            || voices[0];
        if (chosen) {
            ttsVoiceSelect.value = voiceOptionValue(chosen);
            try { localStorage.setItem(TTS_VOICE_KEY, ttsVoiceSelect.value); } catch (_) { /* Keep this choice for this page only. */ }
            if (ttsVoiceHelp) ttsVoiceHelp.textContent = `EV will keep using ${chosen.name} (${chosen.lang}) on this device. Choose a Telugu voice if available for Telugu pronunciation.`;
        } else {
            ttsVoiceSelect.value = "auto";
            if (ttsVoiceHelp) ttsVoiceHelp.textContent = "No device voice list is available yet; EV will use your browser’s default voice.";
        }
    }

    const ttsRateSlider = document.getElementById("tts-rate-slider");
    const ttsRateValue = document.getElementById("tts-rate-value");
    const ttsPitchSlider = document.getElementById("tts-pitch-slider");
    const ttsPitchValue = document.getElementById("tts-pitch-value");
    const ttsTestButton = document.getElementById("tts-test-button");
    const TTS_RATE_KEY = "ev.ttsRate";
    const TTS_PITCH_KEY = "ev.ttsPitch";
    let preferredTtsRate = 0.95;
    let preferredTtsPitch = 1.0;

    function getNativeVoices() {
        try {
            if (!window.EVNative?.getAvailableVoices) return [];
            const parsed = JSON.parse(window.EVNative.getAvailableVoices() || "[]");
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    function initializeVoiceControls() {
        try {
            const savedRate = Number(localStorage.getItem(TTS_RATE_KEY));
            if (Number.isFinite(savedRate) && savedRate >= 0.75 && savedRate <= 1.35) preferredTtsRate = savedRate;
            const savedPitch = Number(localStorage.getItem(TTS_PITCH_KEY));
            if (Number.isFinite(savedPitch) && savedPitch >= 0.8 && savedPitch <= 1.2) preferredTtsPitch = savedPitch;
        } catch (_) { /* Keep defaults. */ }

        if (ttsRateSlider) {
            ttsRateSlider.value = preferredTtsRate.toFixed(2);
            if (ttsRateValue) ttsRateValue.textContent = `${preferredTtsRate.toFixed(2)}x`;
            try { window.EVNative?.setTtsRate?.(preferredTtsRate); } catch (_) { }
            ttsRateSlider.addEventListener("input", () => {
                const v = Math.min(1.35, Math.max(0.75, Number(ttsRateSlider.value) || 0.95));
                preferredTtsRate = v;
                if (ttsRateValue) ttsRateValue.textContent = `${v.toFixed(2)}x`;
                try { localStorage.setItem(TTS_RATE_KEY, String(v)); } catch (_) { }
                try { window.EVNative?.setTtsRate?.(v); } catch (_) { }
            });
        }
        if (ttsPitchSlider) {
            ttsPitchSlider.value = preferredTtsPitch.toFixed(2);
            if (ttsPitchValue) ttsPitchValue.textContent = preferredTtsPitch.toFixed(2);
            try { window.EVNative?.setTtsPitch?.(preferredTtsPitch); } catch (_) { }
            ttsPitchSlider.addEventListener("input", () => {
                const v = Math.min(1.2, Math.max(0.8, Number(ttsPitchSlider.value) || 1.0));
                preferredTtsPitch = v;
                if (ttsPitchValue) ttsPitchValue.textContent = v.toFixed(2);
                try { localStorage.setItem(TTS_PITCH_KEY, String(v)); } catch (_) { }
                try { window.EVNative?.setTtsPitch?.(v); } catch (_) { }
            });
        }
        ttsTestButton?.addEventListener("click", () => {
            const lang = voiceInputLanguage?.value || "en-IN";
            const sample = lang === "te-IN"
                ? "నమస్కారం Boss, నేను E V. నా వాయిస్ ఇప్పుడు స్పష్టంగా వినిపిస్తోంది."
                : lang === "hi-IN"
                    ? "नमस्ते Boss, मैं E V हूँ। मेरी आवाज़ अब साफ़ और तैयार है।"
                    : "Hello Boss, I am EV. My voice is tuned and ready to talk clearly.";
            speak(sample);
            if (ttsStatus) ttsStatus.textContent = `Testing voice (${lang}, ${preferredTtsRate.toFixed(2)}x)…`;
        });
        if (voiceInputLanguage) {
            const allowedLangs = ["en-IN", "te-IN", "hi-IN", "en-US"];
            let savedLanguage = "en-IN";
            try { savedLanguage = localStorage.getItem(VOICE_INPUT_LANGUAGE_KEY) || savedLanguage; } catch (_) { /* Keep default. */ }
            if (!allowedLangs.includes(savedLanguage)) savedLanguage = "en-IN";
            voiceInputLanguage.value = savedLanguage;
            try { window.EVNative?.setVoiceLanguage?.(savedLanguage); } catch (_) { /* Optional native bridge. */ }
            voiceInputLanguage.addEventListener("change", () => {
                const language = allowedLangs.includes(voiceInputLanguage.value) ? voiceInputLanguage.value : "en-IN";
                try { localStorage.setItem(VOICE_INPUT_LANGUAGE_KEY, language); } catch (_) { /* Session-only preference. */ }
                if (recognition) recognition.lang = language;
                try { window.EVNative?.setVoiceLanguage?.(language); } catch (_) { /* Optional native bridge. */ }
                if (voiceConversationActive) {
                    if (isListening && recognition) recognition.stop();
                    else scheduleVoiceListening(150);
                }
            });
        }
        ttsVoiceSelect?.addEventListener("change", () => {
            try { localStorage.setItem(TTS_VOICE_KEY, ttsVoiceSelect.value); } catch (_) { /* Use this page's selection only. */ }
            const voice = getSelectedTtsVoice(window.speechSynthesis?.getVoices?.() || []);
            const chosenName = voice?.name || ttsVoiceSelect.value || "auto";
            try { window.EVNative?.setTtsVoice?.(chosenName); } catch (_) { /* Optional native bridge. */ }
            if (ttsVoiceHelp) ttsVoiceHelp.textContent = voice
                ? `EV will keep using ${voice.name} (${voice.lang}) on this device.`
                : (chosenName !== "auto" ? `EV will use native voice ${chosenName}.` : "EV will follow the device’s cleanest language-based voice.");
        });
        const nativeVoices = getNativeVoices();
        const preferNativeVoices = nativeVoices.length > 0 && (!("speechSynthesis" in window) || /Android/i.test(navigator.userAgent || ""));
        if (preferNativeVoices && ttsVoiceSelect) {
            let savedNative = "auto";
            try { savedNative = localStorage.getItem(TTS_VOICE_KEY) || "auto"; } catch (_) { /* Keep default. */ }
            const autoOpt = document.createElement("option");
            autoOpt.value = "auto";
            autoOpt.textContent = "Automatic cleanest voice";
            ttsVoiceSelect.replaceChildren(autoOpt, ...nativeVoices.map((nv) => {
                const opt = document.createElement("option");
                opt.value = nv.name;
                opt.textContent = `${nv.name} · ${nv.locale}`;
                return opt;
            }));
            const hasSaved = savedNative === "auto" || nativeVoices.some((nv) => nv.name === savedNative);
            ttsVoiceSelect.value = hasSaved ? savedNative : "auto";
            try { window.EVNative?.setTtsVoice?.(ttsVoiceSelect.value); } catch (_) { /* Optional native bridge. */ }
            if (ttsVoiceHelp) {
                ttsVoiceHelp.textContent = ttsVoiceSelect.value === "auto"
                    ? "EV automatically picks the cleanest on-device Android voice for each language."
                    : `EV will keep using native voice ${ttsVoiceSelect.value} on this phone.`;
            }
        } else if ("speechSynthesis" in window) {
            populateTtsVoiceOptions();
            window.speechSynthesis.onvoiceschanged = populateTtsVoiceOptions;
        } else {
            populateTtsVoiceOptions();
        }
    }

    if (ttsAutoRead) {
        try {
            const savedAutoRead = localStorage.getItem(TTS_AUTO_READ_KEY);
            ttsAutoRead.checked = savedAutoRead === null
                ? Boolean(window.EVNative?.speakText)
                : savedAutoRead === "true";
        } catch (_) {
            ttsAutoRead.checked = Boolean(window.EVNative?.speakText);
        }
        if (ttsStatus) ttsStatus.textContent = ttsAutoRead.checked
            ? "Text replies will be read aloud automatically. Voice chat always speaks while active."
            : "Text chat stays quiet unless you tap Read aloud. Voice chat speaks while active.";
        ttsAutoRead.addEventListener("change", () => {
            try { localStorage.setItem(TTS_AUTO_READ_KEY, String(ttsAutoRead.checked)); }
            catch (_) { /* The per-message speaker remains available if storage is disabled. */ }
            if (ttsStatus) ttsStatus.textContent = ttsAutoRead.checked
                ? "Text replies will be read aloud automatically. Voice chat always speaks while active."
                : "Text chat stays quiet unless you tap Read aloud. Voice chat speaks while active.";
        });
    }
    ttsStopButton?.addEventListener("click", () => {
        stopSpeaking();
        if (ttsStatus) ttsStatus.textContent = "Speech stopped.";
    });
    if (!("speechSynthesis" in window) && ttsStatus) {
        ttsStatus.textContent = "This browser does not provide text-to-speech.";
    }
    desktopPairButton?.addEventListener("click", pairDesktopAgent);
    desktopPairCodeInput?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); pairDesktopAgent(); }
    });
    androidOwnerSignInButton?.addEventListener("click", signInAndroidOwner);
    androidCreatePairingButton?.addEventListener("click", createAndroidPairingCode);
    androidPairDeviceButton?.addEventListener("click", pairAndroidCompanion);
    androidDisconnectButton?.addEventListener("click", disconnectAndroidCompanion);
    androidRefreshDevicesButton?.addEventListener("click", async () => {
        refreshAndroidCompanion();
        try {
            await loadAndroidDevices();
        } catch (error) {
            setAndroidDeviceStatus(error.message, "error");
        }
    });
    androidAccessibilitySettingsButton?.addEventListener("click", () => {
        if (window.EVNative?.openAccessibilitySettings) window.EVNative.openAccessibilitySettings();
        else setAndroidAccessibilityStatus(null);
    });
    androidAgentRunButton?.addEventListener("click", runAndroidAgentTask);
    androidAgentCommand?.addEventListener("keydown", (event) => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); runAndroidAgentTask(); }
    });
    androidPairingCode?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") { event.preventDefault(); pairAndroidCompanion(); }
    });
    window.addEventListener("ev-android-pairing", (event) => {
        let result;
        try { result = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail; }
        catch (_) { result = { ok: false, message: "The Android companion returned an invalid pairing result." }; }
        if (result?.ok) {
            if (androidPairingCode) androidPairingCode.value = "";
            setAndroidDeviceStatus(`Paired ${result.device?.name || "Android device"} securely.`, "connected");
            loadAndroidDevices().catch((error) => setAndroidDeviceStatus(error.message, "error"));
        } else {
            setAndroidDeviceStatus(result?.message || "Android pairing failed.", "error");
        }
    });
    window.addEventListener("ev-android-device-status", (event) => {
        let result;
        try { result = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail; }
        catch (_) { result = { ok: false, message: "The Android companion returned an invalid status." }; }
        if (result?.paired === false) {
            setAndroidDeviceStatus(result.message || "No Android device is paired.");
        } else if (result?.disconnected) {
            setAndroidDeviceStatus("Android device disconnected and its credential was revoked.");
        } else if (result?.ok && result.device) {
            const state = result.device.connected ? "connected" : "";
            setAndroidDeviceStatus(`${result.device.name || "Android device"} is ${result.device.connected ? "connected" : "paired but offline"}.`, state);
            setAndroidAccessibilityStatus(result.device);
        } else {
            setAndroidDeviceStatus(result?.message || "Android device status is unavailable.", result?.error ? "error" : "");
        }
    });
    desktopUnpairButton?.addEventListener("click", async () => {
        if (!desktopSessionToken) {
            setDesktopAgentStatus("No active pairing in this page. Restart the agent if it is still paired elsewhere.");
            return;
        }
        try {
            const response = await fetch(`${DESKTOP_AGENT_URL}/v1/disconnect`, {
                method: "POST",
                headers: { "Content-Type": "application/json", "Authorization": `Bearer ${desktopSessionToken}` },
                body: JSON.stringify({})
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.ok) throw new Error(data.message || "Could not disconnect.");
            desktopSessionToken = null;
            setDesktopAgentStatus(data.message || "Disconnected. The agent created a new one-time code.");
            refreshPendingDesktopApprovals(false);
        } catch (_) {
            desktopSessionToken = null;
            setDesktopAgentStatus("Could not reach the agent. This page cleared its token; restart the agent to reset pairing.", "error");
            refreshPendingDesktopApprovals(false);
        }
    });

    settingsToggle?.addEventListener("click", () => {
        const open = voiceSettings?.hasAttribute("hidden");
        if (voiceSettings) voiceSettings.hidden = !open;
        settingsToggle.setAttribute("aria-expanded", String(open));
    });

    
    async function loadOwnerAutomationControls() {
        if (!androidOwnerToken) return;
        try {
            const [notesRes, schedRes, notifRes, histRes, routineRes] = await Promise.all([
                androidAgentRequest("/app-notes", { token: androidOwnerToken }),
                androidAgentRequest("/schedules", { token: androidOwnerToken }),
                androidAgentRequest("/notifications", { token: androidOwnerToken }),
                androidAgentRequest("/commands/history", { token: androidOwnerToken }),
                androidAgentRequest("/routines", { token: androidOwnerToken }),
            ]);
            if (appNoteList) {
                appNoteList.replaceChildren();
                const items = notesRes.appNotes || [];
                if (!items.length) appNoteList.textContent = "No per-app notes saved yet.";
                for (const item of items) {
                    const row = document.createElement("div");
                    row.className = "android-device-row";
                    const span = document.createElement("span");
                    span.textContent = `${item.app}: ${(item.notes || []).join(" · ")}`;
                    const del = document.createElement("button");
                    del.type = "button";
                    del.className = "api-key-clear";
                    del.textContent = "Remove";
                    del.addEventListener("click", async () => {
                        await androidAgentRequest("/app-notes", { method: "DELETE", token: androidOwnerToken, body: { app: item.app } });
                        await loadOwnerAutomationControls();
                    });
                    row.append(span, del);
                    appNoteList.appendChild(row);
                }
            }
            if (scheduleList) {
                scheduleList.replaceChildren();
                const items = schedRes.schedules || [];
                if (!items.length) scheduleList.textContent = "No scheduled tasks yet.";
                for (const s of items) {
                    const row = document.createElement("div");
                    row.className = "android-device-row";
                    const span = document.createElement("span");
                    span.textContent = `${s.title} (${s.kind} · ${s.status}) · next ${s.nextRunAt ? new Date(s.nextRunAt).toLocaleString() : "none"}`;
                    const toggle = document.createElement("button");
                    toggle.type = "button";
                    toggle.className = "api-key-clear";
                    toggle.textContent = s.status === "paused" ? "Resume" : "Pause";
                    toggle.addEventListener("click", async () => {
                        const op = s.status === "paused" ? "resume" : "pause";
                        await androidAgentRequest(`/schedules/${encodeURIComponent(s.id)}/${op}`, { method: "POST", token: androidOwnerToken, body: {} });
                        await loadOwnerAutomationControls();
                    });
                    row.append(span, toggle);
                    scheduleList.appendChild(row);
                }
            }
            if (routineList) {
                routineList.replaceChildren();
                const items = routineRes.routines || [];
                if (!items.length) routineList.textContent = "No saved routines yet.";
                for (const r of items) {
                    const row = document.createElement("div");
                    row.className = "android-device-row";
                    const span = document.createElement("span");
                    span.textContent = `${r.title} · ${r.steps.length} step${r.steps.length === 1 ? "" : "s"}`;
                    const run = document.createElement("button");
                    run.type = "button";
                    run.className = "api-key-save";
                    run.textContent = "Run";
                    run.addEventListener("click", async () => {
                        run.disabled = true;
                        try {
                            await androidAgentRequest(`/routines/${encodeURIComponent(r.id)}/run`, { method: "POST", token: androidOwnerToken, body: {} });
                            span.textContent = `${r.title} · started`;
                        } catch (error) {
                            span.textContent = error.message;
                        } finally {
                            run.disabled = false;
                        }
                    });
                    const del = document.createElement("button");
                    del.type = "button";
                    del.className = "api-key-clear";
                    del.textContent = "Delete";
                    del.addEventListener("click", async () => {
                        del.disabled = true;
                        try {
                            await androidAgentRequest(`/routines/${encodeURIComponent(r.id)}`, { method: "DELETE", token: androidOwnerToken });
                            await loadOwnerAutomationControls();
                        } catch (error) {
                            span.textContent = error.message;
                            del.disabled = false;
                        }
                    });
                    row.append(span, run, del);
                    routineList.appendChild(row);
                }
            }
            if (notifOptInToggle) notifOptInToggle.checked = Boolean(notifRes.settings?.enabled && notifRes.settings?.allowContextRead);
            if (notifList) {
                const items = notifRes.notifications || [];
                notifList.textContent = notifRes.settings?.enabled
                    ? (items.length ? items.slice(0, 5).map((n) => `[${n.app}] ${n.title}: ${n.body}`).join(" | ") : "Opt-in enabled; no redacted notifications yet.")
                    : "Notifications disabled.";
            }
            if (commandHistoryList) {
                const items = histRes.history || [];
                commandHistoryList.replaceChildren();
                if (!items.length) commandHistoryList.textContent = "No recent commands yet.";
                for (const h of items.slice(0, 8)) {
                    const p = document.createElement("p");
                    p.textContent = `${h.text} → ${h.canonicalStatus}${h.fastRoute ? ` [${h.fastRoute}]` : ""}`;
                    commandHistoryList.appendChild(p);
                }
            }
            await loadOwnerProviders();
        } catch (_) { /* ignore when signed out or partial */ }
    }

    async function loadOwnerProviders() {
        if (!providerList) return;
        if (!androidOwnerToken) {
            if (providerStatus) providerStatus.textContent = "Sign in to check configured AI providers.";
            providerList.replaceChildren();
            return;
        }
        try {
            if (providerStatus) providerStatus.textContent = "Checking server-side AI providers…";
            const data = await androidAgentRequest("/models", { token: androidOwnerToken });
            const items = Array.isArray(data.providers) ? data.providers : [];
            providerList.replaceChildren();
            if (!items.length) {
                if (providerStatus) providerStatus.textContent = "No providers reported by the backend.";
                return;
            }
            const configuredCount = items.filter((p) => p.configured).length;
            if (providerStatus) {
                providerStatus.textContent = `${configuredCount} of ${items.length} provider${items.length === 1 ? "" : "s"} configured · default model: ${data.defaultModel || "gemini-3.8-flash"}.`;
            }
            for (const p of items) {
                const row = document.createElement("div");
                row.className = "android-device-row";
                const info = document.createElement("span");
                const caps = [p.vision ? "vision" : "", p.tools ? "tools" : ""].filter(Boolean).join(", ");
                info.textContent = `${p.id} · ${p.configured ? "configured" : "not configured"} · ${p.model || "default"}${caps ? ` (${caps})` : ""}`;
                const testBtn = document.createElement("button");
                testBtn.type = "button";
                testBtn.className = "api-key-clear";
                testBtn.textContent = "Test";
                testBtn.disabled = !p.configured;
                testBtn.addEventListener("click", async () => {
                    testBtn.disabled = true;
                    if (providerStatus) providerStatus.textContent = `Testing ${p.id} connection…`;
                    try {
                        const result = await androidAgentRequest("/providers/test", {
                            method: "POST",
                            token: androidOwnerToken,
                            body: { provider: p.id },
                            timeoutMs: 20000,
                        });
                        const ms = result?.test?.elapsedMs;
                        if (providerStatus) providerStatus.textContent = `${p.id} connection verified${typeof ms === "number" ? ` in ${ms} ms` : ""}.`;
                    } catch (error) {
                        if (providerStatus) providerStatus.textContent = `${p.id} test failed: ${error.message}`;
                    } finally {
                        testBtn.disabled = !p.configured;
                    }
                });
                row.append(info, testBtn);
                providerList.appendChild(row);
            }
        } catch (error) {
            if (providerStatus) providerStatus.textContent = error.message || "Could not load AI provider status.";
        }
    }

    providerRefreshButton?.addEventListener("click", () => {
        loadOwnerProviders();
    });

    contactCallButton?.addEventListener("click", () => {
        if (window.EVNative?.chooseContactToCall) {
            try {
                window.EVNative.chooseContactToCall();
                if (contactCallStatus) contactCallStatus.textContent = "Opening Android system contact picker…";
            } catch (_) {
                if (contactCallStatus) contactCallStatus.textContent = "Could not open the Android contact picker.";
            }
        } else if (contactCallStatus) {
            contactCallStatus.textContent = "Private contact picking requires the EV Android app on your phone.";
        }
    });

    window.addEventListener("ev-contact-call-status", (event) => {
        if (!contactCallStatus) return;
        const detail = typeof event.detail === "string" ? event.detail : (event.detail?.message || "");
        if (detail) contactCallStatus.textContent = detail;
    });

    visionAnalyzeButton?.addEventListener("click", async () => {
        if (!androidOwnerToken) {
            if (visionStatus) visionStatus.textContent = "Sign in with the owner passphrase before analyzing an image.";
            return;
        }
        const file = visionFileInput?.files?.[0] || null;
        const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
        if (!file) {
            if (visionStatus) visionStatus.textContent = "Choose a JPEG, PNG, or WebP image first.";
            return;
        }
        if (!allowedTypes.includes(file.type)) {
            if (visionStatus) visionStatus.textContent = "Only JPEG, PNG, and WebP images are supported.";
            return;
        }
        if (file.size > 1_000_000) {
            if (visionStatus) visionStatus.textContent = "Images are limited to 1 MB.";
            return;
        }
        const prompt = (visionPromptInput?.value || "").trim() || "Describe what is shown in this image clearly.";
        if (prompt.length < 3 || prompt.length > 1000) {
            if (visionStatus) visionStatus.textContent = "Enter a question between 3 and 1000 characters.";
            return;
        }
        visionAnalyzeButton.disabled = true;
        if (visionStatus) visionStatus.textContent = "Analyzing image securely (image is not saved)…";
        if (visionResult) visionResult.textContent = "";
        try {
            const dataUrl = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ""));
                reader.onerror = () => reject(new Error("Could not read the selected image."));
                reader.readAsDataURL(file);
            });
            const commaIdx = dataUrl.indexOf(",");
            const imageData = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : "";
            if (!imageData) throw new Error("Selected image could not be encoded.");
            const data = await androidAgentRequest("/vision", {
                method: "POST",
                token: androidOwnerToken,
                body: { prompt, mimeType: file.type, imageData },
                timeoutMs: 30000,
            });
            const analysis = data.analysis || {};
            if (visionResult) visionResult.textContent = analysis.text || "No analysis text returned.";
            if (visionStatus) {
                visionStatus.textContent = `Analyzed via ${analysis.provider || "provider"}${analysis.model ? ` (${analysis.model})` : ""}. Image was not stored.`;
            }
        } catch (error) {
            if (visionStatus) visionStatus.textContent = error.message || "Image analysis failed.";
        } finally {
            visionAnalyzeButton.disabled = false;
        }
    });

    const ONBOARDING_KEY = "ev.onboardingDone";
    const onbMicStatus = document.getElementById("ev-onb-mic-status");
    const onbSpeechStatus = document.getElementById("ev-onb-speech-status");
    const onbA11yStatus = document.getElementById("ev-onb-a11y-status");
    const onbNotifStatus = document.getElementById("ev-onb-notif-status");
    const onbSummary = document.getElementById("ev-onb-summary");
    const onbMicBtn = document.getElementById("ev-onb-mic-btn");
    const onbA11yBtn = document.getElementById("ev-onb-a11y-btn");
    const onbNotifBtn = document.getElementById("ev-onb-notif-btn");
    const onbRefreshBtn = document.getElementById("ev-onb-refresh-btn");
    const openOnboardingButton = document.getElementById("ev-open-onboarding");
    let lastKnownMicGranted = null;

    function dismissOnboarding(openSettings = false) {
        if (onboardingPanel) onboardingPanel.hidden = true;
        try { localStorage.setItem(ONBOARDING_KEY, "1"); } catch (_) { /* ignore */ }
        if (openSettings) {
            if (voiceSettings) voiceSettings.hidden = false;
            settingsToggle?.setAttribute("aria-expanded", "true");
            document.body.classList.add("menu-open");
        }
    }
    try {
        if (onboardingPanel && localStorage.getItem(ONBOARDING_KEY) !== "1") onboardingPanel.hidden = false;
    } catch (_) { /* ignore */ }
    onboardingDismiss?.addEventListener("click", () => dismissOnboarding(false));
    onboardingDone?.addEventListener("click", () => dismissOnboarding(false));
    onboardingSettings?.addEventListener("click", () => dismissOnboarding(true));
    openOnboardingButton?.addEventListener("click", () => {
        if (onboardingPanel) {
            onboardingPanel.hidden = false;
            document.body.classList.remove("menu-open");
            refreshNativePermissions();
            onboardingPanel.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    });
    onbMicBtn?.addEventListener("click", () => {
        if (window.EVNative?.requestMicrophonePermission) window.EVNative.requestMicrophonePermission();
        else if (window.EVNative?.enableWakeWord) window.EVNative.enableWakeWord();
        else if (onbSummary) onbSummary.textContent = "Microphone permission prompts run inside the EV Android app.";
    });
    onbA11yBtn?.addEventListener("click", () => {
        if (window.EVNative?.openAccessibilitySettings) window.EVNative.openAccessibilitySettings();
        else if (onbSummary) onbSummary.textContent = "Open Accessibility Settings inside the EV Android app.";
    });
    onbNotifBtn?.addEventListener("click", () => {
        if (window.EVNative?.openNotificationSettings) window.EVNative.openNotificationSettings();
        else if (onbSummary) onbSummary.textContent = "Open Notification Settings inside the EV Android app.";
    });
    onbRefreshBtn?.addEventListener("click", () => refreshNativePermissions());

    floatingTaskReview?.addEventListener("click", () => {
        if (activeFloatingTaskCard) activeFloatingTaskCard.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    floatingTaskCancel?.addEventListener("click", async () => {
        if (!activeFloatingTaskId || !androidOwnerToken) return;
        floatingTaskCancel.disabled = true;
        try {
            await androidAgentRequest(`/tasks/${encodeURIComponent(activeFloatingTaskId)}/cancel`, {
                method: "POST",
                token: androidOwnerToken,
            });
            if (floatingTaskStatus) floatingTaskStatus.textContent = "cancelled";
            if (floatingTaskProgress) floatingTaskProgress.textContent = "Cancellation requested.";
        } catch (error) {
            if (floatingTaskProgress) floatingTaskProgress.textContent = error.message;
            floatingTaskCancel.disabled = false;
        }
    });

    function renderOwnerVoiceStatus(raw) {
        if (!ownerVoiceStatusText) return;
        let info = null;
        try { info = typeof raw === "string" ? JSON.parse(raw || "{}") : raw; } catch (_) { info = null; }
        if (!info || typeof info !== "object") {
            ownerVoiceStatusText.textContent = "Owner voice status unavailable.";
            return;
        }
        if (ownerVoiceSensitivity && ["low", "balanced", "high"].includes(info.sensitivity)) {
            ownerVoiceSensitivity.value = info.sensitivity;
        }
        ownerVoiceStatusText.textContent = info.enrolled
            ? `Owner voice enrolled (${info.samples || 0} samples · sensitivity: ${info.sensitivity || "balanced"}).`
            : `Not enrolled yet · sensitivity: ${info.sensitivity || "balanced"}.`;
    }

    function applyPermissionObject(p) {
        if (!p || typeof p !== "object") return;
        const label = (v) => (v ? "ON" : "OFF");
        const grantedText = (v) => (v ? "GRANTED" : "NOT GRANTED");
        if (overlayToggle && typeof p.overlayVisible === "boolean") overlayToggle.checked = p.overlayVisible;
        if (permStatusText) {
            const speechLabel = typeof p.speechRecognition === "boolean" ? ` · Speech: ${p.speechRecognition ? "READY" : "UNAVAILABLE"}` : "";
            permStatusText.textContent = `Mic: ${label(p.microphone)} · Notifications: ${label(p.notifications)} · Accessibility: ${label(p.accessibility)}${speechLabel} · Screen capture: ${label(p.screenCapture)} · Emblem: ${label(p.overlayVisible)}`;
        }
        if (onbMicStatus) onbMicStatus.textContent = grantedText(p.microphone);
        if (onbMicBtn) {
            onbMicBtn.hidden = Boolean(p.microphone);
            onbMicBtn.disabled = Boolean(p.microphone);
        }
        if (onbSpeechStatus) {
            onbSpeechStatus.textContent = typeof p.speechRecognition === "boolean"
                ? (p.speechRecognition ? "AVAILABLE" : "UNAVAILABLE (install/enable Google speech services)")
                : "CHECK ON ANDROID";
        }
        if (onbA11yStatus) onbA11yStatus.textContent = p.accessibility ? "ON (phone control & floating emblem ready)" : "OFF";
        if (onbA11yBtn) onbA11yBtn.hidden = Boolean(p.accessibility);
        if (onbNotifStatus) onbNotifStatus.textContent = p.notifications ? "ON" : "OFF (optional — can skip)";
        if (onbNotifBtn) onbNotifBtn.hidden = Boolean(p.notifications);
        if (onbSummary) {
            if (lastKnownMicGranted === true && p.microphone === false) {
                onbSummary.textContent = "Microphone permission was revoked. Re-enable it to resume voice commands.";
            } else if (p.microphone && p.accessibility) {
                onbSummary.textContent = "Essential permissions are enabled. You can continue to EV or adjust optional settings anytime.";
            } else {
                const missing = [];
                if (!p.microphone) missing.push("Microphone");
                if (!p.accessibility) missing.push("Accessibility");
                onbSummary.textContent = `Still off: ${missing.join(" and ")}. You can enable them now or continue and manage them later in Settings.`;
            }
        }
        lastKnownMicGranted = Boolean(p.microphone);
    }

    function refreshNativePermissions() {
        if (!window.EVNative?.permissionStatus) {
            if (onbMicStatus) onbMicStatus.textContent = "Open in Android app";
            if (onbSpeechStatus) onbSpeechStatus.textContent = ("SpeechRecognition" in window || "webkitSpeechRecognition" in window) ? "Browser speech available" : "Unavailable in this browser";
            if (onbA11yStatus) onbA11yStatus.textContent = "Android app only";
            if (onbNotifStatus) onbNotifStatus.textContent = "Optional (Android app)";
            return;
        }
        try {
            const p = JSON.parse(window.EVNative.permissionStatus() || "{}");
            applyPermissionObject(p);
            if (window.EVNative.ownerVoiceStatus) renderOwnerVoiceStatus(window.EVNative.ownerVoiceStatus());
        } catch (_) {
            if (permStatusText) permStatusText.textContent = "Could not read Android permission status.";
        }
    }

    window.addEventListener("ev-native-permissions-updated", (event) => {
        try {
            const p = typeof event.detail === "string" ? JSON.parse(event.detail || "{}") : event.detail;
            applyPermissionObject(p);
        } catch (_) { /* ignore malformed payload */ }
    });
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden && window.EVNative?.permissionStatus) refreshNativePermissions();
    });
    window.addEventListener("focus", () => {
        if (window.EVNative?.permissionStatus) refreshNativePermissions();
    });

    overlayToggle?.addEventListener("change", () => {
        if (!window.EVNative?.setOverlayEnabled) {
            if (permStatusText) permStatusText.textContent = "Floating EV emblem toggle requires the EV Android app.";
            return;
        }
        try {
            window.EVNative.setOverlayEnabled(Boolean(overlayToggle.checked));
            refreshNativePermissions();
        } catch (_) { /* ignore */ }
    });
    permRefreshButton?.addEventListener("click", () => {
        if (!window.EVNative?.permissionStatus) {
            if (permStatusText) permStatusText.textContent = "Open inside the EV Android app to inspect live device permissions.";
            return;
        }
        refreshNativePermissions();
    });
    openNotifSettingsButton?.addEventListener("click", () => { try { window.EVNative?.openNotificationSettings?.(); } catch (_) { } });
    openBatterySettingsButton?.addEventListener("click", () => { try { window.EVNative?.openBatterySettings?.(); } catch (_) { } });
    openAppSettingsButton?.addEventListener("click", () => { try { window.EVNative?.openAppSettings?.(); } catch (_) { } });
    ownerVoiceEnrollButton?.addEventListener("click", () => {
        if (!window.EVNative?.enrollOwnerVoice) {
            if (ownerVoiceStatusText) ownerVoiceStatusText.textContent = "Owner voice enrollment requires the EV Android app.";
            return;
        }
        try { window.EVNative.enrollOwnerVoice(); } catch (_) { }
    });
    ownerVoiceClearButton?.addEventListener("click", () => {
        if (!window.EVNative?.clearOwnerVoiceProfile) return;
        try { window.EVNative.clearOwnerVoiceProfile(); } catch (_) { }
    });
    ownerVoiceSensitivity?.addEventListener("change", () => {
        if (!window.EVNative?.setVoiceSensitivity) return;
        try { window.EVNative.setVoiceSensitivity(ownerVoiceSensitivity.value); } catch (_) { }
    });
    window.addEventListener("ev-native-owner-voice", (event) => renderOwnerVoiceStatus(event.detail));
    refreshNativePermissions();

    appNoteSaveButton?.addEventListener("click", async () => {
        if (!androidOwnerToken) return;
        const app = appNotePackage?.value.trim() || "";
        const note = appNoteText?.value.trim() || "";
        if (!app || !note) return;
        appNoteSaveButton.disabled = true;
        try {
            await androidAgentRequest("/app-notes", { method: "POST", token: androidOwnerToken, body: { app, note } });
            if (appNoteText) appNoteText.value = "";
            await loadOwnerAutomationControls();
        } catch (error) {
            if (appNoteList) appNoteList.textContent = error.message;
        } finally {
            appNoteSaveButton.disabled = false;
        }
    });

    scheduleCreateButton?.addEventListener("click", async () => {
        if (!androidOwnerToken) return;
        const title = scheduleTitleInput?.value.trim() || "";
        const prompt = schedulePromptInput?.value.trim() || "";
        if (!title || !prompt) return;
        scheduleCreateButton.disabled = true;
        try {
            await androidAgentRequest("/schedules", {
                method: "POST",
                token: androidOwnerToken,
                body: { title, prompt, kind: "daily", timeOfDay: "09:00", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" },
            });
            if (scheduleTitleInput) scheduleTitleInput.value = "";
            if (schedulePromptInput) schedulePromptInput.value = "";
            await loadOwnerAutomationControls();
        } catch (error) {
            if (scheduleList) scheduleList.textContent = error.message;
        } finally {
            scheduleCreateButton.disabled = false;
        }
    });

    routineSaveButton?.addEventListener("click", async () => {
        if (!androidOwnerToken) return;
        const title = routineTitleInput?.value.trim() || "";
        const steps = (routineStepsInput?.value || "").split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 10);
        if (!title || !steps.length) return;
        routineSaveButton.disabled = true;
        try {
            await androidAgentRequest("/routines", {
                method: "POST",
                token: androidOwnerToken,
                body: { title, steps, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" },
            });
            if (routineTitleInput) routineTitleInput.value = "";
            if (routineStepsInput) routineStepsInput.value = "";
            await loadOwnerAutomationControls();
        } catch (error) {
            if (routineList) routineList.textContent = error.message;
        } finally {
            routineSaveButton.disabled = false;
        }
    });

    scheduleTickButton?.addEventListener("click", async () => {
        if (!androidOwnerToken) return;
        scheduleTickButton.disabled = true;
        try {
            await androidAgentRequest("/schedules/tick", { method: "POST", token: androidOwnerToken, body: {} });
            await loadOwnerAutomationControls();
        } finally {
            scheduleTickButton.disabled = false;
        }
    });

    notifOptInToggle?.addEventListener("change", async () => {
        if (!androidOwnerToken) return;
        const enabled = Boolean(notifOptInToggle.checked);
        await androidAgentRequest("/notifications/settings", {
            method: "POST",
            token: androidOwnerToken,
            body: { enabled, allowContextRead: enabled },
        });
        await loadOwnerAutomationControls();
    });

    window.addEventListener("ev-native-permission-denied", () => {
        setWakeEnabled(false, "Microphone or notification permission was denied.");
    });

    window.addEventListener("ev-native-file-selected", (event) => {
        let info;
        try { info = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail; } catch (_) { return; }
        if (!info || info.error) return;
        const previewText = info.preview ? `\n\n${info.preview}` : "";
        if (messageInput) {
            messageInput.value = `Review selected file "${info.name}" (${info.mimeType}):${previewText}`.slice(0, 3500);
            messageInput.focus();
        }
    });

    window.addEventListener("ev-native-voice-state", (event) => {
        let stateObj;
        try { stateObj = typeof event.detail === "string" ? JSON.parse(event.detail) : event.detail; } catch (_) { return; }
        if (!stateObj) return;
        const isAppTts = stateObj.source === "app_tts";
        const prev = window.evVoiceState || {};
        if (isAppTts) {
            const nextVoiceState = {
                ...prev,
                speaking: Boolean(stateObj.speaking),
                status: stateObj.state || ""
            };
            window.evVoiceState = nextVoiceState;
            window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: nextVoiceState }));
        } else {
            const nativeActive = stateObj.state !== "stopped" && stateObj.state !== "permission_revoked" && stateObj.state !== "recognizer_unavailable";
            const nativeVoiceState = {
                active: nativeActive,
                listening: Boolean(stateObj.listening),
                processing: stateObj.state === "command_captured",
                speaking: Boolean(stateObj.speaking),
                rmsDb: typeof stateObj.rmsDb === "number" ? stateObj.rmsDb : -60,
                status: stateObj.state || ""
            };
            window.evVoiceState = nativeVoiceState;
            window.dispatchEvent(new CustomEvent("ev:voice-state", { detail: nativeVoiceState }));
        }
        if (!voiceModeStatus) return;
        if (stateObj.state === "permission_revoked") {
            setVoiceModeStatus("Microphone permission was revoked. Grant microphone access in Android Settings to use voice.", false, false);
        } else if (stateObj.state === "recognizer_unavailable") {
            setVoiceModeStatus("Speech recognition is unavailable on this device. Install or enable Google speech services, or type your command.", false, false);
        } else if (stateObj.state === "wake_error") {
            setVoiceModeStatus("Wake-word listening hit a temporary error; retrying automatically. Tap the mic to speak directly.", false, false);
        } else if (stateObj.state === "tts_muted") {
            const muteMsg = stateObj.detail || "Media volume is 0 — turn up your phone volume to hear EV.";
            setVoiceModeStatus(muteMsg, false, false);
            if (ttsStatus) ttsStatus.textContent = muteMsg;
        } else if (stateObj.state === "tts_error") {
            setVoiceModeStatus(stateObj.detail || "Speech output failed. Check your Android Text-to-Speech engine in Settings.", false, false);
            if (ttsStatus) ttsStatus.textContent = stateObj.detail || "Speech output failed.";
        } else if (stateObj.state === "tts_fallback") {
            const note = stateObj.detail ? `${stateObj.detail} Using Android voice fallback.` : "ElevenLabs unavailable; using Android voice fallback.";
            setVoiceModeStatus(note, false, false);
            if (ttsStatus) ttsStatus.textContent = note;
        } else if (stateObj.state === "tts_lang_missing") {
            const missing = stateObj.detail || stateObj.language || "requested language";
            setVoiceModeStatus(`Voice pack for ${missing} is not installed on this phone; EV fell back to available English voice.`, false, false);
        } else if (stateObj.state === "listening_command") {
            setVoiceModeStatus(`Listening for command (${stateObj.language || "en-IN"})…`, true, false);
        } else if (stateObj.state === "speaking") {
            const providerLabel = stateObj.ttsProvider === "elevenlabs" ? "EV speaking (ElevenLabs)" : "EV speaking";
            setVoiceModeStatus(`${providerLabel}… speak or tap Stop to interrupt.`, true, false);
            if (ttsStatus && stateObj.ttsProvider === "elevenlabs") ttsStatus.textContent = "Speaking with ElevenLabs voice.";
        }
    });
    if (clearButton) clearButton.addEventListener("click", clearChat);
    document.getElementById("new-chat-btn")?.addEventListener("click", startNewConversation);
    if (micButton) micButton.addEventListener("click", toggleVoice);

    if (messageInput) {
        messageInput.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                sendMessage();
            }
        });
    }

    installAndroidSharePreview();
    refreshAndroidCompanion();
    initializeVoiceControls();
    setupVoice();
    setupWake();
    loadSavedChat();
    checkBackendStatus();
    console.log("EV AI fallback system loaded successfully.");
});
