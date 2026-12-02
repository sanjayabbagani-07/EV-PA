(function attach(root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) module.exports = api;
    if (root) root.EVConversationStorage = api;
})(typeof window === "undefined" ? null : window, () => {
    const MESSAGE_KEY = "ev_pa_chat_memory";
    const LEGACY_MESSAGE_KEY = "jarvis_chat_memory";
    const ARCHIVE_KEY = "ev_conversation_archive_v1";

    function createStorage(storage, { randomUUID = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
        if (!storage) throw new TypeError("Conversation storage is required.");

        function normalizeMessages(messages) {
            if (!Array.isArray(messages) || messages.some((item) => !item || typeof item !== "object" || typeof item.text !== "string")) {
                throw new Error("Saved conversation data has an unexpected format.");
            }
            return messages.map((item) => ({
                ...item,
                id: typeof item.id === "string" && item.id ? item.id : randomUUID(),
                createdAt: typeof item.createdAt === "string" && Number.isFinite(Date.parse(item.createdAt))
                    ? item.createdAt
                    : now()
            }));
        }

        function saveMessages(messages) {
            const normalized = normalizeMessages(messages);
            storage.setItem(MESSAGE_KEY, JSON.stringify({ version: 1, messages: normalized }));
            return normalized;
        }

        function readMessages() {
            const current = storage.getItem(MESSAGE_KEY);
            if (current !== null) {
                const saved = JSON.parse(current);
                const messages = Array.isArray(saved)
                    ? saved
                    : saved?.version === 1 && Array.isArray(saved.messages)
                        ? saved.messages
                        : null;
                if (!messages) throw new Error("Saved conversation data has an unsupported version or format.");
                const normalized = normalizeMessages(messages);
                const migrated = Array.isArray(saved) || normalized.some((item, index) =>
                    item.id !== messages[index].id || item.createdAt !== messages[index].createdAt
                );
                if (migrated) saveMessages(normalized);
                return normalized;
            }

            const legacy = storage.getItem(LEGACY_MESSAGE_KEY);
            if (legacy === null) return [];
            const normalized = normalizeMessages(JSON.parse(legacy));
            saveMessages(normalized);
            return normalized;
        }

        function readArchive() {
            const raw = storage.getItem(ARCHIVE_KEY);
            if (raw === null) return [];
            const saved = JSON.parse(raw);
            const conversations = Array.isArray(saved)
                ? saved
                : saved?.version === 1 && Array.isArray(saved.conversations)
                    ? saved.conversations
                    : null;
            if (!conversations || conversations.some((item) =>
                !item || typeof item !== "object" || typeof item.summary !== "string" || !Array.isArray(item.messages)
            )) {
                throw new Error("Saved conversation archive has an unexpected format.");
            }
            if (Array.isArray(saved)) {
                storage.setItem(ARCHIVE_KEY, JSON.stringify({ version: 1, conversations }));
            }
            return conversations;
        }

        function saveArchive(conversations) {
            if (!Array.isArray(conversations)) throw new TypeError("Conversation archive must be a list.");
            storage.setItem(ARCHIVE_KEY, JSON.stringify({ version: 1, conversations }));
        }

        function deleteCurrentConversation() {
            storage.removeItem(MESSAGE_KEY);
            storage.removeItem(LEGACY_MESSAGE_KEY);
        }

        return { readMessages, saveMessages, readArchive, saveArchive, deleteCurrentConversation };
    }

    return { createStorage };
});
