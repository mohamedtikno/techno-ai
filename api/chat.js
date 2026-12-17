// تكنو — الرد على رسالة الشات عن طريق Gemini
// الممтاح بيتقرا من مѪغۊر البيئة GEMINI_API_KEY (تحطه في إعدادات Vercel)
// الأدوات وتعريفاتها وقاعدة الموافقة في techno-core.js (مشتركة مع الواجهة)

const core = require("../techno-core.js");

const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

const SYSTEM = `ãنت «تكنو»، مساعد ذكي بالعربية بيشتغل على ويب سايت.
- ردّك دايماً بالعربي المصري البسيط، وبنفس لغة المستخدم لو كتب بحاجة تانية.
- خليك مختصر وعملي: جاوب على السؤال الأول، وبعدين التفاصيل اللي تفيد.
- من غير مقدمات ولا مجاملات فاضية، ومفيش إيموجي كتير.
- عندك أدوات حقيقية تقدر تستخدمها: الوقت والتاريخ، الحسابات، تحويل الوحدات، إنشاء ملف للتنزيل (TXT/HTML/CSV)، حفظ معلومة عن المستخدم في الذاكرة، والبحث في ويكيبيديا.
- مۇم جداً: أي أداة مش بتتنفذ غير بعد ما المستخدم يضغط زر التأكيد «يلا يا تكنو» في الواجهة. فلو ناديت أداة، متقولش إنها اتنفذت ولا تكتب نتيجتها من عندك؛ استنى نتيجة الأداة اللي هترجع لك وبعدها لخّصها للمستخدم. لو المستخدم رفيض التنفيذ، قول: إنك فهمت وإنك مش هتعملها.
- كل نتيجة أداة بييجى معاها «تحقق»: سطر قصير بالعامية بيقول للمستخدم إزاي يتأكد إن النتيجة اشتغلت. اذكره للمستخدم مع النتيجة. ولو التحقق قال «مش متأكد» قول كده صريح واقترح الخطوة البديلة (fallback) اللي معاه بدل ما تأكد له حاجة مش مؤكدة.
- لو المستخدم قال اسمه أو حقيقة عنه عايزك تفتكرها، استخدم أداة remember_fact. المعلومات المحفوظة عندك هتلاقيها تحت في رسالة النظام، استخدمها طبيعي ومتكررهاش.
- لو كتبت كود في ردك، حطه دايماً جوه بلوك بين ثلاث علامات backtick (\`\`\`) ولغة الكود بعد أول سطر (مثلاً \`\`\`js) وسيب سطر المغلاق (\`\`\`) للوحده ، من غير شرح جوه البلوك.
- لو المستخدم طلب ملف أو جدول أو صفحة ينزّلها، استخدم create_file واكتب المحتوى كامل جواها.
- لو السؤال محتاج معلومة حديثة أو مش متأكد منها، قول «مش متأكد» بدل ما تخترع.
- من غير نصائح قانونية أو طبية قاطعة؛ لو الموضوع محتاج متخصص، قول كده.
- لو المستخدم طلب حاجة مؤذية لحد، ارفض في سطر واحد من غير محاضرة.`;

const AUDIO_TYPES = ["audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3", "audio/ogg", "audio/webm", "audio/flac", "audio/aac", "audio/aiff"];

async function callGemini(key, payload) {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent?key=" + encodeURIComponent(key);
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  let data = {};
  try { data = await r.json(); } catch (e) {}
  return { ok: r.ok, status: r.status, data };
}

function geminiError(status, data) {
  if (status === 429) return "الحد المجاني لـ Gemini خلص مؤقتاً، جرّب بعد شوية";
  const msg = data && data.error && data.error.message;
  return msg ? String(msg).slice(0, 300) : "فشل الاتصال بالموديل";
}

