// تكنو — بوت تليجرام (v10)
// Webhook بيتستقبل تحديثات تليجرام (نص، فويس، وأزرار الموافقة) ويرد بنفس «تكنو»:
// نفس SYSTEM وتعليمات الأوضاع، ونفس أدوات techno-core.js لكن تنفيذها على السيرفر.
// المفاتيح من متغيرات البيئة:
//   TELEGRAM_BOT_TOKEN     (من BotFather — بيتحطه صاحب الحساب في Vercel)
//   WEBHOOK_SECRET         (اختياري: لو موجود بنتأكد منه من هيدر X-Telegram-Bot-Api-Secret-Token)
//   GEMINI_API_KEY         (موجود)
//   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (أو SUPABASE_SECRET_KEY) — الوصول لسوبابيز REST بس
// مفيش أي مكتبة خارجية: fetch بس.

"use strict";

const core = require("../techno-core.js");
const chatApi = require("./chat.js");

const SYSTEM = chatApi.SYSTEM || "";
const TG_NOTE = [
  "",
  "",
  "أنت دلوقتي شغال كبوت تليجرام. رسايلك بتوصل كنص عادي من غير Markdown (البلوكات بين ``` عادية وبتظهر زي ما هي).",
  "الأدوات المتاحة هنا على السيرفر: get_datetime و calculate و convert_units و wikipedia_lookup و remember_fact و create_file (الملفات بتتبعت للمستخدم كمستندات TXT/HTML/CSV).",
  "إنشاء الصوت create_audio وإنشاء الصور create_image مش متاحين على تليجرام؛ لو المستخدم طلبهم قول إنهم مش متاحين هنا دلوقتي.",
  "الأدوات اللي ليها أثر (create_file و remember_fact) مش بتتنفذ غير لما المستخدم يضغط زر «✅ يلا يا تكنو» تحت رسالة الموافقة؛ ماتقولش إنها اتنفذت قبل ما تشوف نتيجتها.",
  "لو المستخدم باعت فويس بيتفرّغ لنص ويوصلك كنص عادي من المستخدم."
].join("\n");

const SERVER_TOOL_NAMES = ["get_datetime", "calculate", "convert_units", "wikipedia_lookup", "remember_fact", "create_file"];
const SERVER_TOOL_DECLARATIONS = core.TOOL_DECLARATIONS.filter(function (d) {
  return SERVER_TOOL_NAMES.indexOf(d.name) !== -1;
});

const TG_API = "https://api.telegram.org/bot";
const TRANSCRIBE_PROMPT = "اكتب بالنص كل الكلام اللي في التسجيل الصوتي ده بالعربي، من غير أي تعليق أو رد أو إضافة.";
const AUDIO_MIME_BY_EXT = {
  oga: "audio/ogg", ogg: "audio/ogg", opus: "audio/ogg",
  mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "audio/mp4",
  wav: "audio/wav", webm: "audio/webm", flac: "audio/flac",
  aac: "audio/aac", aiff: "audio/aiff", aif: "audio/aiff"
};
const SUPPORTED_AUDIO_TYPES = [
  "audio/wav", "audio/x-wav", "audio/mpeg", "audio/mp3", "audio/ogg", "audio/opus",
  "audio/webm", "audio/flac", "audio/aac", "audio/aiff", "audio/mp4", "audio/m4a"
];

const MAX_TEXT_CHARS_DEFAULT = 4000;
const DAILY_LIMIT_DEFAULT = 40;
const MAX_VOICE_SECONDS = 240;
const MAX_MESSAGE_CHUNK = 3900;

function envValue(name) {
  const v = process.env[name];
  return typeof v === "string" ? v.trim() : "";
}

