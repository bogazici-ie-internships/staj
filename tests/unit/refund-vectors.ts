// Devlet katkısı (3308) refund details: ONE vector list for the site's checks (src/lib/submission/contract.ts,
// tests/unit/contract.test.ts) and for Code.gs validateRefund_ (a local-only sandbox test runs the same lists).
// Data only, no side effects. Checksum-valid T.C. Kimlik No and TR IBAN values come from
// src/lib/submission/sample.json and nowhere else: tests/unit/sample-data.test.ts fails on any other one.
import SAMPLE from "../../src/lib/submission/sample.json" with { type: "json" };
import type { RefundPayload, RefundServerKey } from "../../src/lib/submission/contract";

const R = SAMPLE.refund;
const IBAN_FULL = "TR" + R.iban;

/** The sample's normalized payload: what the site sends and Code.gs accepts. */
export const VALID_REFUND: RefundPayload = {
  tc: R.tc, start: "2026-12-14", end: "2027-01-15", workdays: 24, company: R.company,
  vkn: R.vkn, sgk: R.sgk, iban: IBAN_FULL, staff: 42, payKurus: 2500050,
};

/**
 * Invisible format characters (Unicode category Cf) that bank apps, messengers and PDF copies carry around or inside a
 * number. The site drops them while the student types (digitsOnly); the server rule sees only the cleaned payload, so a
 * raw value with one of them is refused there (the TCKN / IBAN / PAYLOADS rows below).
 */
export const MARKS: [string, string][] = [
  ["left-to-right mark U+200E", "\u200E"], ["right-to-left mark U+200F", "\u200F"],
  ["left-to-right embedding U+202A", "\u202A"], ["pop directional formatting U+202C", "\u202C"],
  ["left-to-right isolate U+2066", "\u2066"], ["zero-width space U+200B", "\u200B"],
  ["word joiner U+2060", "\u2060"], ["byte order mark U+FEFF", "\uFEFF"], ["soft hyphen U+00AD", "\u00AD"],
];

/** [label, value, valid] — isTckn / isTckn_ (11 digits, first ≠ 0, d10 and d11 checksums; a 99… YKN passes). */
export const TCKN: [string, unknown, boolean][] = [
  ["the sample", R.tc, true],
  ["a YKN (99…)", SAMPLE.refundYkn, true],
  ["11th digit wrong", "10000000147", false],
  ["10th digit wrong", "10000000156", false],
  ["checksums pass but the first digit is 0", "01234567840", false],
  ["all ones", "11111111111", false],
  ["10 digits", R.tc.slice(0, 10), false],
  ["12 digits", R.tc + "0", false],
  ["a letter", R.tc.slice(0, 10) + "a", false],
  ["a space inside (not normalized)", R.tc.slice(0, 5) + " " + R.tc.slice(5), false],
  ["a left-to-right mark before it (not normalized)", "\u200E" + R.tc, false],
  ["a zero-width space inside (not normalized)", R.tc.slice(0, 5) + "\u200B" + R.tc.slice(5), false],
  ["empty", "", false],
  ["a number, not text", Number(R.tc), false],
  ["undefined", undefined, false],
];

/** [label, value, valid] — isVkn / isVkn_ (10-digit GİB check digit, or an 11-digit T.C. Kimlik No). */
export const VKN: [string, unknown, boolean][] = [
  ["the sample (10 digits)", R.vkn, true],
  ["a leading zero", "0123456789", true],
  ["an 11-digit T.C. Kimlik No (sole proprietor)", R.tc, true],
  ["11 digits that are not a T.C. Kimlik No", "12345678901", false],
  ["check digit wrong", "1234567891", false],
  ["9 digits", "123456789", false],
  ["letters", "12345678ab", false],
  ["empty", "", false],
  ["null", null, false],
];

