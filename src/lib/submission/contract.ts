// The submission contract with the Apps Script portal (_maintainer/Code.gs).
// FROZEN: payload shape, endpoint, validations and analytics codes are the
// same as the MkDocs site's docs/assets/submit.js (golden-tested in
// tests/e2e/contract.spec.ts against tests/baseline/contract-golden.json).
// Browser-safe; no DOM access here.

/** Per-document MB limits — must match FILE_MAP in Code.gs. */
export const MAX_MB = { rapor: 10, sicil: 5, anketi: 5, cumartesi: 5, dekont: 5, ek1: 1 } as const;
export const MAX_TOTAL_MB = 45;
export type DocKey = keyof typeof MAX_MB;
export const DOC_KEYS = Object.keys(MAX_MB) as DocKey[];
export const REQUIRED_KEYS: DocKey[] = ["rapor", "sicil", "anketi"];
export const SIT_KEYS = { saturday: ["cumartesi"], reimbursement: ["dekont", "ek1"] } as const satisfies Record<string, readonly DocKey[]>;
export type SitFlag = keyof typeof SIT_KEYS;
export type Flags = Record<SitFlag, boolean>;
export const CONTRACT_CACHE_TTL_MS = 10 * 60 * 1000;
export const CONTRACT_TIMEOUT_MS = 15_000;
export const UPLOAD_TIMEOUT_MS = 180_000;
export const MB = 1024 * 1024;

export interface Campaign {
  contractVersion: number; campaignId: string; term: string; yearDone: number; semester: string;
  internshipStart: string; internshipEnd: string; deadline: string; graceDays: number;
}

/** "örnek öğrenci" → "Örnek Öğrenci", "ikinci" → "İkinci" — mirrors titleCaseName_ in Code.gs. */
export function titleCaseName(raw: string): string {
  const upper = (ch: string) => (ch === "i" ? "İ" : ch === "ı" ? "I" : ch.toUpperCase());
  const lower = (s: string) => s.replace(/I/g, "ı").replace(/İ/g, "i").toLowerCase();
  return String(raw || "").trim().split(/\s+/).map((word) =>
    word.split("-").map((part) => (part ? upper(part.charAt(0)) + lower(part.slice(1)) : part)).join("-"),
  ).join(" ");
}

export type ValidationCode =
  | "required_fields" | "sid_format" | "email_invalid" | "email_domain" | "missing_required"
  | "missing_situational" | "late_ack" | "total_size" | "not_verified" | "unavailable"
  | "request_id" | "closed" | "honeypot"
  // Devlet Katkısı step (refundProblems below); letters and underscores only, like every Umami code.
  | "tc_invalid" | "start_invalid" | "end_invalid" | "dates_order" | "workdays_invalid" | "company_invalid"
  | "vkn_invalid" | "sgk_invalid" | "iban_invalid" | "staff_invalid" | "pay_invalid";

export const SID_RE = /^20\d{8}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DOMAIN_RE = /^std\.bogazici\.edu\.tr$/i;

export const checkName = (v: string): ValidationCode | null => (v.trim() ? null : "required_fields");
export function checkSid(v: string): ValidationCode | null {
  const s = v.trim();
  return !s ? "required_fields" : SID_RE.test(s) ? null : "sid_format";
}
export function checkEmail(v: string): ValidationCode | null {
  const s = v.trim();
  if (!s) return "required_fields";
  if (!EMAIL_RE.test(s)) return "email_invalid";
  return DOMAIN_RE.test(s.split("@")[1] || "") ? null : "email_domain";
}
/** As-you-type hint (submit.js input listeners): only a non-empty wrong value warns. */
export const liveSidOk = (v: string) => !v.trim() || SID_RE.test(v.trim());
export function liveEmailOk(v: string) {
  const s = v.trim();
  return !s || (EMAIL_RE.test(s) && DOMAIN_RE.test(s.split("@")[1] || ""));
}

export function requiredDocs(flags: Flags): { key: DocKey; situational: boolean }[] {
  const out = REQUIRED_KEYS.map((key) => ({ key, situational: false }));
  for (const f of Object.keys(SIT_KEYS) as SitFlag[]) {
    if (flags[f]) for (const key of SIT_KEYS[f]) out.push({ key, situational: true });
  }
  return out;
}

export type FileCheck = "ok" | "not_pdf" | "too_large";
/**
 * Client-side mirror of Code.gs: PDF by type or extension, size ≤ limit,
 * first bytes "%PDF-" and "%%EOF" within the last 2048 bytes (hasPdfEof_).
 * Reads only those two slices, never the whole file.
 */
