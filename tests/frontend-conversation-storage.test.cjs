const test = require('node:test');
const assert = require('node:assert/strict');
const { createStorage } = require('../frontend/conversation-storage.js');

function memoryStorage(initial = {}) {
    const values = new Map(Object.entries(initial));
    return {
        getItem(key) { return values.has(key) ? values.get(key) : null; },
        setItem(key, value) { values.set(key, String(value)); },
        removeItem(key) { values.delete(key); },
        values
    };
}

test('first launch starts empty without writing or deleting saved data', () => {
    const storage = memoryStorage();
    const conversations = createStorage(storage);

    assert.deepEqual(conversations.readMessages(), []);
    assert.equal(storage.values.size, 0);
    assert.equal(conversations.readArchive().length, 0);
    assert.equal(storage.values.size, 0);
});

test('returning-user startup restores versioned conversation messages without duplicates', () => {
    const storage = memoryStorage();
    const firstLaunch = createStorage(storage);
    const messages = [
        { id: 'm1', createdAt: '2025-01-01T00:00:00.000Z', sender: 'YOU', type: 'user', text: 'Hello' },
        { id: 'm2', createdAt: '2025-01-01T00:00:01.000Z', sender: 'EV', type: 'ai', text: 'Hi' }
    ];
    firstLaunch.saveMessages(messages);

    const returningUser = createStorage(storage);
    assert.deepEqual(returningUser.readMessages(), messages);
    assert.deepEqual(returningUser.readMessages(), messages);
    assert.equal(JSON.parse(storage.getItem('ev_pa_chat_memory')).version, 1);
});

test('legacy history migrates without removing its recoverable source', () => {
    const original = JSON.stringify([{ sender: 'YOU', type: 'user', text: 'Old message' }]);
    const storage = memoryStorage({ jarvis_chat_memory: original });
    const conversations = createStorage(storage, {
        randomUUID: () => 'stable-message-id',
        now: () => '2025-01-01T00:00:00.000Z'
    });

    assert.deepEqual(conversations.readMessages(), [{
        sender: 'YOU', type: 'user', text: 'Old message',
        id: 'stable-message-id', createdAt: '2025-01-01T00:00:00.000Z'
    }]);
    assert.equal(storage.getItem('jarvis_chat_memory'), original);
    assert.equal(JSON.parse(storage.getItem('ev_pa_chat_memory')).version, 1);
});

test('corrupt or unavailable storage reports failure and preserves original bytes', () => {
    const corrupt = '{not-json';
    const storage = memoryStorage({ ev_pa_chat_memory: corrupt });
    const conversations = createStorage(storage);
    assert.throws(() => conversations.readMessages());
    assert.equal(storage.getItem('ev_pa_chat_memory'), corrupt);

    const legacy = JSON.stringify([{ sender: 'YOU', type: 'user', text: 'Recover me' }]);
    const unavailable = memoryStorage({ ev_pa_chat_memory: legacy });
    unavailable.setItem = () => { throw new Error('quota exceeded'); };
    assert.throws(() => createStorage(unavailable).readMessages(), /quota exceeded/);
    assert.equal(unavailable.getItem('ev_pa_chat_memory'), legacy);
});

test('explicit conversation deletion leaves archived conversations untouched', () => {
    const storage = memoryStorage({
        ev_pa_chat_memory: JSON.stringify({ version: 1, messages: [{ id: 'm1', text: 'Current' }] }),
        jarvis_chat_memory: JSON.stringify([{ text: 'Migrated legacy copy' }]),
        ev_conversation_archive_v1: JSON.stringify({
            version: 1,
            conversations: [{ id: 'a1', summary: 'Archived', messages: [] }]
        })
    });
    const conversations = createStorage(storage);

    conversations.deleteCurrentConversation();
    assert.equal(storage.getItem('ev_pa_chat_memory'), null);
    assert.equal(storage.getItem('jarvis_chat_memory'), null);
    assert.equal(conversations.readArchive()[0].summary, 'Archived');
});
