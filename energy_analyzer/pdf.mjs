// Minimal PDF text extraction: unencrypted PDFs with Flate streams, simple or Type0 fonts with ToUnicode maps.
import { inflateSync } from "node:zlib";

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([..."()<>[]{}/%"].map((c) => c.charCodeAt(0)));

class Lexer {
  constructor(bytes, pos = 0) { this.b = bytes; this.p = pos; }
  skip() {
    const b = this.b;
    while (this.p < b.length) {
      if (WS.has(b[this.p])) this.p++;
      else if (b[this.p] === 37) while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p++;
      else break;
    }
  }
  // Returns {v} for values or {op} for bare keywords.
  next() {
    this.skip();
    const b = this.b;
    if (this.p >= b.length) return null;
    const c = b[this.p];
    if (c === 47) { // name
      let s = "";
      this.p++;
      while (this.p < b.length && !WS.has(b[this.p]) && !DELIM.has(b[this.p])) {
        if (b[this.p] === 35) { s += String.fromCharCode(parseInt(String.fromCharCode(b[this.p + 1], b[this.p + 2]), 16)); this.p += 3; }
        else s += String.fromCharCode(b[this.p++]);
      }
      return { v: { name: s } };
    }
    if (c === 40) return { v: this.literal() };
    if (c === 60 && b[this.p + 1] === 60) { this.p += 2; return { v: this.dict() }; }
    if (c === 60) return { v: this.hex() };
    if (c === 91) { this.p++; return { v: this.array() }; }
    if (c === 93 || (c === 62 && b[this.p + 1] === 62)) { this.p += c === 93 ? 1 : 2; return { end: true }; }
    if (c === 123 || c === 125) { this.p++; return this.next(); }
    let s = "";
    while (this.p < b.length && !WS.has(b[this.p]) && !DELIM.has(b[this.p])) s += String.fromCharCode(b[this.p++]);
    if (!s) { this.p++; return this.next(); }
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return { v: Number(s) };
    if (s === "true" || s === "false") return { v: s === "true" };
    if (s === "null") return { v: null };
    if (s === "R") return { op: "R" };
    return { op: s };
  }
  value() {
    const t = this.next();
    return t?.v;
  }
  array() {
    const out = [];
    for (;;) {
      const t = this.next();
      if (!t || t.end) return out;
      if (t.op === "R") { const gen = out.pop(), num = out.pop(); out.push({ ref: num, gen }); }
      else if ("v" in t) out.push(t.v);
    }
  }
  dict() {
    const items = this.array();
    const out = {};
    for (let i = 0; i + 1 < items.length; i += 2) if (items[i]?.name != null) out[items[i].name] = items[i + 1];
    return out;
  }
  literal() {
    const b = this.b, out = [];
    let depth = 0;
    this.p++;
    while (this.p < b.length) {
      const c = b[this.p++];
      if (c === 92) {
        const n = b[this.p++];
        const map = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
        if (map[n] != null) out.push(map[n]);
        else if (n >= 48 && n <= 55) {
          let s = String.fromCharCode(n);
          while (s.length < 3 && b[this.p] >= 48 && b[this.p] <= 55) s += String.fromCharCode(b[this.p++]);
          out.push(parseInt(s, 8) & 255);
        } else if (n === 13) { if (b[this.p] === 10) this.p++; }
        else if (n !== 10) out.push(n);
      } else if (c === 40) { depth++; out.push(c); }
      else if (c === 41) { if (depth-- === 0) break; out.push(c); }
      else out.push(c);
    }
    return { bytes: Uint8Array.from(out) };
  }
  hex() {
    const b = this.b;
    let s = "";
    this.p++;
    while (this.p < b.length && b[this.p] !== 62) {
      if (!WS.has(b[this.p])) s += String.fromCharCode(b[this.p]);
      this.p++;
    }
    this.p++;
    if (s.length % 2) s += "0";
    return { bytes: Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16)) };
  }
}

function decode(dict, raw) {
  const filters = [dict.Filter].flat().filter(Boolean).map((f) => f.name);
  let data = raw;
  for (const f of filters) {
    if (f === "FlateDecode") {
      try { data = inflateSync(data); } catch { data = inflateSync(data, { finishFlush: 2 }); }
    } else throw new Error("unsupported filter " + f);
  }
  return data;
}