export async function checkFile(key: DocKey, f: Pick<File, "name" | "type" | "size" | "slice">): Promise<FileCheck> {
  const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
  if (!isPdf) return "not_pdf";
  if (f.size > MAX_MB[key] * MB) return "too_large";
  const head = new Uint8Array(await f.slice(0, 5).arrayBuffer());
  const sig = head.length === 5 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46 && head[4] === 0x2d;
  if (!sig) return "not_pdf";
  const tail = new Uint8Array(await f.slice(Math.max(0, f.size - 2048)).arrayBuffer());
  let s = "";
  for (const b of tail) s += String.fromCharCode(b);
  return s.includes("%%EOF") ? "ok" : "not_pdf";
}

/** submit.js sameContract — strict equality on every campaign field. */
export function sameContract(remote: unknown, c: Campaign): boolean {
  const r = remote as { ok?: unknown; open?: unknown; contract?: Record<string, unknown> } | null;
  const k = r?.contract;
  return !!(r && r.ok === true && r.open === true && k &&
    Number(k.contractVersion) === c.contractVersion &&
    String(k.campaignId) === c.campaignId &&
    String(k.term) === c.term &&
    Number(k.yearDone) === c.yearDone &&
    String(k.semester) === c.semester &&
    String(k.internshipStart) === c.internshipStart &&
    String(k.internshipEnd) === c.internshipEnd &&
    String(k.deadline || "") === c.deadline &&
    Number(k.graceDays || 0) === c.graceDays);
}
export const contractCacheKey = (c: Campaign) => `staj-contract:${c.contractVersion}:${c.campaignId}`;

