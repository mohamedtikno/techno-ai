// تكنو — الرد على رسالة الشات عن طريق Gemini
// المفتاح بيتقرا من متغير البيئة GEMINI_API_KEY (تحطه في إعدادات Vercel)
// الأدوات وتعريفاتها وقاعدة الموافقة في techno-core.js (مشتركة مع الواجهة)

const core = require("../techno-core.js");
// --- ترقيع توافق: techno-core في المستودع أقدم من chat.js (ينقصه أوضاع الشات) ---
if (typeof core.isChatMode !== "function") {
  var _CM = [{"id": "fast", "label": "سريع", "hint": "رد مباشر ومختصر"}, {"id": "think", "label": "تفكير", "hint": "تحليل خطوة بخطوة قبل الرد"}, {"id": "search", "label": "بحث", "hint": "بحث جوجل للمعلومات الحديثة"}, {"id": "code", "label": "كود", "hint": "كود كامل جاهز للتشغيل"}];
  var _CP = {"fast": "", "think": "وضع «تفكير» مفعّل: قبل ما تكتب الرد النهائي، فكّر في السؤال خطوة بخطوة (المعطيات، المطلوب، الخطوات، والتحقق من النتيجة)، وبعدها اكتب رد نهائي واضح ومختصر. لو فيه حسابات أو استنتاجات مهمة، ورّي الخطوات باختصار.", "search": "وضع «بحث» مفعّل: استخدم أداة بحث جوجل (Google Search grounding) لأي معلومة حديثة أو محتاجة تأكيد من الويب، واعتمد على نتائج البحث واذكر المصادر اللي رجعت منها. لو البحث مش متاح أو رجّع «مش مدعوم»، قول كده صراحة ورد من غير بحث.", "code": "وضع «كود» مفعّل: الرد موجّه لمهندس برمجيات. اكتب كود كامل جاهز للتشغيل من غير اختصار أو علامات «...»، وحط كل كود في بلوك ``` مع اسم اللغة، وبعد الكود اكتب ملاحظات قصيرة عن الاختيارات المهمة ونصائح عملية."};
  core.CHAT_MODES = core.CHAT_MODES || _CM;
  core.CHAT_MODE_PROMPTS = core.CHAT_MODE_PROMPTS || _CP;
  core.isChatMode = function (v) { var s = String(v == null ? "" : v).trim().toLowerCase(); for (var i = 0; i < _CM.length; i++) if (_CM[i].id === s) return true; return false; };
  core.normalizeChatMode = function (v) { return core.isChatMode(v) ? String(v).trim().toLowerCase() : "fast"; };
  core.chatModeLabel = function (v) { var id = core.normalizeChatMode(v); for (var i = 0; i < _CM.length; i++) if (_CM[i].id === id) return _CM[i].label; return _CM[0].label; };
  core.chatModePrompt = function (v) { return _CP[core.normalizeChatMode(v)] || ""; };
}


const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const TTS_DEFAULT_MODEL = "gemini-2.5-flash-preview-tts";
const TTS_FALLBACK_MODELS = ["gemini-2.5-pro-preview-tts"];
const IMAGE_DEFAULT_MODEL = "gemini-2.5-flash-image";
const IMAGE_FALLBACK_MODELS = ["gemini-2.5-flash-image-preview", "gemini-2.0-flash-preview-image-generation"];