function readObjects(bytes) {
  const objects = new Map();
  const text = Buffer.from(bytes).toString("latin1");
  const header = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = header.exec(text))) {
    const lexer = new Lexer(bytes, m.index + m[0].length);
    const value = lexer.value();
    lexer.skip();
    const entry = { value };
    if (text.startsWith("stream", lexer.p) && value && typeof value === "object") {
      let start = lexer.p + 6;
      if (bytes[start] === 13) start++;
      if (bytes[start] === 10) start++;
      const length = typeof value.Length === "number" ? value.Length : -1;
      const fits = length >= 0 && /^\s*endstream/.test(text.slice(start + length, start + length + 20));
      const end = fits ? start + length : text.indexOf("endstream", start);
      entry.raw = bytes.subarray(start, end);
      header.lastIndex = end;
    }
    objects.set(Number(m[1]), entry);
  }
  // Objects packed into object streams.
  for (const [, entry] of [...objects]) {
    if (entry.value?.Type?.name !== "ObjStm" || !entry.raw) continue;
    try {
      const data = decode(entry.value, entry.raw);
      const head = new Lexer(data), pairs = [];
      for (let i = 0; i < entry.value.N; i++) pairs.push([head.value(), head.value()]);
      for (const [num, off] of pairs) if (!objects.has(num)) objects.set(num, { value: new Lexer(data, entry.value.First + off).value() });
    } catch { /* ignore broken object streams */ }
  }
  return objects;
}

function parseCMap(data) {
  const map = new Map();
  let width = 1;
  const lexer = new Lexer(data), stack = [];
  const str = (x) => {
    let s = "";
    for (let i = 0; i + 1 < x.bytes.length; i += 2) s += String.fromCharCode((x.bytes[i] << 8) | x.bytes[i + 1]);
    return x.bytes.length === 1 ? String.fromCharCode(x.bytes[0]) : s;
  };
  const num = (x) => x.bytes.reduce((a, b) => a * 256 + b, 0);
  for (let t = lexer.next(); t; t = lexer.next()) {
    if ("v" in t) { stack.push(t.v); continue; }
    if (t.op === "endcodespacerange") { const hi = stack.at(-1); if (hi?.bytes) width = hi.bytes.length; }
    else if (t.op === "endbfchar") for (let i = 0; i + 1 < stack.length; i += 2) map.set(num(stack[i]), str(stack[i + 1]));
    else if (t.op === "endbfrange") {
      for (let i = 0; i + 2 < stack.length; i += 3) {
        const lo = num(stack[i]), hi = num(stack[i + 1]), dst = stack[i + 2];
        for (let c = lo; c <= hi && c - lo < 65536; c++) {
          if (Array.isArray(dst)) map.set(c, str(dst[c - lo] ?? { bytes: [] }));
          else {
            const base = str(dst);
            map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + c - lo));
          }
        }
      }
    }
    if (t.op && t.op.startsWith("end")) stack.length = 0;
    else if (t.op && t.op.startsWith("begin")) stack.length = 0;
  }
  return { map, width };
}

const WIN = "\u20ac\ufffd\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\ufffd\u017d\ufffd\ufffd\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\ufffd\u017e\u0178";

// Adobe StandardEncoding codes that differ from Latin-1.
const STANDARD = {
  0x27: "’", 0x60: "‘", 0xa4: "⁄", 0xa6: "ƒ", 0xa8: "¤", 0xa9: "'", 0xaa: "“", 0xac: "‹",
  0xad: "›", 0xae: "ﬁ", 0xaf: "ﬂ", 0xb1: "–", 0xb2: "†", 0xb3: "‡", 0xb4: "·", 0xb7: "•",
  0xb8: "‚", 0xb9: "„", 0xba: "”", 0xbc: "…", 0xbd: "‰", 0xc1: "`", 0xc2: "´", 0xc3: "ˆ",
  0xc4: "˜", 0xc5: "¯", 0xc8: "¨", 0xcb: "¸", 0xd0: "—", 0xe1: "Æ", 0xe3: "ª", 0xe8: "Ł",
  0xe9: "Ø", 0xea: "Œ", 0xeb: "º", 0xf1: "æ", 0xf5: "ı", 0xf8: "ł", 0xf9: "ø", 0xfa: "œ", 0xfb: "ß",
};
const GLYPHS = {
  space: " ", Lslash: "Ł", lslash: "ł", Aogonek: "Ą", aogonek: "ą", Cacute: "Ć", cacute: "ć",
  Eogonek: "Ę", eogonek: "ę", Nacute: "Ń", nacute: "ń", Oacute: "Ó", oacute: "ó", Sacute: "Ś",
  sacute: "ś", Zacute: "Ź", zacute: "ź", Zdotaccent: "Ż", zdotaccent: "ż", endash: "–", emdash: "—",
  quoteright: "’", quoteleft: "‘", quotedblleft: "“", quotedblright: "”", quotedblbase: "„", bullet: "•",
  ellipsis: "…", Euro: "€", periodcentered: "·", hyphen: "-", minus: "−", comma: ",", period: ".", colon: ":",
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9",
};
const glyph = (name) => GLYPHS[name] ?? (/^[A-Za-z]$/.test(name) ? name
  : /^uni([0-9A-F]{4})$/i.test(name) ? String.fromCharCode(parseInt(name.slice(3), 16)) : undefined);

