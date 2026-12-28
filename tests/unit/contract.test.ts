// The frozen portal contract, at unit level. The browser-level golden
// comparison lives in tests/e2e/contract.spec.ts.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import {
  MAX_MB, MAX_TOTAL_MB, buildPayload, checkEmail, checkFile, checkName, checkSid, createRequestId,
  liveEmailOk, liveSidOk, requiredDocs, sameContract, serverCode, serverError, serverText, titleCaseName, type Campaign,
  DEDUP_SEC, SERVER_ERRORS, SERVER_TEXT_KEYS,
  EMPTY_REFUND, REFUND_ERRORS, REFUND_FIELDS, REFUND_LIMITS, countText, datePickRange, datesOrder, digitsOnly, ibanDigits, isSgk, isTckn, isTrIban, isVkn, isYkn,
  normalizeRefund, parseTl, refundPayloadError, refundProblems, type RefundInput,
} from "../../src/lib/submission/contract";
import SAMPLE from "../../src/lib/submission/sample.json" with { type: "json" };
import { IBAN, MARKS, PAYLOADS, SGK, TCKN, YKN, VALID_REFUND, VKN } from "./refund-vectors";

const golden = JSON.parse(readFileSync("tests/baseline/contract-golden.json", "utf8"));
const C: Campaign = { contractVersion: 1, campaignId: "2026-summer", term: "2026 Yaz", yearDone: 2026, semester: "Summer",
  internshipStart: "2026-05-16", internshipEnd: "2026-09-20", deadline: "2026-10-12 10:00", graceDays: 10 };

const pdfFile = (bytes: string, name = "a.pdf", type = "application/pdf") => new File([bytes], name, { type });

describe("names and fields (submit.js)", () => {
  it("title-cases Turkish names like Code.gs", () => {
    expect(titleCaseName("  örnek   öğrenci ")).toBe(SAMPLE.name);
    expect(titleCaseName("İKİNCİ ıssız-IŞILTI")).toBe("İkinci Issız-Işıltı");
    expect(titleCaseName("ikinci")).toBe("İkinci");
  });
  it("student id: 10 digits starting with 20", () => {
    expect(checkSid("")).toBe("required_fields");
    expect(checkSid("1099402001")).toBe("sid_format");
    expect(checkSid(` ${SAMPLE.sid} `)).toBeNull();
    expect(liveSidOk("")).toBe(true);
    expect(liveSidOk("20214")).toBe(false);
  });
  it("email: required → valid → student domain", () => {
    expect(checkEmail("")).toBe("required_fields");
    expect(checkEmail("ornek")).toBe("email_invalid");
    expect(checkEmail(SAMPLE.emailOther)).toBe("email_domain");
    expect(checkEmail("ORNEK.OGRENCI@STD.bogazici.edu.tr ")).toBeNull();
    expect(liveEmailOk(SAMPLE.emailOther)).toBe(false);
    expect(checkName("  ")).toBe("required_fields");
  });
  it("situations decide the extra slots", () => {
    expect(requiredDocs({ saturday: false, reimbursement: false }).map((d) => d.key)).toEqual(["rapor", "sicil", "anketi"]);
    expect(requiredDocs({ saturday: true, reimbursement: true }).map((d) => d.key)).toEqual(["rapor", "sicil", "anketi", "cumartesi", "dekont", "ek1"]);
  });
});

describe("file checks mirror Code.gs", () => {
  it("accepts a real PDF", async () => expect(await checkFile("rapor", pdfFile("%PDF-1.4\nxx\n%%EOF\n"))).toBe("ok"));
  it("rejects by type/extension", async () => expect(await checkFile("rapor", pdfFile("x", "a.docx", "application/msword"))).toBe("not_pdf"));
  it("rejects a renamed non-PDF (signature)", async () => expect(await checkFile("rapor", pdfFile("PK\u0003\u0004 %%EOF"))).toBe("not_pdf"));
  it("rejects a truncated PDF (no %%EOF in the last 2 KB)", async () =>
    expect(await checkFile("rapor", pdfFile("%PDF-1.4\n" + "x".repeat(4000)))).toBe("not_pdf"));
  it("size limit is strictly greater-than, per document", async () => {
    const at = (n: number) => pdfFile("%PDF-" + "x".repeat(n - 12) + "\n%%EOF\n");
    expect(await checkFile("ek1", at(1024 * 1024))).toBe("ok");
    expect(await checkFile("ek1", at(1024 * 1024 + 1))).toBe("too_large");
  });
  it("limits match FILE_MAP in Code.gs (when the local copy exists)", () => {
    expect(MAX_TOTAL_MB).toBe(45);
    const gs = "_maintainer/Code.gs";
    if (!existsSync(gs)) return;
    const src = readFileSync(gs, "utf8");
    for (const [k, mb] of Object.entries(MAX_MB)) expect(src).toMatch(new RegExp(`${k}:\\s*\\{[^}]*maxMb: ${mb}\\s*\\}`));
    expect(src).toMatch(/MAX_TOTAL_MB:\s+45/);
  });
});

