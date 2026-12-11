
const fs = require("fs");
const path = require("path");
const axios = require("axios");
const OpenAI = require("openai");

const BOT_TOKEN = process.env.BOT_TOKEN;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const CHANNEL_ID = "@Medad_AlGhaim";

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
const STATE_FILE = path.join(__dirname, "bot-state.json");

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return { lastPublishedDate: "" };
  }
}

function writeState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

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

  // Manual channel publishing: /publish followed by the post text.
  if (userText.startsWith("/publish")) {
    const post = userText.replace(/^\/publish(?:@\w+)?\s*/, "").trim();
    try {
      if (!post) {
        await sendMessage(chatId, "أرسل الأمر بهذا الشكل:\n/publish\nثم ضع نص المنشور كاملًا في الرسالة.");
        return;
      }

      const member = await telegram.get("/getChatMember", {
        params: { chat_id: CHANNEL_ID, user_id: message.from.id }
      });
      const status = member.data?.result?.status;
      if (!member.data?.ok || !["creator", "administrator"].includes(status)) {
        await sendMessage(chatId, "عذرًا، أمر النشر متاح لمشرفي قناة مداد الغيم فقط.");
        return;
      }

      await sendMessage(CHANNEL_ID, post);
      await sendMessage(chatId, "تم إرسال المنشور إلى قناة مداد الغيم بنجاح.");
    } catch (error) {
      console.error("Manual publishing error:", error.response?.data || error.message);
      await sendMessage(chatId, "تعذر نشر المنشور. تأكد أن البوت مشرف في القناة ولديه صلاحية نشر الرسائل، ثم حاول مرة أخرى.");
    }
    return;
  }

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

// الحصول على التاريخ والوقت بتوقيت القاهرة
function getCairoTime() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(new Date());

  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

// إنشاء منشور يومي للقناة
async function publishDailyPost() {
  try {
    console.log("Preparing daily Medad Alghaim post...");

    const response = await ai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: `أنت كاتب محتوى ثقافي وعلمي لقناة مداد الغيم.
اكتب منشورًا عربيًا أصليًا وجذابًا في كل مرة.
نوّع الموضوعات بين العلم والكون والتاريخ والفلسفة والعقل والحياة.
اجعل المنشور مفيدًا وممتعًا، بعنوان جذاب، ومعلومات دقيقة دون اختلاق حقائق.
استخدم لغة عربية راقية وسهلة، واختتم بسؤال يفتح باب النقاش.
أضف في النهاية: ☁️ مداد الغيم`
        },
        {
          role: "user",
          content: "اكتب منشور اليوم للقناة. لا تكرر موضوعات عامة أو مقدمات محفوظة."
        }
      ]
    });

    const post = response.choices?.[0]?.message?.content?.trim();

    if (!post) throw new Error("AI returned an empty post");

    const telegramResult = await telegram.post("/sendMessage", {
      chat_id: CHANNEL_ID,
      text: post
    });

    if (!telegramResult.data?.ok) {
      throw new Error(telegramResult.data?.description || "Telegram did not confirm the post");
    }

    console.log("Daily post published successfully.");
    return true;
  } catch (error) {
    console.error("Daily publishing error:", error.response?.data || error.message);
    throw error;
  }
}

// متابعة موعد النشر اليومي الساعة 9 مساءً مع منع التكرار بعد إعادة التشغيل
function startDailySchedule() {
  const state = readState();
  let publishing = false;

  async function checkSchedule() {
    const cairo = getCairoTime();
    const today = `${cairo.year}-${cairo.month}-${cairo.day}`;

    if (cairo.hour < "21" || state.lastPublishedDate === today || publishing) return;

    publishing = true;
    try {
      const published = await publishDailyPost();
      if (!published) throw new Error("Daily post was not confirmed by Telegram");

      const nextState = { ...state, lastPublishedDate: today };
      writeState(nextState);
      Object.assign(state, nextState);
      console.log(`Daily publication recorded for ${today}.`);
    } catch (error) {
      console.error("Scheduled publishing attempt failed; it will retry:", error.message);
    } finally {
      publishing = false;
    }
  }

  checkSchedule();
  setInterval(checkSchedule, 30 * 1000);
  console.log("Daily schedule enabled: after 9:00 PM Cairo time.");
}

async function startBot() {
  let offset = 0;

  console.log("Medad Alghaim bot starting with Groq.");

  await telegram.post("/deleteWebhook", {
    drop_pending_updates: false
  });

  console.log("Telegram webhook cleared; polling is active.");

  startDailySchedule();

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
