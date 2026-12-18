// تكنو — النواة المشتركة بين الواجهة والسيرفر
// نفس الملف بيشتغل في المتصفح (window.TechnoCore) وفي Node (require)
// فيه: تعريف الأدوات، تنفيذها، قاعدة الموافقة، الذاكرة، السجل، تحليل المعادلات، الصوت.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TechnoCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MAX_FILE_CHARS = 120000;
  var MAX_FACTS = 30;
  var APPROVAL_SEAL = "techno-approved-by-user";

  // ---------------------------------------------------------------------------
  // أدوات مساعدة عامة
  // ---------------------------------------------------------------------------
  var AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
  var FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

  function normalizeDigits(s) {
    return String(s)
      .replace(/[٠-٩]/g, function (d) { return String(AR_DIGITS.indexOf(d)); })
      .replace(/[۰-۹]/g, function (d) { return String(FA_DIGITS.indexOf(d)); })
      .replace(/٫/g, ".")
      .replace(/٬/g, "");
  }

  function truncate(s, n) {
    s = String(s == null ? "" : s);
    return s.length > n ? s.slice(0, n - 1) + "…" : s;
  }

  function utf8Length(s) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(s).length;
    if (typeof Buffer !== "undefined") return Buffer.byteLength(s, "utf8");
    return unescape(encodeURIComponent(s)).length;
  }

  function formatNumber(n) {
    if (!isFinite(n)) return String(n);
    if (Math.abs(n) < 1e-12) n = 0;
    var r = Number(n.toPrecision(12));
    if (Number.isInteger(r)) return String(r);
    var s = r.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
    return s;
  }

  // ---------------------------------------------------------------------------
  // 1) الوقت والتاريخ
  // ---------------------------------------------------------------------------
  var AR_WEEKDAYS = ["الأحد", "الاتنين", "التلات", "الأربع", "الخميس", "الجمعة", "السبت"];
  var AR_MONTHS = [
    "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
    "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"
  ];

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function getDateTime(now, timeZone) {
    var d = now instanceof Date ? now : (now ? new Date(now) : new Date());
    if (isNaN(d.getTime())) d = new Date();
    var tz = timeZone || "";
    if (!tz) {
      try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { tz = ""; }
    }
    var y = d.getFullYear(), mo = d.getMonth() + 1, da = d.getDate();
    var hh = d.getHours(), mm = d.getMinutes();
    var h12 = hh % 12; if (h12 === 0) h12 = 12;
    var ampm = hh < 12 ? "ص" : "م";
    var weekday = AR_WEEKDAYS[d.getDay()];
    var monthName = AR_MONTHS[mo - 1];
    return {
      iso: d.toISOString(),
      date: y + "-" + pad2(mo) + "-" + pad2(da),
      time: pad2(hh) + ":" + pad2(mm),
      weekday: weekday,
      weekday_index: d.getDay(),
      day: da,
      month: mo,
      month_name: monthName,
      year: y,
      hour: hh,
      minute: mm,
      utc_offset_minutes: -d.getTimezoneOffset(),
      timezone: tz || "مش متأكد من المنطقة الزمنية",
      formatted: weekday + " " + da + " " + monthName + " " + y + "، " + h12 + ":" + pad2(mm) + " " + ampm
    };
  }

  // ---------------------------------------------------------------------------
  // 2) الحسابات — محلل معادلات آمن (من غير eval)
  // ---------------------------------------------------------------------------
  var MATH_FUNCS = {
    sqrt: function (x) { return Math.sqrt(x); },
    abs: function (x) { return Math.abs(x); },
    round: function (x) { return Math.round(x); },
    floor: function (x) { return Math.floor(x); },
    ceil: function (x) { return Math.ceil(x); },
    sin: function (x) { return Math.sin(x); },
    cos: function (x) { return Math.cos(x); },
    tan: function (x) { return Math.tan(x); },
    ln: function (x) { return Math.log(x); },
    log: function (x) { return Math.log(x) / Math.LN10; },
    exp: function (x) { return Math.exp(x); }
  };
  var MATH_CONSTS = { pi: Math.PI, e: Math.E };

  function tokenizeMath(input) {
    var s = normalizeDigits(input)
      .replace(/×/g, "*")
      .replace(/÷/g, "/")
      .replace(/−/g, "-")
      .replace(/[,\s]/g, "");
    var tokens = [];
    var i = 0;
    while (i < s.length) {
      var c = s[i];
      if (/[0-9.]/.test(c)) {
        var j = i;
        while (j < s.length && /[0-9.]/.test(s[j])) j++;
        var raw = s.slice(i, j);
        if (raw.split(".").length > 2) throw new Error("رقم غير صالح في المعادلة");
        var num = Number(raw);
        if (!isFinite(num)) throw new Error("رقم غير صالح في المعادلة");
        tokens.push({ t: "num", v: num });
        i = j;
      } else if (/[a-zA-Z]/.test(c)) {
        var k = i;
        while (k < s.length && /[a-zA-Z]/.test(s[k])) k++;
        tokens.push({ t: "name", v: s.slice(i, k).toLowerCase() });
        i = k;
      } else if ("+-*/^()%".indexOf(c) >= 0) {
        tokens.push({ t: "op", v: c });
        i++;
      } else {
        throw new Error("فيه رمز مش مفهوم في المعادلة");
      }
    }
    return tokens;
  }

  function evaluateExpression(input) {
    if (typeof input !== "string" || !input.trim()) throw new Error("اكتب معادلة الأول");
    if (input.length > 300) throw new Error("المعادلة طويلة أوي");
    var tokens = tokenizeMath(input);
    if (!tokens.length) throw new Error("اكتب معادلة الأول");
    var pos = 0;

    function peek() { return tokens[pos]; }
    function take() { return tokens[pos++]; }
    function isOp(tk, ch) { return tk && tk.t === "op" && tk.v === ch; }
    function expectOp(ch) {
      var tk = take();
      if (!isOp(tk, ch)) throw new Error("المعادلة ناقصة أو فيها قوس مش مقفول");
    }

    function parsePrimary() {
      var tk = take();
      if (!tk) throw new Error("المعادلة ناقصة");
      if (tk.t === "num") return tk.v;
      if (tk.t === "op" && tk.v === "(") {
        var v = parseExpr();
        expectOp(")");
        return v;
      }
      if (tk.t === "name") {
        if (isOp(peek(), "(")) {
          take();
          var arg = parseExpr();
          expectOp(")");
          var fn = MATH_FUNCS[tk.v];
          if (!fn) throw new Error("دالة مش معروفة: " + tk.v);
          return fn(arg);
        }
        if (Object.prototype.hasOwnProperty.call(MATH_CONSTS, tk.v)) return MATH_CONSTS[tk.v];
        throw new Error("اسم مش معروف في المعادلة: " + tk.v);
      }
      throw new Error("المعادلة فيها حاجة مش مفهومة");
    }

    function parsePostfix() {
      var v = parsePrimary();
      while (isOp(peek(), "%")) {
        take();
        v = v / 100;
      }
      return v;
    }

    function parsePower() {
      var left = parsePostfix();
      if (isOp(peek(), "^")) {
        take();
        var right = parseUnary();
        return Math.pow(left, right);
      }
      return left;
    }

    function parseUnary() {
      var tk = peek();
      if (isOp(tk, "-")) { take(); return -parseUnary(); }
      if (isOp(tk, "+")) { take(); return parseUnary(); }
      return parsePower();
    }

    function parseTerm() {
      var v = parseUnary();
      while (peek() && peek().t === "op" && (peek().v === "*" || peek().v === "/")) {
        var op = take().v;
        var rhs = parseUnary();
        if (op === "*") v = v * rhs;
        else {
          if (rhs === 0) throw new Error("القسمة على صفر مش ممكنة");
          v = v / rhs;
        }
      }
      return v;
    }

    function parseExpr() {
      var v = parseTerm();
      while (peek() && peek().t === "op" && (peek().v === "+" || peek().v === "-")) {
        var op = take().v;
        var rhs = parseTerm();
        v = op === "+" ? v + rhs : v - rhs;
      }
      return v;
    }

    var result = parseExpr();
    if (pos < tokens.length) throw new Error("المعادلة فيها حاجة زيادة أو ناقصة");
    if (typeof result !== "number" || !isFinite(result)) throw new Error("الناتج مش رقم صالح");
    return {
      expression: input.trim(),
      normalized: normalizeDigits(input).replace(/\s+/g, ""),
      result: result,
      formatted: formatNumber(result)
    };
  }

  // ---------------------------------------------------------------------------
  // 3) تحويل الوحدات
  // ---------------------------------------------------------------------------
  var UNIT_CATEGORIES = {
    length: {
      base: "m",
      units: {
        m: 1, meter: 1, meters: 1, "متر": 1, km: 1000, kilometer: 1000, kilometers: 1000, "كم": 1000,
        cm: 0.01, centimeter: 0.01, "سم": 0.01, mm: 0.001, "مم": 0.001,
        mi: 1609.344, mile: 1609.344, miles: 1609.344, "ميل": 1609.344,
        yd: 0.9144, yard: 0.9144, ft: 0.3048, foot: 0.3048, feet: 0.3048, "قدم": 0.3048,
        in: 0.0254, inch: 0.0254, inches: 0.0254, "بوصة": 0.0254
      }
    },
    weight: {
      base: "kg",
      units: {
        kg: 1, kilogram: 1, kilograms: 1, "كجم": 1, "كيلو": 1,
        g: 0.001, gram: 0.001, grams: 0.001, "جم": 0.001, "جرام": 0.001,
        mg: 0.000001, "ملجم": 0.000001,
        ton: 1000, tonne: 1000, "طن": 1000,
        lb: 0.45359237, pound: 0.45359237, pounds: 0.45359237, "رطل": 0.45359237,
        oz: 0.028349523125, ounce: 0.028349523125, "أونصة": 0.028349523125
      }
    },
    volume: {
      base: "l",
      units: {
        l: 1, liter: 1, litre: 1, "لتر": 1,
        ml: 0.001, milliliter: 0.001, "مل": 0.001,
        gal: 3.785411784, gallon: 3.785411784, "جالون": 3.785411784,
        qt: 0.946352946, cup: 0.2365882365,
        floz: 0.0295735295625
      }
    },
    data: {
      base: "b",
      units: {
        b: 1, byte: 1, bytes: 1, "بايت": 1,
        kb: 1024, mb: 1048576, gb: 1073741824, tb: 1099511627776
      }
    },
    time: {
      base: "s",
      units: {
        s: 1, sec: 1, second: 1, "ثانية": 1, "ثواني": 1,
        min: 60, minute: 60, "دقيقة": 60, "دقائق": 60,
        h: 3600, hr: 3600, hour: 3600, "ساعة": 3600, "ساعات": 3600,
        day: 86400, "يوم": 86400, "أيام": 86400,
        week: 604800, "أسبوع": 604800
      }
    }
  };

  var TEMP_UNITS = {
    c: 1, celsius: 1, "°c": 1, "مئوية": 1, "سيليزيوس": 1,
    f: 1, fahrenheit: 1, "°f": 1, "فهرنهايت": 1,
    k: 1, kelvin: 1, "كلفن": 1
  };

  function tempKey(u) {
    u = String(u || "").trim().toLowerCase();
    if (!TEMP_UNITS[u]) return "";
    if (u === "f" || u === "fahrenheit" || u === "°f" || u === "فهرنهايت") return "f";
    if (u === "k" || u === "kelvin" || u === "كلفن") return "k";
    return "c";
  }

  function convertUnits(value, from, to) {
    var v = Number(value);
    if (!isFinite(v)) throw new Error("القيمة مش رقم صالح");
    var fromRaw = String(from || "").trim().toLowerCase();
    var toRaw = String(to || "").trim().toLowerCase();
    if (!fromRaw || !toRaw) throw new Error("اكتب الوحدة الأصلية والوحدة المطلوبة");

    var tf = tempKey(fromRaw), tt = tempKey(toRaw);
    if (tf && tt) {
      var c;
      if (tf === "c") c = v;
      else if (tf === "f") c = (v - 32) * 5 / 9;
      else c = v - 273.15;
      var out;
      if (tt === "c") out = c;
      else if (tt === "f") out = c * 9 / 5 + 32;
      else out = c + 273.15;
      out = Number(out.toPrecision(12));
      return {
        value: v, from: from, to: to, result: out,
        formatted: formatNumber(v) + " " + from + " = " + formatNumber(out) + " " + to
      };
    }

    var fromInfo = null, toInfo = null;
    Object.keys(UNIT_CATEGORIES).forEach(function (cat) {
      var u = UNIT_CATEGORIES[cat].units;
      if (Object.prototype.hasOwnProperty.call(u, fromRaw)) fromInfo = { cat: cat, factor: u[fromRaw] };
      if (Object.prototype.hasOwnProperty.call(u, toRaw)) toInfo = { cat: cat, factor: u[toRaw] };
    });
    if (!fromInfo || !toInfo) throw new Error("مش متأكد من الوحدة دي، جرّب وحدة معروفة زي km أو kg أو c");
    if (fromInfo.cat !== toInfo.cat) throw new Error("مش متأكد إزاي أحوّل من " + from + " لـ " + to);

    var res = v * fromInfo.factor / toInfo.factor;
    res = Number(res.toPrecision(12));
    return {
      value: v, from: from, to: to, result: res,
      formatted: formatNumber(v) + " " + from + " = " + formatNumber(res) + " " + to
    };
  }

  // ---------------------------------------------------------------------------
  // 4) إنشاء ملف (TXT / HTML / CSV) — فيها أثر: تنزيل للمستخدم
  // ---------------------------------------------------------------------------
  var FILE_FORMATS = {
    txt: { mimeType: "text/plain", label: "نص TXT" },
    html: { mimeType: "text/html", label: "صفحة HTML" },
    csv: { mimeType: "text/csv", label: "جدول CSV" }
  };

  function sanitizeFilename(name, format, defaultBase) {
    var base = String(name || "").trim();
    base = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ");
    base = base.replace(/\.{2,}/g, " ");
    base = base.replace(/\s+/g, " ").trim();
    base = base.replace(/^[.\s]+/, "").trim();
    base = base.replace(/\.(txt|html|csv|md|wav|mp3|ogg|png|jpg|jpeg|webp|gif)$/i, "");
    if (base.length > 70) base = base.slice(0, 70).trim();
    if (!base) base = defaultBase || "techno-file";
    return base + "." + format;
  }

  function wrapHtml(content, title) {
    if (/<html[\s>]/i.test(content)) return content;
    var safeTitle = String(title || "ملف تكنو").replace(/[<>&]/g, "");
    return [
      "<!DOCTYPE html>",
      '<html lang="ar" dir="rtl">',
      "<head>",
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      "<title>" + safeTitle + "</title>",
      "<style>body{font-family:'Segoe UI',Tahoma,sans-serif;line-height:1.9;max-width:780px;margin:32px auto;padding:0 18px;color:#1d1d1d;background:#fff}h1,h2{line-height:1.5}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:8px;text-align:right}code{background:#f2f2f2;padding:2px 5px;border-radius:4px}</style>",
      "</head>",
      "<body>",
      content,
      "</body>",
      "</html>"
    ].join("\n");
  }

  function prepareFile(args) {
    args = args && typeof args === "object" ? args : {};
    var format = String(args.format || "").trim().toLowerCase();
    if (!format) {
      var m = /\.(txt|html|csv)$/i.exec(String(args.filename || ""));
      format = m ? m[1].toLowerCase() : "txt";
    }
    if (!Object.prototype.hasOwnProperty.call(FILE_FORMATS, format)) {
      throw new Error("مش متأكد من نوع الملف: " + format + " — المسموح txt أو html أو csv");
    }
    var content = typeof args.content === "string" ? args.content.trim() : "";
    if (!content) throw new Error("مفيش محتوى للملف");
    if (content.length > MAX_FILE_CHARS) throw new Error("الملف أكبر من الحد المسموح");
    var filename = sanitizeFilename(args.filename, format);
    if (format === "html") content = wrapHtml(content, filename.replace(/\.html$/i, ""));
    if (format === "csv" && content.charCodeAt(0) !== 0xFEFF) content = "\uFEFF" + content;
    return {
      filename: filename,
      format: format,
      mimeType: FILE_FORMATS[format].mimeType,
      content: content,
      size_bytes: utf8Length(content)
    };
  }

  // ---------------------------------------------------------------------------
  // 4.5) ملف صوتي من نص (Gemini TTS) — الناتج WAV بينزل زي أي ملف
  // ---------------------------------------------------------------------------
  var TTS_DEFAULT_VOICE = "Kore";
  var TTS_MAX_CHARS = 2000;
  var TTS_DEFAULT_RATE = 24000;
  var TTS_VOICES = ["Kore", "Puck", "Charon", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"];

  function bytesToBase64(bytes) {
    bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
    var s = "";
    for (var i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  }

  function base64ToBytes(b64) {
    var s = String(b64 || "").replace(/\s+/g, "");
    if (!s) return new Uint8Array(0);
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(s, "base64"));
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function parseSampleRate(mimeType, fallback) {
    var m = /rate\s*=\s*(\d+)/i.exec(String(mimeType || ""));
    var r = m ? Number(m[1]) : 0;
    if (r > 0) return r;
    if (fallback === 0) return 0;
    return fallback || TTS_DEFAULT_RATE;
  }

  function isWavBytes(bytes) {
    return bytes && bytes.length > 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45;
  }

  // بيلف PCM 16-bit little-endian mono في هيدر WAV قياسي (44 بايت)
  function pcm16ToWav(pcm, sampleRate) {
    sampleRate = sampleRate || TTS_DEFAULT_RATE;
    var bytes = pcm instanceof Uint8Array ? pcm : new Uint8Array(pcm || []);
    var dataLen = bytes.length - (bytes.length % 2);
    var buffer = new ArrayBuffer(44 + dataLen);
    var view = new DataView(buffer);
    function writeString(offset, str) {
      for (var i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    }
    writeString(0, "RIFF");
    view.setUint32(4, 36 + dataLen, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);          // PCM
    view.setUint16(22, 1, true);          // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, dataLen, true);
    var out = new Uint8Array(buffer);
    out.set(bytes.subarray(0, dataLen), 44);
    return out;
  }

  // بياخد رد Gemini TTS الخام ويرجّع بايتات WAV جاهزة، أو يرمي خطأ صريح
  function prepareAudioFromTts(geminiData) {
    var cand = geminiData && geminiData.candidates && geminiData.candidates[0];
    var parts = (cand && cand.content && cand.content.parts) || [];
    var inline = null;
    var texts = [];
    parts.forEach(function (p) {
      if (!p || typeof p !== "object") return;
      if (p.inlineData && typeof p.inlineData.data === "string" && p.inlineData.data) {
        if (!inline) inline = p.inlineData;
      }
      if (typeof p.text === "string" && p.text.trim()) texts.push(p.text.trim());
    });
    if (!inline) {
      var why = "";
      if (geminiData && geminiData.promptFeedback && geminiData.promptFeedback.blockReason) {
        why = " (" + geminiData.promptFeedback.blockReason + ")";
      } else if (cand && cand.finishReason && cand.finishReason !== "STOP") {
        why = " (" + cand.finishReason + ")";
      } else if (texts.length) {
        why = " (" + truncate(texts.join(" "), 80) + ")";
      }
      throw new Error("مش متأكد: Gemini رجّع رد من غير صوت" + why);
    }
    var mime = String(inline.mimeType || "").toLowerCase();
    var raw = base64ToBytes(inline.data);
    if (!raw.length) throw new Error("مش متأكد: الصوت اللي رجع من Gemini فاضي");
    if (/wav/.test(mime) || isWavBytes(raw)) {
      return {
        bytes: raw,
        mimeType: "audio/wav",
        sourceMimeType: inline.mimeType || "audio/wav",
        sampleRate: parseSampleRate(mime, 0) || null,
        duration_seconds: null
      };
    }
    if (/l16|pcm|audio\//.test(mime)) {
      var rate = parseSampleRate(mime, TTS_DEFAULT_RATE);
      var dataLen = raw.length - (raw.length % 2);
      return {
        bytes: pcm16ToWav(raw, rate),
        mimeType: "audio/wav",
        sourceMimeType: inline.mimeType || "",
        sampleRate: rate,
        duration_seconds: Number((dataLen / (rate * 2)).toFixed(2))
      };
    }
    throw new Error("مش مدعوم: الصوت رجع بصيغة مش معروفة (" + (inline.mimeType || "بدون نوع") + ")");
  }

  function prepareAudioRequest(args) {
    args = args && typeof args === "object" ? args : {};
    var text = typeof args.text === "string" ? args.text.trim() : "";
    if (!text) throw new Error("اكتب النص اللي عايز أحوّله لصوت");
    if (text.length > TTS_MAX_CHARS) {
      throw new Error("النص طويل أوي على الصوت (" + text.length + " حرف، الحد " + TTS_MAX_CHARS + ")");
    }
    var voice = typeof args.voice === "string" ? args.voice.trim() : "";
    if (!voice) voice = TTS_DEFAULT_VOICE;
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(voice)) {
      throw new Error("مش مدعوم: اسم الصوت «" + truncate(voice, 30) + "» مش صالح");
    }
    var filename = sanitizeFilename(args.filename, "wav", "techno-audio");
    return { text: text, voice: voice, filename: filename };
  }

  // ---------------------------------------------------------------------------
  // 4.6) صورة من وصف أو تعديل صورة مرفقة (Gemini image) — تتعرض وتنزل
  // ---------------------------------------------------------------------------
  var IMAGE_MAX_CHARS = 1500;
  var IMAGE_TYPES = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"];

  function normalizeImageMime(mimeType) {
    var m = String(mimeType || "").toLowerCase().split(";")[0].trim();
    if (m === "image/jpg") m = "image/jpeg";
    return m;
  }

  function imageExtFor(mimeType) {
    var m = normalizeImageMime(mimeType);
    if (m === "image/jpeg") return "jpg";
    if (m === "image/webp") return "webp";
    if (m === "image/gif") return "gif";
    return "png";
  }

  function prepareImageRequest(args) {
    args = args && typeof args === "object" ? args : {};
    var prompt = typeof args.prompt === "string" ? args.prompt.trim() : "";
    if (!prompt) throw new Error("اكتب وصف الصورة أو أمر التعديل");
    if (prompt.length > IMAGE_MAX_CHARS) {
      throw new Error("الوصف طويل أوي (" + prompt.length + " حرف، الحد " + IMAGE_MAX_CHARS + ")");
    }
    var editAttached = args.edit_attached === true || args.edit_attached === "true";
    var base = sanitizeFilename(args.filename, "png", "techno-image").replace(/\.png$/i, "");
    return { prompt: prompt, edit_attached: editAttached, base: base };
  }

  // بياخد رد Gemini للصور ويرجّع الصورة، أو يرمي «مش مدعوم»/«مش متأكد» صريح
  function prepareImageFromGemini(geminiData, model) {
    var cand = geminiData && geminiData.candidates && geminiData.candidates[0];
    var parts = (cand && cand.content && cand.content.parts) || [];
    var inline = null;
    var texts = [];
    parts.forEach(function (p) {
      if (!p || typeof p !== "object") return;
      if (typeof p.text === "string" && p.text.trim()) texts.push(p.text.trim());
      if (!inline && p.inlineData && typeof p.inlineData.data === "string" && p.inlineData.data) inline = p.inlineData;
    });
    if (!inline) {
      var blockReason = geminiData && geminiData.promptFeedback && geminiData.promptFeedback.blockReason;
      var finish = cand && cand.finishReason;
      if (blockReason || (finish && /SAFETY|PROHIBITED|BLOCKLIST|IMAGE_SAFETY/i.test(String(finish)))) {
        throw new Error("مش متأكد: الموديل رفض يولّد الصورة دي (" + (blockReason || finish) + ")");
      }
      var extra = texts.length ? " (" + truncate(texts.join(" "), 80) + ")" : "";
      throw new Error("مش مدعوم: الموديل " + (model || "الصور") + " ما رجّعش صورة" + extra);
    }
    var mime = normalizeImageMime(inline.mimeType);
    if (!/^image\//.test(mime)) {
      throw new Error("مش مدعوم: اللي رجع من Gemini مش صورة (" + (inline.mimeType || "بدون نوع") + ")");
    }
    var clean = String(inline.data).replace(/\s+/g, "");
    var bytes = base64ToBytes(clean);
    if (!bytes.length) throw new Error("مش متأكد: الصورة اللي رجعت من Gemini فاضية");
    return { bytes: bytes, mimeType: mime, data_base64: clean };
  }

  function isSupportedImageType(mimeType) {
    return IMAGE_TYPES.indexOf(normalizeImageMime(mimeType)) !== -1;
  }

  // ---------------------------------------------------------------------------
  // 5) الذاكرة المحلية
  // ---------------------------------------------------------------------------
  function normalizeMemory(raw) {
    var name = "";
    var facts = [];
    if (raw && typeof raw === "object") {
      if (typeof raw.name === "string") name = raw.name.trim().slice(0, 80);
      var list = Array.isArray(raw.facts) ? raw.facts : [];
      list.forEach(function (f) {
        var text = typeof f === "string" ? f : (f && typeof f.text === "string" ? f.text : "");
        var at = (f && typeof f === "object" && typeof f.at === "string") ? f.at : "";
        text = text.trim().slice(0, 300);
        if (text && !facts.some(function (x) { return x.text === text; })) {
          facts.push({ text: text, at: at });
        }
      });
    }
    return { name: name, facts: facts.slice(-MAX_FACTS) };
  }

  function applyMemoryUpdate(memory, patch, nowIso) {
    var m = normalizeMemory(memory);
    var changed = false;
    if (patch && typeof patch.name === "string" && patch.name.trim()) {
      var nm = patch.name.trim().slice(0, 80);
      if (nm !== m.name) { m.name = nm; changed = true; }
    }
    if (patch && typeof patch.fact === "string" && patch.fact.trim()) {
      var ft = patch.fact.trim().slice(0, 300);
      var exists = m.facts.some(function (x) { return x.text.toLowerCase() === ft.toLowerCase(); });
      if (!exists) {
        m.facts.push({ text: ft, at: nowIso || new Date().toISOString() });
        if (m.facts.length > MAX_FACTS) m.facts = m.facts.slice(-MAX_FACTS);
        changed = true;
      }
    }
    return { memory: m, changed: changed };
  }

  function formatMemoryForPrompt(memory) {
    var m = normalizeMemory(memory);
    var lines = [];
    if (m.name) lines.push("الاسم: " + m.name);
    m.facts.forEach(function (f) { lines.push("- " + f.text); });
    if (!lines.length) return "";
    return "معلومات محفوظة عن المستخدم في متصفحه (استخدمها لما تفيد، ولو اتغيرت خد بكلام المستخدم الجديد):\n" + lines.join("\n");
  }

  // ---------------------------------------------------------------------------
  // 6) ويكيبيديا (من غير مفاتيح)
  // ---------------------------------------------------------------------------
  async function wikipediaLookup(query, fetchFn) {
    var q = String(query || "").trim();
    if (!q) throw new Error("اكتب كلمة تبحث عنها");
    var f = fetchFn || (typeof fetch !== "undefined" ? fetch : null);
    if (!f) throw new Error("البحث مش متاح في البيئة دي");
    var searchUrl = "https://ar.wikipedia.org/w/api.php?action=query&list=search&srsearch=" +
      encodeURIComponent(q) + "&srlimit=1&format=json&origin=*";
    var r = await f(searchUrl);
    if (!r.ok) throw new Error("ويكيبيديا مردتش دلوقتي");
    var data = await r.json();
    var hit = data && data.query && data.query.search && data.query.search[0];
    if (!hit) {
      return { found: false, message: "مش متأكد: مفيش نتيجة واضحة في ويكيبيديا لـ «" + q + "»" };
    }
    var title = hit.title;
    var pageUrl = "https://ar.wikipedia.org/wiki/" + encodeURIComponent(title);
    var extract = "";
    try {
      var r2 = await f("https://ar.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(title));
      if (r2.ok) {
        var s = await r2.json();
        extract = (s && (s.extract || s.description)) || "";
        if (s && s.content_urls && s.content_urls.desktop && s.content_urls.desktop.page) {
          pageUrl = s.content_urls.desktop.page;
        }
      }
    } catch (e) {}
    if (!extract) {
      return { found: false, message: "مش متأكد: لقيت صفحة «" + title + "» بس مفيش ملخص واضح" };
    }
    return {
      found: true,
      title: title,
      extract: extract.slice(0, 900),
      url: pageUrl,
      source: "ويكيبيديا العربية",
      note: "ده ملخص من ويكيبيديا وممكن يكون ناقص أو قديم — لو المعلومة مهمة اتأكد من مصدر تاني"
    };
  }

  // ---------------------------------------------------------------------------
  // 7) تعريف الأدوات للـ Gemini
  // ---------------------------------------------------------------------------
  var TOOLS = {
    get_datetime: {
      label: "معرفة الوقت والتاريخ",
      effect: false,
      description: "يرجع التاريخ والوقت الحاليين بتوقيت المستخدم (اليوم، الساعة، المنطقة الزمنية)."
    },
    calculate: {
      label: "حساب معادلة",
      effect: false,
      description: "يحسب معادلة رياضية بدقة. يدعم + - * / ^ والأقواس والدوال sqrt, abs, round, floor, ceil, sin, cos, tan, ln, log, exp والثوابت pi و e والنسبة المئوية % (مثال: 15% من 200 = 200*15%). الزوايا بالراديان."
    },
    convert_units: {
      label: "تحويل وحدات",
      effect: false,
      description: "يحوّل بين وحدات الطول (m, km, cm, mm, mi, yd, ft, in)، الوزن (kg, g, mg, ton, lb, oz)، الحرارة (c, f, k)، الحجم (l, ml, gal, qt, cup, floz)، البيانات (b, kb, mb, gb, tb)، الوقت (s, min, h, day, week)."
    },
    create_file: {
      label: "إنشاء ملف للتنزيل",
      effect: true,
      description: "ينشئ ملف جاهز للتنزيل باسم ومحتوى كاملين. الأنواع المسموحة: txt أو html أو csv. استخدمه لما المستخدم يطلب ملف أو جدول أو صفحة ينزّلها."
    },
    create_audio: {
      label: "إنشاء ملف صوتي",
      effect: true,
      description: "يولّد ملف صوتي WAV من نص (عربي أو أي لغة) بصوت بشري عن طريق Gemini TTS وينزّله للمستخدم. استخدمه لما المستخدم يطلب صوت أو تسجيل أو ملف يتسمع أو تعليق صوتي."
    },
    create_image: {
      label: "إنشاء صورة",
      effect: true,
      description: "يولّد صورة جديدة من وصف بالعربي (أو أي لغة) عن طريق Gemini، أو يعدّل صورة بعتها المستخدم في الشات لو edit_attached=true (زي «خلي السما بنفسجي» أو «احذف اللافتة»). الصورة بتتعرض في الشات وبتنزل."
    },
    remember_fact: {
      label: "حفظ معلومة في الذاكرة",
      effect: true,
      description: "يحفظ اسم المستخدم أو حقيقة قالها عنه عشان تفضل محفوظة في المتصفح للمحادثات الجاية. استخدمه لما المستخدم يقول اسمه أو يقول «افتكر إن…»."
    },
    wikipedia_lookup: {
      label: "بحث في ويكيبيديا",
      effect: false,
      description: "يبحث في ويكيبيديا العربية عن موضوع ويرجع ملخص قصير مع اللينك. لو مفيش نتيجة بيقول إنه مش متأكد."
    }
  };

  var TOOL_DECLARATIONS = [
    {
      name: "get_datetime",
      description: TOOLS.get_datetime.description,
      parameters: { type: "OBJECT", properties: {} }
    },
    {
      name: "calculate",
      description: TOOLS.calculate.description,
      parameters: {
        type: "OBJECT",
        properties: {
          expression: { type: "STRING", description: "المعادلة الرياضية، مثال: (12+5)*3 أو sqrt(144)" }
        },
        required: ["expression"]
      }
    },
    {
      name: "convert_units",
      description: TOOLS.convert_units.description,
      parameters: {
        type: "OBJECT",
        properties: {
          value: { type: "NUMBER", description: "القيمة المطلوب تحويلها" },
          from: { type: "STRING", description: "الوحدة الأصلية، مثال: km" },
          to: { type: "STRING", description: "الوحدة المطلوبة، مثال: mi" }
        },
        required: ["value", "from", "to"]
      }
    },
    {
      name: "create_file",
      description: TOOLS.create_file.description,
      parameters: {
        type: "OBJECT",
        properties: {
          filename: { type: "STRING", description: "اسم الملف من غير مسار" },
          format: { type: "STRING", description: "txt أو html أو csv", enum: ["txt", "html", "csv"] },
          content: { type: "STRING", description: "محتوى الملف كامل" }
        },
        required: ["format", "content"]
      }
    },
    {
      name: "create_audio",
      description: TOOLS.create_audio.description,
      parameters: {
        type: "OBJECT",
        properties: {
          text: { type: "STRING", description: "النص اللي هيتقال في الصوت زي ما هو، بالعربي أو بأي لغة، من غير شرح أو علامات" },
          filename: { type: "STRING", description: "اسم الملف من غير امتداد (اختياري)" },
          voice: { type: "STRING", description: "اسم صوت من أصوات Gemini (اختياري، الافتراضي Kore؛ أمثلة: Puck, Charon, Fenrir, Aoede)" }
        },
        required: ["text"]
      }
    },
    {
      name: "create_image",
      description: TOOLS.create_image.description,
      parameters: {
        type: "OBJECT",
        properties: {
          prompt: { type: "STRING", description: "وصف الصورة المطلوبة أو أمر تعديل الصورة المرفقة، بنفس كلام المستخدم" },
          filename: { type: "STRING", description: "اسم الملف من غير امتداد (اختياري)" },
          edit_attached: { type: "BOOLEAN", description: "true لو المستخدم عايز يعدّل الصورة اللي بعتها في رسالته" }
        },
        required: ["prompt"]
      }
    },
    {
      name: "remember_fact",
      description: TOOLS.remember_fact.description,
      parameters: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING", description: "اسم المستخدم لو ذكره" },
          fact: { type: "STRING", description: "الحقيقة اللي عايز تفتكرها عن المستخدم" }
        }
      }
    },
    {
      name: "wikipedia_lookup",
      description: TOOLS.wikipedia_lookup.description,
      parameters: {
        type: "OBJECT",
        properties: {
          query: { type: "STRING", description: "الموضوع المطلوب البحث عنه" }
        },
        required: ["query"]
      }
    }
  ];

  function isKnownTool(name) {
    return typeof name === "string" && Object.prototype.hasOwnProperty.call(TOOLS, name);
  }

  // ---------------------------------------------------------------------------
  // 8) قاعدة الموافقة: مفيش أي أداة بتتنفذ قبل ضغطة «يلا يا تكنو»
  // ---------------------------------------------------------------------------
  function approvalDecision(call) {
    if (!call || typeof call.name !== "string" || !isKnownTool(call.name)) {
      return {
        status: "blocked",
        requiresApproval: false,
        effect: false,
        label: "أداة غير معروفة",
        reason: "الأداة دي مش معروفة عند تكنو، مش هتتنفذ"
      };
    }
    return {
      status: "pending_approval",
      requiresApproval: true,
      effect: !!TOOLS[call.name].effect,
      label: TOOLS[call.name].label
    };
  }

  function requiresApproval(name) {
    return isKnownTool(name);
  }

  // ---------------------------------------------------------------------------
  // 9) تنفيذ الأدوات (لازم يمر من runApprovedTool بعد الموافقة)
  // ---------------------------------------------------------------------------
  async function executeToolRaw(name, args, ctx) {
    if (!ctx || ctx.approval !== APPROVAL_SEAL) {
      throw new Error("الأداة مش هتتنفذ قبل تأكيد المستخدم «يلا يا تكنو»");
    }
    if (!isKnownTool(name)) throw new Error("أداة غير معروفة: " + name);
    args = args && typeof args === "object" ? args : {};

    if (name === "get_datetime") {
      return getDateTime(ctx.now, ctx.timezone);
    }

    if (name === "calculate") {
      return evaluateExpression(typeof args.expression === "string" ? args.expression : String(args.expression || ""));
    }

    if (name === "convert_units") {
      return convertUnits(args.value, args.from, args.to);
    }

    if (name === "create_file") {
      var spec = prepareFile(args);
      if (typeof ctx.download !== "function") throw new Error("التنزيل مش متاح في البيئة دي");
      var dl = ctx.download(spec);
      return {
        filename: spec.filename,
        format: spec.format,
        mimeType: spec.mimeType,
        size_bytes: spec.size_bytes,
        message: "الملف جاهز: " + spec.filename + " (" + spec.size_bytes + " بايت)",
        download_url: dl && dl.url ? dl.url : null
      };
    }

    if (name === "create_audio") {
      var audioReq = prepareAudioRequest(args);
      if (typeof ctx.synthesize !== "function") throw new Error("توليد الصوت مش متاح في البيئة دي");
      var audio;
      try {
        audio = await ctx.synthesize(audioReq);
      } catch (err) {
        throw new Error(err && err.message ? String(err.message) : "مش متأكد: الصوت ما اتولدش");
      }
      if (!audio || typeof audio !== "object" || audio.error) {
        throw new Error(audio && audio.error ? String(audio.error) : "مش متأكد: الصوت ما اتولدش");
      }
      var audioBytes = audio.bytes instanceof Uint8Array ? audio.bytes : (audio.bytes ? new Uint8Array(audio.bytes) : new Uint8Array(0));
      if (audioBytes.length <= 44) throw new Error("مش متأكد: الملف الصوتي رجع فاضي أو ناقص");
      if (typeof ctx.download !== "function") throw new Error("التنزيل مش متاح في البيئة دي");
      var audioSpec = {
        filename: audioReq.filename,
        format: "wav",
        mimeType: "audio/wav",
        bytes: audioBytes,
        size_bytes: audioBytes.length
      };
      var adl = ctx.download(audioSpec);
      return {
        filename: audioSpec.filename,
        format: "wav",
        mimeType: "audio/wav",
        voice: audioReq.voice,
        model: audio.model || null,
        sample_rate: audio.sampleRate || null,
        duration_seconds: typeof audio.duration_seconds === "number" ? audio.duration_seconds : null,
        size_bytes: audioSpec.size_bytes,
        message: "الملف الصوتي جاهز: " + audioSpec.filename + " (" + audioSpec.size_bytes + " بايت)",
        download_url: adl && adl.url ? adl.url : null
      };
    }

    if (name === "create_image") {
      var imgReq = prepareImageRequest(args);
      if (typeof ctx.generateImage !== "function") throw new Error("توليد الصور مش متاح في البيئة دي");
      var sourceImage = null;
      if (imgReq.edit_attached) {
        sourceImage = typeof ctx.getAttachedImage === "function" ? ctx.getAttachedImage() : null;
        if (!sourceImage || !sourceImage.data || !sourceImage.mimeType) {
          throw new Error("مش متأكد: مفيش صورة مرفقة في رسالتك أعدّلها");
        }
      }
      var img;
      try {
        img = await ctx.generateImage({
          prompt: imgReq.prompt,
          filename: imgReq.base + ".png",
          edit_attached: imgReq.edit_attached,
          image: sourceImage
        });
      } catch (err) {
        throw new Error(err && err.message ? String(err.message) : "مش متأكد: الصورة ما اتولدتش");
      }
      if (!img || typeof img !== "object" || img.error) {
        throw new Error(img && img.error ? String(img.error) : "مش متأكد: الصورة ما اتولدتش");
      }
      var imgBytes = img.bytes instanceof Uint8Array ? img.bytes : (img.bytes ? new Uint8Array(img.bytes) : new Uint8Array(0));
      if (imgBytes.length <= 32) throw new Error("مش متأكد: الصورة رجعت فاضية أو ناقصة");
      if (typeof ctx.download !== "function") throw new Error("التنزيل مش متاح في البيئة دي");
      var imgMime = normalizeImageMime(img.mimeType) || "image/png";
      if (!/^image\//.test(imgMime)) imgMime = "image/png";
      var imgExt = imageExtFor(imgMime);
      var imgFilename = imgReq.base + "." + imgExt;
      var imgSpec = {
        filename: imgFilename,
        format: imgExt,
        mimeType: imgMime,
        bytes: imgBytes,
        size_bytes: imgBytes.length
      };
      var idl = ctx.download(imgSpec);
      var imgB64 = typeof img.data_base64 === "string" && img.data_base64 ? img.data_base64 : bytesToBase64(imgBytes);
      return {
        filename: imgFilename,
        format: imgExt,
        mimeType: imgMime,
        edited: !!sourceImage,
        model: img.model || null,
        size_bytes: imgSpec.size_bytes,
        message: (sourceImage ? "الصورة المعدلة جاهزة: " : "الصورة جاهزة: ") + imgFilename + " (" + imgSpec.size_bytes + " بايت)",
        download_url: idl && idl.url ? idl.url : null,
        image_data_url: "data:" + imgMime + ";base64," + imgB64
      };
    }

    if (name === "remember_fact") {
      if (typeof ctx.remember !== "function") throw new Error("الذاكرة مش متاحة في البيئة دي");
      var patch = {};
      if (typeof args.name === "string" && args.name.trim()) patch.name = args.name.trim();
      if (typeof args.fact === "string" && args.fact.trim()) patch.fact = args.fact.trim();
      if (!patch.name && !patch.fact) throw new Error("مفيش حاجة أحفظها");
      var upd = ctx.remember(patch);
      var saved = [];
      if (patch.name) saved.push("اسمك " + patch.name);
      if (patch.fact) saved.push(patch.fact);
      var msg = (upd && upd.changed === false ? "دي محفوظة عندي بالفعل: " : "حفظت: ") + saved.join("، ");
      return { saved: true, changed: !!(upd && upd.changed), message: msg, memory: upd ? upd.memory : null };
    }

    if (name === "wikipedia_lookup") {
      return await wikipediaLookup(args.query, ctx.fetch);
    }

    throw new Error("أداة غير معروفة: " + name);
  }

  // كل أداة بترجع نتيجتها ومعاها سطر «تحقق» جاهز
  async function executeTool(name, args, ctx) {
    var result = await executeToolRaw(name, args, ctx);
    return attachVerification(name, result);
  }

  // المسار الوحيد المسموح لتنفيذ أي أداة: بعد قرار المستخدم بالموافقة
  async function runApprovedTool(call, ctx) {
    var decision = approvalDecision(call);
    if (decision.status !== "pending_approval") {
      throw new Error(decision.reason || "الأداة مش مسموحة");
    }
    var inner = {};
    if (ctx && typeof ctx === "object") {
      Object.keys(ctx).forEach(function (k) { inner[k] = ctx[k]; });
    }
    inner.approval = APPROVAL_SEAL;
    return executeTool(call.name, call.args || {}, inner);
  }

  // ---------------------------------------------------------------------------
  // 9.5) خطوة «تحقق» بعد كل أداة
  // كل نتيجة أداة بيتربط بيها سطر قصير بالعامية بيقول للمستخدم إزاي يتأكد
  // إن النتيجة اشتغلت؛ ولو الأداة ما أنتجتش نتيجة تبقى «مش متأكد» مع خطوة بديلة.
  // ---------------------------------------------------------------------------
  var VERIFY_FALLBACK = "جرّب تاني أو اعمل الخطوة بإيدك، ومتقولش إنها تمّت غير لما تشوف النتيجة";

  function verifyFallback(name) {
    if (name === "get_datetime") return "بص على ساعة جهازك أو اسأل تاني عن الوقت";
    if (name === "calculate") return "راجع كتابة المعادلة وجرّب تاني، أو احسبها على الآلة الحاسبة";
    if (name === "convert_units") return "اتأكد من أسماء الوحدتين (زي km أو kg أو c) وجرّب تاني";
    if (name === "create_file") return "اضغط «نزّل تاني»، أو اطلب الملف تاني بمحتوى أقصر";
    if (name === "create_audio") return "جرّب اسم صوت تاني (زي Kore أو Puck) أو قصّر النص، ولو لسه مش مدعوم متقولش إن الصوت اتولد";
    if (name === "create_image") return "جرّب وصف أقصر أو أوضح، أو ارفع صورة تانية، ولو لسه مش مدعوم متقولش إن الصورة اتولدت";
    if (name === "remember_fact") return "افتح لوحة «الذاكرة» وقول «افتكر إن…» تاني";
    if (name === "wikipedia_lookup") return "جرّب تكتب الموضوع بكلمات تانية، أو دوّر في مصدر تاني";
    return VERIFY_FALLBACK;
  }

  function verifyToolResult(name, result) {
    function uncertain(why, alt) {
      return {
        status: "uncertain",
        verified: false,
        line: "مش متأكد: " + why,
        fallback: alt || verifyFallback(name)
      };
    }
    function verified(line) {
      return { status: "verified", verified: true, line: line, fallback: "" };
    }

    if (!isKnownTool(name)) return uncertain("الأداة دي مش معروفة عند تكنو");
    if (!result || typeof result !== "object") {
      return uncertain("الأداة ما أنتجتش أي نتيجة");
    }
    if (typeof result.error === "string" && result.error) {
      if ((name === "create_audio" || name === "create_image") && /مش مدعوم|مش متأكد/.test(result.error)) {
        return {
          status: "uncertain",
          verified: false,
          line: result.error,
          fallback: verifyFallback(name)
        };
      }
      return uncertain("الأداة ما أنتجتش نتيجة (" + truncate(result.error, 120) + ")");
    }

    if (name === "get_datetime") {
      if (!result.formatted || !result.date || !result.time) return uncertain("الوقت رجع ناقص");
      return verified("الوقت رجع " + result.formatted + " — قارنه بساعة جهازك");
    }

    if (name === "calculate") {
      if (typeof result.result !== "number" || !isFinite(result.result) || !result.formatted) {
        return uncertain("الحساب ما رجّعش رقم صالح");
      }
      return verified("الحساب نتيجته " + result.formatted + " — جرّب تعيده بنفسك على الآلة الحاسبة");
    }

    if (name === "convert_units") {
      if (typeof result.result !== "number" || !isFinite(result.result) || !result.formatted) {
        return uncertain("التحويل ما رجّعش رقم صالح");
      }
      return verified("التحويل نتيجته " + result.formatted + " — اعمل التحويل بالعكس؛ المفروض يرجعك لنفس الرقم");
    }

    if (name === "create_file") {
      if (!result.filename || !(result.size_bytes > 0)) {
        return uncertain("الملف مش باين إنه اتولد");
      }
      if (!result.download_url) {
        return uncertain("الملف اتجهّز بس مفيش لينك تنزيل");
      }
      return verified("الملف اتولد: " + result.filename + " وحجمه " + result.size_bytes + " بايت — اضغط «نزّل تاني» أو افتحه من التنزيل");
    }

    if (name === "create_audio") {
      if (!result.filename || !(result.size_bytes > 44)) {
        return uncertain("الملف الصوتي مش باين إنه اتولد");
      }
      if (!result.download_url) {
        return uncertain("الملف الصوتي اتجهّز بس مفيش لينك تنزيل");
      }
      var dur = result.duration_seconds ? (" ومده حوالي " + result.duration_seconds + " ثانية") : "";
      return verified("الملف الصوتي اتولد: " + result.filename + " وحجمه " + result.size_bytes + " بايت" + dur + " — اضغط «نزّل الصوت تاني» واسمعه");
    }

    if (name === "create_image") {
      if (!result.filename || !(result.size_bytes > 32)) {
        return uncertain("الصورة مش باينة إنها اتولدت");
      }
      if (!result.download_url) {
        return uncertain("الصورة اتجهّزت بس مفيش لينك تنزيل");
      }
      var editedNote = result.edited ? " (معدلة من صورتك)" : "";
      return verified("الصورة اتولدت: " + result.filename + " وحجمها " + result.size_bytes + " بايت" + editedNote + " — اضغط «نزّل الصورة تاني» أو افتحها من التنزيل");
    }

    if (name === "remember_fact") {
      if (result.saved !== true) return uncertain("الذاكرة ما أكدتش إن الحقيقة اتحفظت");
      return verified((result.message || "اتحفظت") + " — افتح لوحة «الذاكرة» وهتلاقيها");
    }

    if (name === "wikipedia_lookup") {
      if (result.found !== true || !result.extract) {
        var why = String(result.message || "ويكيبيديا ما رجّعتش ملخص واضح").replace(/^مش متأكد[:\s]*/, "");
        return uncertain(why);
      }
      var src = "ويكيبيديا رجّعت مصدر: «" + result.title + "»";
      if (result.url) src += " — " + result.url;
      return verified(src + " — افتح اللينك واقرا الملخص بنفسك");
    }

    return uncertain("مفيش قاعدة تحقق للأداة دي");
  }

  // سطر يتبان في بطاقة الموافقة قبل التنفيذ: إيه اللي هنتأكد منه بعد ما تشغّل
  function verificationPlan(name) {
    if (name === "get_datetime") return "نتأكد إن التاريخ والوقت رجعوا كاملين ونقارنهم بساعة جهازك";
    if (name === "calculate") return "نتأكد إن الحساب رجّع رقم صالح ونعرض الناتج عشان تراجعه";
    if (name === "convert_units") return "نتأكد إن التحويل رجّع رقم صالح ونعرض الناتج عشان تراجعه";
    if (name === "create_file") return "نتأكد إن الملف اتولد باسمه وحجمه أكبر من صفر وفيه لينك تنزيل";
    if (name === "create_audio") return "نتأكد إن الملف الصوتي اتولد باسمه وحجمه أكبر من صفر وفيه لينك تنزيل يتسمع";
    if (name === "create_image") return "نتأكد إن الصورة اتولدت باسمها وحجمها أكبر من صفر وفيه لينك تنزيل وتتعرض في الشات";
    if (name === "remember_fact") return "نتأكد إن الحقيقة اتحفظت في الذاكرة وهتلاقيها في لوحة «الذاكرة»";
    if (name === "wikipedia_lookup") return "نتأكد إن ويكيبيديا رجّعت ملخص ومصدر (لينك) تقدر تفتحه";
    return "نتأكد إن الأداة رجّعت نتيجة؛ ولو ما أنتجتش نتيجة نقول «مش متأكد» ونديك خطوة بديلة";
  }

  function attachVerification(name, result) {
    var v = verifyToolResult(name, result);
    if (result && typeof result === "object") result.verification = v;
    return result;
  }

  // ---------------------------------------------------------------------------
  // 10) السجل (اللي اتعمل)
  // ---------------------------------------------------------------------------
  function summarizeArgs(args) {
    if (!args || typeof args !== "object") return "";
    try {
      return truncate(JSON.stringify(args), 160);
    } catch (e) {
      return "";
    }
  }

  function summarizeResult(name, result) {
    if (!result) return "";
    if (name === "get_datetime") return result.formatted || "";
    if (name === "calculate") return (result.expression || "") + " = " + (result.formatted || "");
    if (name === "convert_units") return result.formatted || "";
    if (name === "create_file") return result.message || "";
    if (name === "create_audio") return result.message || "";
    if (name === "create_image") return result.message || "";
    if (name === "remember_fact") return result.message || "";
    if (name === "wikipedia_lookup") {
      return result.found ? ("ملخص من ويكيبيديا: " + result.title) : (result.message || "مش متأكد");
    }
    return truncate(JSON.stringify(result), 160);
  }

  function makeActivityEntry(call, outcome, opts) {
    opts = opts || {};
    var name = call && typeof call.name === "string" ? call.name : "unknown";
    var tool = isKnownTool(name) ? TOOLS[name] : null;
    var status = outcome && outcome.status ? outcome.status : (outcome && outcome.ok ? "ok" : "error");
    var summary = outcome && outcome.summary ? outcome.summary : "";
    var verification = outcome && outcome.verification && typeof outcome.verification === "object" ? outcome.verification : null;
    return {
      id: opts.id || ("act_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7)),
      at: opts.at || new Date().toISOString(),
      tool: name,
      label: tool ? tool.label : "أداة غير معروفة",
      args: summarizeArgs(call && call.args),
      status: status,
      summary: truncate(summary, 240),
      verified: verification ? !!verification.verified : null,
      verify: verification ? truncate(verification.line || "", 240) : "",
      fallback: verification && !verification.verified ? truncate(verification.fallback || "", 200) : ""
    };
  }

  function pushActivity(list, entry, limit) {
    var arr = Array.isArray(list) ? list.slice() : [];
    arr.push(entry);
    var max = limit || 100;
    if (arr.length > max) arr = arr.slice(-max);
    return arr;
  }

  // ---------------------------------------------------------------------------
  // 11) بناء طلبات Gemini من المحادثة
  // ---------------------------------------------------------------------------
  function buildGeminiContents(messages, options) {
    options = options || {};
    var maxEntries = options.maxEntries || 60;
    var list = Array.isArray(messages) ? messages.filter(Boolean) : [];
    if (list.length > maxEntries) list = list.slice(-maxEntries);
    while (list.length && list[0].role === "tool_result") list.shift();
    while (list.length && list[list.length - 1].role === "tool_call") list.pop();

    var contents = [];
    function pushPart(role, part) {
      var last = contents[contents.length - 1];
      if (last && last.role === role) last.parts.push(part);
      else contents.push({ role: role, parts: [part] });
    }

    // نتيجة أداة للصور ممكن تكون فيها data URL كبير — بنبعته للموديل من غير البايتات
    function resultForModel(name, result) {
      if (!result || typeof result !== "object") return result === undefined ? null : result;
      if (name !== "create_image" && name !== "create_audio") return result;
      var copy = {};
      Object.keys(result).forEach(function (k) {
        if (k === "image_data_url" || k === "download_url" || k === "bytes") return;
        copy[k] = result[k];
      });
      return copy;
    }

    // Gemini 3 بيرفض أي functionCall قديم من غير thoughtSignature، فبنستبدل
    // النداء وردّه بجزء نص عادي قصير بدل ما نبعته كأجزاء functionCall/functionResponse.
    var pendingCalls = [];
    function oneLine(text, n) {
      return truncate(String(text == null ? "" : text).replace(/\s+/g, " ").trim(), n || 200);
    }
    function isSigned(m) {
      return typeof m.thoughtSignature === "string" && m.thoughtSignature.trim() !== "";
    }
    function takePendingCall(m) {
      var rid = typeof m.id === "string" ? m.id : "";
      var idx = -1, i;
      if (rid) {
        for (i = 0; i < pendingCalls.length; i++) {
          if (pendingCalls[i].id === rid && pendingCalls[i].name === m.name) { idx = i; break; }
        }
      }
      if (idx < 0) {
        for (i = 0; i < pendingCalls.length; i++) {
          if (pendingCalls[i].name === m.name && !pendingCalls[i].id) { idx = i; break; }
        }
      }
      if (idx < 0) {
        for (i = 0; i < pendingCalls.length; i++) {
          if (pendingCalls[i].name === m.name) { idx = i; break; }
        }
      }
      if (idx < 0) return null;
      return pendingCalls.splice(idx, 1)[0];
    }

    list.forEach(function (m) {
      if (m.role === "user") {
        if (m.image && typeof m.image === "object" && typeof m.image.data === "string" && m.image.data && m.image.mimeType) {
          pushPart("user", { inlineData: { mimeType: String(m.image.mimeType), data: m.image.data } });
        }
        var t = typeof m.text === "string" ? m.text.trim().slice(0, 4000) : "";
        if (t) pushPart("user", { text: t });
      } else if (m.role === "assistant") {
        var a = typeof m.text === "string" ? m.text.trim().slice(0, 4000) : "";
        if (a) pushPart("model", { text: a });
      } else if (m.role === "tool_call") {
        if (typeof m.name === "string" && m.name) {
          var signed = isSigned(m);
          pendingCalls.push({
            name: m.name,
            id: typeof m.id === "string" ? m.id : "",
            signed: signed
          });
          if (signed) {
            var fc = {
              name: m.name,
              args: (m.args && typeof m.args === "object") ? m.args : {}
            };
            if (typeof m.id === "string" && m.id) fc.id = m.id;
            pushPart("model", { functionCall: fc, thoughtSignature: m.thoughtSignature });
          } else {
            // استدعاء من محادثة قديمة من غير توقيع: بنبعته كنص عادي بس
            pushPart("model", { text: "[أداة " + m.name + ": استدعاء من محادثة قديمة من غير توقيع]" });
          }
        }
      } else if (m.role === "tool_result") {
        if (typeof m.name === "string" && m.name) {
          var match = takePendingCall(m);
          if (!match || !match.signed) {
            // رد أداة قديم (أو من غير استدعاء مطابق): بنبعته كنص عادي قصير
            var legacySummary;
            if (m.ok === false) {
              legacySummary = "فشل: " + ((m.result && m.result.error) ? m.result.error : (m.summary || "التنفيذ مشي كده"));
            } else {
              legacySummary = summarizeResult(m.name, m.result) || (m.summary || "");
            }
            if (!legacySummary) legacySummary = "تم التنفيذ";
            pushPart("user", { text: "[نتيجة أداة " + m.name + ": " + oneLine(legacySummary, 200) + "]" });
            return;
          }
          var response;
          if (m.ok === false) {
            var err = m.result && m.result.error ? m.result.error : "التنفيذ مشي كده";
            response = { error: err };
          } else {
            response = { result: resultForModel(m.name, m.result) };
          }
          if (m.verification && typeof m.verification === "object" && m.verification.line) {
            response.verification = m.verification.line;
            if (m.verification.verified === false && m.verification.fallback) {
              response.fallback = m.verification.fallback;
            }
          }
          var fr = { name: m.name, response: response };
          if (typeof m.id === "string" && m.id) fr.id = m.id;
          pushPart("user", { functionResponse: fr });
        }
      }
    });

    if (contents.length && contents[0].role === "model") {
      contents.unshift({ role: "user", parts: [{ text: "كمّل من غير ما تعيد كلامك السابق." }] });
    }
    return contents;
  }

  // ---------------------------------------------------------------------------
  // 12) الصوت: دمج وإعادة عينات + WAV
  // ---------------------------------------------------------------------------
  function mergeAndResample(chunks, inputRate, targetRate) {
    targetRate = targetRate || 16000;
    var total = 0;
    (chunks || []).forEach(function (c) { total += c.length; });
    var merged = new Float32Array(total);
    var off = 0;
    (chunks || []).forEach(function (c) { merged.set(c, off); off += c.length; });
    if (!inputRate || inputRate === targetRate) return merged;
    var ratio = inputRate / targetRate;
    var outLen = Math.floor(merged.length / ratio);
    var out = new Float32Array(outLen);
    for (var i = 0; i < outLen; i++) {
      var start = Math.floor(i * ratio);
      var end = Math.min(merged.length, Math.floor((i + 1) * ratio));
      var sum = 0, n = 0;
      for (var j = start; j < end; j++) { sum += merged[j]; n++; }
      out[i] = n ? sum / n : 0;
    }
    return out;
  }

  function encodeWav(samples, sampleRate) {
    sampleRate = sampleRate || 16000;
    var buffer = new ArrayBuffer(44 + samples.length * 2);
    var view = new DataView(buffer);
    function writeString(offset, str) {
      for (var i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    }
    writeString(0, "RIFF");
    view.setUint32(4, 36 + samples.length * 2, true);
    writeString(8, "WAVE");
    writeString(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);          // PCM
    view.setUint16(22, 1, true);          // mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, samples.length * 2, true);
    var offset = 44;
    for (var i = 0; i < samples.length; i++) {
      var s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
    return new Uint8Array(buffer);
  }

  // ---------------------------------------------------------------------------
  // 13) تحديث المحادثة (Pull to Refresh): قراءة المحادثة المحفوظة + حساب السحب
  // ---------------------------------------------------------------------------
  var PULL_THRESHOLD = 56;
  var PULL_MAX = 90;

  function parseStoredChat(raw) {
    try {
      var arr = typeof raw === "string" ? JSON.parse(raw || "[]") : raw;
      if (!Array.isArray(arr)) return [];
      return arr.filter(function (m) {
        return m && typeof m === "object" &&
          (m.role === "user" || m.role === "assistant" || m.role === "tool_call" || m.role === "tool_result");
      });
    } catch (e) {
      return [];
    }
  }

  function pullDistance(delta) {
    if (!(delta > 0)) return 0;
    return Math.min(PULL_MAX, Math.round(delta * 0.5));
  }

  // ---------------------------------------------------------------------------
  // 14) كتل الكود في الردود: تقطيع النص لـ نص + بلوكات بين ```
  // ---------------------------------------------------------------------------
  function cleanCodeLang(info) {
    var first = String(info || "").trim().split(/\s+/)[0] || "";
    return first.replace(/[^A-Za-z0-9_+#.-]/g, "").slice(0, 16);
  }

  function parseReplySegments(text) {
    if (typeof text !== "string" || !text) return [];
    var lines = text.replace(/\r\n?/g, "\n").split("\n");
    var segments = [];
    var buffer = [];
    var codeLines = [];
    var lang = "";
    var inCode = false;

    function flushText() {
      if (!buffer.length) return;
      var value = buffer.join("\n").replace(/^\n+/, "").replace(/\n+$/, "");
      if (value) segments.push({ type: "text", text: value });
      buffer = [];
    }

    function flushCode() {
      var code = codeLines.join("\n").replace(/\n+$/, "");
      segments.push({ type: "code", lang: lang, code: code });
      codeLines = [];
      lang = "";
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var m = /^\s*```(.*)$/.exec(line);
      if (m) {
        if (!inCode) {
          flushText();
          inCode = true;
          lang = cleanCodeLang(m[1]);
          codeLines = [];
        } else if (!m[1].trim()) {
          flushCode();
          inCode = false;
        } else {
          codeLines.push(line);
        }
        continue;
      }
      if (inCode) codeLines.push(line);
      else buffer.push(line);
    }
    if (inCode) flushCode();
    else flushText();
    return segments;
  }

  function plainReplyText(text) {
    var segments = parseReplySegments(text);
    var parts = [];
    for (var i = 0; i < segments.length; i++) {
      if (segments[i].type === "text") parts.push(segments[i].text);
    }
    return parts.join("\n").trim();
  }

  // ---------------------------------------------------------------------------
  // 15) الحسابات والمزامنة (Supabase) — منطق خالص من غير أي شبكة
  // ---------------------------------------------------------------------------
  function normalizeEmail(email) {
    return String(email == null ? "" : email).trim().toLowerCase();
  }

  function isValidEmail(email) {
    var e = normalizeEmail(email);
    return e.length >= 3 && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
  }

  function memoryToRows(memory) {
    var m = normalizeMemory(memory);
    var rows = [];
    if (m.name) rows.push({ key: "name", value: m.name });
    m.facts.forEach(function (f, i) {
      if (f && f.text) rows.push({ key: "fact:" + i, value: f.text });
    });
    return rows;
  }

  function rowsToMemory(rows) {
    var mem = normalizeMemory(null);
    if (!Array.isArray(rows)) return mem;
    rows.forEach(function (r) {
      if (!r || typeof r !== "object") return;
      var key = typeof r.key === "string" ? r.key : "";
      var value = typeof r.value === "string" ? r.value : "";
      if (!key || !value) return;
      if (key === "name") {
        if (!mem.name) mem.name = value.trim().slice(0, 80);
      } else if (key.indexOf("fact:") === 0) {
        var text = value.trim().slice(0, 300);
        if (text && !mem.facts.some(function (x) { return x.text === text; })) {
          mem.facts.push({ text: text, at: typeof r.updated_at === "string" ? r.updated_at : "" });
        }
      }
    });
    mem.facts = mem.facts.slice(-MAX_FACTS);
    return mem;
  }

  function mergeMemory(localMemory, remoteMemory) {
    var a = normalizeMemory(localMemory);
    var b = normalizeMemory(remoteMemory);
    var out = normalizeMemory(null);
    out.name = a.name || b.name;
    var seen = {};
    a.facts.concat(b.facts).forEach(function (f) {
      if (!f || !f.text || seen[f.text]) return;
      seen[f.text] = true;
      out.facts.push({ text: f.text, at: f.at || "" });
    });
    out.facts = out.facts.slice(-MAX_FACTS);
    return out;
  }

  function historyToMessageRows(historyList, userId, chatId, now) {
    var list = Array.isArray(historyList) ? historyList : [];
    var base = now instanceof Date ? now.getTime() : (now ? new Date(now).getTime() : Date.now());
    if (!isFinite(base)) base = Date.now();
    var rows = [];
    list.forEach(function (m, i) {
      if (!m || typeof m !== "object" || typeof m.role !== "string" || !m.role) return;
      rows.push({
        chat_id: chatId || null,
        user_id: userId || null,
        role: m.role,
        content: m,
        created_at: new Date(base + i).toISOString()
      });
    });
    return rows;
  }

  function rowsToHistory(rows) {
    if (!Array.isArray(rows)) return [];
    var out = [];
    rows.forEach(function (r) {
      var c = r && r.content && typeof r.content === "object" ? r.content : null;
      if (c && typeof c.role === "string" && c.role) out.push(c);
    });
    return out;
  }

  function chatTitleFromHistory(historyList) {
    var list = Array.isArray(historyList) ? historyList : [];
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m && m.role === "user" && typeof m.text === "string" && m.text.trim()) {
        return truncate(m.text.trim().replace(/\s+/g, " "), 60);
      }
    }
    return "محادثة تكنو";
  }

  function isAdminEmail(email, adminEmail) {
    var a = normalizeEmail(adminEmail);
    if (!a) return false;
    return normalizeEmail(email) === a;
  }

  function parseContentRangeTotal(header) {
    if (typeof header !== "string") return null;
    var m = /\/(\d+)\s*$/.exec(header.trim());
    if (!m) return null;
    var n = parseInt(m[1], 10);
    return isFinite(n) ? n : null;
  }

  function aggregateAdminSummary(input) {
    var data = input && typeof input === "object" ? input : {};
    var users = Array.isArray(data.users) ? data.users : [];
    var profiles = Array.isArray(data.profiles) ? data.profiles : [];
    var chats = Array.isArray(data.chats) ? data.chats : [];
    var messages = Array.isArray(data.messages) ? data.messages : [];
    var profileById = {};
    profiles.forEach(function (p) {
      if (p && p.user_id) profileById[p.user_id] = p;
    });

    var rows = {};
    var globalLast = null;
    function newer(a, b) {
      if (!a) return b || null;
      if (!b) return a;
      var ta = new Date(a).getTime(), tb = new Date(b).getTime();
      if (!isFinite(ta)) return b;
      if (!isFinite(tb)) return a;
      return tb > ta ? b : a;
    }
    function touch(obj, iso) {
      if (!iso || typeof iso !== "string") return;
      obj.lastActivity = newer(obj.lastActivity, iso);
      globalLast = newer(globalLast, iso);
    }
    function ensure(id) {
      if (!rows[id]) rows[id] = { id: id, email: "", name: "", chats: 0, messages: 0, lastActivity: null };
      return rows[id];
    }

    users.forEach(function (u) {
      if (!u || !u.id) return;
      var r = ensure(u.id);
      if (typeof u.email === "string") r.email = u.email;
      var prof = profileById[u.id];
      if (prof && typeof prof.name === "string" && prof.name) r.name = prof.name;
      else if (u.user_metadata && typeof u.user_metadata.name === "string" && u.user_metadata.name) r.name = u.user_metadata.name;
      touch(r, u.last_sign_in_at);
      touch(r, u.created_at);
    });
    profiles.forEach(function (p) {
      if (!p || !p.user_id) return;
      var r = ensure(p.user_id);
      if ((!r.name || !r.name.trim()) && typeof p.name === "string" && p.name.trim()) r.name = p.name.trim();
      touch(r, p.created_at);
    });
    chats.forEach(function (c) {
      if (!c || !c.user_id) return;
      var r = ensure(c.user_id);
      r.chats += 1;
      touch(r, c.updated_at);
    });
    messages.forEach(function (m) {
      if (!m || !m.user_id) return;
      var r = ensure(m.user_id);
      r.messages += 1;
      touch(r, m.created_at);
    });

    var list = Object.keys(rows).map(function (k) { return rows[k]; });
    list.sort(function (a, b) {
      var ta = a.lastActivity ? new Date(a.lastActivity).getTime() : 0;
      var tb = b.lastActivity ? new Date(b.lastActivity).getTime() : 0;
      if (!isFinite(ta)) ta = 0;
      if (!isFinite(tb)) tb = 0;
      if (tb !== ta) return tb - ta;
      return String(a.email || "").localeCompare(String(b.email || ""));
    });

    var totalUsers = typeof data.totalUsers === "number" && data.totalUsers >= 0 ? data.totalUsers : list.length;
    var totalChats = typeof data.totalChats === "number" && data.totalChats >= 0 ? data.totalChats : chats.length;
    var totalMessages = typeof data.totalMessages === "number" && data.totalMessages >= messages.length ? data.totalMessages : messages.length;

    return {
      totals: { users: totalUsers, chats: totalChats, messages: totalMessages },
      lastActivity: globalLast,
      users: list
    };
  }

  return {
    MAX_FILE_CHARS: MAX_FILE_CHARS,
    MAX_FACTS: MAX_FACTS,
    TOOLS: TOOLS,
    TOOL_DECLARATIONS: TOOL_DECLARATIONS,
    FILE_FORMATS: FILE_FORMATS,
    TTS_DEFAULT_VOICE: TTS_DEFAULT_VOICE,
    TTS_MAX_CHARS: TTS_MAX_CHARS,
    TTS_VOICES: TTS_VOICES,
    IMAGE_MAX_CHARS: IMAGE_MAX_CHARS,
    IMAGE_TYPES: IMAGE_TYPES,
    isKnownTool: isKnownTool,
    requiresApproval: requiresApproval,
    approvalDecision: approvalDecision,
    runApprovedTool: runApprovedTool,
    executeTool: executeTool,
    verifyToolResult: verifyToolResult,
    verificationPlan: verificationPlan,
    summarizeResult: summarizeResult,
    summarizeArgs: summarizeArgs,
    makeActivityEntry: makeActivityEntry,
    pushActivity: pushActivity,
    normalizeMemory: normalizeMemory,
    applyMemoryUpdate: applyMemoryUpdate,
    formatMemoryForPrompt: formatMemoryForPrompt,
    buildGeminiContents: buildGeminiContents,
    getDateTime: getDateTime,
    evaluateExpression: evaluateExpression,
    convertUnits: convertUnits,
    prepareFile: prepareFile,
    prepareAudioRequest: prepareAudioRequest,
    prepareAudioFromTts: prepareAudioFromTts,
    prepareImageRequest: prepareImageRequest,
    prepareImageFromGemini: prepareImageFromGemini,
    normalizeImageMime: normalizeImageMime,
    imageExtFor: imageExtFor,
    isSupportedImageType: isSupportedImageType,
    pcm16ToWav: pcm16ToWav,
    parseSampleRate: parseSampleRate,
    base64ToBytes: base64ToBytes,
    bytesToBase64: bytesToBase64,
    sanitizeFilename: sanitizeFilename,
    wikipediaLookup: wikipediaLookup,
    mergeAndResample: mergeAndResample,
    encodeWav: encodeWav,
    formatNumber: formatNumber,
    PULL_THRESHOLD: PULL_THRESHOLD,
    PULL_MAX: PULL_MAX,
    parseStoredChat: parseStoredChat,
    pullDistance: pullDistance,
    parseReplySegments: parseReplySegments,
    plainReplyText: plainReplyText,
    normalizeEmail: normalizeEmail,
    isValidEmail: isValidEmail,
    memoryToRows: memoryToRows,
    rowsToMemory: rowsToMemory,
    mergeMemory: mergeMemory,
    historyToMessageRows: historyToMessageRows,
    rowsToHistory: rowsToHistory,
    chatTitleFromHistory: chatTitleFromHistory,
    isAdminEmail: isAdminEmail,
    parseContentRangeTotal: parseContentRangeTotal,
    aggregateAdminSummary: aggregateAdminSummary
  };
});