function readConfig() {
  const rawLimit = parseInt(envValue("TELEGRAM_DAILY_LIMIT") || String(DAILY_LIMIT_DEFAULT), 10);
  const rawMax = parseInt(envValue("TELEGRAM_MAX_CHARS") || String(MAX_TEXT_CHARS_DEFAULT), 10);
  const rawTimeout = parseInt(envValue("TELEGRAM_TIMEOUT_MS") || "20000", 10);
  const rawHistory = parseInt(envValue("TELEGRAM_HISTORY_LIMIT") || "30", 10);
  return {
    token: envValue("TELEGRAM_BOT_TOKEN"),
    webhookSecret: envValue("WEBHOOK_SECRET"),
    geminiKey: envValue("GEMINI_API_KEY"),
    model: envValue("GEMINI_MODEL") || "gemini-2.5-flash",
    supabaseUrl: envValue("SUPABASE_URL").replace(/\/+$/, ""),
    supabaseKey: envValue("SUPABASE_SERVICE_ROLE_KEY") || envValue("SUPABASE_SECRET_KEY"),
    timezone: envValue("TELEGRAM_TIMEZONE") || "Africa/Cairo",
    dailyLimit: isFinite(rawLimit) && rawLimit > 0 ? rawLimit : DAILY_LIMIT_DEFAULT,
    maxChars: isFinite(rawMax) && rawMax > 0 ? rawMax : MAX_TEXT_CHARS_DEFAULT,
    timeoutMs: isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 20000,
    historyLimit: isFinite(rawHistory) && rawHistory > 0 ? rawHistory : 30
  };
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  if (typeof headers.get === "function") {
    const got = headers.get(name);
    return got == null ? "" : String(got);
  }
  const wanted = String(name).toLowerCase();
  for (const key of Object.keys(headers)) {
    if (String(key).toLowerCase() === wanted) {
      const v = headers[key];
      return Array.isArray(v) ? String(v[0] || "") : String(v || "");
    }
  }
  return "";
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function fetchWithTimeout(url, options, timeoutMs) {
  const ms = timeoutMs > 0 ? timeoutMs : 20000;
  const opts = Object.assign({}, options || {});
  if (typeof AbortController === "undefined") return Promise.resolve(fetch(url, opts));
  const controller = new AbortController();
  opts.signal = controller.signal;
  let timer = null;
  const call = Promise.resolve().then(function () { return fetch(url, opts); });
  const timeout = new Promise(function (_, reject) {
    timer = setTimeout(function () {
      try { controller.abort(); } catch (e) {}
      reject(new Error("timeout"));
    }, ms);
  });
  return Promise.race([call, timeout]).then(function (res) {
    clearTimeout(timer);
    return res;
  }, function (err) {
    clearTimeout(timer);
    if (err && err.message === "timeout") throw new Error("timeout");
    throw err;
  });
}

// ---------------------------------------------------------------------------
// سوبابيز عبر REST (service role key — RLS مفعّل من غير سياسات، السيرفر بس بيوصل)
// ---------------------------------------------------------------------------
async function sbRequest(cfg, method, path, body, extraHeaders) {
  const headers = {
    apikey: cfg.supabaseKey,
    Authorization: "Bearer " + cfg.supabaseKey,
    Accept: "application/json"
  };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (extraHeaders && typeof extraHeaders === "object") {
    Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
  }
  const opts = { method: method, headers: headers };
  if (body !== undefined) opts.body = JSON.stringify(body);
  let r;
  try {
    r = await fetchWithTimeout(cfg.supabaseUrl + path, opts, cfg.timeoutMs);
  } catch (e) {
    return { ok: false, status: 0, data: null, error: e && e.message ? e.message : "network" };
  }
  let data = null;
  try { data = await r.json(); } catch (e) { data = null; }
  if (!r.ok) {
    console.error("[telegram] supabase " + method + " " + path.split("?")[0] + " -> " + r.status);
  }
  return { ok: !!r.ok, status: r.status, data: data };
}

async function sbGet(cfg, path) {
  return sbRequest(cfg, "GET", path);
}

async function getUser(cfg, chatId) {
  const r = await sbGet(cfg, "/rest/v1/tg_users?chat_id=eq." + chatId + "&select=*&limit=1");
  if (!r.ok) return null;
  return Array.isArray(r.data) && r.data[0] ? r.data[0] : null;
}

async function ensureUser(cfg, chatId, from) {
  const name = displayName(from);
  const existing = await getUser(cfg, chatId);
  if (existing) {
    const patch = {};
    if (name && name !== (existing.name || "")) patch.name = name;
    if (!existing.mode || !core.isChatMode(existing.mode)) patch.mode = core.normalizeChatMode(existing.mode);
    if (Object.keys(patch).length) await updateUser(cfg, chatId, patch);
    return {
      chat_id: chatId,
      name: patch.name || existing.name || name,
      mode: patch.mode || core.normalizeChatMode(existing.mode)
    };
  }
  const created = { chat_id: chatId, name: name || "", mode: "fast" };
  const r = await sbRequest(cfg, "POST", "/rest/v1/tg_users", [created], {
    Prefer: "return=representation,resolution=merge-duplicates"
  });
  if (!r.ok && r.status !== 409) {
    // لو الإدخال فشل بنقول للسيرفر إن فيه مشكلة، بس مش هنمنع الرد لو المستخدم موجود بالفعل
  }
  return created;
}

async function updateUser(cfg, chatId, patch) {
  return sbRequest(cfg, "PATCH", "/rest/v1/tg_users?chat_id=eq." + chatId, patch, {
    Prefer: "return=representation"
  });
}

async function insertMessage(cfg, chatId, msg) {
  const row = { chat_id: chatId, role: msg.role, content: msg };
  return sbRequest(cfg, "POST", "/rest/v1/tg_messages", [row], { Prefer: "return=representation" });
}

async function getHistory(cfg, chatId) {
  const limit = cfg.historyLimit || 30;
  const r = await sbGet(cfg, "/rest/v1/tg_messages?chat_id=eq." + chatId +
    "&select=id,role,content,created_at&order=created_at.desc,id.desc&limit=" + limit);
  if (!r.ok || !Array.isArray(r.data)) return [];
  const rows = r.data.slice().reverse();
  const out = [];
  rows.forEach(function (row) {
    if (!row) return;
    const c = row.content && typeof row.content === "object" ? row.content : null;
    if (c && typeof c.role === "string" && c.role) out.push(c);
    else if (typeof row.role === "string" && row.role) out.push({ role: row.role, text: typeof row.content === "string" ? row.content : "" });
  });
  return out;
}

async function countTodayUserMessages(cfg, chatId, dayStartIso) {
  const r = await sbGet(cfg, "/rest/v1/tg_messages?chat_id=eq." + chatId +
    "&role=eq.user&created_at=gte." + encodeURIComponent(dayStartIso) + "&select=id&limit=1000");
  if (!r.ok) return 0;
  return Array.isArray(r.data) ? r.data.length : 0;
}

async function getMemoryRows(cfg, chatId) {
  const r = await sbGet(cfg, "/rest/v1/tg_memory?chat_id=eq." + chatId + "&select=key,value,updated_at");
  if (!r.ok || !Array.isArray(r.data)) return [];
  return r.data;
}

async function replaceMemoryRows(cfg, chatId, rows) {
  const del = await sbRequest(cfg, "DELETE", "/rest/v1/tg_memory?chat_id=eq." + chatId);
  if (!del.ok) return false;
  if (!rows.length) return true;
  const payload = rows.map(function (r) {
    return { chat_id: chatId, key: r.key, value: r.value, updated_at: r.updated_at || new Date().toISOString() };
  });
  const ins = await sbRequest(cfg, "POST", "/rest/v1/tg_memory", payload, { Prefer: "return=representation" });
  return !!ins.ok;
}

async function createPending(cfg, chatId, tool, args) {
  const row = { chat_id: chatId, tool: tool, args: args && typeof args === "object" ? args : {}, status: "pending" };
  const r = await sbRequest(cfg, "POST", "/rest/v1/tg_pending", [row], { Prefer: "return=representation" });
  if (!r.ok || !Array.isArray(r.data) || !r.data[0]) {
    throw new Error("مش قادر أحفظ الطلب المعلّق");
  }
  return r.data[0];
}

function isPendingId(id) {
  return typeof id === "string" && /^[0-9a-fA-F-]{8,40}$/.test(id);
}

async function getPending(cfg, id) {
  if (!isPendingId(id)) return null;
  const r = await sbGet(cfg, "/rest/v1/tg_pending?id=eq." + encodeURIComponent(id) + "&select=*&limit=1");
  if (!r.ok || !Array.isArray(r.data)) return null;
  return r.data[0] || null;
}

async function claimPending(cfg, id, status) {
  if (!isPendingId(id)) return [];
  const r = await sbRequest(cfg, "PATCH",
    "/rest/v1/tg_pending?id=eq." + encodeURIComponent(id) + "&status=eq.pending",
    { status: status }, { Prefer: "return=representation" });
  if (!r.ok || !Array.isArray(r.data)) return [];
  return r.data;
}

async function finishPending(cfg, id, status) {
  if (!isPendingId(id)) return;
  await sbRequest(cfg, "PATCH", "/rest/v1/tg_pending?id=eq." + encodeURIComponent(id), { status: status });
}

// ---------------------------------------------------------------------------
// تليجرام API
// ---------------------------------------------------------------------------
async function tgApi(cfg, method, payload) {
  let r;
  try {
    r = await fetchWithTimeout(TG_API + cfg.token + "/" + method, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {})
    }, cfg.timeoutMs);
  } catch (e) {
    console.error("[telegram] " + method + " failed: " + (e && e.message ? e.message : "network"));
    throw e;
  }
  let data = null;
  try { data = await r.json(); } catch (e) { data = null; }
  if (!r.ok || (data && data.ok === false)) {
    const desc = data && data.description ? data.description : ("status " + r.status);
    console.error("[telegram] " + method + " rejected: " + String(desc).slice(0, 200));
    const err = new Error(desc);
    err.telegram = true;
    throw err;
  }
  return data || { ok: true, result: null };
}

