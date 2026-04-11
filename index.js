const { Client, LocalAuth } = require('whatsapp-web.js');
const { getSession, updateSession, clearSession, getActiveUsers } = require('./sessions');
const { processUserMessage } = require('./ai');
require('dotenv').config();

// Simple Express server for Free Hosting (Render)
const express = require('express');
const qrcodeWeb = require('qrcode');
const app = express();
let latestQR = null;

app.get('/', (req, res) => {
    if (latestQR) {
        res.send(`<div style="text-align:center; margin-top:50px;">
                    <h1>Scan this to link your Bot!</h1>
                    <img src="${latestQR}" style="width:300px; height:300px;" />
                  </div>`);
    } else {
        res.send('<h1>Bot is running! (No QR code pending)</h1>');
    }
});

const PORT = Math.abs(process.env.PORT || 3000);
app.listen(PORT, () => {
    console.log(`Web server listening on port ${PORT}`);
    
    // ANTI-SLEEP PINGER FOR RENDER FREE TIER
    // Pings its own public URL every 10 minutes to prevent the SIGTERM shutdown timeout
    setInterval(() => {
        const url = 'https://whatsapp-bot-2-xpmc.onrender.com/';
        const fetch = require('node-fetch') || global.fetch;
        if (fetch) {
            fetch(url).then(res => console.log(`[Keep-Alive] Pinged successfully: ${res.status}`)).catch(err => console.log(`[Keep-Alive] Ping failed: ${err}`));
        }
    }, 10 * 60 * 1000);
});

const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
        executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/chromium-browser',
        args: [
             '--no-sandbox', 
             '--disable-setuid-sandbox', 
             '--disable-dev-shm-usage', 
             '--disable-accelerated-2d-canvas', 
             '--no-first-run', 
             '--no-zygote', 
             '--single-process', 
             '--disable-gpu'
        ]
    }
});

client.on('qr', async (qr) => {
    console.log('QR Code generated! Go to your Web URL to scan it.');
    latestQR = await qrcodeWeb.toDataURL(qr);
});

client.on('ready', () => {
    console.log('Client is ready!');
});

function extractUserId(text) {
    const match = text.match(/User:\s*([0-9]+)/);
    return match ? `${match[1]}@c.us` : null;
}

