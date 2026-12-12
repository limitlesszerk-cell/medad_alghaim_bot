const fs = require("fs");
const path = require("path");
const http = require("http");
const axios = require("axios");
const OpenAI = require("openai");

const BOT_TOKEN = process.env.BOT_TOKEN;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const CHANNEL_ID = "@Medad_AlGhaim";
const PORT = Number(process.env.PORT || 3000);

if (!BOT_TOKEN) throw new Error("Missing BOT_TOKEN environment variable");
if (!GROQ_API_KEY) throw new Error("Missing GROQ_API_KEY environment variable");

// Health endpoint required by the hosting platform.
http.createServer((req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/health")) {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
    res.end("Medad Alghaim bot is running.");
    return;
  }
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("Not found");
}).listen(PORT, "0.0.0.0", () => {
  console.log("Health server listening on port " + PORT + ".");
});

const ai = new OpenAI({
  apiKey: GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1"
});

const telegram = axios.create({
  baseURL: "https://api.telegram.org/bot" + BOT_TOKEN,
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
    const result = await telegram.post("/sendMessage", {
      chat_id: chatId,
      text: chunk
    });
    if (!result.data?.ok) {
      throw new Error(result.data?.description || "Telegram did not confirm sendMessage");
    }
  }
}

async function isChannelAdmin(userId) {
  const member = await telegram.get("/getChatMember", {
    params: { chat_id: CHANNEL_ID, user_id: userId }
  });
  const status = member.data?.result?.status;
  return member.data?.ok && ["creator", "administrator"].includes(status);
}

function isChannelPublishRequest(text) {
  return /انشر|انشرها|انشره|انشرهم/.test(text) &&
    /القناة|قناه|القناه|للقناة|للقناه|في القناة|في قناه/.test(text);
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

      if (!message.from || !(await isChannelAdmin(message.from.id))) {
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
    const wantsPublishing = isChannelPublishRequest(userText);

    const response = await ai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: "أنت المساعد الذكي لقناة مداد الغيم. أجب باللغة العربية بأسلوب راقٍ وواضح ومفيد. إذا طُلبت قصة أو منشور، فاكتب نصًا عربيًا سليمًا ومراجعًا، وتجنب التراكيب الركيكة والأخطاء اللغوية."
        },
        { role: "user", content: userText }
      ]
    });

    const answer = response.choices?.[0]?.message?.content?.trim();
    if (!answer) {
      await sendMessage(chatId, "عذرًا، لم أتمكن من صياغة رد الآن.");
      return;
    }

    await sendMessage(chatId, answer);

    // Publish only when the user explicitly asks to publish to the channel.
    if (wantsPublishing) {
      if (!message.from || !(await isChannelAdmin(message.from.id))) {
        await sendMessage(chatId, "كتبت النص وأرسلته لك هنا، لكن لم أنشره في القناة لأن حسابك ليس ضمن مشرفي القناة المصرح لهم باستخدام النشر.");
        return;
      }

      await sendMessage(CHANNEL_ID, answer);
      await sendMessage(chatId, "تم نشر النص في قناة مداد الغيم بنجاح. ☁️");
      console.log("User-requested channel publication confirmed by Telegram.");
    }
  } catch (error) {
    console.error("Message or publishing error:", error.response?.data || error.message);
    try {
      await sendMessage(chatId, "تعذر إكمال العملية. إذا كان الطلب يتضمن نشرًا، فتحقق من أن البوت مشرف في القناة ولديه صلاحية نشر الرسائل. لم أؤكد النشر لأن تيليجرام لم يؤكده.");
    } catch (sendError) {
      console.error("Telegram send error:", sendError.response?.data || sendError.message);
    }
  }
}

// Get date and time in Cairo.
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

// Create the daily channel post.
async function publishDailyPost() {
  try {
    console.log("Preparing daily Medad Alghaim post...");

    const response = await ai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: "أنت كاتب محتوى ثقافي وعلمي لقناة مداد الغيم.\nاكتب منشورًا عربيًا أصليًا وجذابًا في كل مرة.\nنوّع الموضوعات بين العلم والكون والتاريخ والفلسفة والعقل والحياة.\nاجعل المنشور مفيدًا وممتعًا، بعنوان جذاب، ومعلومات دقيقة دون اختلاق حقائق.\nاستخدم لغة عربية راقية وسهلة، واختتم بسؤال يفتح باب النقاش.\nأضف في النهاية: ☁️ مداد الغيم"
        },
        {
          role: "user",
          content: "اكتب منشور اليوم للقناة. لا تكرر موضوعات عامة أو مقدمات محفوظة."
        }
      ]
    });

    const post = response.choices?.[0]?.message?.content?.trim();
    if (!post) throw new Error("AI returned an empty post");

    await sendMessage(CHANNEL_ID, post);
    console.log("Daily post published successfully and confirmed by Telegram.");
    return true;
  } catch (error) {
    console.error("Daily publishing error:", error.response?.data || error.message);
    throw error;
  }
}

// Run the daily schedule at 9 PM Cairo time, without duplicate posts after restart.
function startDailySchedule() {
  const state = readState();
  let publishing = false;

  async function checkSchedule() {
    const cairo = getCairoTime();
    const today = [cairo.year, cairo.month, cairo.day].join("-");

    if (cairo.hour < "21" || state.lastPublishedDate === today || publishing) return;

    publishing = true;
    try {
      const published = await publishDailyPost();
      if (!published) throw new Error("Daily post was not confirmed by Telegram");

      const nextState = { ...state, lastPublishedDate: today };
      writeState(nextState);
      Object.assign(state, nextState);
      console.log("Daily publication recorded for " + today + ".");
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