/** [label, value, valid] — isSgk / isSgk_ (exactly 26 digits). */
export const SGK: [string, unknown, boolean][] = [
  ["the sample", R.sgk, true],
  ["leading zeros", "00" + R.sgk.slice(2), true],
  ["25 digits", R.sgk.slice(1), false],
  ["27 digits", R.sgk + "0", false],
  ["a letter", R.sgk.slice(0, 25) + "x", false],
  ["empty", "", false],
  ["a number, not text", 12345, false],
];

/** [label, value, valid] — isTrIban / isTrIban_ ("TR" + 24 digits, mod 97 = 1). */
export const IBAN: [string, unknown, boolean][] = [
  ["the sample", IBAN_FULL, true],
  ["check digits wrong", "TR85" + R.iban.slice(2), false],
  ["25 characters", IBAN_FULL.slice(0, -1), false],
  ["27 characters", IBAN_FULL + "0", false],
  ["without TR", R.iban, false],
  ["lower-case tr (not normalized)", "tr" + R.iban, false],
  ["spaces (not normalized)", IBAN_FULL.replace(/(.{4})/g, "$1 ").trim(), false],
  ["inside bidi embedding marks (not normalized)", "\u202A" + IBAN_FULL + "\u202C", false],
  ["a word joiner inside (not normalized)", IBAN_FULL.slice(0, 8) + "\u2060" + IBAN_FULL.slice(8), false],
  ["another country", "DE" + R.iban, false],
  ["empty", "", false],
  ["undefined", undefined, false],
];

const P = (patch: Record<string, unknown>) => ({ ...VALID_REFUND, ...patch });
const without = (key: keyof RefundPayload) => Object.fromEntries(Object.entries(VALID_REFUND).filter(([k]) => k !== key));

/**
 * [label, payload, expected key] — the server rule on the normalized payload (refundPayloadError here,
 * validateRefund_ in Code.gs; the key's exact message is REFUND_ERRORS[key]). null = accepted.
 * Sample range: 14.12.2026–15.01.2027 = 33 calendar days.
 */
/** Yabancı Kimlik No (foreign nationals, maintainer 2026-11-29): 11 digits starting with 99; the T.C. check digits are
 * not required (not every such number is known to meet them). Raw values, as isTckn: separators are cleaned before. */
export const YKN: [string, unknown, boolean][] = [
  ["the sample YKN (also meets the T.C. rule)", SAMPLE.refundYkn, true],
  ["99 and 9 digits, not meeting the T.C. rule", SAMPLE.refundYknNoCheck, true],
  ["99 and 8 digits", "9912345678", false],
  ["99 and 10 digits", "991234567890", false],
  ["98 and 9 digits", "98123456789", false],
  ["a T.C. number", R.tc, false],
  ["a letter", "9912345678a", false],
  ["a left-to-right mark before it (not normalized)", "\u200E" + SAMPLE.refundYknNoCheck, false],
  ["a number, not text", Number(SAMPLE.refundYknNoCheck), false],
];