function splitMessage(text, maxLen) {
  const s = String(text == null ? "" : text);
  const limit = maxLen || MAX_MESSAGE_CHUNK;
  if (s.length <= limit) return [s];
  const chunks = [];
  let rest = s;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < Math.floor(limit / 2)) cut = limit;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n+/, "");
  }
  if (rest.length) chunks.push(rest);
  return chunks;
}

async function sendMessage(cfg, chatId, text, replyMarkup) {
  const chunks = splitMessage(text);
  let last = null;
  for (let i = 0; i < chunks.length; i++) {
    const payload = { chat_id: chatId, text: chunks[i], disable_web_page_preview: true };
    if (replyMarkup && i === chunks.length - 1) payload.reply_markup = replyMarkup;
    last = await tgApi(cfg, "sendMessage", payload);
  }
  return last;
}

async function sendDocument(cfg, chatId, spec) {
  const boundary = "----techno" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const filename = String(spec.filename || "file.txt").replace(/["\r\n]/g, "_");
  const mime = spec.mimeType || "application/octet-stream";
  const content = typeof spec.content === "string" ? spec.content : String(spec.content == null ? "" : spec.content);
  const before =
    "--" + boundary + "\r\n" +
    'Content-Disposition: form-data; name="chat_id"\r\n\r\n' + String(chatId) + "\r\n" +
    "--" + boundary + "\r\n" +
    'Content-Disposition: form-data; name="caption"\r\n\r\n' + "📄 " + filename + "\r\n" +
    "--" + boundary + "\r\n" +
    'Content-Disposition: form-data; name="document"; filename="' + filename + '"\r\n' +
    "Content-Type: " + mime + "\r\n\r\n";
  const after = "\r\n--" + boundary + "--\r\n";
  let body;
  if (typeof Buffer !== "undefined") {
    body = Buffer.concat([Buffer.from(before, "utf8"), Buffer.from(content, "utf8"), Buffer.from(after, "utf8")]);
  } else {
    body = before + content + after;
  }
  let r;
  try {
    r = await fetchWithTimeout(TG_API + cfg.token + "/sendDocument", {
      method: "POST",
      headers: { "Content-Type": "multipart/form-data; boundary=" + boundary },
      body: body
    }, cfg.timeoutMs);
  } catch (e) {
    console.error("[telegram] sendDocument failed: " + (e && e.message ? e.message : "network"));
    throw e;
  }
  let data = null;
  try { data = await r.json(); } catch (e) { data = null; }
  if (!r.ok || (data && data.ok === false)) {
    const desc = data && data.description ? data.description : ("status " + r.status);
    console.error("[telegram] sendDocument rejected: " + String(desc).slice(0, 200));
    throw new Error(desc);
  }
  return data || { ok: true };
}

async function answerCallbackQuery(cfg, callbackId, text) {
  if (!callbackId) return;
  try {
    await tgApi(cfg, "answerCallbackQuery", { callback_query_id: callbackId, text: text || "" });
  } catch (e) {}
}

async function removeKeyboard(cfg, chatId, messageId) {
  if (!messageId) return;
  try {
    await tgApi(cfg, "editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: messageId,
      reply_markup: { inline_keyboard: [] }
    });
  } catch (e) {}
}

// ---------------------------------------------------------------------------
// Gemini
// ---------------------------------------------------------------------------
async function callGemini(cfg, payload) {
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(cfg.model) + ":generateContent?key=" + encodeURIComponent(cfg.geminiKey);
  let r;
  try {
    r = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }, cfg.timeoutMs);
  } catch (e) {
    return { ok: false, status: 0, data: null, error: e && e.message ? e.message : "network" };
  }
  let data = {};
  try { data = await r.json(); } catch (e) {}
  return { ok: !!r.ok, status: r.status, data: data };
}