client.on('message_create', async (message) => {
    try {
        if (message.isGroupMsg) return;

        const fromMe = message.fromMe;
        const text = message.body.trim();
        const senderId = fromMe ? message.to : message.from;

        const isAdmin = fromMe || message.from.includes('3205719979');
        const adminDest = client.info.wid._serialized;

        // === ADMIN LOGIC & SLASH COMMANDS ===
        if (isAdmin) {
            
            // 1. SLASH COMMANDS
            if (text.startsWith('/')) {
                const parts = text.split(' ');
                const cmd = parts[0].toLowerCase();

                if (cmd === '/help') {
                    const helpText = `*Admin Commands:*
/userslist : See all users waiting for action
/price <number> <amount> : Send bill
/paymentapproved <number> : Approve payment
/cancel <number> : Cancel a user's order

*Example:* /price 92312345678 1500`;
                    await client.sendMessage(adminDest, helpText);
                    return;
                }

                if (cmd === '/userslist') {
                    const active = getActiveUsers();
                    if (active.length === 0) {
                        await client.sendMessage(adminDest, "No active orders waiting right now.");
                        return;
                    }
                    let msg = `*Active Users Waiting:*\n\n`;
                    active.forEach(({userId, data}) => {
                        const rawNum = userId.split('@')[0];
                        msg += `👤 *${rawNum}*\nStatus: ${data.state}\nPlatform: ${data.orderDetails?.platform || 'N/A'} | Service: ${data.orderDetails?.service || 'N/A'}\n💬 Direct Msg: wa.me/${rawNum}\n\n`;
                    });
                    await client.sendMessage(adminDest, msg);
                    return;
                }

                if (cmd === '/price') {
                    const targetRaw = parts[1];
                    const priceAmount = parts.slice(2).join(' ');
                    if (!targetRaw || !priceAmount) {
                         await client.sendMessage(adminDest, "Format error. Use: /price <number> <amount>");
                         return;
                    }
                    const targetUserId = `${targetRaw}@c.us`;
                    const session = getSession(targetUserId);

                    updateSession(targetUserId, { state: 'WAITING_FOR_PAYMENT', price: priceAmount });
                    const platform = session.orderDetails?.platform || 'Unknown';
                    const service = session.orderDetails?.service || 'Unknown';
                    const qty = session.orderDetails?.quantity || 'Unknown';

                    const billMessage = `Here is your order summary 🧾\n\nPlatform: ${platform}\nService: ${service}\nQuantity: ${qty}\n\nTotal Amount: Rs ${priceAmount}\n\nPayment Details:\nEasypaisa Account: 03185614193\nName: Muhammad Aamir\n\nPlease send your payment screenshot or write down your Transaction ID (TXID) below after payment ✅`;

                    await client.sendMessage(targetUserId, billMessage);
                    await client.sendMessage(adminDest, `✅ Price of ${priceAmount} sent to ${targetRaw}`);
                    return;
                }

                if (cmd === '/paymentapproved') {
                    const targetRaw = parts[1];
                    if (!targetRaw) return;
                    const targetUserId = `${targetRaw}@c.us`;
                    
                    updateSession(targetUserId, { state: 'COMPLETED' });
                    await client.sendMessage(targetUserId, 'Thank you! Your payment is approved ✅\nYour requested service will be completed within the next 24 hours ⏳');
                    await client.sendMessage(adminDest, `✅ Payment approved for ${targetRaw}`);
                    return;
                }

                if (cmd === '/cancel') {
                    const targetRaw = parts[1];
                    if (!targetRaw) return;
                    const targetUserId = `${targetRaw}@c.us`;
                    clearSession(targetUserId);
                    await client.sendMessage(targetUserId, 'Your order has been cancelled by our team. If you wish to start over, simply send "Hi"!');
                    await client.sendMessage(adminDest, `🚫 Order for ${targetRaw} cancelled.`);
                    return;
                }
            }

            // 2. OLD SWIPE-TO-REPLY SUPPORT (Kept for convenience)
            if (message.hasQuotedMsg) {
                const quotedMsg = await message.getQuotedMessage();
                const targetUserId = extractUserId(quotedMsg.body);

                if (targetUserId) {
                    const session = getSession(targetUserId);

                    if (session.state === 'WAITING_FOR_PRICE') {
                        const price = text;
                        updateSession(targetUserId, { state: 'WAITING_FOR_PAYMENT', price });

                        const platform = session.orderDetails?.platform || 'Unknown';
                        const service = session.orderDetails?.service || 'Unknown';
                        const qty = session.orderDetails?.quantity || 'Unknown';

                        const billMessage = `Here is your order summary 🧾\n\nPlatform: ${platform}\nService: ${service}\nQuantity: ${qty}\n\nTotal Amount: Rs ${price}\n\nPayment Details:\nEasypaisa Account: 03185614193\nName: Muhammad Aamir\n\nPlease send your payment screenshot or write down your Transaction ID (TXID) below after payment ✅`;

                        await client.sendMessage(targetUserId, billMessage);
                        if (!fromMe) await message.reply('Price routed to customer.');
                        return; 

                    } else if (session.state === 'WAITING_FOR_APPROVAL') {
                        if (text.toLowerCase().includes('approve')) {
                            updateSession(targetUserId, { state: 'COMPLETED' });
                            await client.sendMessage(targetUserId, 'Thank you! Your payment is approved ✅\nYour requested service will be completed within the next 24 hours ⏳');
                            if (!fromMe) await message.reply('Approval routed to customer.');
                        } else {
                            await client.sendMessage(targetUserId, `Admin message regarding your payment: ${text}`);
                        }
                        return; 
                    }
                }
            }
            
            if (fromMe) return; 
        }

        // === REGULAR USER LOGIC ===
        if (fromMe) return;

        const session = getSession(senderId);

        if (session.state === 'CHATTING') {
            const response = await processUserMessage(session, text);

            if (response.type === 'TEXT_RESPONSE') {
                await client.sendMessage(senderId, response.text);
            } else if (response.type === 'ORDER_COLLECTED') {
                updateSession(senderId, {
                    state: 'WAITING_FOR_PRICE',
                    orderDetails: {
                        platform: response.platform,
                        service: response.service,
                        quantity: response.quantity
                    }
                });

                await client.sendMessage(senderId, 'Thank you! 😊\n\nWe are preparing your pricing.\nPlease wait a minute ⏳');

                const rawNumber = senderId.split('@')[0];
                const adminMsg = `*New Order Request:*\n\nPlatform: ${response.platform}\nService: ${response.service}\nQuantity: ${response.quantity}\n\nUser: ${rawNumber}\nDirect DM: wa.me/${rawNumber}\n\n👉 *Reply to this specific message with the price OR type /price ${rawNumber} [amount]*`;
                
                try {
                     await client.sendMessage(adminDest, adminMsg);
                } catch(e) {
                     console.error("Failed to reach Admin Desktop:", e);
                     // Fallback 
                     await client.sendMessage('923205719979@c.us', adminMsg).catch(err => console.error("Fallback admin failed", err));
                }
            }
        } else if (session.state === 'WAITING_FOR_PRICE') {
            await client.sendMessage(senderId, 'Please wait a minute ⏳ We are preparing your pricing.');
        
        } else if (session.state === 'WAITING_FOR_PAYMENT') {
            updateSession(senderId, { state: 'WAITING_FOR_APPROVAL', txid: text });

            await client.sendMessage(senderId, 'Thank you! We have forwarded your transaction details to our admin for verification. Please stand by ⏳');

            const rawNumber = senderId.split('@')[0];
            let adminMsg = `*TXID Submitted:*\nUser: ${rawNumber}\n\nTXID / Message: ${text}\n\n👉 *Reply "approve" to this message OR type /paymentapproved ${rawNumber}*`;
            
            try {
                await client.sendMessage(adminDest, adminMsg);
                if (message.hasMedia) {
                    const media = await message.downloadMedia();
                    await client.sendMessage(adminDest, media, { caption: 'Attached Payment Screenshot' });
                }
            } catch(e) {
                console.error("Failed to forward TXID to admin:", e);
            }

        } else if (session.state === 'WAITING_FOR_APPROVAL') {
            await client.sendMessage(senderId, 'Your transaction is currently under review by our team. You will be notified shortly ⏳');
        
        } else if (session.state === 'COMPLETED') {
            if (text.toUpperCase() === 'NEW') {
                 updateSession(senderId, { state: 'CHATTING', history: [], orderDetails: {} });
                 await processUserMessage(getSession(senderId), "Hello");
            }
        }
    } catch (criticalError) {
        // This catches the 'Execution context was destroyed' crash and stops Node.js from dying!!
        console.error("WARNING: Intercepted a fatal error during message processing! Bot saved from crashing:", criticalError);
    }
});

client.initialize();
