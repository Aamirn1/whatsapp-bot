const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { getSession, updateSession, sessions } = require('./sessions');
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

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Web server listening on port ${PORT}`));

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
    const match = text.match(/User(?: Number)?:\s*([0-9]+@c\.us)/);
    return match ? match[1] : null;
}

// Important: using message_create listens to both incoming AND outgoing messages.
// This is critical so if you reply from your own phone, the bot intercepts your command!
client.on('message_create', async (message) => {
    if (message.isGroupMsg) return;

    const fromMe = message.fromMe;
    const text = message.body.trim();
    
    // Determine the true sender ID depending on if you sent it or received it
    const senderId = fromMe ? message.to : message.from;

    // === ADMIN QUOTE/REPLY COMMANDS ===
    // If you (the bot owner) send a message, OR if it's sent specifically by your 3205719979 number:
    const isAdmin = fromMe || message.from.includes('3205719979');

    if (isAdmin) {
        if (message.hasQuotedMsg) {
            const quotedMsg = await message.getQuotedMessage();
            const targetUserId = extractUserId(quotedMsg.body);

            if (targetUserId) {
                const session = getSession(targetUserId);

                if (session.state === 'WAITING_FOR_PRICE') {
                    const price = text;
                    updateSession(targetUserId, { state: 'WAITING_FOR_PAYMENT', price });

                    const billMessage = `Here is your order summary 🧾\n\nPlatform: ${session.orderDetails.platform}\nService: ${session.orderDetails.service}\nQuantity: ${session.orderDetails.quantity}\n\nTotal Amount: Rs ${price}\n\nPayment Details:\nEasypaisa Account: 03185614193\nName: Muhammad Aamir\n\nPlease send your payment screenshot or write down your Transaction ID (TXID) below after payment ✅`;

                    await client.sendMessage(targetUserId, billMessage);
                    if (!fromMe) await message.reply('Price routed to customer.');
                    return; // Stop here so bot doesn't process this as a user command!

                } else if (session.state === 'WAITING_FOR_APPROVAL') {
                    if (text.toLowerCase().includes('approve')) {
                        updateSession(targetUserId, { state: 'COMPLETED' });
                        await client.sendMessage(targetUserId, 'Thank you! Your payment is approved ✅\nYour requested service will be completed within the next 24 hours ⏳');
                        if (!fromMe) await message.reply('Approval routed to customer.');
                    } else {
                        await client.sendMessage(targetUserId, `Admin message regarding your payment: ${text}`);
                    }
                    return; // Stop here 
                }
            }
        }
        
        // If the Admin is messaging someone normally (not quoting an order), ignore so we don't spam 
        if (fromMe) return; 
    }

    // === REGULAR USER LOGIC ===
    // If the message is outgoing (fromMe) and wasn't caught by the Admin Quote Logic, DO NOT process it through AI.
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

            // Send notification to your linked phone automatically by referencing your own number
            const botOwnNumber = client.info.wid._serialized;
            const adminMsg = `New Order Request:\n\nPlatform: ${response.platform}\nService: ${response.service}\nQuantity: ${response.quantity}\n\nUser Number: ${senderId}\n\n👉 *Reply to this specific message with the price to send the bill!*`;
            try {
                 await client.sendMessage(botOwnNumber, adminMsg);
            } catch(e) {
                 console.error("Failed to reach Admin:", e);
            }
        }
    } else if (session.state === 'WAITING_FOR_PRICE') {
        await client.sendMessage(senderId, 'Please wait a minute ⏳ We are preparing your pricing.');
    
    } else if (session.state === 'WAITING_FOR_PAYMENT') {
        updateSession(senderId, { state: 'WAITING_FOR_APPROVAL', txid: text });

        await client.sendMessage(senderId, 'Thank you! We have forwarded your transaction details to our admin for verification. Please stand by ⏳');

        const botOwnNumber = client.info.wid._serialized;
        let adminMsg = `TXID Submitted by User: ${senderId}\n\nTXID / Message: ${text}\n\n👉 *Reply to this specific message with "approve" to verify payment!*`;
        
        try {
            await client.sendMessage(botOwnNumber, adminMsg);
            if (message.hasMedia) {
                const media = await message.downloadMedia();
                await client.sendMessage(botOwnNumber, media, { caption: 'Attached Payment Screenshot' });
            }
        } catch(e) {
            console.error("Failed to forward TXID to admin:", e);
        }

    } else if (session.state === 'WAITING_FOR_APPROVAL') {
        await client.sendMessage(senderId, 'Your transaction is currently under review by our team. You will be notified shortly ⏳');
    
    } else if (session.state === 'COMPLETED') {
        // Option to restart order
        if (text.toUpperCase() === 'NEW') {
             updateSession(senderId, { state: 'CHATTING', history: [], orderDetails: {} });
             await processUserMessage(getSession(senderId), "Hello");
        }
    }
});

client.initialize();