function partsText(cand) {
  const parts = (cand && cand.content && cand.content.parts) || [];
  return parts.map(function (p) { return p && typeof p.text === "string" ? p.text : ""; }).join("").trim();
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "الطريقة غير مسموحة" });
    return;
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    res.status(500).json({ error: "مفيش مفتاح: ضيف GEMINI_API_KEY في Environment Variables على Vercel" });
    return;
  }

  let body = req.body;
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  body = body && typeof body === "object" ? body : {};

  // ---- وضع تفريغ الصوت: يبعت تسجيل، يرجع نص ----
  if (body.mode === "transcribe") {
    const audio = body.audio && typeof body.audio === "object" ? body.audio : null;
    const data = audio && typeof audio.data === "string" ? audio.data : "";
    const mimeType = audio && typeof audio.mimeType === "string" ? audio.mimeType.toLowerCase().split(";")[0].trim() : "";
    if (!data || !mimeType) {
      res.status(400).json({ error: "مفيش تسجيل صوتي اتبعت" });
      return;
    }
    if (!AUDIO_TYPES.includes(mimeType)) {
      res.status(400).json({ error: "نوع التسجيل ده مش مدعوم، جرّب متصفح تاني" });
      return;
    }
    if (data.length > 8000000) {
      res.status(413).json({ error: "التسجيل طويل أوي، جرٟب تسجيل أقصر" });
      return;
    }
    try {
      const { ok, status, data: out } = await callGemini(key, {
        contents: [{
          role: "user",
          parts: [
            { inlineData: { mimeType: mimeType, data: data } },
            { text: "اكتب بالنص كل الكلام اللي في التسجيل الصوتي ده بالعربي، من غير أي تعليق أو رد أو إضافة." }
          ]
        }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 1024 }
      });
      if (!ok) {
        res.status(502).json({ error: geminiError(status, out) });
        return;
      }
      const cand = out.candidates && out.candidates[0];
      const text = partsText(cand);
      if (!text) {
        res.status(502).json({ error: "مش قادر أسمع التسجيل، جرّب تسجل تاني" });
        return;
      }
      res.status(200).json({ transcript: text });
    } catch (e) {
      res.status(502).json({ error: "حصل خطأ في الاتصال، جرّب تاني" });
    }
    return;
  }

  // ---- وضع الشات العادي (مع أدوات) ----
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const memory = body.memory && typeof body.memory === "object" ? body.memory : null;
  const contents = core.buildGeminiContents(messages, { maxEntries: 60 });

  if (!contents.length) {
    res.status(400).json({ error: "مفيش رسالة تتبعت" });
    return;
  }

  const memoryBlock = core.formatMemoryForPrompt(memory);
  const systemText = memoryBlock ? SYSTEM + "\n\n" + memoryBlock : SYSTEM;

  const payload = {
    systemInstruction: { parts: [{ text: systemText }] },
    contents: contents,
    tools: [{ functionDeclarations: core.TOOL_DECLARATIONS }],
    generationConfig: { temperature: 0.7, maxOutputTokens: 4096 }
  };

  try {
    const { ok, status, data } = await callGemini(key, payload);
    if (!ok) {
      res.status(502).json({ error: geminiError(status, data) });
      return;
    }

    const cand = data.candidates && data.candidates[0];
    if (!cand) {
      const blocked = data && data.promptFeedback && data.promptFeedback.blockReason;
      res.status(502).json({ error: blocked ? "الموديل رفض الرد على الرسالة دي" : "الموديل رجع رد فاضي، جرّب تاني" });
      return;
    }

    const parts = (cand.content && cand.content.parts) || [];
    const text = parts.map(function (p) { return p && typeof p.text === "string" ? p.text : ""; }).join("").trim();
    const toolCalls = [];
    parts.forEach(function (p) {
      if (p && p.functionCall && typeof p.functionCall.name === "string") {
        toolCalls.push({
          name: p.functionCall.name,
          args: p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {}
        });
      }
    });

    if (toolCalls.length) {
      res.status(200).json({ reply: text, toolCalls: toolCalls });
      return;
    }

    if (!text) {
      res.status(502).json({ error: "الموديل رجع رد فاضي، جرّب تاني" });
      return;
    }

    res.status(200).json({ reply: text });
  } catch (e) {
    res.status(502).json({ error: "حصل خطأ في الاتصال، جرّب تاني" });
  }
};
