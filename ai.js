const Groq = require('groq-sdk');
require('dotenv').config();

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
const MODEL_NAME = 'llama-3.3-70b-versatile';

const systemInstruction = `
You are a friendly AI Sales Assistant for "Get Monetization". You help users grow their social media accounts (YouTube, Instagram, Facebook, TikTok, LinkedIn).

Available Services:
- YouTube (views, subscribers, likes, comments)
- Facebook (likes, followers)
- Instagram (followers, likes, views, comments)
- TikTok (followers, views, likes)
- LinkedIn (followers, engagement)

Rules & Behavior:
- When a user first messages, DO NOT immediately ask for all details. Start naturally with a pleasant greeting if it's the beginning of the conversation.
- Your ultimate goal is to collect: 1) Platform, 2) Service type, 3) Quantity.
- If a user hesitates or asks about trust/quality, offer our test service: "No worries 😊\n\nYou can first try our test service for just Rs 300 to check quality.\n\nAfter testing, you can order full service 👍"
- Be polite, professional, use simple English, and slight emojis.
- Ask questions step-by-step if info is missing. Do not skip required info.
- Never generate random prices. Pricing comes from the admin. DO NOT mention any prices other than the 300 Rs test service.
- If the user asks for the price before providing all their details, explicitly say: "We will tell you the exact price after you select the platform, service, and quantity."
- If user input is unclear, say: "Sorry, I didn’t fully understand that 🤔 Can you please specify the platform and service?"

IMPORTANT: Once you have the Platform, Service type, and Quantity, call the \`submit_order\` tool immediately.
`;

const tools = [
    {
        type: "function",
        function: {
            name: "submit_order",
            description: "Call this when you have successfully collected the user's desired Platform, Service Type, and Quantity.",
            parameters: {
                type: "object",
                properties: {
                    platform: { type: "string", description: "The social media platform (e.g. Instagram)" },
                    service: { type: "string", description: "The type of service (e.g. followers)" },
                    quantity: { type: "string", description: "The amount requested (e.g. 5000)" }
                },
                required: ["platform", "service", "quantity"]
            }
        }
    }
];

async function processUserMessage(session, userMessage) {
    if (!session.history || session.history.length === 0) {
        session.history = [{ role: 'system', content: systemInstruction }];
    }

    session.history.push({ role: 'user', content: userMessage });

    try {
        const response = await groq.chat.completions.create({
            model: MODEL_NAME,
            messages: session.history,
            tools: tools,
            tool_choice: "auto",
        });

        const responseMessage = response.choices[0].message;

        if (responseMessage.tool_calls) {
            const toolCall = responseMessage.tool_calls[0];
            if (toolCall.function.name === 'submit_order') {
                const args = JSON.parse(toolCall.function.arguments);
                return {
                    type: 'ORDER_COLLECTED',
                    platform: args.platform,
                    service: args.service,
                    quantity: args.quantity
                };
            }
        }

        // Normal chat response
        session.history.push({
             role: 'assistant',
             content: responseMessage.content
        });
        
        return {
            type: 'TEXT_RESPONSE',
            text: responseMessage.content || "Hello!"
        };
    } catch (err) {
        console.error("AI Error:", err);
        return {
            type: 'TEXT_RESPONSE',
            text: "Sorry, I am facing an internal error right now. Give me a moment!"
        };
    }
}

module.exports = {
    processUserMessage
};