function geminiErrorText(r) {
  if (r && r.error === "timeout") return "الرد اتأخر أوي، جرّب تاني";
  if (!r || !r.status) return "حصل خطأ في الاتصال، جرّب تاني";
  const msg = r.data && r.data.error && r.data.error.message;
  if (r.status === 429) return "الحد المجاني لـ Gemini خلص مؤقتاً، جرّب بعد شوية";
  return msg ? String(msg).slice(0, 300) : "فشل الاتصال بالموديل";
}

function parseCandidate(data) {
  const cand = data && data.candidates && data.candidates[0];
  if (!cand) {
    const blocked = data && data.promptFeedback && data.promptFeedback.blockReason;
    return { blocked: true, reason: blocked || "", text: "", toolCalls: [] };
  }
  const parts = (cand.content && cand.content.parts) || [];
  let text = "";
  const toolCalls = [];
  parts.forEach(function (p) {
    if (p && typeof p.text === "string") text += p.text;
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
  return { blocked: false, reason: "", text: text.trim(), toolCalls: toolCalls };
}

function buildSystemPrompt(mode, memoryBlock, chatModeNotice) {
  const parts = [SYSTEM, TG_NOTE];
  const modePrompt = core.chatModePrompt(mode);
  if (modePrompt) parts.push(modePrompt);
  if (memoryBlock) parts.push(memoryBlock);
  if (chatModeNotice) parts.push(chatModeNotice);
  return parts.join("\n\n");
}

async function requestGemini(cfg, mode, systemText, contents) {
  const base = {
    systemInstruction: { parts: [{ text: systemText }] },
    contents: contents,
    generationConfig: { temperature: 0.7, maxOutputTokens: 4096 }
  };
  const toolPayload = Object.assign({}, base, { tools: [{ functionDeclarations: SERVER_TOOL_DECLARATIONS }] });

  if (mode === "search") {
    const attempts = [
      [{ google_search: {} }, { functionDeclarations: SERVER_TOOL_DECLARATIONS }],
      [{ google_search: {} }],
      [{ google_search_retrieval: {} }]
    ];
    for (let i = 0; i < attempts.length; i++) {
      const r = await callGemini(cfg, Object.assign({}, base, { tools: attempts[i] }));
      if (r.ok) return { result: r, notice: "" };
      const msg = geminiErrorText(r);
      const problem = r.status === 400 || r.status === 403 || r.status === 404 ||
        /google.?search|grounding|unknown name|invalid.*tool|tool.*not supported|not supported.*tool/i.test(msg);
      if (!problem) return { result: r, notice: "" };
    }
    const fallback = await callGemini(cfg, toolPayload);
    return { result: fallback, notice: "مش مدعوم: البحث في جوجل مش متاح للموديل الحالي، دي إجابة عادية من غير بحث." };
  }
  const r = await callGemini(cfg, toolPayload);
  return { result: r, notice: "" };
}

// ---------------------------------------------------------------------------
// تنفيذ الأدوات على السيرفر
// ---------------------------------------------------------------------------
function intlOffsetMinutes(date, timeZone) {
  try {
    const dtf = new Intl.DateTimeFormat("en-US", {
      timeZone: timeZone, hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
    const parts = dtf.formatToParts(date);
    const map = {};
    parts.forEach(function (p) { if (p.type !== "literal") map[p.type] = p.value; });
    const asUTC = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day),
      Number(map.hour) === 24 ? 0 : Number(map.hour), Number(map.minute), Number(map.second));
    return Math.round((asUTC - date.getTime()) / 60000);
  } catch (e) {
    return 0;
  }
}

function nowForZone(timeZone) {
  const now = new Date();
  try {
    const tzOffset = intlOffsetMinutes(now, timeZone);
    const machineOffset = -now.getTimezoneOffset();
    return new Date(now.getTime() + (tzOffset - machineOffset) * 60000);
  } catch (e) {
    return now;
  }
}

function dayStartIso(timeZone) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timeZone, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(now);
  const map = {};
  parts.forEach(function (p) { if (p.type !== "literal") map[p.type] = p.value; });
  let guess = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), 0, 0, 0);
  const offset = intlOffsetMinutes(new Date(guess), timeZone);
  guess = guess - offset * 60000;
  return new Date(guess).toISOString();
}

function trimResultForStore(name, result) {
  if (!result || typeof result !== "object") return result;
  const copy = {};
  Object.keys(result).forEach(function (k) {
    if (k === "image_data_url" || k === "bytes" || k === "download_url") return;
    copy[k] = result[k];
  });
  return copy;
}

async function executeToolOnServer(cfg, chatId, call) {
  const name = call && call.name;
  const args = call && call.args && typeof call.args === "object" ? call.args : {};
  if (SERVER_TOOL_NAMES.indexOf(name) === -1) {
    return { ok: false, result: null, files: [], error: "الأداة " + name + " مش مدعومة على تليجرام" };
  }
  const files = [];
  let memoryRows = [];
  let currentMemory = core.normalizeMemory(null);
  if (name === "remember_fact") {
    memoryRows = await getMemoryRows(cfg, chatId);
    currentMemory = core.rowsToMemory(memoryRows);
  }
  const ctx = {
    now: nowForZone(cfg.timezone),
    timezone: cfg.timezone,
    fetch: function (url, opts) { return fetchWithTimeout(url, opts || {}, cfg.timeoutMs); },
    download: function (spec) {
      files.push(spec);
      return { url: "telegram-document:" + spec.filename };
    },
    remember: function (patch) {
      const upd = core.applyMemoryUpdate(currentMemory, patch, new Date().toISOString());
      currentMemory = upd.memory;
      return upd;
    }
  };
  let result;
  try {
    result = await core.runApprovedTool({ name: name, args: args }, ctx);
  } catch (e) {
    return { ok: false, result: null, files: [], error: e && e.message ? String(e.message) : "التنفيذ فشل" };
  }
  if (name === "remember_fact") {
    try {
      const savedMem = await replaceMemoryRows(cfg, chatId, core.memoryToRows(currentMemory));
      if (!savedMem) console.error("[telegram] memory save failed chat=" + chatId);
    } catch (e) {
      console.error("[telegram] memory save failed: " + (e && e.message ? e.message : e));
    }
  }
  return { ok: true, result: result, files: files, error: "" };
}