describe("contract gate", () => {
  const ok = { ok: true, open: true, contract: { ...C } };
  it("matches only on every field, strictly", () => {
    expect(sameContract(ok, C)).toBe(true);
    expect(sameContract({ ...ok, open: false }, C)).toBe(false);
    for (const k of Object.keys(C) as (keyof Campaign)[]) {
      const bad = { ...ok, contract: { ...C, [k]: typeof C[k] === "number" ? (C[k] as number) + 1 : C[k] + "x" } };
      expect(sameContract(bad, C), k).toBe(false);
    }
  });
});

describe("payload", () => {
  it("has submit.js's keys in submit.js's order", () => {
    const p = buildPayload({ formKey: "k", campaign: C, requestId: "r", recaptchaToken: "t", name: SAMPLE.nameInput,
      studentId: ` ${SAMPLE.sid} `, email: ` ${SAMPLE.emailMixed} `, flags: { saturday: true, reimbursement: false }, hp: "",
      files: { rapor: { filename: "r.pdf", dataB64: "AA==" } } });
    expect(Object.keys(p)).toEqual(golden.happy_saturday.requests[1].keys);
    expect(p).toMatchObject({ name: SAMPLE.name, studentId: SAMPLE.sid, email: SAMPLE.emailMixed,
      flags: { saturday: true, reimbursement: false }, files: { rapor: { filename: "r.pdf", mimeType: "application/pdf", dataB64: "AA==" } } });
  });
  it("refund: never sent when the flag is off (golden keys, byte for byte), last when it is on", () => {
    const base = { formKey: "k", campaign: C, requestId: "r", recaptchaToken: "t", name: SAMPLE.nameInput,
      studentId: SAMPLE.sid, email: SAMPLE.email, hp: "", files: { rapor: { filename: "r.pdf", dataB64: "AA==" } } };
    const refund = normalizeRefund(SAMPLE.refund);
    const keys = golden.reimbursement.requests[1].keys as string[];
    const plain = buildPayload({ ...base, flags: { saturday: true, reimbursement: false } });
    const off = buildPayload({ ...base, flags: { saturday: true, reimbursement: false }, refund });
    expect(Object.keys(off)).toEqual(keys);
    expect(off).not.toHaveProperty("refund");
    expect(JSON.stringify(off)).toBe(JSON.stringify(plain));
    const on = buildPayload({ ...base, flags: { saturday: false, reimbursement: true }, refund });
    expect(Object.keys(on)).toEqual([...keys, "refund"]);
    expect("refund" in on && on.refund).toEqual(VALID_REFUND);
    expect(Object.keys("refund" in on ? on.refund : {})).toEqual(Object.keys(VALID_REFUND));
    // The flag on without refund details: the payload is the old one (Code.gs then answers refund_missing).
    expect(Object.keys(buildPayload({ ...base, flags: { saturday: false, reimbursement: true } }))).toEqual(keys);
  });
  it("request ids are v4 UUIDs, also without randomUUID", () => {
    expect(createRequestId()).toMatch(/^[0-9a-f-]{36}$/);
    const noUuid = { getRandomValues: (a: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(a) } as unknown as Crypto;
    expect(createRequestId(noUuid)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(createRequestId(null as unknown as Crypto)).toBe("");
  });
});

describe("devlet katkısı (refund) details", () => {
  const R = SAMPLE.refund;
  const OK: RefundInput = { ...R };
  const codes = (patch: Partial<RefundInput>) => refundProblems({ ...OK, ...patch }).map((p) => `${p.field}:${p.code}`);
  const g4 = (s: string) => s.replace(/(.{4})/g, "$1 ").trim();

  it.each(TCKN)("T.C. Kimlik No: %s", (_label, v, ok) => expect(isTckn(v)).toBe(ok));
  it.each(YKN)("Yabancı Kimlik No: %s", (_label, v, ok) => expect(isYkn(v)).toBe(ok));

  it("the identity number follows the nationality chosen: T.C. check digits, or 99 and 9 more digits", () => {
    const NO_CHECK = SAMPLE.refundYknNoCheck;                       // a 99 number that does not meet the T.C. rule
    expect(isTckn(NO_CHECK)).toBe(false);
    expect(codes({ idType: "ykn", tc: NO_CHECK })).toEqual([]);
    expect(codes({ idType: "ykn", tc: SAMPLE.refundYkn })).toEqual([]);
    expect(codes({ idType: "ykn", tc: R.tc })).toEqual(["tc:tc_invalid"]);        // a T.C. number is not a YKN
    expect(codes({ idType: "ykn", tc: "9912345678" })).toEqual(["tc:tc_invalid"]); // 10 digits
    expect(codes({ idType: "ykn", tc: "99 123.456-789" })).toEqual([]);             // pasted with separators
    expect(codes({ idType: "tc", tc: NO_CHECK })).toEqual(["tc:tc_invalid"]);
    expect(codes({ idType: "tc", tc: SAMPLE.refundYkn })).toEqual([]);              // meets the T.C. rule: accepted
    // No choice recorded (a draft saved before the choice existed, or EMPTY_REFUND): T.C.
    expect(codes({ idType: undefined })).toEqual([]);
    expect(codes({ idType: "", tc: NO_CHECK })).toEqual(["tc:tc_invalid"]);
    expect(EMPTY_REFUND.idType).toBe("tc");
    // The payload is unchanged: the number only, never the choice.
    expect(normalizeRefund({ ...OK, idType: "ykn", tc: "99 123 456 789" })).toEqual({ ...normalizeRefund(OK), tc: NO_CHECK });
    expect(Object.keys(normalizeRefund({ ...OK, idType: "ykn" }))).not.toContain("idType");
  });
  it.each(VKN)("Vergi Kimlik No: %s", (_label, v, ok) => expect(isVkn(v)).toBe(ok));
  it.each(SGK)("SGK işyeri sicil no: %s", (_label, v, ok) => expect(isSgk(v)).toBe(ok));
  it.each(IBAN)("IBAN: %s", (_label, v, ok) => expect(isTrIban(v)).toBe(ok));
  it.each(PAYLOADS)("server rule on the payload (Code.gs validateRefund_): %s", (_label, p, key) => expect(refundPayloadError(p)).toBe(key));

  it("amounts in kuruş: the last . or , followed by 1–2 digits is the decimal mark, the rest is grouping", () => {
    const cases: [unknown, number | null][] = [
      ["25.000,50", 2500050], ["25000.50", 2500050], ["25000", 2500000], ["1.234.567", 123456700],
      ["25,000.50", 2500050], ["25000,5", 2500050], ["25 000,50", 2500050], ["25.000,50 TL", 2500050], ["₺25.000,50", 2500050],
      ["0,50", 50], ["12,5", 1250], ["9.999.999,99", 999999999],
      ["0", null], ["0,00", null], ["-5", null], ["abc", null], ["", null], ["25.", null], [",50", null],
      ["25.000.50", null], ["2.50.000", null], ["1.234,567", null], ["25,000,50", null], ["999999999999999", null],
      [undefined, null], [{}, null],
    ];
    for (const [s, kurus] of cases) expect(parseTl(s), String(s)).toBe(kurus);
  });

  it("separators people paste are removed; letters stay so the checks reject them", () => {
    expect(digitsOnly(" 100-000.001 46 ")).toBe("10000000146");
    expect(digitsOnly("12a4")).toBe("12a4");
    expect(ibanDigits("TR84 9999 9000")).toBe("8499999000");
    expect(ibanDigits("tr84-9999")).toBe("849999");
  });

  it("invisible format characters pasted with a number are removed too; TR is dropped after them", () => {
    for (const [label, m] of MARKS) {
      expect(digitsOnly(`${m}${R.tc}${m}`), label).toBe(R.tc);
      expect(digitsOnly(`${R.sgk.slice(0, 4)}${m}${R.sgk.slice(4)}`), label).toBe(R.sgk);
      expect(ibanDigits(`${m}TR${R.iban}${m}`), label).toBe(R.iban);
      expect(ibanDigits(`${m}${g4("TR" + R.iban)}${m}`), label).toBe(R.iban);
      expect(countText(`${m}42${m}`), label).toBe("42");
      expect(parseTl(`${m}25.000,50${m}`), label).toBe(2500050);
      const r = { ...OK, tc: `${m}${R.tc}`, startD: `${m}14`, endY: `2027${m}`, workdays: `24${m}`, vkn: `${R.vkn}${m}`,
        sgk: `${m}${R.sgk}`, iban: `${m}TR ${g4(R.iban)}${m}`, staff: `${m}42`, pay: `${m}25.000,50 TL${m}` };
      expect(refundProblems(r), label).toEqual([]);
      expect(normalizeRefund(r), label).toEqual(VALID_REFUND);
      expect(refundPayloadError(normalizeRefund(r)), label).toBeNull();
    }
    // The bidi wrap a bank app puts around a copied IBAN: LRE … PDF, the field's "TR" prefix typed as well.
    expect(ibanDigits("\u202ATR84 9999 9000 0000 0000 0123 45\u202C")).toBe("849999900000000000012345");
    // Letters still stay, so a wrong value is still refused.
    expect(digitsOnly("\u200E12a4")).toBe("12a4");
  });

  it("a long grouped paste fits the raw input before it is cleaned (SGK and IBAN)", () => {
    const sizes = [1, 4, 2, 2, 7, 3, 2, 2, 3];
    const parts = sizes.map((n, i) => R.sgk.slice(sizes.slice(0, i).reduce((a, b) => a + b, 0), sizes.slice(0, i + 1).reduce((a, b) => a + b, 0)));
    const sgk = parts.join(" - ");
    expect(digitsOnly(sgk)).toBe(R.sgk);
    expect(sgk.length).toBeGreaterThan(REFUND_LIMITS.inputMaxLength);
    expect(sgk.length).toBeLessThanOrEqual(REFUND_LIMITS.inputMaxLengthLong);
    const iban = g4("TR" + R.iban).split(" ").join(" - ");
    expect(ibanDigits(iban)).toBe(R.iban);
    expect(iban.length).toBeLessThanOrEqual(REFUND_LIMITS.inputMaxLengthLong);
  });

  it("workdays and staff: spaces go; . or , only where they group thousands properly, otherwise the value is refused", () => {
    expect(countText(" 1 500 ")).toBe("1500");
    expect(countText("1.500")).toBe("1500");
    expect(countText("1,500")).toBe("1500");
    expect(countText("12.345.678")).toBe("12345678");
    for (const raw of ["2.4", "12.5", "12,5", "15.00", "1.5000", "1.500,000", "1,500.000", ".500", "500.", "4-2"]) expect(countText(raw), raw).toBe(raw);
    expect(codes({ workdays: "2.4" })).toEqual(["workdays:workdays_invalid"]);   // not read as 24
    expect(codes({ workdays: "2,4" })).toEqual(["workdays:workdays_invalid"]);
    expect(codes({ staff: "12.5" })).toEqual(["staff:staff_invalid"]);           // not read as 125
    expect(codes({ staff: "1.500,000" })).toEqual(["staff:staff_invalid"]);
    expect(codes({ staff: "4-2" })).toEqual(["staff:staff_invalid"]);
    for (const s of ["1,500", "1.500", "1 500"]) {
      expect(codes({ staff: s }), s).toEqual([]);
      expect(normalizeRefund({ ...OK, staff: s }).staff, s).toBe(1500);
    }
    expect(codes({ staff: "999.999" })).toEqual([]);
    expect(codes({ staff: "1.000.000" })).toEqual(["staff:staff_invalid"]);
    expect(normalizeRefund({ ...OK, workdays: " 24 " }).workdays).toBe(24);
    expect(normalizeRefund({ ...OK, workdays: "2.4" }).workdays).toBe(0);
  });

  it("the sample has no problems and normalizes to the payload Code.gs accepts", () => {
    expect(refundProblems(OK)).toEqual([]);
    expect(normalizeRefund(OK)).toEqual(VALID_REFUND);
    expect(Object.keys(normalizeRefund(OK))).toEqual(["tc", "start", "end", "workdays", "company", "vkn", "sgk", "iban", "staff", "payKurus"]);
    expect(refundPayloadError(normalizeRefund(OK))).toBeNull();
  });

  it("pasted values (spaces, dots, dashes, TR typed into the IBAN, amount formats) normalize to the same payload", () => {
    const pasted: Partial<RefundInput>[] = [
      { tc: ` ${R.tc.slice(0, 3)} ${R.tc.slice(3, 6)} ${R.tc.slice(6)} ` }, { tc: R.tc.replace(/^(\d{3})/, "$1-") },
      { vkn: `${R.vkn.slice(0, 3)}.${R.vkn.slice(3, 6)}.${R.vkn.slice(6)}` }, { vkn: g4(R.vkn) },
      { sgk: g4(R.sgk) }, { sgk: R.sgk.replace(/(\d{4})/g, "$1-") }, { sgk: R.sgk.replace(/(\d{2})/g, "$1.").replace(/\.$/, "") },
      { iban: g4("TR" + R.iban) }, { iban: "tr" + R.iban }, { iban: "TR " + R.iban }, { iban: g4(R.iban) }, { iban: R.iban.replace(/(\d{4})/g, "$1-") },
      { workdays: " 24 " }, { staff: " 42 " },
      { pay: "25000.50" }, { pay: "25000,50" }, { pay: "25.000,50 TL" }, { pay: "25,000.50" }, { pay: " 25 000,50 " },
      { startD: " 14 ", startM: "12" }, { endD: "15", endM: "1" }, { company: `  ${R.company.replace(" ", "   ")} ` },
    ];
    for (const p of pasted) {
      const r = { ...OK, ...p };
      expect(refundProblems(r), JSON.stringify(p)).toEqual([]);
      expect(normalizeRefund(r), JSON.stringify(p)).toEqual(VALID_REFUND);
      expect(refundPayloadError(normalizeRefund(r)), JSON.stringify(p)).toBeNull();
    }
  });

  it("every field reports its own code, in form order (the summary reads top to bottom)", () => {
    expect(REFUND_FIELDS).toEqual(["tc", "start", "end", "workdays", "company", "vkn", "sgk", "iban", "staff", "pay"]);
    expect(codes({ tc: "", startD: "", endY: "", workdays: "", company: "", vkn: "", sgk: "", iban: "", staff: "", pay: "" })).toEqual([
      "tc:tc_invalid", "start:start_invalid", "end:end_invalid", "workdays:workdays_invalid", "company:company_invalid",
      "vkn:vkn_invalid", "sgk:sgk_invalid", "iban:iban_invalid", "staff:staff_invalid", "pay:pay_invalid"]);
    expect(codes({ tc: "10000000147" })).toEqual(["tc:tc_invalid"]);
    expect(codes({ vkn: "1234567891" })).toEqual(["vkn:vkn_invalid"]);
    expect(codes({ vkn: R.tc })).toEqual([]);
    expect(codes({ sgk: R.sgk.slice(1) })).toEqual(["sgk:sgk_invalid"]);
    expect(codes({ iban: "85" + R.iban.slice(2) })).toEqual(["iban:iban_invalid"]);
    expect(codes({ iban: R.iban.slice(1) })).toEqual(["iban:iban_invalid"]);
    expect(codes({ pay: "0" })).toEqual(["pay:pay_invalid"]);
  });

  it("dates: real calendar dates (years 2000–2099), start ≤ end, end − start ≤ 180 days", () => {
    expect(codes({ startD: "31", startM: "11" })).toEqual(["start:start_invalid"]);
    expect(codes({ startD: "0" })).toEqual(["start:start_invalid"]);
    expect(codes({ startM: "13" })).toEqual(["start:start_invalid"]);
    expect(codes({ startY: "26" })).toEqual(["start:start_invalid"]);
    expect(codes({ startY: "1999" })).toEqual(["start:start_invalid"]);
    expect(codes({ endD: "29", endM: "02", endY: "2027" })).toEqual(["end:end_invalid"]);
    expect(codes({ startY: "2027", endD: "29", endM: "02", endY: "2028" })).toEqual([]); // leap day
    expect(codes({ endD: "13", endM: "12", endY: "2026" })).toEqual(["end:dates_order"]);
    expect(codes({ endD: "14", endM: "12", endY: "2026", workdays: "1" })).toEqual([]);
    expect(codes({ endD: "12", endM: "06", endY: "2027" })).toEqual([]); // 180 days
    expect(codes({ endD: "13", endM: "06", endY: "2027" })).toEqual(["end:dates_order"]); // 181 days
    expect(normalizeRefund({ ...OK, endD: "12", endM: "6", endY: "2027" }).end).toBe("2027-06-12");
  });

  it("dates_order says which relation fails: the end before the start, or more than 180 days between them", () => {
    expect(datesOrder(OK)).toBeNull();
    expect(datesOrder({ ...OK, endD: "13", endM: "12", endY: "2026" })).toBe("end_before_start");
    expect(datesOrder({ ...OK, endD: "13", endM: "06", endY: "2027" })).toBe("too_long");
    expect(datesOrder({ ...OK, endD: "12", endM: "06", endY: "2027" })).toBeNull();
    expect(datesOrder({ ...OK, startD: "" })).toBeNull();                      // an unusable date is its own problem
    expect(datesOrder(null)).toBeNull();
  });

  it("the calendar beside the date boxes offers only days the checks accept, and opens where the student is", () => {
    const TERM = { start: "2026-12-12", end: "2027-01-17" };
    const none = { ...OK, startD: "", startM: "", startY: "", endD: "", endM: "", endY: "" };
    // Nothing typed: the term's internship start / end, any day of 2000–2099.
    expect(datePickRange(none, "start", TERM)).toEqual({ value: "", focus: "2026-12-12", min: "2000-01-01", max: "2099-12-31" });
    expect(datePickRange(none, "end", TERM)).toEqual({ value: "", focus: "2027-01-17", min: "2000-01-01", max: "2099-12-31" });
    // A start typed: the end opens at it and offers start … start + 180 days (the 181st day is refused by the checks).
    const s = { ...none, startD: "14", startM: "12", startY: "2026" };
    expect(datePickRange(s, "end", TERM)).toEqual({ value: "", focus: "2026-12-14", min: "2026-12-14", max: "2027-06-12" });
    expect(datesOrder({ ...s, endD: "12", endM: "6", endY: "2027" })).toBeNull();
    expect(datesOrder({ ...s, endD: "13", endM: "6", endY: "2027" })).toBe("too_long");
    expect(datePickRange(s, "start", TERM)).toMatchObject({ value: "2026-12-14", focus: "2026-12-14", min: "2000-01-01" });
    // Both typed: each opens at its own date and is held within 180 days on its side of the other.
    expect(datePickRange(OK, "start", TERM)).toEqual({ value: "2026-12-14", focus: "2026-12-14", min: "2026-07-19", max: "2027-01-15" });
    expect(datePickRange(OK, "end", TERM)).toEqual({ value: "2027-01-15", focus: "2027-01-15", min: "2026-12-14", max: "2027-06-12" });
    // Only an end typed: the start opens at the term's start, inside end − 180 … end.
    const e = { ...none, endD: "15", endM: "1", endY: "2027" };
    expect(datePickRange(e, "start", TERM)).toEqual({ value: "", focus: "2026-12-12", min: "2026-07-19", max: "2027-01-15" });
    // An end that is before the term's start: the start opens at the end (the last day it may be).
    expect(datePickRange({ ...none, endD: "1", endM: "12", endY: "2026" }, "start", TERM).focus).toBe("2026-12-01");
    // Half-typed, impossible or out-of-range boxes count as nothing typed (31.02, year 1999, a 2-digit year).
    for (const bad of [{ startD: "31", startM: "2", startY: "2027" }, { startD: "1", startM: "1", startY: "1999" }, { startD: "1", startM: "1", startY: "27" }, { startD: "14", startM: "", startY: "" }])
      expect(datePickRange({ ...none, ...bad }, "start", TERM).value).toBe("");
    // The start side's edge matches the checks too: end − 180 accepted, end − 181 refused.
    expect(datesOrder({ ...e, startD: "19", startM: "7", startY: "2026" })).toBeNull();
    expect(datesOrder({ ...e, startD: "18", startM: "7", startY: "2026" })).toBe("too_long");
    // Both typed but wrong (the katki-hata state): the date keeps its value, the offered days follow the other date, and
    // it opens at the nearest day offered.
    const reversed = { ...none, startD: "14", startM: "12", startY: "2026", endD: "10", endM: "12", endY: "2026" };
    expect(datesOrder(reversed)).toBe("end_before_start");
    expect(datePickRange(reversed, "end", TERM)).toEqual({ value: "2026-12-10", focus: "2026-12-14", min: "2026-12-14", max: "2027-06-12" });
    expect(datePickRange(reversed, "start", TERM)).toEqual({ value: "2026-12-14", focus: "2026-12-10", min: "2026-06-13", max: "2026-12-10" });
    const tooLong = { ...none, startD: "14", startM: "12", startY: "2026", endD: "1", endM: "8", endY: "2027" };
    expect(datesOrder(tooLong)).toBe("too_long");
    expect(datePickRange(tooLong, "end", TERM)).toMatchObject({ value: "2027-08-01", focus: "2027-06-12", max: "2027-06-12" });
    expect(datePickRange(tooLong, "start", TERM)).toMatchObject({ value: "2026-12-14", focus: "2027-02-02", min: "2027-02-02" });
    // Spaces and invisible marks around a box are ignored, as by the checks.
    expect(datePickRange({ ...none, startD: " 14 ", startM: "12​", startY: "2026" }, "start", TERM).value).toBe("2026-12-14");
    expect(datePickRange(null, "start", TERM).focus).toBe("2026-12-12");
  });

  it("workdays: a whole number from 1 to the calendar days of the range (inclusive)", () => {
    expect(codes({ workdays: "33" })).toEqual([]);
    expect(codes({ workdays: "34" })).toEqual(["workdays:workdays_invalid"]);
    expect(codes({ workdays: "0" })).toEqual(["workdays:workdays_invalid"]);
    expect(codes({ workdays: "2,5" })).toEqual(["workdays:workdays_invalid"]);
    expect(codes({ workdays: "1000" })).toEqual(["workdays:workdays_invalid"]);
    expect(codes({ endD: "14", endM: "12", endY: "2026", workdays: "2" })).toEqual(["workdays:workdays_invalid"]);
    // Dates unusable: only the 181-day ceiling applies, the date problem is reported on its own field.
    expect(codes({ startD: "", workdays: "181" })).toEqual(["start:start_invalid"]);
    expect(codes({ startD: "", workdays: "182" })).toEqual(["start:start_invalid", "workdays:workdays_invalid"]);
  });

  it("company: 2–200 characters after trimming, no control characters, no formula start; staff: 1–999999", () => {
    expect(codes({ company: " A " })).toEqual(["company:company_invalid"]);
    for (const c of ["=1+1", " +90 Lojistik", "-Örnek", "@Örnek", '=HYPERLINK("https://example.invalid/";"X")'])
      expect(codes({ company: c }), c).toEqual(["company:company_invalid"]);
    expect(codes({ company: "A=B Lojistik" })).toEqual([]);
    expect(codes({ company: " AB " })).toEqual([]);
    expect(codes({ company: "x".repeat(200) })).toEqual([]);
    expect(codes({ company: "x".repeat(201) })).toEqual(["company:company_invalid"]);
    expect(codes({ company: "Örnek\u0001Lojistik" })).toEqual(["company:company_invalid"]);
    expect(normalizeRefund({ ...OK, company: " Örnek \t Lojistik  A.Ş. " }).company).toBe("Örnek Lojistik A.Ş.");
    expect(codes({ staff: "0" })).toEqual(["staff:staff_invalid"]);
    expect(codes({ staff: "1" })).toEqual([]);
    expect(codes({ staff: "999999" })).toEqual([]);
    expect(codes({ staff: "1000000" })).toEqual(["staff:staff_invalid"]);
    expect(codes({ staff: "12a" })).toEqual(["staff:staff_invalid"]);
    expect(normalizeRefund({ ...OK, staff: "1.250" }).staff).toBe(1250);
  });

  it("never throws on unexpected input (a thrown value could reach the js_error event)", () => {
    const junk: unknown[] = [undefined, null, 0, 12, NaN, true, {}, [], "x", Symbol("s")];
    for (const g of junk) {
      for (const f of [isTckn, isVkn, isSgk, isTrIban, parseTl, digitsOnly, ibanDigits, refundPayloadError] as ((v: unknown) => unknown)[])
        expect(() => f(g)).not.toThrow();
      expect(() => refundProblems(g as RefundInput)).not.toThrow();
      expect(() => normalizeRefund(g as RefundInput)).not.toThrow();
      const all = Object.fromEntries(Object.keys(OK).map((k) => [k, g])) as unknown as RefundInput;
      expect(() => refundProblems(all)).not.toThrow();
      expect(() => normalizeRefund(all)).not.toThrow();
    }
    expect(refundProblems(null as unknown as RefundInput).map((p) => p.field)).toEqual(REFUND_FIELDS);
  });
});

describe("server messages", () => {
  // REVIEW-04 Note 1 (D-137): known server strings become the site's own TR/EN texts (teslim.yaml › serverErrors).
  const T = YAML.parse(readFileSync("src/content/pages/teslim.yaml", "utf8")).serverErrors as Record<string, { tr: string; en: string }>;
  const say = (m: string, lang: "tr" | "en", docName?: string) => { const e = serverError(m); return e ? serverText(T[e.key][lang], e, docName) : m; };
  it("shows the site's text for known errors (TR and EN), keeps captured values, passes unknown ones", () => {
    expect(say("Geçersiz e-posta.", "en")).toBe("The email address is not valid. Check it in the Student Information step.");
    expect(say("Geçersiz e-posta.", "tr")).toBe("E-posta adresi geçerli değil. Öğrenci Bilgileri adımında adresinizi kontrol ediniz.");
    expect(say("rapor.pdf çok büyük (>10 MB).", "en", "Internship Report")).toBe("Internship Report (rapor.pdf) can be at most 10 MB. Make the file smaller and select it again in the Documents step.");
    expect(say("rapor.pdf çok büyük (>10 MB).", "tr")).toContain("rapor.pdf en fazla 10 MB");
    expect(say("Toplam boyut çok büyük (>45 MB).", "en")).toBe("The combined file size exceeds the 45 MB limit. Make your files smaller and select them again in the Documents step.");
    expect(say("Ad Soyad çok uzun (en fazla 80 karakter).", "tr")).toContain("en fazla 80 karakter");
    expect(say("Bilinmeyen.", "en")).toBe("Bilinmeyen.");
  });
  it("duplicate-submission guard: says what happened, gives the wait, covers the second tab", () => {
    const tr = say("Az önce bir gönderim aldık; birkaç saniye sonra tekrar deneyin.", "tr"), en = say("Az önce bir gönderim aldık; birkaç saniye sonra tekrar deneyin.", "en");
    expect(tr).toContain(`en az ${DEDUP_SEC} saniye`); expect(tr).toContain("başka bir sekmeden veya cihazdan"); expect(tr).toContain("referans numarası");
    expect(en).toContain(`at least ${DEDUP_SEC} seconds`); expect(en).toContain("another tab or device"); expect(en).toContain("reference number");
  });
  // Code.gs is gitignored (it holds the form key): CI checks the committed snapshot, a local run also checks
  // that the snapshot is current (UPDATE-07, D-143). Regenerate: node scripts/baseline/code_gs_snapshot.mjs
  const SNAP = JSON.parse(readFileSync("tests/baseline/code-gs-snapshot.json", "utf8")) as { sha256: string; dedupSec: number; errors: string[] };
  it("DEDUP_SEC equals Code.gs CONFIG.DEDUP_SEC", () => {
    expect(SNAP.dedupSec, "DEDUP_SEC not found in Code.gs").not.toBeNull();
    expect(DEDUP_SEC).toBe(SNAP.dedupSec);
  });
  it.skipIf(!existsSync("_maintainer/Code.gs"))("the Code.gs snapshot is current (local copy present)", async () => {
    const { codeGsSnapshot } = await import("../../scripts/lib/code-gs.mjs");
    const { sha256, dedupSec, errors } = codeGsSnapshot(readFileSync("_maintainer/Code.gs", "utf8"));
    expect({ sha256, dedupSec, errors }, "Code.gs changed: run node scripts/baseline/code_gs_snapshot.mjs").toEqual({ sha256: SNAP.sha256, dedupSec: SNAP.dedupSec, errors: SNAP.errors });
  });
  it("every error Code.gs can return maps to a site text, and every text exists in TR and EN", () => {
    const all = SNAP.errors;
    expect(all.length).toBeGreaterThanOrEqual(27);
    expect(all.filter((x) => !serverError(x))).toEqual([]);
    expect(Object.keys(T).sort()).toEqual([...SERVER_TEXT_KEYS].sort());
    for (const k of SERVER_TEXT_KEYS) { expect(T[k].tr, k).toBeTruthy(); expect(T[k].en, k).toBeTruthy(); }
    // Placeholders a pattern captures are used by its text, in both languages.
    for (const [re, key] of SERVER_ERRORS) for (const g of ["file", "mb", "max"]) if (re.source.includes(`?<${g}>`))
      for (const l of ["tr", "en"] as const) expect(T[key][l], `${key}.${l}`).toMatch(g === "file" ? /\{doc\}/ : new RegExp(`\\{${g}\\}`));
  });
  it("every devlet katkısı message maps to its own key, Umami code and TR/EN text (rows before the file patterns)", () => {
    const keys = Object.keys(REFUND_ERRORS);
    expect(keys).toEqual(["refund_missing", "refund_tc", "refund_dates", "refund_workdays", "refund_company", "refund_vkn",
      "refund_sgk", "refund_iban", "refund_staff", "refund_pay"]);
    for (const [k, msg] of Object.entries(REFUND_ERRORS)) {
      expect(msg, k).toMatch(/^Devlet katkısı: [^']+\.$/);
      expect(serverError(msg)?.key, msg).toBe(k);
      expect(serverCode(msg), msg).toEqual({ code: k, doc: "" });
      expect(k).toMatch(/^[a-z_]+$/);
      expect((SERVER_TEXT_KEYS as readonly string[]).includes(k), k).toBe(true);
      expect(T[k].tr, k).toContain("Devlet Katkısı Bilgileri adımında");
      expect(T[k].en, k).toContain("Government Contribution Details step");
    }
    const at = (key: string) => SERVER_ERRORS.findIndex(([, k]) => k === key);
    for (const k of keys) expect(at(k), k).toBeLessThan(at("bad_content"));
    expect(serverError("Devlet katkısı: IBAN geçersiz. ek")).toBeNull();
  });
  it("maps to Umami codes + slot keys", () => {
    expect(serverCode("rapor.pdf geçerli bir PDF değil.")).toEqual({ code: "not_pdf", doc: "rapor" });
    expect(serverCode("staj_sicil_formu.pdf çok büyük (>5 MB).")).toEqual({ code: "too_large", doc: "sicil" });
    expect(serverCode("Geri ödeme için EK-1 gerekli")).toEqual({ code: "missing_doc", doc: "ek1" });
    expect(serverCode("Geçersiz e-posta.")).toEqual({ code: "email_invalid", doc: "" });
    expect(serverCode("??")).toEqual({ code: "unknown", doc: "" });
  });
});
