const sessions = new Map();

/**
 * Initializes a new session or retrieves an existing one
 * @param {string} userId - The user's WhatsApp ID
 * @returns {Object} session object
 */
function getSession(userId) {
    if (!sessions.has(userId)) {
        sessions.set(userId, {
            history: [],
            state: "CHATTING", // CHATTING, WAITING_FOR_PRICE, WAITING_FOR_PAYMENT, WAITING_FOR_APPROVAL, COMPLETED
            orderDetails: {
                platform: null,
                service: null,
                quantity: null
            },
            price: null,
            txid: null
        });
    }
    return sessions.get(userId);
}

function updateSession(userId, updates) {
    const session = getSession(userId);
    sessions.set(userId, { ...session, ...updates });
}

function clearSession(userId) {
    sessions.delete(userId);
}

function getActiveUsers() {
    let list = [];
    for (let [userId, data] of sessions.entries()) {
        if (data.state !== 'CHATTING' && data.state !== 'COMPLETED') {
            list.push({ userId, data });
        }
    }
    return list;
}

module.exports = {
    getSession,
    updateSession,
    clearSession,
    getActiveUsers,
    sessions
};