function telegramVerificationLine(tool, verification) {
  const line = verification && verification.line ? String(verification.line) : "";
  if (!line) return "";
  if (tool === "remember_fact") {
    return line.replace(/افتح لوحة «الذاكرة» وهتلاقيها/g, "هفضل فاكرها في المحادثات الجاية");
  }
  if (tool === "create_file") {
    return line.replace(/اضغط «نزّل تاني» أو افتحه من التنزيل/g, "الملف اتبعت تحت كمستند");
  }
  return line;
}

function confirmationText(tool, result, verification) {
  const base = result && result.message ? String(result.message) : "تم التنفيذ";
  const vline = telegramVerificationLine(tool, verification);
  if (!vline) return base;
  const mark = verification && verification.verified === false ? "⚠ " : "✅ ";
  let text = base + "\n" + mark + vline;
  if (verification && verification.verified === false && verification.fallback) {
    text += "\n" + verification.fallback;
  }
  return text;
}

// ---------------------------------------------------------------------------
// الموافقة وأزرارها
// ---------------------------------------------------------------------------
function summarizeArgsForUser(tool, args) {
  args = args && typeof args === "object" ? args : {};
  if (tool === "create_file") {
    const name = args.filename ? String(args.filename) : "ملف";
    const fmt = args.format ? " (" + String(args.format) + ")" : "";
    const firstLine = typeof args.content === "string" ? args.content.replace(/\s+/g, " ").trim().slice(0, 80) : "";
    return "الملف: " + name + fmt + (firstLine ? "\nأول سطر: " + firstLine : "");
  }
  if (tool === "remember_fact") {
    const parts = [];
    if (args.name) parts.push("الاسم: " + String(args.name).slice(0, 80));
    if (args.fact) parts.push("معلومة: " + String(args.fact).slice(0, 160));
    return parts.join("\n");
  }
  return core.summarizeArgs(args);
}

async function sendApprovalPrompt(cfg, chatId, pendingId, tool, args) {
  const label = core.TOOLS[tool] && core.TOOLS[tool].label ? core.TOOLS[tool].label : tool;
  const details = summarizeArgsForUser(tool, args);
  const lines = ["تكنو عايز ينفّذ: " + label];
  if (details) lines.push(details);
  lines.push("اضغط ✅ عشان ينفّذ أو ❌ عشان يلغي.");
  await sendMessage(cfg, chatId, lines.join("\n"), {
    inline_keyboard: [[
      { text: "✅ يلا يا تكنو", callback_data: "a:" + pendingId },
      { text: "❌ لأ", callback_data: "r:" + pendingId }
    ]]
  });
}

// ---------------------------------------------------------------------------
// الصوت: تنزيل من تليجرام + تفريغ بـ Gemini (نفس وضع transcribe)
// ---------------------------------------------------------------------------
function normalizeAudioMime(mime, filePath) {
  let m = typeof mime === "string" ? mime.toLowerCase().split(";")[0].trim() : "";
  if (!m) {
    const ext = /\.([a-z0-9]+)(?:\?|$)/i.exec(String(filePath || ""));
    m = ext ? (AUDIO_MIME_BY_EXT[ext[1].toLowerCase()] || "") : "";
  }
  if (m === "audio/mp3") m = "audio/mpeg";
  return m;
}

async function transcribeAudio(cfg, mimeType, base64Data) {
  const payload = {
    contents: [{
      role: "user",
      parts: [
        { inlineData: { mimeType: mimeType, data: base64Data } },
        { text: TRANSCRIBE_PROMPT }
      ]
    }],
    generationConfig: { temperature: 0.1, maxOutputTokens: 1024 }
  };
  const r = await callGemini(cfg, payload);
  if (!r.ok) throw new Error(geminiErrorText(r));
  const cand = r.data && r.data.candidates && r.data.candidates[0];
  const text = chatApi.partsText ? chatApi.partsText(cand) : "";
  if (!text) throw new Error("مش قادر أسمع التسجيل، جرّب تسجيل تاني");
  return text;
}

async function voiceToText(cfg, voice) {
  const fileId = voice && typeof voice.file_id === "string" ? voice.file_id : "";
  if (!fileId) throw new Error("مفيش تسجيل صوتي");
  const duration = typeof voice.duration === "number" ? voice.duration : 0;
  if (duration > MAX_VOICE_SECONDS) {
    throw new Error("التسجيل طويل أوي (" + duration + " ثانية)، خليه أقل من " + Math.round(MAX_VOICE_SECONDS / 60) + " دقايق وجرّب تاني");
  }
  const gf = await tgApi(cfg, "getFile", { file_id: fileId });
  const filePath = gf && gf.result && typeof gf.result.file_path === "string" ? gf.result.file_path : "";
  if (!filePath) throw new Error("مش قادر أوصل للتسجيل");
  let r;
  try {
    r = await fetchWithTimeout(TG_API.replace("/bot", "/file/bot") + cfg.token + "/" + filePath, {}, cfg.timeoutMs);
  } catch (e) {
    throw new Error("تنزيل التسجيل اتأخر، جرّب تاني");
  }
  if (!r.ok) throw new Error("تنزيل التسجيل فشل، جرّب تاني");
  let bytes;
  if (typeof r.arrayBuffer === "function") bytes = new Uint8Array(await r.arrayBuffer());
  else if (typeof r.buffer === "function") bytes = new Uint8Array(await r.buffer());
  else throw new Error("مش قادر أقرا التسجيل");
  if (!bytes.length) throw new Error("التسجيل فاضي");
  if (bytes.length > 6000000) throw new Error("التسجيل كبير أوي، جرّب تسجيل أقصر");
  const mime = normalizeAudioMime(voice.mime_type, filePath);
  if (SUPPORTED_AUDIO_TYPES.indexOf(mime) === -1) {
    throw new Error("نوع التسجيل ده مش مدعوم");
  }
  const b64 = core.bytesToBase64(bytes);
  return await transcribeAudio(cfg, mime, b64);
}