const multiply = (a, b) => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];

// Returns pages as lists of text lines; each line is a list of {x, text} cells.
export function pdfText(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (Buffer.from(bytes.subarray(0, 1024)).toString("latin1").indexOf("%PDF") < 0) throw new Error("Not a PDF file.");
  const objects = readObjects(bytes);
  const get = (v) => {
    for (let i = 0; v && v.ref != null && i < 20; i++) v = objects.get(v.ref)?.value;
    return v;
  };
  const stream = (v) => {
    const entry = v?.ref != null ? objects.get(v.ref) : null;
    return entry?.raw ? decode(entry.value, entry.raw) : null;
  };
  if ([...objects.values()].some((o) => o.value?.Filter?.name === "Standard")) throw new Error("Encrypted PDF files are not supported.");
  const fonts = new Map();
  const font = (ref) => {
    const key = ref?.ref ?? ref;
    if (fonts.has(key)) return fonts.get(key);
    const dict = get(ref) ?? {};
    let cmap = { map: new Map(), width: dict.Subtype?.name === "Type0" ? 2 : 1 };
    try { const data = stream(dict.ToUnicode); if (data) cmap = { ...parseCMap(data), width: dict.Subtype?.name === "Type0" ? 2 : 1 }; } catch { /* keep default */ }
    const type0 = dict.Subtype?.name === "Type0";
    const widths = new Map();
    let fallback = 500;
    if (type0) {
      const cid = get((get(dict.DescendantFonts) ?? [])[0]) ?? {};
      fallback = typeof cid.DW === "number" ? cid.DW : 1000;
      const w = get(cid.W) ?? [];
      for (let i = 0; i < w.length;) {
        const first = w[i], next = get(w[i + 1]);
        if (Array.isArray(next)) { next.forEach((x, k) => widths.set(first + k, x)); i += 2; }
        else { for (let c = first; c <= next; c++) widths.set(c, w[i + 2]); i += 3; }
      }
    } else {
      const list = get(dict.Widths) ?? [], first = dict.FirstChar ?? 0;
      list.forEach((x, k) => widths.set(first + k, get(x)));
      const descriptor = get(dict.FontDescriptor);
      fallback = descriptor?.MissingWidth ?? (list.length ? 0 : 500);
    }
    if (!type0) {
      const encoding = get(dict.Encoding);
      const base = encoding?.name ?? encoding?.BaseEncoding?.name;
      const standard = !base ? dict.Subtype?.name === "Type1" : base === "StandardEncoding";
      for (let c = 32; c < 256; c++) {
        if (cmap.map.has(c)) continue;
        if (standard && STANDARD[c]) cmap.map.set(c, STANDARD[c]);
        else if (!standard && c >= 128 && c < 160) cmap.map.set(c, WIN[c - 128]);
      }
      let code = 0;
      for (const x of get(encoding?.Differences) ?? []) {
        if (typeof x === "number") code = x;
        else { const ch = glyph(x?.name); if (ch != null && !get(dict.ToUnicode)) cmap.map.set(code, ch); code++; }
      }
    }
    const result = { ...cmap, type0, widths, fallback };
    fonts.set(key, result);
    return result;
  };
  // Decodes a string and measures its advance in text space units (before font size scaling).
  const show = (f, s) => {
    const b = s.bytes;
    let out = "", width = 0, spaces = 0;
    for (let i = 0; i < b.length; i += f.width) {
      const code = f.width === 2 ? (b[i] << 8) | b[i + 1] : b[i];
      const mapped = f.map.get(code);
      if (mapped != null) out += mapped;
      else if (!f.type0) out += String.fromCharCode(code);
      width += (f.widths.get(code) ?? f.fallback) / 1000;
      if (f.width === 1 && code === 32) spaces++;
    }
    return { text: out, width, glyphs: Math.ceil(b.length / f.width), spaces };
  };

  const pages = [];
  const walk = (node, inherited, seen = new Set()) => {
    const dict = get(node);
    if (!dict || seen.has(dict)) return;
    seen.add(dict);
    const resources = get(dict.Resources) ?? inherited;
    if (dict.Type?.name === "Pages" || dict.Kids) for (const kid of get(dict.Kids) ?? []) walk(kid, resources, seen);
    else pages.push({ dict, resources });
  };
  const root = [...objects.values()].find((o) => o.value?.Type?.name === "Catalog")?.value;
  if (root) walk(root.Pages, {});
  else for (const o of objects.values()) if (o.value?.Type?.name === "Page") pages.push({ dict: o.value, resources: get(o.value.Resources) ?? {} });

  const result = [];
  for (const { dict, resources } of pages) {
    const items = [];
    const run = (data, res, ctm0, depth = 0) => {
      if (depth > 5) return;
      const fontDict = get(res?.Font) ?? {};
      const xobjects = get(res?.XObject) ?? {};
      const lexer = new Lexer(data), args = [], stack = [];
      let ctm = ctm0, tm = [1, 0, 0, 1, 0, 0], tlm = tm, f = { map: new Map(), width: 1, widths: new Map(), fallback: 500 };
      let size = 10, leading = 0, charSpace = 0, wordSpace = 0, scale = 1;
      const advance = (tx) => { tm = multiply([1, 0, 0, 1, tx * scale, 0], tm); };
      const emit = (parts) => {
        for (const part of parts) {
          if (typeof part === "number") { advance(-part / 1000 * size); continue; }
          const g = show(f, part);
          const m = multiply(tm, ctm);
          const width = g.width * size + g.glyphs * charSpace + g.spaces * wordSpace;
          const end = multiply(multiply([1, 0, 0, 1, width * scale, 0], tm), ctm);
          if (g.text.trim()) items.push({ x: m[4], end: end[4], y: m[5], size: size * Math.hypot(m[2], m[3]), text: g.text });
          advance(width);
        }
      };
      for (let t = lexer.next(); t; t = lexer.next()) {
        if ("v" in t) { args.push(t.v); continue; }
        if (t.end) continue;
        const a = args.splice(0);
        switch (t.op) {
          case "q": stack.push(ctm); break;
          case "Q": ctm = stack.pop() ?? ctm0; break;
          case "cm": ctm = multiply(a, ctm); break;
          case "BT": tm = tlm = [1, 0, 0, 1, 0, 0]; break;
          case "Tf": f = font(fontDict[a[0]?.name]); size = a[1]; break;
          case "TL": leading = a[0]; break;
          case "Tm": tm = tlm = a.slice(0, 6); break;
          case "Td": case "TD":
            if (t.op === "TD") leading = -a[1];
            tm = tlm = multiply([1, 0, 0, 1, a[0], a[1]], tlm); break;
          case "T*": tm = tlm = multiply([1, 0, 0, 1, 0, -leading], tlm); break;
          case "Tc": charSpace = a[0] ?? 0; break;
          case "Tw": wordSpace = a[0] ?? 0; break;
          case "Tz": scale = (a[0] ?? 100) / 100; break;
          case "'": case "\"":
            if (t.op === "\"") { wordSpace = a[0]; charSpace = a[1]; }
            tm = tlm = multiply([1, 0, 0, 1, 0, -leading], tlm);
            emit([a.at(-1) ?? { bytes: [] }]); break;
          case "Tj": emit([a[0] ?? { bytes: [] }]); break;
          case "TJ": emit((a[0] ?? []).filter((x) => typeof x === "number" || x?.bytes)); break;
          case "Do": {
            const ref = xobjects[a[0]?.name], x = get(ref);
            if (x?.Subtype?.name === "Form") {
              try { run(stream(ref), get(x.Resources) ?? res, x.Matrix ? multiply(x.Matrix, ctm) : ctm, depth + 1); } catch { /* skip */ }
            }
            break;
          }
          case "BI": while ((t = lexer.next()) && t.op !== "EI"); break;
        }
      }
    };
    for (const ref of [get(dict.Contents) ?? dict.Contents].flat()) {
      try {
        const data = stream(ref?.ref != null ? ref : dict.Contents);
        if (data) run(data, resources, [1, 0, 0, 1, 0, 0]);
      } catch { /* skip unreadable content */ }
    }
    result.push(toLines(items));
  }
  return result;
}

function toLines(items) {
  const seen = new Set();
  const unique = items.filter((i) => {
    const key = Math.round(i.x) + ":" + Math.round(i.y) + ":" + i.text;
    return !seen.has(key) && seen.add(key);
  });
  const sorted = unique.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const item of sorted) {
    const line = lines.at(-1);
    if (line && Math.abs(line.y - item.y) <= Math.max(1.5, item.size * 0.3)) line.cells.push(item);
    else lines.push({ y: item.y, cells: [item] });
  }
  // Fragments closer than about one space are merged into a single cell.
  return lines.map((l) => {
    const cells = [];
    for (const item of l.cells.sort((a, b) => a.x - b.x)) {
      const last = cells.at(-1), gap = last ? item.x - last.end : Infinity;
      if (last && gap < item.size * 0.6) {
        last.text += (gap > item.size * 0.15 && !/\s$/.test(last.text) ? " " : "") + item.text;
        last.end = Math.max(last.end, item.end);
      } else cells.push({ ...item });
    }
    return cells.map(({ x, text }) => ({ x: Math.round(x), text: text.replace(/\s+/g, " ").trim() })).filter((c) => c.text);
  }).filter((l) => l.length);
}