export const PAYLOADS: [string, unknown, RefundServerKey | null][] = [
  ["the sample", VALID_REFUND, null],
  ["no refund object", undefined, "refund_missing"],
  ["null", null, "refund_missing"],
  ["an array", [], "refund_missing"],
  ["text", "refund", "refund_missing"],
  ["a field left out", without("iban"), "refund_missing"],
  ["a field null", P({ sgk: null }), "refund_missing"],
  ["T.C. Kimlik No checksum", P({ tc: "10000000147" }), "refund_tc"],
  ["T.C. Kimlik No as a number", P({ tc: Number(R.tc) }), "refund_tc"],
  ["T.C. Kimlik No with an invisible mark (not cleaned)", P({ tc: "\u200E" + R.tc }), "refund_tc"],
  ["a YKN", P({ tc: SAMPLE.refundYkn }), null],
  ["a YKN not meeting the T.C. rule (99 and 9 digits)", P({ tc: SAMPLE.refundYknNoCheck }), null],
  ["99 and 8 digits", P({ tc: "9912345678" }), "refund_tc"],
  ["98 and 9 digits, not a T.C. number", P({ tc: "98123456789" }), "refund_tc"],
  ["start not ISO", P({ start: "14.12.2026" }), "refund_dates"],
  ["an impossible date", P({ end: "2027-02-29" }), "refund_dates"],
  ["a year before 2000", P({ start: "1999-12-14" }), "refund_dates"],
  ["end before start", P({ end: "2026-12-13" }), "refund_dates"],
  ["same day with 1 workday", P({ end: "2026-12-14", workdays: 1 }), null],
  ["end − start = 180 days", P({ end: "2027-06-12" }), null],
  ["end − start = 181 days", P({ end: "2027-06-13" }), "refund_dates"],
  ["workdays 0", P({ workdays: 0 }), "refund_workdays"],
  ["workdays = calendar days (33)", P({ workdays: 33 }), null],
  ["workdays > calendar days (34)", P({ workdays: 34 }), "refund_workdays"],
  ["workdays not whole", P({ workdays: 2.5 }), "refund_workdays"],
  ["workdays as text", P({ workdays: "24" }), "refund_workdays"],
  ["company 1 character", P({ company: "A" }), "refund_company"],
  ["company 200 characters", P({ company: "x".repeat(200) }), null],
  ["company 201 characters", P({ company: "x".repeat(201) }), "refund_company"],
  ["company with a control character", P({ company: "Örnek\nLojistik" }), "refund_company"],
  ["company not text", P({ company: 5 }), "refund_company"],
  // A leading = + - @ would be a live formula once the row is pasted into the official .xlsx template.
  ["company starting with =", P({ company: '=HYPERLINK("https://example.invalid/";"Örnek A.Ş.")' }), "refund_company"],
  ["company starting with + after spaces", P({ company: "  +90 Lojistik" }), "refund_company"],
  ["company starting with -", P({ company: "-Örnek Lojistik" }), "refund_company"],
  ["company starting with @", P({ company: "@Örnek Lojistik" }), "refund_company"],
  ["company with = inside", P({ company: "A=B Lojistik Ltd. Şti." }), null],
  ["VKN with a leading zero", P({ vkn: "0123456789" }), null],
  ["VKN an 11-digit T.C. Kimlik No", P({ vkn: R.tc }), null],
  ["VKN checksum", P({ vkn: "1234567891" }), "refund_vkn"],
  ["SGK with leading zeros", P({ sgk: "00" + R.sgk.slice(2) }), null],
  ["SGK 25 digits", P({ sgk: R.sgk.slice(1) }), "refund_sgk"],
  ["SGK with a zero-width space (not cleaned)", P({ sgk: R.sgk.slice(0, 4) + "\u200B" + R.sgk.slice(4) }), "refund_sgk"],
  ["IBAN without TR", P({ iban: R.iban }), "refund_iban"],
  ["IBAN check digits", P({ iban: "TR85" + R.iban.slice(2) }), "refund_iban"],
  ["IBAN 25 characters", P({ iban: IBAN_FULL.slice(0, -1) }), "refund_iban"],
  ["IBAN with spaces", P({ iban: IBAN_FULL.replace(/(.{4})/g, "$1 ").trim() }), "refund_iban"],
  ["IBAN inside bidi embedding marks (not cleaned)", P({ iban: "\u202A" + IBAN_FULL + "\u202C" }), "refund_iban"],
  ["staff 0", P({ staff: 0 }), "refund_staff"],
  ["staff 999999", P({ staff: 999999 }), null],
  ["staff 1000000", P({ staff: 1000000 }), "refund_staff"],
  ["staff as text", P({ staff: "42" }), "refund_staff"],
  ["pay 0", P({ payKurus: 0 }), "refund_pay"],
  ["pay negative", P({ payKurus: -100 }), "refund_pay"],
  ["pay not whole kuruş", P({ payKurus: 2500050.5 }), "refund_pay"],
  ["pay as text", P({ payKurus: "2500050" }), "refund_pay"],
  ["pay beyond safe integers", P({ payKurus: 2 ** 53 }), "refund_pay"],
];