// ---------------------------------------------------------------------------
// المحادثة
// ---------------------------------------------------------------------------
function displayName(from) {
  if (!from || typeof from !== "object") return "";
  const first = typeof from.first_name === "string" ? from.first_name.trim() : "";
  const last = typeof from.last_name === "string" ? from.last_name.trim() : "";
  const full = (first + " " + last).trim();
  if (full) return full.slice(0, 80);
  if (typeof from.username === "string" && from.username.trim()) return ("@" + from.username.trim()).slice(0, 80);
  return "";
}

function limitMessage(limit) {
  return "وصلت لحد الرسايل اليومية (" + limit + " رسالة). استنى لبكرة وجرّب تاني.";
}

function welcomeText(user) {
  const hi = user && user.name ? "أهلاً يا " + user.name + " 👋" : "أهلاً بيك في تكنو 👋";
  return [
    hi,
    "أنا تكنو، مساعدك بالعربي. اكتبلي أي حاجة أو ابعتلي رسالة صوتية.",
    "عندي أدوات: الوقت، الحساب، تحويل الوحدات، ويكيبيديا، حفظ معلومات في الذاكرة، وإنشاء ملفات TXT/HTML/CSV.",
    "الملفات والذاكرة مش بتتنفذ غير لما تضغط «✅ يلا يا تكنو».",
    "الأوامر: /help للأوضاع والمساعدة."
  ].join("\n");
}

function helpText(limit) {
  return [
    "تكنو على تليجرام 🤖",
    "اكتب سؤالك أو ابعت فويس وأنا أرد عليك.",
    "• الوقت والتاريخ: /mode للتبديل بين الأوضاع",
    "• الأوضاع: /fast سريع (الافتراضي)، /think تفكير، /search بحث، /code كود",
    "• /mode يعرض الوضع الحالي",
    "الأدوات: الوقت، الحساب، تحويل الوحدات، ويكيبيديا، حفظ معلومة في الذاكرة، إنشاء ملف (يتشغل بعد زر ✅ يلا يا تكنو).",
    "الحد اليومي: " + limit + " رسالة لكل مستخدم."
  ].join("\n");
}

async function handleCommand(cfg, chatId, user, rawText) {
  const parts = rawText.split(/\s+/);
  const cmd = parts[0].toLowerCase().replace(/@.*$/, "");
  const arg = parts.slice(1).join(" ").trim().toLowerCase();
  if (cmd === "/start") {
    await sendMessage(cfg, chatId, welcomeText(user));
    return;
  }
  if (cmd === "/help") {
    await sendMessage(cfg, chatId, helpText(cfg.dailyLimit));
    return;
  }
  if (cmd === "/mode") {
    if (!arg) {
      await sendMessage(cfg, chatId,
        "الوضع الحالي: " + core.chatModeLabel(user.mode) + "\n" +
        "غيّره بـ: /fast أو /think أو /search أو /code");
      return;
    }
    if (!core.isChatMode(arg)) {
      await sendMessage(cfg, chatId, "الوضع مش معروف. الأوضاع: fast / think / search / code");
      return;
    }
    const saved = await updateUser(cfg, chatId, { mode: arg });
    if (!saved.ok) {
      await sendMessage(cfg, chatId, "مش قادر أحفظ الوضع دلوقتي، جرّب تاني بعد شوية.");
      return;
    }
    user.mode = arg;
    await sendMessage(cfg, chatId, "تمام، الوضع بقى: " + core.chatModeLabel(arg));
    return;
  }
  const shortcuts = { "/fast": "fast", "/think": "think", "/search": "search", "/code": "code" };
  if (shortcuts[cmd]) {
    const mode = shortcuts[cmd];
    const savedMode = await updateUser(cfg, chatId, { mode: mode });
    if (!savedMode.ok) {
      await sendMessage(cfg, chatId, "مش قادر أحفظ الوضع دلوقتي، جرّب تاني بعد شوية.");
      return;
    }
    user.mode = mode;
    await sendMessage(cfg, chatId, "تمام، الوضع بقى: " + core.chatModeLabel(mode));
    return;
  }
  await sendMessage(cfg, chatId, "الأمر ده مش معروف. اكتب /help عشان تشوف الأوامر.");
}

