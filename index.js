
const axios = require("axios");
const OpenAI = require("openai");

const BOT_TOKEN = process.env.BOT_TOKEN;
const GROQ_API_KEY = process.env.GROQ_API_KEY;

if (!BOT_TOKEN) throw new Error("Missing BOT_TOKEN environment variable");
if (!GROQ_API_KEY) throw new Error("Missing GROQ_API_KEY environment variable");

const ai = new OpenAI({
  apiKey: GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1"
});

const telegram = axios.create({
  baseURL: `https://api.telegram.org/bot${BOT_TOKEN}`,
  timeout: 65000
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function sendMessage(chatId, text) {
  const chunks = text.match(/[\s\S]{1,4000}/g) || ["لم أتمكن من إنشاء رد."];
  for (const chunk of chunks) {
    await telegram.post("/sendMessage", {
      chat_id: chatId,
      text: chunk
    });
  }
}

async function handleMessage(message) {
  if (!message || !message.text || !message.chat) return;

  const chatId = message.chat.id;
  const userText = message.text.trim();
  if (!userText) return;

  try {
    const response = await ai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: "أنت المساعد الذكي لقناة مداد الغيم. أجب باللغة العربية بأسلوب راقٍ وواضح ومفيد."
        },
        { role: "user", content: userText }
      ]
    });

    const answer = response.choices?.[0]?.message?.content?.trim();
    await sendMessage(chatId, answer || "عذرًا، لم أتمكن من صياغة رد الآن.");
  } catch (error) {
    console.error("Message error:", error.response?.data || error.message);
    try {
      await sendMessage(chatId, "حصل عطل مؤقت أثناء إعداد الرد. حاول مرة أخرى بعد قليل.");
    } catch (sendError) {
      console.error("Telegram send error:", sendError.response?.data || sendError.message);
    }
  }
}

async function startBot() {
  let offset = 0;
  console.log("Medad Alghaim bot starting with Groq.");

  await telegram.post("/deleteWebhook", { drop_pending_updates: false });
  console.log("Telegram webhook cleared; polling is active.");

  while (true) {
    try {
      const { data } = await telegram.get("/getUpdates", {
        params: {
          offset,
          timeout: 50,
          allowed_updates: JSON.stringify(["message"])
        }
      });

      if (!data.ok) {
        throw new Error("Telegram getUpdates returned an unsuccessful response");
      }

      for (const update of data.result || []) {
        offset = update.update_id + 1;
        await handleMessage(update.message);
      }
    } catch (error) {
      console.error("Polling error:", error.response?.data || error.message);
      await sleep(5000);
    }
  }
}

startBot().catch((error) => {
  console.error("Fatal bot error:", error);
  process.exit(1);
});