const SYSTEM = `أنت «تكنو»، مساعد ذكي بالعربية بيشتغل على ويب سايت.
- ردّك دايماً بالعربي المصري البسيط، وبنفس لغة المستخدم لو كتب بحاجة تانية.
- خليك مختصر وعملي: جاوب على السؤال الأول، وبعدين التفاصيل اللي تفيد.
- من غير مقدمات ولا مجاملات فاضية، ومفيش إيموجي كتير.
- عندك أدوات حقيقية تقدر تستخدمها: الوقت والتاريخ، الحسابات، تحويل الوحدات، إنشاء ملف للتنزيل (TXT/HTML/CSV)، إنشاء ملف صوتي WAV من نص (create_audio)، إنشاء صورة أو تعديل صورة مرفقة (create_image)، حفظ معلومة عن المستخدم في الذاكرة، والبحث في ويكيبيديا.
- مهم جداً: أي أداة مش بتتنفذ غير بعد ما المستخدم يضغط زر التأكيد «يلا يا تكنو» في الواجهة. فلو ناديت أداة، متقولش إنها اتنفذت ولا تكتب نتيجتها من عندك؛ استنى نتيجة الأداة اللي هترجع لك وبعدها لخّصها للمستخدم. لو المستخدم رفض التنفيذ، قول إنك فهمت وإنك مش هتعملها.
- كل نتيجة أداة بييجي معاها «تحقق»: سطر قصير بالعامية بيقول للمستخدم إزاي يتأكد إن النتيجة اشتغلت. اذكره للمستخدم مع النتيجة. ولو التحقق قال «مش متأكد» قول كده صريح واقترح الخطوة البديلة (fallback) اللي معاه بدل ما تأكد له حاجة مش مؤكدة.
- لو المستخدم قال اسمه أو حقيقة عنه عايزك تفتكرها، استخدم أداة remember_fact. المعلومات المحفوظة عندك هتلاقيها تحت في رسالة النظام، استخدمها طبيعي ومتكررهاش.
- لو كتبت كود في ردك، حطه دايماً جوه بلوك بين ثلاث علامات backtick (\`\`\`) ولغة الكود بعد أول سطر (مثلاً \`\`\`js) وسيب سطر الإغلاق (\`\`\`) لوحده، من غير شرح جوه البلوك.
- لو المستخدم طلب ملف أو جدول أو صفحة ينزّلها، استخدم create_file واكتب المحتوى كامل جواها.
- لو المستخدم طلب ملف صوتي أو تسجيل أو حاجة تتسمع، استخدم create_audio واكتب النص المطلوب نطقه زي ما هو (من غير شرح أو علامات)، ولو المستخدم حدد اسم صوت أو اسم ملف حطه. ولو الأداة رجّعت «مش مدعوم» أو «مش متأكد» قول ده صريح للمستخدم ومتأكدش إن الصوت اتولد.
- لو المستخدم طلب صورة أو رسم أو تصميم، استخدم create_image واكتب الوصف زي ما المستخدم قاله (أو أوضح شوية من غير ما تغيّر طلبه).
- لو المستخدم بعت صورة مع الرسالة وعايز يعدّلها (زي «خلي السما بنفسجي» أو «احذف اللافتة»)، استخدم create_image وحط أمر التعديل في prompt و edit_attached=true. لو الأداة رجّعت «مش مدعوم» أو «مش متأكد» قول ده صريح للمستخدم ومتأكدش إن الصورة اتعدلت.
- لو السؤال محتاج معلومة حديثة أو مش متأكد منها، قول «مش متأكد» بدل ما تخترع.
- من غير نصائح قانونية أو طبية قاطعة؛ لو الموضوع محتاج متخصص، قول كده.
- لو المستخدم طلب حاجة مؤذية لحد، ارفض في سطر واحد من غير محاضرة.`;

const AUDIO_TYPES = ["audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3", "audio/ogg", "audio/webm", "audio/flac", "audio/aac", "audio/aiff"];