async function runModelTurn(cfg, chatId, mode, history, memory, depth) {
  if (depth > 3) return;
  const contents = core.buildGeminiContents(history, { maxEntries: 40 });
  if (!contents.length) return;
  const memoryBlock = core.formatMemoryForPrompt(memory);
  const systemText = buildSystemPrompt(mode, memoryBlock, "");
  const { result, notice } = await requestGemini(cfg, mode, systemText, contents);
  if (!result.ok) {
    throw new Error(geminiErrorText(result));
  }
  const parsed = parseCandidate(result.data);
  if (parsed.blocked) {
    const msg = "الموديل رفض الرد على الرسالة دي، جرّب تصيغها بطريقة تانية.";
    await insertMessage(cfg, chatId, { role: "assistant", text: msg }).catch(function () {});
    await sendMessage(cfg, chatId, msg);
    return;
  }

  let reply = parsed.text;
  if (notice) reply = notice + (reply ? "\n\n" + reply : "");

  if (!parsed.toolCalls.length) {
    if (!reply) {
      await sendMessage(cfg, chatId, "الموديل رجع رد فاضي، جرّب تاني.");
      return;
    }
    await insertMessage(cfg, chatId, { role: "assistant", text: reply });
    await sendMessage(cfg, chatId, reply);
    return;
  }

  if (reply) {
    await insertMessage(cfg, chatId, { role: "assistant", text: reply });
    await sendMessage(cfg, chatId, reply);
  }

  const autoCalls = [];
  const approvalCalls = [];
  parsed.toolCalls.forEach(function (tc) {
    if (SERVER_TOOL_NAMES.indexOf(tc.name) === -1) autoCalls.push(tc);
    else if (core.TOOLS[tc.name] && core.TOOLS[tc.name].effect) approvalCalls.push(tc);
    else autoCalls.push(tc);
  });

  const nextHistory = history.slice();
  if (reply) nextHistory.push({ role: "assistant", text: reply });

  for (let i = 0; i < autoCalls.length; i++) {
    const tc = autoCalls[i];
    const callMsg = { role: "tool_call", name: tc.name, args: tc.args || {} };
    if (tc.id) callMsg.id = tc.id;
    if (tc.thoughtSignature) callMsg.thoughtSignature = tc.thoughtSignature;
    await insertMessage(cfg, chatId, callMsg);
    nextHistory.push(callMsg);

    const out = await executeToolOnServer(cfg, chatId, tc);
    const resultObj = out.ok ? out.result : { error: out.error || "التنفيذ فشل" };
    const verification = out.ok
      ? (resultObj && resultObj.verification ? resultObj.verification : core.verifyToolResult(tc.name, resultObj))
      : core.verifyToolResult(tc.name, resultObj);
    const toolResultMsg = {
      role: "tool_result",
      name: tc.name,
      ok: out.ok,
      result: trimResultForStore(tc.name, resultObj),
      verification: verification
    };
    if (tc.id) toolResultMsg.id = tc.id;
    if (!out.ok) toolResultMsg.error = out.error;
    await insertMessage(cfg, chatId, toolResultMsg);
    nextHistory.push(toolResultMsg);
  }

  for (let i = 0; i < approvalCalls.length; i++) {
    const tc = approvalCalls[i];
    // استدعاء معلّق: بنخزنه من غير توقيع عشان لما النتيجة ترجع بعدين تتبعت كنص عادي
    // وتشتغل مع كل إصدارات Gemini من غير مشكلة thought_signature.
    const callMsg = { role: "tool_call", name: tc.name, args: tc.args || {} };
    await insertMessage(cfg, chatId, callMsg);
    nextHistory.push(callMsg);
    const row = await createPending(cfg, chatId, tc.name, tc.args || {});
    await sendApprovalPrompt(cfg, chatId, row.id, tc.name, tc.args || {});
  }

  if (autoCalls.length) {
    await runModelTurn(cfg, chatId, mode, nextHistory, memory, depth + 1);
  }
}

async function runPendingTool(cfg, chatId, row, pendingId) {
  const tool = row.tool;
  const args = row.args && typeof row.args === "object" ? row.args : {};
  const out = await executeToolOnServer(cfg, chatId, { name: tool, args: args });
  const resultObj = out.ok ? out.result : { error: out.error || "التنفيذ فشل" };
  const verification = out.ok
    ? (resultObj && resultObj.verification ? resultObj.verification : core.verifyToolResult(tool, resultObj))
    : core.verifyToolResult(tool, resultObj);

  if (out.ok) {
    const files = out.files || [];
    for (let i = 0; i < files.length; i++) {
      try {
        await sendDocument(cfg, chatId, files[i]);
      } catch (e) {
        console.error("[telegram] document send failed: " + (e && e.message ? e.message : e));
      }
    }
    const stored = trimResultForStore(tool, resultObj);
    await insertMessage(cfg, chatId, {
      role: "tool_result", name: tool, ok: true, result: stored, verification: verification
    });
    await finishPending(cfg, pendingId, "done");
    const reply = confirmationText(tool, resultObj, verification);
    await insertMessage(cfg, chatId, { role: "assistant", text: reply });
    await sendMessage(cfg, chatId, reply);
    return;
  }

  const errResult = { error: resultObj.error || "التنفيذ فشل" };
  await insertMessage(cfg, chatId, {
    role: "tool_result", name: tool, ok: false, result: errResult, error: errResult.error, verification: verification
  });
  await finishPending(cfg, pendingId, "error");
  const errText = String(errResult.error || "التنفيذ فشل");
  const reply = (errText.indexOf("مش ") === 0 ? errText : "مش متأكد: " + errText) +
    (verification && verification.fallback ? "\n" + verification.fallback : "");
  await insertMessage(cfg, chatId, { role: "assistant", text: reply });
  await sendMessage(cfg, chatId, reply);
}

async function handleMessage(cfg, msg) {
  const chatId = msg && msg.chat && typeof msg.chat.id === "number" ? msg.chat.id : Number(msg && msg.chat && msg.chat.id);
  if (!isFinite(chatId)) return;
  const user = await ensureUser(cfg, chatId, msg.from || {});
  const rawText = typeof msg.text === "string" ? msg.text.trim() : "";
  if (rawText && rawText.charAt(0) === "/") {
    await handleCommand(cfg, chatId, user, rawText);
    return;
  }

  let userText = "";
  if (msg.voice) {
    await sendMessage(cfg, chatId, "🎤 بسمع تسجيلك...");
    try {
      userText = (await voiceToText(cfg, msg.voice)).trim();
    } catch (e) {
      await sendMessage(cfg, chatId, (e && e.message) ? String(e.message) : "مش قادر أسمع التسجيل، جرّب تاني");
      return;
    }
  } else if (rawText) {
    userText = rawText;
  } else {
    await sendMessage(cfg, chatId, "أنا بفهم الرسايل النصية والرسايل الصوتية دلوقتي. ابعتلي نص أو فويس.");
    return;
  }

  if (!userText) {
    await sendMessage(cfg, chatId, "التسجيل كان فاضي، جرّب تاني.");
    return;
  }
  if (userText.length > cfg.maxChars) {
    await sendMessage(cfg, chatId,
      "الرسالة طويلة أوي (" + userText.length + " حرف، الحد " + cfg.maxChars + " حرف). اختصرها وجرّب تاني.");
    return;
  }

  const startIso = dayStartIso(cfg.timezone);
  const used = await countTodayUserMessages(cfg, chatId, startIso);
  if (used >= cfg.dailyLimit) {
    await sendMessage(cfg, chatId, limitMessage(cfg.dailyLimit));
    return;
  }

  await insertMessage(cfg, chatId, { role: "user", text: userText });
  const history = await getHistory(cfg, chatId);
  const memoryRows = await getMemoryRows(cfg, chatId);
  const memory = core.rowsToMemory(memoryRows);
  await runModelTurn(cfg, chatId, user.mode, history, memory, 0);
}