export function createRequestId(cryptoApi: Crypto | null | undefined = globalThis.crypto): string {
  if (!cryptoApi) return "";
  if (typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  if (typeof cryptoApi.getRandomValues !== "function") return "";
  const b = new Uint8Array(16);
  cryptoApi.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface PayloadInput {
  formKey: string; campaign: Campaign; requestId: string; recaptchaToken: string;
  name: string; studentId: string; email: string; flags: Flags; hp: string;
  files: Partial<Record<DocKey, { filename: string; dataB64: string }>>;
  /** normalizeRefund() of the Devlet Katkısı step; sent only while flags.reimbursement is on. */
  refund?: RefundPayload;
}
/**
 * Exactly submit.js's payload: same keys, same order, same value types. With the reimbursement flag on and
 * refund details given, one more key, `refund`, comes last (after `files`); otherwise the payload is unchanged.
 */
export function buildPayload(p: PayloadInput) {
  const files: Record<string, { filename: string; mimeType: "application/pdf"; dataB64: string }> = {};
  for (const [k, f] of Object.entries(p.files)) if (f) files[k] = { filename: f.filename, mimeType: "application/pdf", dataB64: f.dataB64 };
  const payload = {
    token: p.formKey, contractVersion: p.campaign.contractVersion,
    campaignId: p.campaign.campaignId, requestId: p.requestId,
    recaptchaToken: p.recaptchaToken,
    name: titleCaseName(p.name), studentId: p.studentId.trim(), email: p.email.trim(),
    flags: { saturday: !!p.flags.saturday, reimbursement: !!p.flags.reimbursement },
    hp: p.hp, files,
  };
  if (!p.flags.reimbursement || !p.refund) return payload;
  const r = p.refund;
  const refund: RefundPayload = { tc: r.tc, start: r.start, end: r.end, workdays: r.workdays, company: r.company,
    vkn: r.vkn, sgk: r.sgk, iban: r.iban, staff: r.staff, payKurus: r.payKurus };
  return { ...payload, refund };
}

// --- Devlet katkısı (3308) refund details ------------------------------------
// The Devlet Katkısı step asks for the input columns of the official "Devlet Katkısı Hesaplama Tablosu".
// refundProblems() checks what the student typed (form strings); normalizeRefund() turns it into the payload;
// refundPayloadError() is the server's rule on that payload, the one Code.gs validateRefund_ applies (same
// order, same vectors: tests/unit/refund-vectors.ts). Rules:
//   T.C. Kimlik No   11 digits, first ≠ 0, d10 = ((d1+d3+d5+d7+d9)·7 − (d2+d4+d6+d8)) mod 10 (non-negative),
//                    d11 = (d1+…+d10) mod 10.
//   Yabancı Kimlik No  (a foreign national, sent in the same `tc` key) 11 digits starting with 99, without the T.C.
//                    check digits (isYkn). The server rule takes either (T.C. rule OR 99 + 9 digits); the form checks
//                    the one the nationality chosen asks for (refundProblems, RefundInput.idType).
//   dates            real calendar dates, years 2000–2099, start ≤ end, end − start ≤ 180 days. Dates outside the
//                    campaign window are NOT refused here (a refusal would stop the whole submission).
//   workdays         whole number, 1 ≤ n ≤ calendar days of the range (end − start + 1); "." or "," only as thousands
//                    grouping (countText), so "2.4" is refused, not read as 24.
//   company          2–200 characters after trimming, no control character (U+0000–U+001F, U+007F), and not
//                    starting with = + - @ (TAs paste the Geri Ödeme rows into the official .xlsx template, where such
//                    a text would become a live formula; no real company name starts with these).
//   VKN              10 digits with the GİB check digit, or an 11-digit T.C. Kimlik No (sole proprietor).
//   SGK              exactly 26 digits.
//   IBAN             "TR" + 24 digits, mod 97 = 1 (computed in chunks; no BigInt).
//   staff            whole number, 1–999999; "1.500" and "1,500" are 1500, "12.5" is refused (countText).
//   pay              total net pay in kuruş: a safe integer > 0.
// Nothing here throws on user input: a thrown value could reach the js_error analytics event.

export type RefundField = "tc" | "start" | "end" | "workdays" | "company" | "vkn" | "sgk" | "iban" | "staff" | "pay";
/** The step's fields in form order; refundProblems() reports in this order. */
export const REFUND_FIELDS: readonly RefundField[] = ["tc", "start", "end", "workdays", "company", "vkn", "sgk", "iban", "staff", "pay"];
/** What the student typed. `iban` is the 24 digits after the fixed "TR"; `pay` is free text (see parseTl). `idType`:
 * the nationality chosen above the identity number, "ykn" for a foreign national (then `tc` holds the Yabancı Kimlik
 * No), anything else (or none: a draft from before the choice) for a T.C. citizen. It is never sent. */
export interface RefundInput {
  tc: string; startD: string; startM: string; startY: string; endD: string; endM: string; endY: string;
  workdays: string; company: string; vkn: string; sgk: string; iban: string; staff: string; pay: string;
  idType?: string;
}
export const EMPTY_REFUND: RefundInput = { tc: "", startD: "", startM: "", startY: "", endD: "", endM: "", endY: "",
  workdays: "", company: "", vkn: "", sgk: "", iban: "", staff: "", pay: "", idType: "tc" };
/** The payload's `refund` (key order is part of the contract). Dates ISO; iban "TR" + 24 digits; pay in kuruş. */
export interface RefundPayload {
  tc: string; start: string; end: string; workdays: number; company: string;
  vkn: string; sgk: string; iban: string; staff: number; payKurus: number;
}
export const REFUND_LIMITS = {
  maxSpanDays: 180, minYear: 2000, maxYear: 2099, companyMin: 2, companyMax: 200, staffMax: 999_999,
  /** maxLength for the raw inputs: generous, so a pasted value is not cut before onChange cleans it. */
  inputMaxLength: 40,
  /** SGK and IBAN numbers are often pasted in spaced, dashed groups ("1 - 2345 - 01 - …"): 26 digits can take
   * 50 characters. */
  inputMaxLengthLong: 64,
} as const;

const DAY_MS = 86_400_000;
const CONTROL = /[\u0000-\u001F\u007F]/;
/** Invisible format characters (Unicode Cf: bidi marks and embeddings, zero-width spaces, word joiner, BOM, soft hyphen)
 *  that bank apps, messengers and PDF copies carry around or inside a number. Never meaningful in these fields. */
const FORMAT = /\p{Cf}/gu;
const text = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : "");

/**
 * Removes what people paste between digits: whitespace (incl. no-break spaces), invisible format characters, dots and
 * dashes (- ‐ ‑ ‒ – — ― −). Letters and every other character STAY, so the checks reject them (no silent filtering).
 * Not for the amount, the counts (countText) or the date boxes.
 */
export const digitsOnly = (s: unknown): string => text(s).replace(/[\s.\-‐-―−\p{Cf}]/gu, "");
/** The IBAN field: digitsOnly, then a leading "TR"/"tr" (typed or pasted before the fixed prefix) is dropped. The marks
 *  go first, so a "TR" wrapped in bidi marks (LRE … PDF, as a bank app copies it) is dropped too. */
export const ibanDigits = (s: unknown): string => digitsOnly(s).replace(/^tr/i, "");
/**
 * Workdays and staff: whitespace and invisible format characters are removed; "." or "," only where one of them groups
 * thousands properly ("1.500", "1,500", "12.345.678"). Anything else stays as typed, so "2.4" or "12.5" is refused
 * instead of being read as 24 or 125.
 */
export function countText(s: unknown): string {
  const v = text(s).replace(/[\s\p{Cf}]/gu, "");
  return /^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(v) ? v.replace(/[.,]/g, "") : v;
}

/** Yabancı Kimlik No (foreign nationals, maintainer 2026-11-29): 11 digits starting with 99. The T.C. check digits are
 * not required: not every such number is known to meet them, and refusing a real number would stop the student. */
export function isYkn(s: unknown): boolean {
  return typeof s === "string" && /^99\d{9}$/.test(s);
}
export function isTckn(s: unknown): boolean {
  if (typeof s !== "string" || !/^[1-9]\d{10}$/.test(s)) return false;
  const d = Array.from(s, Number);
  const d10 = (((d[0] + d[2] + d[4] + d[6] + d[8]) * 7 - (d[1] + d[3] + d[5] + d[7])) % 10 + 10) % 10;
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d[9] === d10 && d[10] === d11;
}
/** GİB rule (1-based i = 1..9): t = (d_i + 10 − i) mod 10; v = 0 if t = 0, else (t·2^(10−i)) mod 9, 9 for 0;
 * d10 = (10 − Σv mod 10) mod 10. */
export function isVkn(s: unknown): boolean {
  if (typeof s !== "string") return false;
  if (/^\d{11}$/.test(s)) return isTckn(s);
  if (!/^\d{10}$/.test(s)) return false;
  let sum = 0;
  for (let i = 1; i <= 9; i++) {
    const t = (Number(s[i - 1]) + 10 - i) % 10;
    sum += t === 0 ? 0 : (t * 2 ** (10 - i)) % 9 || 9;
  }
  return Number(s[9]) === (10 - (sum % 10)) % 10;
}
export const isSgk = (s: unknown): boolean => typeof s === "string" && /^\d{26}$/.test(s);
/** "TR" + 24 digits; the first four characters moved to the end (T = 29, R = 27), then mod 97 in 7-digit chunks = 1. */
export function isTrIban(s: unknown): boolean {
  if (typeof s !== "string" || !/^TR\d{24}$/.test(s)) return false;
  const moved = s.slice(4) + "2927" + s.slice(2, 4);
  let r = 0;
  for (let i = 0; i < moved.length; i += 7) r = Number(String(r) + moved.slice(i, i + 7)) % 97;
  return r === 1;
}

/**
 * The total net pay in kuruş, or null. Spaces and a "TL"/"₺" mark are ignored. The last "." or "," followed by
 * 1–2 digits is the decimal mark; any other separator groups thousands and must do so properly (1–3 digits, then
 * groups of three, one grouping character, different from the decimal mark): "25.000,50", "25000.50" and
 * "25,000.50" → 2500050; "25000" → 2500000; "1.234.567" → 123456700; "2.50.000", "25.000.50", "0", "-5" → null.
 */
export function parseTl(s: unknown): number | null {
  const v = text(s).replace(/[\s\p{Cf}]/gu, "").replace(/^₺/, "").replace(/(?:TL|₺)$/i, "");
  if (!/^\d(?:[\d.,]*\d)?$/.test(v)) return null;
  const i = Math.max(v.lastIndexOf("."), v.lastIndexOf(","));
  const decimal = i >= 0 && v.length - i - 1 <= 2;
  const whole = decimal ? v.slice(0, i) : v;
  const frac = decimal ? v.slice(i + 1) : "";
  const group = whole.match(/[.,]/)?.[0];
  if (group) {
    if (decimal && group === v[i]) return null;
    if (!new RegExp(`^\\d{1,3}(?:\\${group}\\d{3})+$`).test(whole)) return null;
  }
  const kurus = Number(whole.replace(/[.,]/g, "")) * 100 + Number(frac.padEnd(2, "0"));
  return Number.isSafeInteger(kurus) && kurus > 0 ? kurus : null;
}

/** Total net pay outside 500 TL – 2.000.000 TL (in kuruş) gets a notice; it never blocks or changes the payload. */
export const PAY_CHECK_KURUS = { min: 50_000, max: 200_000_000 } as const;
/** True for a usable amount (parseTl) below PAY_CHECK_KURUS.min or above .max; both bounds are allowed. */
export const payLooksOff = (kurus: number | null): boolean =>
  typeof kurus === "number" && Number.isFinite(kurus) && kurus > 0 && (kurus < PAY_CHECK_KURUS.min || kurus > PAY_CHECK_KURUS.max);

/** Day number (UTC days since 1970) of a real date in REFUND_LIMITS' years, or null. */
function dayOf(y: number, m: number, d: number): number | null {
  if (y < REFUND_LIMITS.minYear || y > REFUND_LIMITS.maxYear) return null;
  const t = Date.UTC(y, m - 1, d), x = new Date(t);
  return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? t / DAY_MS : null;
}
/** The three date boxes (day 1–2 digits, month 1–2 digits, year 4 digits; surrounding spaces and invisible marks
 * ignored). */
function partsDay(d: unknown, m: unknown, y: unknown): number | null {
  const box = (v: unknown) => text(v).replace(FORMAT, "").trim();
  const D = box(d), M = box(m), Y = box(y);
  return /^\d{1,2}$/.test(D) && /^\d{1,2}$/.test(M) && /^\d{4}$/.test(Y) ? dayOf(Number(Y), Number(M), Number(D)) : null;
}
function isoDay(s: unknown): number | null {
  const m = typeof s === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
  return m ? dayOf(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}
const isoOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const companyText = (s: unknown) => text(s).replace(/\s+/g, " ").trim();
/** A leading character that makes a spreadsheet read the text as a formula. */
const FORMULA_START = /^[=+\-@]/;
function companyOk(s: unknown): boolean {
  if (typeof s !== "string") return false;
  const t = s.trim();
  return t.length >= REFUND_LIMITS.companyMin && t.length <= REFUND_LIMITS.companyMax && !CONTROL.test(t) && !FORMULA_START.test(t);
}
const wholeNumber = (s: string) => (/^\d+$/.test(s) ? Number(s) : 0);

/**
 * Every problem in what the student typed, one per field, in form order (REFUND_FIELDS). Separators are removed
 * first (digitsOnly / ibanDigits / countText), so pasted values pass. A date relation problem (end before start, or
 * more than 180 days) is reported on `end` as dates_order (datesOrder() says which); an empty field gets its field's
 * *_invalid code.
 */
export function refundProblems(r: Partial<RefundInput> | null | undefined): { field: RefundField; code: ValidationCode }[] {
  const out: { field: RefundField; code: ValidationCode }[] = [];
  const add = (field: RefundField, code: ValidationCode) => out.push({ field, code });
  const id = digitsOnly(r?.tc);
  if (!(r?.idType === "ykn" ? isYkn(id) : isTckn(id))) add("tc", "tc_invalid");
  const s = partsDay(r?.startD, r?.startM, r?.startY), e = partsDay(r?.endD, r?.endM, r?.endY);
  if (s == null) add("start", "start_invalid");
  if (e == null) add("end", "end_invalid");
  const ordered = s != null && e != null && e >= s && e - s <= REFUND_LIMITS.maxSpanDays;
  if (s != null && e != null && !ordered) add("end", "dates_order");
  const w = countText(r?.workdays);
  const wMax = ordered ? e - s + 1 : REFUND_LIMITS.maxSpanDays + 1;
  if (!/^\d{1,3}$/.test(w) || Number(w) < 1 || Number(w) > wMax) add("workdays", "workdays_invalid");
  if (!companyOk(companyText(r?.company))) add("company", "company_invalid");
  if (!isVkn(digitsOnly(r?.vkn))) add("vkn", "vkn_invalid");
  if (!isSgk(digitsOnly(r?.sgk))) add("sgk", "sgk_invalid");
  if (!isTrIban("TR" + ibanDigits(r?.iban))) add("iban", "iban_invalid");
  const st = countText(r?.staff);
  if (!/^\d{1,6}$/.test(st) || Number(st) < 1) add("staff", "staff_invalid");
  if (parseTl(r?.pay) == null) add("pay", "pay_invalid");
  return out;
}

/**
 * Which date relation a dates_order problem is about: the end before the start, or more than REFUND_LIMITS.maxSpanDays
 * between them; null when both dates are usable and in order (or a date is unusable: that is its own problem). The
 * message says which; the code stays dates_order.
 */
export function datesOrder(r: Partial<RefundInput> | null | undefined): "end_before_start" | "too_long" | null {
  const s = partsDay(r?.startD, r?.startM, r?.startY), e = partsDay(r?.endD, r?.endM, r?.endY);
  if (s == null || e == null) return null;
  return e < s ? "end_before_start" : e - s > REFUND_LIMITS.maxSpanDays ? "too_long" : null;
}

/**
 * What the calendar beside a date's boxes shows (ISO dates): the date the boxes hold ("" when unusable), the day it
 * opens at, and the days it offers, which are only days refundProblems() accepts: years minYear–maxYear, and with the
 * other date usable, start in [end − maxSpanDays, end] or end in [start, start + maxSpanDays]. It opens at the date
 * typed, else (for the end) at the start, else at the term's internship start or end; always inside the offered days.
 */
export function datePickRange(r: Partial<RefundInput> | null | undefined, w: "start" | "end",
  term: { start: string; end: string }): { value: string; focus: string; min: string; max: string } {
  const s = partsDay(r?.startD, r?.startM, r?.startY), e = partsDay(r?.endD, r?.endM, r?.endY);
  let min = dayOf(REFUND_LIMITS.minYear, 1, 1)!, max = dayOf(REFUND_LIMITS.maxYear, 12, 31)!;
  const own = w === "start" ? s : e, other = w === "start" ? e : s;
  if (other != null) {
    if (w === "start") { min = Math.max(min, other - REFUND_LIMITS.maxSpanDays); max = Math.min(max, other); }
    else { min = Math.max(min, other); max = Math.min(max, other + REFUND_LIMITS.maxSpanDays); }
  }
  const at = own ?? (w === "end" ? s : null) ?? isoDay(w === "start" ? term.start : term.end) ?? min;
  return { value: own == null ? "" : isoOf(own), focus: isoOf(Math.min(max, Math.max(min, at))), min: isoOf(min), max: isoOf(max) };
}

/** The payload's `refund`. Call it when refundProblems() is empty; an unusable field gives "" or 0, never throws. */
export function normalizeRefund(r: Partial<RefundInput> | null | undefined): RefundPayload {
  const s = partsDay(r?.startD, r?.startM, r?.startY), e = partsDay(r?.endD, r?.endM, r?.endY);
  return {
    tc: digitsOnly(r?.tc), start: s == null ? "" : isoOf(s), end: e == null ? "" : isoOf(e),
    workdays: wholeNumber(countText(r?.workdays)), company: companyText(r?.company),
    vkn: digitsOnly(r?.vkn), sgk: digitsOnly(r?.sgk), iban: "TR" + ibanDigits(r?.iban),
    staff: wholeNumber(countText(r?.staff)), payKurus: parseTl(r?.pay) ?? 0,
  };
}

/** Code.gs's exact refusals, one per rule (kept in step with validateRefund_; no value is ever echoed). */
export const REFUND_ERRORS = {
  refund_missing: "Devlet katkısı: bilgiler eksik.",
  refund_tc: "Devlet katkısı: T.C. Kimlik No geçersiz.",
  refund_dates: "Devlet katkısı: staj tarihleri geçersiz.",
  refund_workdays: "Devlet katkısı: iş günü sayısı geçersiz.",
  refund_company: "Devlet katkısı: işletme adı geçersiz.",
  refund_vkn: "Devlet katkısı: vergi kimlik numarası geçersiz.",
  refund_sgk: "Devlet katkısı: SGK sicil numarası geçersiz.",
  refund_iban: "Devlet katkısı: IBAN geçersiz.",
  refund_staff: "Devlet katkısı: çalışan sayısı geçersiz.",
  refund_pay: "Devlet katkısı: ücret tutarı geçersiz.",
} as const satisfies Partial<Record<ServerTextKey, string>>;
export type RefundServerKey = keyof typeof REFUND_ERRORS;
const REFUND_KEYS: readonly (keyof RefundPayload)[] = ["tc", "start", "end", "workdays", "company", "vkn", "sgk", "iban", "staff", "payKurus"];

/**
 * The server's rule on the normalized payload (mirror of Code.gs validateRefund_, first failing rule wins):
 * the key of the refusal, or null when Code.gs accepts it. Missing = not an object, or any key absent/null.
 */
export function refundPayloadError(p: unknown): RefundServerKey | null {
  if (!p || typeof p !== "object" || Array.isArray(p)) return "refund_missing";
  const r = p as Record<string, unknown>;
  if (REFUND_KEYS.some((k) => r[k] == null)) return "refund_missing";
  if (!isTckn(r.tc) && !isYkn(r.tc)) return "refund_tc";          // the portal takes either (it is not told which)
  const s = isoDay(r.start), e = isoDay(r.end);
  if (s == null || e == null || e < s || e - s > REFUND_LIMITS.maxSpanDays) return "refund_dates";
  const w = r.workdays as number;
  if (!Number.isInteger(w) || w < 1 || w > e - s + 1) return "refund_workdays";
  if (!companyOk(r.company)) return "refund_company";
  if (!isVkn(r.vkn)) return "refund_vkn";
  if (!isSgk(r.sgk)) return "refund_sgk";
  if (!isTrIban(r.iban)) return "refund_iban";
  const st = r.staff as number;
  if (!Number.isInteger(st) || st < 1 || st > REFUND_LIMITS.staffMax) return "refund_staff";
  const pay = r.payKurus as number;
  if (!Number.isSafeInteger(pay) || pay <= 0) return "refund_pay";
  return null;
}

// --- Server messages ------------------------------------------------------
// REVIEW-04 Note 1 (D-137): Code.gs answers in Turkish only, in its own wording. The site never shows that text
// for a known message: each server string maps to a site-authored TR/EN text (teslim.yaml › serverErrors, by the
// second column) that says what happened and what to do. Captured values (file name, MB, length) are kept.
// Unknown strings still pass through as raw text. The third column is the Umami reason code: unchanged.
// Keep in step with the `error:` strings in doPost (tests/unit/contract.test.ts reads Code.gs and checks each).
/** Code.gs CONFIG.DEDUP_SEC: the same e-mail address cannot start a second submission within this many seconds. */
export const DEDUP_SEC = 3;
export const SERVER_TEXT_KEYS = ["invalid_key", "captcha_failed", "invalid_request_id", "closed", "required_fields", "name_too_long",
  "name_invalid", "email_too_long", "email_invalid", "email_domain", "sid_format", "rate_limited", "bad_package", "unknown_field",
  "missing_doc", "missing_cumartesi", "missing_dekont", "missing_ek1", "bad_content", "total_size", "too_large", "not_pdf",
  "busy", "in_progress", "rollback", "contract_mismatch", "server_error",
  "refund_missing", "refund_tc", "refund_dates", "refund_workdays", "refund_company", "refund_vkn", "refund_sgk", "refund_iban",
  "refund_staff", "refund_pay"] as const;
export type ServerTextKey = (typeof SERVER_TEXT_KEYS)[number];
// [pattern (named groups: file, mb, max), site text key, Umami code, doc?]
export const SERVER_ERRORS: [RegExp, ServerTextKey, string, DocKey?][] = [
  [/^Geçersiz form anahtarı\.$/, "invalid_key", "invalid_key"],
  [/^Robot doğrulaması başarısız/, "captcha_failed", "captcha_failed"],
  [/^Geçersiz gönderim anahtarı/, "invalid_request_id", "invalid_request_id"],
  [/^Teslim süresi doldu/, "closed", "closed"],
  [/^Ad Soyad, Öğrenci No ve E-posta zorunludur\.$/, "required_fields", "required_fields"],
  [/^Ad Soyad çok uzun \(en fazla (?<max>\d+) karakter\)\.$/, "name_too_long", "name_too_long"],
  [/^Ad Soyad alanında geçersiz kontrol karakteri var\.$/, "name_invalid", "name_invalid"],
  [/^E-posta adresi çok uzun\.$/, "email_too_long", "email_too_long"],
  [/^Geçersiz e-posta\.$/, "email_invalid", "email_invalid"],
  [/^Lütfen @std\.bogazici\.edu\.tr/, "email_domain", "email_domain"],
  [/^Geçersiz öğrenci numarası/, "sid_format", "sid_format"],
  [/^Az önce bir gönderim aldık/, "rate_limited", "rate_limited"],
  [/^Belge paketi geçersiz\.$/, "bad_package", "bad_package"],
  [/^Tanınmayan belge alanı gönderildi\.$/, "unknown_field", "unknown_field"],
  [/^Eksik zorunlu belge: (?<file>.+)$/, "missing_doc", "missing_doc"],
  [/^Cumartesi çalışması için/, "missing_cumartesi", "missing_doc", "cumartesi"],
  [/^Geri ödeme için Ödeme Dekontu/, "missing_dekont", "missing_doc", "dekont"],
  [/^Geri ödeme için EK-1/, "missing_ek1", "missing_doc", "ek1"],
  // Devlet katkısı (REFUND_ERRORS): exact strings, before the generic "(.+) …" file patterns.
  [/^Devlet katkısı: bilgiler eksik\.$/, "refund_missing", "refund_missing"],
  [/^Devlet katkısı: T\.C\. Kimlik No geçersiz\.$/, "refund_tc", "refund_tc"],
  [/^Devlet katkısı: staj tarihleri geçersiz\.$/, "refund_dates", "refund_dates"],
  [/^Devlet katkısı: iş günü sayısı geçersiz\.$/, "refund_workdays", "refund_workdays"],
  [/^Devlet katkısı: işletme adı geçersiz\.$/, "refund_company", "refund_company"],
  [/^Devlet katkısı: vergi kimlik numarası geçersiz\.$/, "refund_vkn", "refund_vkn"],
  [/^Devlet katkısı: SGK sicil numarası geçersiz\.$/, "refund_sgk", "refund_sgk"],
  [/^Devlet katkısı: IBAN geçersiz\.$/, "refund_iban", "refund_iban"],
  [/^Devlet katkısı: çalışan sayısı geçersiz\.$/, "refund_staff", "refund_staff"],
  [/^Devlet katkısı: ücret tutarı geçersiz\.$/, "refund_pay", "refund_pay"],
  [/^(?<file>.+) içeriği geçersiz\.$/, "bad_content", "bad_content"],
  // Before the generic "(.+) çok büyük" pattern, which would also match it.
  [/^Toplam boyut çok büyük \(>(?<mb>\d+) MB\)\.$/, "total_size", "total_size"],
  [/^(?<file>.+) çok büyük \(>(?<mb>\d+) MB\)\.$/, "too_large", "too_large"],
  [/^(?<file>.+) geçerli bir PDF değil\.$/, "not_pdf", "not_pdf"],
  [/^Teslim sunucusu önceki bir isteği tamamlıyor/, "busy", "busy"],
  [/^Bu teslim isteği hâlâ işleniyor/, "in_progress", "in_progress"],
  [/^Teslim tamamlanamadı/, "rollback", "rollback"],
  [/^Teslim dönemi yapılandırması uyuşmuyor/, "contract_mismatch", "contract_mismatch"],
  [/^Sunucu hatası, lütfen tekrar deneyin\.$/, "server_error", "server_error"],
];
export interface ServerError { key: ServerTextKey; code: string; doc: string; file: string; mb: string; max: string }
/** The site text a server error maps to, with its captured values; null for a string the site does not know. */
export function serverError(m: unknown): ServerError | null {
  const msg = String(m || "");
  for (const [re, key, code, docKey] of SERVER_ERRORS) {
    const hit = msg.match(re);
    if (!hit) continue;
    const g = hit.groups ?? {};
    const file = g.file ?? "";
    return { key, code, doc: docKey || (file ? SERVER_DOC[file.replace(/\.pdf$/i, "")] || "" : ""), file, mb: g.mb ?? "", max: g.max ?? "" };
  }
  return null;
}
/** The values a site text may use: {doc} {file} {mb} {max} {sec}. `docName` is the site's name for the document. */
export function serverVars(e: ServerError, docName?: string): Record<string, string> {
  const doc = docName ? (e.file ? `${docName} (${e.file})` : docName) : e.file;
  return { doc, file: e.file, mb: e.mb, max: e.max, sec: String(DEDUP_SEC) };
}
/** A site text with its values filled in (plain; the island renders it through md()). */
export const serverText = (template: string, e: ServerError, docName?: string) =>
  template.replace(/\{(doc|file|mb|max|sec)\}/g, (_, k) => serverVars(e, docName)[k]);
/** Server file names (Code.gs FILE_MAP) → slot keys, so `doc` reads the same for client and server errors. */
export const SERVER_DOC: Record<string, DocKey> = { rapor: "rapor", staj_sicil_formu: "sicil", staj_anketi: "anketi",
  cumartesi_yazisi: "cumartesi", dekont: "dekont", ek1: "ek1" };
export function serverCode(m: unknown): { code: string; doc: string } {
  const e = serverError(m);
  return e ? { code: e.code, doc: e.doc } : { code: "unknown", doc: "" };
}

/** Network-ish failure, as submit.js classified it. */
export const isNetworkError = (e: unknown) =>
  (e as Error)?.name === "AbortError" || /fetch|load failed|network|networkerror/i.test(String((e as Error)?.message ?? e));