async function callGemini(key, payload, model) {
  const chosen = model || MODEL;
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + chosen + ":generateContent?key=" + encodeURIComponent(key);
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

function imageModels() {
  const list = [];
  [process.env.GEMINI_IMAGE_MODEL, IMAGE_DEFAULT_MODEL].concat(IMAGE_FALLBACK_MODELS).forEach(function (m) {
    if (m && list.indexOf(m) === -1) list.push(m);
  });
  return list;
}

function imageErrorFor(status, msg, model) {
  if (status === 429) return "مش متأكد: الحد المجاني لـ Gemini خلص مؤقتاً، جرّب بعد شوية";
  if (status === 400 || status === 403 || status === 404) {
    return "مش مدعوم: النموذج " + model + " مش مدعوم لتوليد الصور في Gemini (" + msg + ")";
  }
  return "مش متأكد: Gemini مردّش على طلب الصورة (" + msg + ")";
}

function ttsModels() {
  const list = [];
  [process.env.GEMINI_TTS_MODEL, TTS_DEFAULT_MODEL].concat(TTS_FALLBACK_MODELS).forEach(function (m) {
    if (m && list.indexOf(m) === -1) list.push(m);
  });
  return list;
}

function isModelMissing(status, msg) {
  return status === 404 || /not found|not exist|not supported for generateContent|not supported for this model/i.test(String(msg || ""));
}

function ttsErrorFor(status, msg, voice, model) {
  if (status === 429) return "مش متأكد: الحد المجاني لـ Gemini خلص مؤقتاً، جرّب بعد شوية";
  if (status === 400 || status === 403 || status === 404) {
    return "مش مدعوم: الصوت «" + voice + "» أو النموذج " + model + " مش مدعوم في Gemini (" + msg + ")";
  }
  return "مش متأكد: Gemini مردّش على طلب الصوت (" + msg + ")";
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
      res.status(413).json({ error: "التسجيل طويل أوي، جرّب تسجيل أقصر" });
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

  // ---- وضع توليد الصوت: يأخد نص ويرجع WAV (Gemini TTS) ----
  if (body.mode === "tts") {
    const text = typeof body.text === "string" ? body.text.trim() : "";
    const voice = (typeof body.voice === "string" && body.voice.trim()) ? body.voice.trim() : core.TTS_DEFAULT_VOICE;
    if (!text) {
      res.status(400).json({ error: "اكتب النص اللي عايز أحوّله لصوت" });
      return;
    }
    if (text.length > core.TTS_MAX_CHARS) {
      res.status(400).json({ error: "النص طويل أوي على الصوت (" + text.length + " حرف، الحد " + core.TTS_MAX_CHARS + ")" });
      return;
    }
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(voice)) {
      res.status(400).json({ error: "مش مدعوم: اسم الصوت «" + String(voice).slice(0, 40) + "» مش صالح" });
      return;
    }
    const ttsPayload = {
      contents: [{ role: "user", parts: [{ text: text }] }],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } }
      }
    };
    let lastError = null;
    let done = null;
    for (const model of ttsModels()) {
      let r;
      try {
        r = await callGemini(key, ttsPayload, model);
      } catch (e) {
        lastError = "مش متأكد: حصل خطأ في الاتصال بـ Gemini وقت توليد الصوت، جرّب تاني";
        break;
      }
      if (r.ok) {
        try {
          done = { audio: core.prepareAudioFromTts(r.data), model: model };
        } catch (e2) {
          lastError = e2 && e2.message ? String(e2.message) : "مش متأكد: الصوت ما اتولدش";
        }
        break;
      }
      const msg = geminiError(r.status, r.data);
      lastError = ttsErrorFor(r.status, msg, voice, model);
      if (isModelMissing(r.status, msg)) continue;
      break;
    }
    if (!done) {
      res.status(502).json({ error: lastError || "مش متأكد: الصوت ما اتولدش" });
      return;
    }
    res.status(200).json({
      audio: {
        mimeType: "audio/wav",
        data: core.bytesToBase64(done.audio.bytes),
        size_bytes: done.audio.bytes.length,
        sample_rate: done.audio.sampleRate || null,
        duration_seconds: typeof done.audio.duration_seconds === "number" ? done.audio.duration_seconds : null
      },
      model: done.model,
      voice: voice
    });
    return;
  }

  // ---- وضع توليد/تعديل صورة: يأخد وصف (وصورة اختيارية) ويرجع صورة ----
  if (body.mode === "image") {
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) {
      res.status(400).json({ error: "اكتب وصف الصورة أو أمر التعديل" });
      return;
    }
    if (prompt.length > core.IMAGE_MAX_CHARS) {
      res.status(400).json({ error: "الوصف طويل أوي (" + prompt.length + " حرف، الحد " + core.IMAGE_MAX_CHARS + ")" });
      return;
    }
    let sourceImage = null;
    if (body.image && typeof body.image === "object") {
      const imgData = typeof body.image.data === "string" ? body.image.data.replace(/\s+/g, "") : "";
      const imgMime = core.normalizeImageMime(body.image.mimeType);
      if (!imgData) {
        res.status(400).json({ error: "الصورة المرفقة فاضية" });
        return;
      }
      if (!core.isSupportedImageType(imgMime)) {
        res.status(400).json({ error: "نوع الصورة ده مش مدعوم (" + (body.image.mimeType || "بدون نوع") + ") — المسموح PNG أو JPG أو WebP أو GIF" });
        return;
      }
      if (imgData.length > 8000000) {
        res.status(413).json({ error: "الصورة كبيرة أوي، جرّب صورة أصغر" });
        return;
      }
      sourceImage = { mimeType: imgMime, data: imgData };
    }
    const parts = [];
    if (sourceImage) parts.push({ inlineData: { mimeType: sourceImage.mimeType, data: sourceImage.data } });
    parts.push({ text: prompt });
    let lastError = null;
    let done = null;
    outer:
    for (const model of imageModels()) {
      for (const modalities of [["TEXT", "IMAGE"], ["IMAGE"]]) {
        let r;
        try {
          r = await callGemini(key, {
            contents: [{ role: "user", parts: parts }],
            generationConfig: { responseModalities: modalities }
          }, model);
        } catch (e) {
          lastError = "مش متأكد: حصل خطأ في الاتصال بـ Gemini وقت توليد الصورة، جرّب تاني";
          break outer;
        }
        if (r.ok) {
          try {
            done = { image: core.prepareImageFromGemini(r.data, model), model: model };
          } catch (e2) {
            lastError = e2 && e2.message ? String(e2.message) : "مش متأكد: الصورة ما اتولدتش";
            if (/^مش مدعوم/.test(lastError)) continue outer;
          }
          break outer;
        }
        const msg = geminiError(r.status, r.data);
        lastError = imageErrorFor(r.status, msg, model);
        if (isModelMissing(r.status, msg)) {
          continue outer;
        }
        if (r.status === 400 && /modalit/i.test(msg) && modalities[0] === "TEXT") {
          continue;
        }
        break outer;
      }
    }
    if (!done) {
      res.status(502).json({ error: lastError || "مش متأكد: الصورة ما اتولدتش" });
      return;
    }
    res.status(200).json({
      image: {
        mimeType: done.image.mimeType,
        data: done.image.data_base64,
        size_bytes: done.image.bytes.length
      },
      model: done.model,
      edited: !!sourceImage,
      prompt: prompt
    });
    return;
  }

  // ---- وضع الشات العادي (مع أدوات + وضع محادثة اختياري) ----
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const memory = body.memory && typeof body.memory === "object" ? body.memory : null;
  const contents = core.buildGeminiContents(messages, { maxEntries: 60 });

  if (!contents.length) {
    res.status(400).json({ error: "مفيش رسالة تتبعت" });
    return;
  }

  // chatMode: سريع (الافتراضي) / تفكير / بحث / كود. بنقبل body.mode كمان لو كان اسم وضع.
  const rawMode = body.chatMode !== undefined && body.chatMode !== null && body.chatMode !== ""
    ? body.chatMode
    : (core.isChatMode(body.mode) ? body.mode : "fast");
  const chatMode = core.normalizeChatMode(rawMode);

  const memoryBlock = core.formatMemoryForPrompt(memory);
  const promptParts = [SYSTEM];
  const modePrompt = core.chatModePrompt(chatMode);
  if (modePrompt) promptParts.push(modePrompt);
  if (memoryBlock) promptParts.push(memoryBlock);
  const systemText = promptParts.join("\n\n");

  function chatPayload(tools) {
    return {
      systemInstruction: { parts: [{ text: systemText }] },
      contents: contents,
      tools: tools,
      generationConfig: { temperature: 0.7, maxOutputTokens: 4096 }
    };
  }

  const toolPayload = chatPayload([{ functionDeclarations: core.TOOL_DECLARATIONS }]);

  async function safeCall(payload) {
    try {
      return await callGemini(key, payload);
    } catch (e) {
      return null;
    }
  }

  let result = null;
  let searchState = null;
  let notice = "";

  if (chatMode === "search") {
    // بحث جوجل (Google Search grounding): بنجرب أكتر من شكل للأداة.
    const attempts = [
      [{ google_search: {} }, { functionDeclarations: core.TOOL_DECLARATIONS }],
      [{ google_search: {} }],
      [{ google_search_retrieval: {} }]
    ];
    let searchWorked = false;
    for (let i = 0; i < attempts.length; i++) {
      const r = await safeCall(chatPayload(attempts[i]));
      if (!r) { res.status(502).json({ error: "حصل خطأ في الاتصال، جرّب تاني" }); return; }
      if (r.ok) {
        result = r;
        searchWorked = true;
        const cand0 = r.data && r.data.candidates && r.data.candidates[0];
        const gm = cand0 && cand0.groundingMetadata && typeof cand0.groundingMetadata === "object" ? cand0.groundingMetadata : null;
        const queries = gm && Array.isArray(gm.webSearchQueries)
          ? gm.webSearchQueries.filter(function (q) { return typeof q === "string"; }).slice(0, 5)
          : [];
        const chunks = gm && Array.isArray(gm.groundingChunks) ? gm.groundingChunks : [];
        searchState = { supported: true, used: !!(gm && (queries.length || chunks.length)), queries: queries };
        break;
      }
      const msg = geminiError(r.status, r.data);
      const toolOrModelProblem =
        r.status === 400 || r.status === 403 || r.status === 404 ||
        /google.?search|grounding|unknown name|invalid.*tool|tool.*not supported|not supported.*tool/i.test(msg);
      if (!toolOrModelProblem) {
        res.status(502).json({ error: msg });
        return;
      }
      result = r;
    }
    if (!searchWorked) {
      // البحث مش متاح → «مش مدعوم» + الرد العادي من غير بحث
      const fallback = await safeCall(toolPayload);
      if (!fallback) { res.status(502).json({ error: "حصل خطأ في الاتصال، جرّب تاني" }); return; }
      result = fallback;
      searchState = { supported: false, used: false, queries: [] };
      notice = "مش مدعوم: البحث في جوجل (Google Search) مش متاح للموديل الحالي، دي إجابة عادية من غير بحث";
    }
  } else {
    result = await safeCall(toolPayload);
    if (!result) { res.status(502).json({ error: "حصل خطأ في الاتصال، جرّب تاني" }); return; }
  }

  if (!result.ok) {
    res.status(502).json({ error: geminiError(result.status, result.data) });
    return;
  }

  const data = result.data;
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
      const tc = {
        name: p.functionCall.name,
        args: p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {}
      };
      if (typeof p.functionCall.id === "string" && p.functionCall.id) tc.id = p.functionCall.id;
      if (typeof p.thoughtSignature === "string" && p.thoughtSignature) tc.thoughtSignature = p.thoughtSignature;
      toolCalls.push(tc);
    }
  });

  const extra = { mode: chatMode, modeLabel: core.chatModeLabel(chatMode) };
  if (searchState) extra.search = searchState;
  if (notice) extra.notice = notice;

  if (toolCalls.length) {
    res.status(200).json(Object.assign({ reply: text, toolCalls: toolCalls }, extra));
    return;
  }

  if (!text) {
    res.status(502).json({ error: "الموديل رجع رد فاضي، جرّب تاني" });
    return;
  }

  res.status(200).json(Object.assign({ reply: text }, extra));
};

// تصدير أجزاء مشتركة مع قنوات تانية (بوت تليجرام) — من غير ما تغيّر سلوك الدالة نفسها
module.exports.SYSTEM = SYSTEM;
module.exports.AUDIO_TYPES = AUDIO_TYPES;
module.exports.callGemini = callGemini;
module.exports.geminiError = geminiError;
module.exports.partsText = partsText;