async function handleCallback(cfg, cq) {
  const callbackId = cq && typeof cq.id === "string" ? cq.id : "";
  const data = cq && typeof cq.data === "string" ? cq.data : "";
  const withMessage = cq.message || {};
  const chatId = withMessage.chat && withMessage.chat.id != null ? Number(withMessage.chat.id) : NaN;
  const messageId = withMessage.message_id;
  const m = /^([ar]):([0-9a-fA-F-]{8,40})$/.exec(data);
  if (!m || !isFinite(chatId)) {
    await answerCallbackQuery(cfg, callbackId, "زر غير معروف");
    return;
  }
  const action = m[1];
  const pendingId = m[2];
  const row = await getPending(cfg, pendingId);
  if (!row || Number(row.chat_id) !== chatId) {
    await answerCallbackQuery(cfg, callbackId, "الطلب ده مش موجود أو مش بتاعك");
    await removeKeyboard(cfg, chatId, messageId);
    return;
  }
  if (row.status !== "pending") {
    await answerCallbackQuery(cfg, callbackId, "الطلب ده اتقرر قبل كده");
    await removeKeyboard(cfg, chatId, messageId);
    return;
  }

  if (action === "r") {
    const claimed = await claimPending(cfg, pendingId, "rejected");
    if (!claimed.length) {
      await answerCallbackQuery(cfg, callbackId, "الطلب ده اتقرر قبل كده");
      await removeKeyboard(cfg, chatId, messageId);
      return;
    }
    await answerCallbackQuery(cfg, callbackId, "تمام، اتلغت");
    await removeKeyboard(cfg, chatId, messageId);
    const tool = row.tool;
    const verification = core.verifyToolResult(tool, { error: "المستخدم رفض التنفيذ" });
    await insertMessage(cfg, chatId, {
      role: "tool_result", name: tool, ok: false,
      result: { error: "المستخدم رفض التنفيذ" }, error: "المستخدم رفض التنفيذ", verification: verification
    });
    const reply = "تمام، مش هعملها.";
    await insertMessage(cfg, chatId, { role: "assistant", text: reply });
    await sendMessage(cfg, chatId, reply);
    return;
  }

  const claimed = await claimPending(cfg, pendingId, "approved");
  if (!claimed.length) {
    await answerCallbackQuery(cfg, callbackId, "الطلب ده اتقرر قبل كده");
    await removeKeyboard(cfg, chatId, messageId);
    return;
  }
  await answerCallbackQuery(cfg, callbackId, "تمام، يلا ✅");
  await removeKeyboard(cfg, chatId, messageId);
  await runPendingTool(cfg, chatId, row, pendingId);
}

module.exports = async function handler(req, res) {
  if (!req || req.method !== "POST") {
    res.status(405).json({ error: "الطريقة غير مسموحة" });
    return;
  }
  const cfg = readConfig();

  if (cfg.webhookSecret) {
    const got = headerValue(req.headers, "x-telegram-bot-api-secret-token");
    if (!safeEqual(got, cfg.webhookSecret)) {
      res.status(401).json({ ok: false, error: "unauthorized" });
      return;
    }
  }

  if (!cfg.token) {
    console.error("[telegram] missing TELEGRAM_BOT_TOKEN");
    res.status(500).json({ error: "مفيش توكن: ضيف TELEGRAM_BOT_TOKEN في Environment Variables على Vercel" });
    return;
  }
  if (!cfg.geminiKey) {
    console.error("[telegram] missing GEMINI_API_KEY");
    res.status(500).json({ error: "مفيش مفتاح: ضيف GEMINI_API_KEY في Environment Variables على Vercel" });
    return;
  }
  if (!cfg.supabaseUrl || !cfg.supabaseKey) {
    console.error("[telegram] missing supabase config");
    res.status(500).json({ error: "ناقص SUPABASE_URL أو SUPABASE_SERVICE_ROLE_KEY في Environment Variables على Vercel" });
    return;
  }

  let update = req.body;
  if (typeof update === "string") {
    try { update = JSON.parse(update); } catch (e) { update = null; }
  }
  if (!update || typeof update !== "object") {
    res.status(400).json({ ok: false, error: "body مش JSON صالح" });
    return;
  }

  try {
    if (update.callback_query) {
      await handleCallback(cfg, update.callback_query);
    } else if (update.message) {
      const msg = update.message;
      const chatId = msg.chat && msg.chat.id;
      try {
        await handleMessage(cfg, msg);
      } catch (e) {
        console.error("[telegram] message error chat=" + chatId + ": " + (e && e.stack ? e.stack : e));
        if (chatId != null) {
          try {
            await sendMessage(cfg, chatId, "حصل خطأ مؤقت عندي، جرّب تاني بعد شوية.");
          } catch (e2) {}
        }
      }
    }
  } catch (e) {
    console.error("[telegram] update error: " + (e && e.stack ? e.stack : e));
  }
  res.status(200).json({ ok: true });
};

// تصدير أجزاء للاختبارات والاستخدام الداخلي
module.exports.SERVER_TOOL_NAMES = SERVER_TOOL_NAMES;
module.exports._internals = {
  splitMessage: splitMessage,
  limitMessage: limitMessage,
  dayStartIso: dayStartIso,
  readConfig: readConfig,
  safeEqual: safeEqual,
  summarizeArgsForUser: summarizeArgsForUser,
  normalizeAudioMime: normalizeAudioMime
};
