// Devlet katkısı (3308) on the portal side: Code.gs validateRefund_, the "Geri Ödeme" sheet and record()'s
// rollback, run in a sandbox (node:vm) with stubbed Apps Script services. Code.gs is gitignored (it holds the form
// key), so the sandbox part runs only where the local copy exists, like the snapshot sha test in contract.test.ts.
// Assertions are booleans and counts on purpose: a failing diff must never print Code.gs source or CONFIG values.
// The vectors are the site's own (tests/unit/refund-vectors.ts), so the two sides cannot drift apart.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { REFUND_ERRORS, serverError } from "../../src/lib/submission/contract";
import SAMPLE from "../../src/lib/submission/sample.json" with { type: "json" };
import { IBAN, PAYLOADS, SGK, TCKN, VALID_REFUND, VKN } from "./refund-vectors";

const GS = "_maintainer/Code.gs";
const HAS_GS = existsSync(GS);
const MESSAGES = Object.values(REFUND_ERRORS) as string[];

/** The 23 cells of row 1: the official template's B–R headers (A–Q here), a separator, the internal columns. */
const EXPECTED_HEADER = [
  "SIRA NO", "ADI SOYADI", "T.C. KİMLİK NUMARASI", "ÖĞRENCİ NUMARASI", "STAJ BAŞLANGIÇ TARİHİ", "STAJ BİTİŞ TARİHİ",
  "TOPLAM STAJ İŞ GÜNÜ SAYISI", "ADI / ÜNVANI", "VERGİ KİMLİK NUMARASI", "SGK SİCİL NUMARASI", "IBAN NUMARASI",
  "ÇALIŞAN PERSONEL SAYISI", "ÖĞRENCİNİN ALDIĞI ÜCRET", "ASGARİ ÜCRET NET TUTARI",
  "İŞLETME TARAFINDAN ÖĞRENCİYE ÖDENMESİ GEREKEN AYLIK ASGARİ TUTAR (ASGARİ ÜCRET NET %30)",
  "İŞLETME TARAFINDAN ÖĞRENCİYE ÖDENMESİ GEREKEN TOPLAM ASGARİ TUTAR (NET ASGARİ ÜCRET/30*İŞ YERİ EĞİTİMİ GÜN SAYISI)",
  "İŞLETMEYE ÖDENECEK TUTAR",
  "", "Teslim Tarihi", "Geç (gün)", "Submission ID", "E-posta", "ZIP",
];
/** 1-based columns written as plain text ('@') before their values: C, D, I, J, K and U (Submission ID). */
const TEXT_COLS = [3, 4, 9, 10, 11, 21];

describe("Code.gs snapshot (committed, also checked in CI)", () => {
  const SNAP = JSON.parse(readFileSync("tests/baseline/code-gs-snapshot.json", "utf8")) as { errors: string[] };
  it("holds every devlet katkısı refusal word for word, and no uncaptured expression", () => {
    expect(MESSAGES.every((m) => SNAP.errors.includes(m))).toBe(true);
    expect(SNAP.errors.filter((e) => e.includes("<")).length).toBe(0);
  });
});

// --- A small Apps Script world ----------------------------------------------------------------------------------

type Op = { op: "values" | "format" | "append" | "delete"; sheet: FakeSheet; row: number; col: number; rows: number; cols: number; fmt?: string; lock: boolean };

class World {
  lockHeld = false;
  mails = 0;
  /** Every e-mail sent (subject and body), to check that no submitted value is in one. */
  mailLog: { subject: string; body: string }[] = [];
  driveCalls = 0;
  /** DriveApp.getFileById calls (the trash check of a cached sheet goes through it). */
  fileLookups = 0;
  /** SpreadsheetApp.openById fails this many more times (a temporary Sheets error). */
  openByIdFail = 0;
  /** DriveApp.getFileById fails this many more times with a temporary error (not a "not found"). */
  getFileByIdFail = 0;
  /** SpreadsheetApp.create refuses the names this returns true for (Drive cannot create the file). */
  refuseCreate: ((name: string) => boolean) | null = null;
  /** Spreadsheet.getSpreadsheetTimeZone calls. */
  tzCalls = 0;
  /** Number-format API calls (one per call, however many cells): which sheet and first row. */
  formatCalls: { sheet: FakeSheet; row: number; rows: number }[] = [];
  /** Lines the script logged (console.*), to check that setupTerm prints no ids. */
  consoleLines: string[] = [];
  log: Op[] = [];
  /** SpreadsheetApp.flush() calls: whether the lock was held, and how many writes the log held at that moment. */
  flushes: { lock: boolean; at: number }[] = [];
  failFlush = 0;
  props = new Map<string, string>();
  cache = new Map<string, string>();
  folders = new Map<string, FakeFolder>();
  files = new Map<string, FakeFile>();
  spreadsheets = new Map<string, FakeSpreadsheet>();
  zips: { blobs: { data: unknown; name: string }[] }[] = [];
  nextId = 1;
  id(prefix: string) { return `${prefix}-${this.nextId++}`; }
}

class FakeFile {
  parent: FakeFolder | null = null;
  trashed = false;
  constructor(public world: World, public fileId: string, public name: string) { world.files.set(fileId, this); }
  getId() { return this.fileId; }
  getUrl() { return `https://drive.example/${this.fileId}`; }
  moveTo(folder: FakeFolder) { this.parent = folder; return this; }
  setTrashed(v: boolean) { this.trashed = v; }
  /** Only this file's own flag: whether real Drive also reports a trashed parent here is not relied on. */
  isTrashed() { return this.trashed; }
  getParents() { return iterator(this.parent ? [this.parent] : []); }
}

const iterator = <T>(items: T[]) => { let i = 0; return { hasNext: () => i < items.length, next: () => items[i++] }; };

class FakeFolder {
  trashed = false;
  constructor(public world: World, public folderId: string, public name: string, public parent: FakeFolder | null) { world.folders.set(folderId, this); }
  getId() { return this.folderId; }
  isTrashed() { return this.trashed; }
  children() { return [...this.world.folders.values()].filter((f) => f.parent === this); }
  getFoldersByName(name: string) { return iterator(this.children().filter((f) => f.name === name)); }
  createFolder(name: string) { return new FakeFolder(this.world, this.world.id("folder"), name, this); }
  getFilesByName(name: string) { return iterator([...this.world.files.values()].filter((f) => f.parent === this && f.name === name)); }
  createFile(zip: { blobs: { data: unknown; name: string }[]; name: string }) {
    this.world.zips.push(zip);
    const f = new FakeFile(this.world, this.world.id("zip"), zip.name);
    f.parent = this;
    return f;
  }
}

class FakeSpreadsheet {
  sheet: FakeSheet;
  constructor(public world: World, public ssId: string, public name: string) {
    this.sheet = new FakeSheet(world, this);
    world.spreadsheets.set(ssId, this);
    new FakeFile(world, ssId, name);
  }
  getId() { return this.ssId; }
  getSheets() { return [this.sheet]; }
  getSpreadsheetTimeZone() { this.world.tzCalls++; return "Europe/Istanbul"; }
}

const empty = (v: unknown) => v === "" || v == null;

class FakeSheet {
  rows: unknown[][] = [];
  formats = new Map<string, string>();
  boldRows = new Set<number>();
  frozen = 0;
  failAppend = 0;
  failDelete = 0;
  /** setValues on a data row (row > 1) writes, then throws this many more times (a timeout after the commit). */
  failValuesAfterWrite = 0;
  /** Runs when appendRow fails, before it throws (a hand edit landing in the middle of a submission). */
  onAppendFail: (() => void) | null = null;
  protections: { warningOnly: boolean; description: string }[] = [];
  constructor(public world: World, public parent: FakeSpreadsheet) {}
  getParent() { return this.parent; }
  getLastRow() { for (let i = this.rows.length; i > 0; i--) if ((this.rows[i - 1] ?? []).some((v) => !empty(v))) return i; return 0; }
  getLastColumn() {
    let m = 0;
    for (const r of this.rows) for (let j = r?.length ?? 0; j > 0; j--) if (!empty(r[j - 1])) { m = Math.max(m, j); break; }
    return m;
  }
  maxRows = 50;
  getMaxRows() { return this.maxRows; }
  insertRowsAfter(_after: number, n: number) { this.maxRows += n; return this; }
  cell(row: number, col: number) { return this.rows[row - 1]?.[col - 1] ?? ""; }
  put(row: number, col: number, values: unknown[][]) {
    values.forEach((line, i) => {
      const r = (this.rows[row - 1 + i] ??= []);
      line.forEach((v, j) => { while (r.length < col - 1 + j) r.push(""); r[col - 1 + j] = v; });
    });
  }
  record(op: Op["op"], row: number, col: number, rows: number, cols: number, fmt?: string) {
    this.world.log.push({ op, sheet: this, row, col, rows, cols, fmt, lock: this.world.lockHeld });
  }
  appendRow(values: unknown[]) {
    if (this.failAppend > 0) { this.failAppend--; this.onAppendFail?.(); throw new Error("append failed (test)"); }
    const row = this.getLastRow() + 1;
    this.put(row, 1, [values]);
    this.record("append", row, 1, 1, values.length);
    return this;
  }
  deleteRow(row: number) {
    if (this.failDelete > 0) { this.failDelete--; throw new Error("delete failed (test)"); }
    this.rows.splice(row - 1, 1);
    this.record("delete", row, 1, 1, 0);
    return this;
  }
  setFrozenRows(n: number) { this.frozen = n; }
  clear() { this.rows = []; this.boldRows.clear(); return this; }
  getRange(row: number, col: number, rows = 1, cols = 1) { return new FakeRange(this, row, col, rows, cols); }
  protect() {
    const p = { warningOnly: false, description: "" };
    this.protections.push(p);
    const api = {
      setWarningOnly: (v: boolean) => { p.warningOnly = v; return api; },
      setDescription: (d: string) => { p.description = d; return api; },
    };
    return api;
  }
}

class FakeRange {
  constructor(public sheet: FakeSheet, public row: number, public col: number, public rows: number, public cols: number) {}
  getValues() {
    return Array.from({ length: this.rows }, (_, i) => Array.from({ length: this.cols }, (_, j) => this.sheet.cell(this.row + i, this.col + j)));
  }
  setValues(values: unknown[][]) {
    if (values.length !== this.rows || values.some((l) => l.length !== this.cols)) throw new Error("setValues: size mismatch (test)");
    this.sheet.put(this.row, this.col, values);
    this.sheet.record("values", this.row, this.col, this.rows, this.cols);
    if (this.row > 1 && this.sheet.failValuesAfterWrite > 0) { this.sheet.failValuesAfterWrite--; throw new Error("timed out after the write (test)"); }
    return this;
  }
  clearContent() {
    for (let i = 0; i < this.rows; i++) for (let j = 0; j < this.cols; j++) {
      const r = this.sheet.rows[this.row - 1 + i];
      if (r && this.col - 1 + j < r.length) r[this.col - 1 + j] = "";
    }
    return this;
  }
  setNumberFormat(fmt: string) {
    this.sheet.world.formatCalls.push({ sheet: this.sheet, row: this.row, rows: this.rows });
    for (let i = 0; i < this.rows; i++) for (let j = 0; j < this.cols; j++) this.sheet.formats.set(`${this.row + i}:${this.col + j}`, fmt);
    this.sheet.record("format", this.row, this.col, this.rows, this.cols, fmt);
    return this;
  }
  /** Logged like setNumberFormat on each one-column slice (one op per column when the column has one pattern). */
  setNumberFormats(fmts: string[][]) {
    if (fmts.length !== this.rows || fmts.some((l) => l.length !== this.cols)) throw new Error("setNumberFormats: size mismatch (test)");
    this.sheet.world.formatCalls.push({ sheet: this.sheet, row: this.row, rows: this.rows });
    for (let j = 0; j < this.cols; j++) {
      const col = fmts.map((l) => l[j]);
      col.forEach((f, i) => this.sheet.formats.set(`${this.row + i}:${this.col + j}`, f));
      if (col.every((f) => f === col[0])) this.sheet.record("format", this.row, this.col + j, this.rows, 1, col[0]);
      else col.forEach((f, i) => this.sheet.record("format", this.row + i, this.col + j, 1, 1, f));
    }
    return this;
  }
  setFontWeight(w: string) { if (w === "bold") for (let i = 0; i < this.rows; i++) this.sheet.boldRows.add(this.row + i); return this; }
  setBackground() { return this; }
}

const signed = (buf: Buffer) => Array.from(buf, (b) => (b > 127 ? b - 256 : b));

function services(world: World) {
  const drive = <T>(f: T) => { world.driveCalls++; return f; };
  const line = (...a: unknown[]) => { world.consoleLines.push(a.map(String).join(" ")); };
  return {
    console: { log: line, info: line, warn: line, error: line },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k: string) => world.props.get(k) ?? null,
      setProperty: (k: string, v: string) => { world.props.set(k, String(v)); },
      deleteProperty: (k: string) => { world.props.delete(k); },
    }) },
    CacheService: { getScriptCache: () => ({
      get: (k: string) => world.cache.get(k) ?? null,
      put: (k: string, v: string) => { world.cache.set(k, String(v)); },
      remove: (k: string) => { world.cache.delete(k); },
    }) },
    LockService: { getScriptLock: () => ({
      waitLock: () => { world.lockHeld = true; },
      tryLock: () => { world.lockHeld = true; return true; },
      releaseLock: () => { world.lockHeld = false; },
    }) },
    Utilities: {
      DigestAlgorithm: { MD5: "md5", SHA_256: "sha256" },
      computeDigest: (alg: string, data: unknown) =>
        signed(createHash(alg).update(typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from((data as number[]).map((b) => b & 255))).digest()),
      getUuid: () => randomUUID(),
      sleep: () => {},
      base64Decode: (s: string) => Array.from(Buffer.from(s, "base64")),
      newBlob: (data: unknown, _mime: string, name: string) => ({ data, name }),
      zip: (blobs: { data: unknown; name: string }[], name: string) => ({ blobs, name }),
      parseDate: (s: string) => new Date(`${s}T00:00:00+03:00`),
    },
    DriveApp: {
      getFolderById: (id: string) => { const f = world.folders.get(id); if (!f) throw new Error("no folder (test)"); return drive(f); },
      getFileById: (id: string) => {
        world.fileLookups++;
        if (world.getFileByIdFail > 0) { world.getFileByIdFail--; throw new Error("Service error: Drive (test, temporary)"); }
        const f = world.files.get(id);
        if (!f) throw new Error("No item with the given ID could be found. Possibly because you have not edited this item or you do not have permission to access it. (test)");
        return drive(f);
      },
    },
    SpreadsheetApp: {
      create: (name: string) => {
        if (world.refuseCreate?.(name)) throw new Error("Service error: Spreadsheets (test, create refused)");
        return drive(new FakeSpreadsheet(world, world.id("ss"), name));
      },
      openById: (id: string) => {
        if (world.openByIdFail > 0) { world.openByIdFail--; throw new Error("Service Spreadsheets failed (test, temporary)"); }
        const s = world.spreadsheets.get(id); if (!s) throw new Error("no spreadsheet (test)"); return drive(s);
      },
      open: (file: FakeFile) => drive(world.spreadsheets.get(file.getId())!),
      flush: () => {
        if (world.failFlush > 0) { world.failFlush--; throw new Error("flush failed (test)"); }
        world.flushes.push({ lock: world.lockHeld, at: world.log.length });
      },
    },
    MailApp: { sendEmail: (_to: string, subject: string, body: string) => { world.mails++; world.mailLog.push({ subject, body }); } },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (text: string) => ({ text, setMimeType() { return this; } }),
    },
    UrlFetchApp: { fetch: () => { throw new Error("no network in the sandbox (test)"); } },
  };
}

type Sandbox = {
  world: World; ctx: vm.Context; root: FakeFolder; term: FakeFolder;
  fn: <T = unknown>(name: string) => (...args: unknown[]) => T;
  value: <T = unknown>(expr: string) => T;
};

const SRC = HAS_GS ? readFileSync(GS, "utf8") : "";
const SCRIPT = HAS_GS ? new vm.Script(SRC, { filename: "code-gs-sandbox.js" }) : null;

function sandbox(): Sandbox {
  const world = new World();
  const ctx = vm.createContext(services(world));
  SCRIPT!.runInContext(ctx);
  const value = <T>(expr: string) => vm.runInContext(expr, ctx) as T;
  const root = new FakeFolder(world, value<string>("CONFIG.FOLDER_ID"), "root", null);
  const term = new FakeFolder(world, world.id("folder"), value<string>("CONFIG.CURRENT_TERM"), root);
  const fn = <T>(name: string) => {
    const f = (ctx as Record<string, unknown>)[name];
    if (typeof f !== "function") throw new Error(`Code.gs has no function ${name}`);
    return f as (...args: unknown[]) => T;
  };
  return { world, ctx, root, term, fn, value };
}

const isDate = (v: unknown) => Object.prototype.toString.call(v) === "[object Date]";
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function refundSheetOf(s: Sandbox) {
  const name = `Geri Ödeme — ${s.value<string>("CONFIG.CURRENT_TERM")}`;
  return [...s.world.spreadsheets.values()].filter((x) => x.name === name);
}
function trackingSheetOf(s: Sandbox) {
  const name = `${s.value<string>("CONFIG.TRACK_SHEET_PREFIX")} — ${s.value<string>("CONFIG.CURRENT_TERM")}`;
  return [...s.world.spreadsheets.values()].filter((x) => x.name === name);
}

const RECEIVED_AT = new Date("2027-02-05T13:00:00Z");
const SUBMISSION_ID = "5a0c6a52-7a51-4b3e-9a39-6f1f0d7f1c11";
function callRecord(s: Sandbox, refund: unknown, daysLate = 0, name = SAMPLE.name, submissionId = SUBMISSION_ID) {
  const zip = new FakeFile(s.world, s.world.id("zip"), `${submissionId}.zip`);
  // true: a Geri Ödeme row was written; "yedek": it went to the yedek sheet; false: no refund.
  return s.fn<boolean | "yedek">("record")(name, SAMPLE.sid, SAMPLE.email, ["rapor.pdf", "dekont.pdf", "ek1.pdf"], zip, s.term,
    daysLate, s.value<string>("CONFIG.CAMPAIGN_ID"), submissionId, RECEIVED_AT, refund);
}
const threw = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
/** Every spreadsheet called "Geri Ödeme…", whatever a TA renamed it to. */
const anyRefundSheets = (s: Sandbox) => [...s.world.spreadsheets.values()].filter((x) => x.name.startsWith("Geri Ödeme"));
const holds = (sh: FakeSheet, submissionId: string) => sh.rows.filter((r) => r?.[20] === submissionId).length;
/** "Geri Ödeme — <term> (yedek)": takes the rows while the main sheet cannot. */
function spareSheetsOf(s: Sandbox) {
  const name = `Geri Ödeme — ${s.value<string>("CONFIG.CURRENT_TERM")} (yedek)`;
  return [...s.world.spreadsheets.values()].filter((x) => x.name === name);
}
/** Drive cannot create the yedek sheet: the main sheet's refusal then refuses the submission, as before the yedek. */
const noSpare = (s: Sandbox) => { s.world.refuseCreate = (name) => name.endsWith("(yedek)"); };
const sheetProp = (s: Sandbox) => s.world.props.get(`refundSheetId:${s.value<string>("CONFIG.CAMPAIGN_ID")}`);
/** Every value a student submitted: none may reach an e-mail (the Submission ID only in the log). */
const submittedValues = (submissionId: string) => [SAMPLE.name, SAMPLE.sid, SAMPLE.email, VALID_REFUND.tc, VALID_REFUND.iban,
  VALID_REFUND.iban.slice(2), VALID_REFUND.vkn, VALID_REFUND.sgk, VALID_REFUND.company, submissionId];
const mailHas = (s: Sandbox, values: string[]) => s.world.mailLog.some((m) => values.some((v) => m.subject.includes(v) || m.body.includes(v)));

// --- Validators: the site's vectors against Code.gs -------------------------------------------------------------

describe.skipIf(!HAS_GS)("Code.gs validateRefund_ mirrors the site (local copy present)", () => {
  const s = HAS_GS ? sandbox() : (null as unknown as Sandbox);

  it.each(TCKN)("isTckn_: %s", (_l, v, ok) => expect(s.fn<boolean>("isTckn_")(v) === ok).toBe(true));
  it.each(VKN)("isVkn_: %s", (_l, v, ok) => expect(s.fn<boolean>("isVkn_")(v) === ok).toBe(true));
  it.each(SGK)("isSgk_: %s", (_l, v, ok) => expect(s.fn<boolean>("isSgk_")(v) === ok).toBe(true));
  it.each(IBAN)("isTrIban_: %s", (_l, v, ok) => expect(s.fn<boolean>("isTrIban_")(v) === ok).toBe(true));
  it.each(PAYLOADS)("validateRefund_: %s", (_l, p, key) =>
    expect(s.fn<string>("validateRefund_")(p) === (key ? REFUND_ERRORS[key] : ""), `expected ${key ?? "accepted"}`).toBe(true));

  it("never throws on unexpected input", () => {
    const junk: unknown[] = [undefined, null, 0, 12, NaN, true, {}, [], "x", Symbol("s"), { tc: {} }, { ...VALID_REFUND, start: 5 }];
    for (const f of ["isTckn_", "isVkn_", "isSgk_", "isTrIban_", "validateRefund_"])
      for (const g of junk) expect((() => { try { s.fn(f)(g); return true; } catch { return false; } })(), f).toBe(true);
  });

  it("REFUND_HEADER is the template's 17 columns, an empty separator, then the 5 internal columns", () => {
    const header = s.value<unknown[]>("REFUND_HEADER");
    expect(header.length).toBe(23);
    expect(same(header, EXPECTED_HEADER)).toBe(true);
  });

  it("doGet advertises features.refund = 1 outside the contract", () => {
    const out = JSON.parse(s.fn<{ text: string }>("doGet")().text);
    expect(out.features?.refund === 1).toBe(true);
    expect("features" in out.contract).toBe(false);
  });
});

// --- The Geri Ödeme sheet and record() --------------------------------------------------------------------------

describe.skipIf(!HAS_GS)("Code.gs record(): Geri Ödeme row under the tracking lock (local copy present)", () => {
  it("writes the refund row first, IDs as text formatted before the values, then the tracking row", () => {
    const s = sandbox();
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);

    // A separate "Geri Ödeme" folder under the root, never the term folder (the Grader reads the term folder;
    // T.C. Kimlik No / IBAN must not travel with it).
    const refundFolders = s.root.children().filter((f) => f.name === "Geri Ödeme");
    expect(refundFolders.length).toBe(1);
    const [ss] = refundSheetOf(s);
    expect(refundSheetOf(s).length).toBe(1);
    expect(s.world.files.get(ss.getId())!.parent === refundFolders[0]).toBe(true);
    expect(s.world.props.get("refundFolderId") === refundFolders[0].getId()).toBe(true);
    expect(s.world.props.get(`refundSheetId:${s.value<string>("CONFIG.CAMPAIGN_ID")}`) === ss.getId()).toBe(true);

    // Row 1: the header, bold and frozen.
    const sh = ss.sheet;
    expect(same(sh.getRange(1, 1, 1, 23).getValues()[0], EXPECTED_HEADER)).toBe(true);
    expect(sh.boldRows.has(1) && sh.frozen === 1).toBe(true);

    // Row 2: the template columns, N–Q and the separator empty, then the internal columns.
    expect(sh.getLastRow()).toBe(2);
    const row = sh.getRange(2, 1, 1, 23).getValues()[0];
    const r = VALID_REFUND;
    expect(row[0] === 1).toBe(true);
    expect(row[1] === SAMPLE.name && row[3] === SAMPLE.sid).toBe(true);
    expect(row[2] === r.tc && row[8] === r.vkn && row[9] === r.sgk && row[10] === r.iban).toBe(true);
    expect(isDate(row[4]) && isDate(row[5])).toBe(true);
    expect(row[6] === r.workdays && row[7] === r.company && row[11] === r.staff && row[12] === r.payKurus / 100).toBe(true);
    expect(row.slice(13, 18).every((v) => v === "")).toBe(true);
    expect(isDate(row[18]) && row[19] === 0 && row[20] === SUBMISSION_ID && row[21] === SAMPLE.email).toBe(true);
    expect(typeof row[22] === "string" && (row[22] as string).startsWith("https://")).toBe(true);

    // Formats on row 2 itself, set before the values: '@' on the ID columns, dates on E/F, money on M.
    const valuesAt = s.world.log.findIndex((o) => o.sheet === sh && o.op === "values" && o.row === 2);
    expect(valuesAt).toBeGreaterThan(-1);
    const formatBefore = (col: number, fmt: string) => s.world.log.slice(0, valuesAt).some((o) =>
      o.sheet === sh && o.op === "format" && o.rows === 1 && o.row === 2 && o.fmt === fmt && o.col <= col && col < o.col + o.cols);
    expect(TEXT_COLS.every((c) => formatBefore(c, "@"))).toBe(true);
    expect(formatBefore(5, "dd.mm.yyyy") && formatBefore(6, "dd.mm.yyyy") && formatBefore(13, "#,##0.00")).toBe(true);

    // The tracking row comes after the refund row; both under the lock.
    const [track] = trackingSheetOf(s);
    const appendAt = s.world.log.findIndex((o) => o.sheet === track.sheet && o.op === "append" && o.row === 2);
    expect(appendAt).toBeGreaterThan(valuesAt);
    expect(s.world.log.filter((o) => o.op !== "format" || o.rows === 1).every((o) => o.lock)).toBe(true);
    expect(s.world.lockHeld).toBe(false);
    // The buffered writes are flushed before the lock is released (the next submission reads getLastRow()).
    expect(s.world.flushes.some((f) => f.lock && f.at === s.world.log.length)).toBe(true);

    // The tracking sheet is unchanged: TRACK_HEADER columns only.
    expect(track.sheet.getLastColumn() === s.value<unknown[]>("TRACK_HEADER").length).toBe(true);
  });

  it("numbers rows (Sıra No) and reuses the cached sheet", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const created = s.world.spreadsheets.size;
    expect(callRecord(s, { ...VALID_REFUND }, 3) === true).toBe(true);
    expect(s.world.spreadsheets.size).toBe(created);
    const sh = refundSheetOf(s)[0].sheet;
    expect(sh.getLastRow()).toBe(3);
    expect(sh.cell(3, 1) === 2 && sh.cell(3, 20) === 3).toBe(true);
  });

  it("leading zeros (VKN, SGK) reach the sheet as the same text, in '@' cells", () => {
    const s = sandbox();
    const vkn = "0123456789", sgk = "00" + VALID_REFUND.sgk.slice(2);
    expect(s.fn<string>("validateRefund_")({ ...VALID_REFUND, vkn, sgk }) === "").toBe(true);
    callRecord(s, { ...VALID_REFUND, vkn, sgk });
    const sh = refundSheetOf(s)[0].sheet;
    expect(sh.cell(2, 9) === vkn && sh.cell(2, 10) === sgk && (sh.cell(2, 10) as string).length === 26).toBe(true);
    expect(sh.formats.get("2:9") === "@" && sh.formats.get("2:10") === "@").toBe(true);
  });

  it("columns B and H never start with a formula character, so a copy into the .xlsx template stays text", () => {
    const s = sandbox();
    expect(s.fn<string>("validateRefund_")({ ...VALID_REFUND, company: "=1+1" }) === REFUND_ERRORS.refund_company).toBe(true);
    callRecord(s, { ...VALID_REFUND }, 0, ' =HYPERLINK("https://example.invalid/";"Ali Veli")');
    const sh = refundSheetOf(s)[0].sheet;
    const b = String(sh.cell(2, 2)), h = String(sh.cell(2, 8));
    expect(/^[\s=+\-@']/.test(b) || /^[\s=+\-@']/.test(h)).toBe(false);
    expect(b.length > 0 && h === VALID_REFUND.company).toBe(true);
  });

  it("without refund details: no Geri Ödeme folder, sheet or property, and record() says so", () => {
    const s = sandbox();
    expect(callRecord(s, null) === false).toBe(true);
    expect(refundSheetOf(s).length).toBe(0);
    expect(s.root.children().filter((f) => f.name === "Geri Ödeme").length).toBe(0);
    expect([...s.world.props.keys()].some((k) => k.startsWith("refund"))).toBe(false);
    expect(trackingSheetOf(s)[0].sheet.getLastRow()).toBe(2);
  });

  it("tracking append fails on both attempts: each refund row is deleted, record() throws", () => {
    const s = sandbox();
    callRecord(s, null); // creates the tracking sheet
    trackingSheetOf(s)[0].sheet.failAppend = 2;
    const threw = (() => { try { callRecord(s, { ...VALID_REFUND }); return false; } catch { return true; } })();
    expect(threw).toBe(true);
    const sh = refundSheetOf(s)[0].sheet;
    expect(sh.getLastRow()).toBe(1);
    expect(s.world.log.filter((o) => o.sheet === sh && o.op === "delete").length).toBe(2);
    expect(s.world.log.filter((o) => o.op === "delete").every((o) => o.lock)).toBe(true);
    // Each rollback delete is flushed under that attempt's lock, before the next write.
    const deletes = s.world.log.map((o, i) => (o.op === "delete" ? i : -1)).filter((i) => i >= 0);
    expect(deletes.every((i) => s.world.flushes.some((f) => f.lock && f.at === i + 1))).toBe(true);
    expect(s.world.mails).toBe(0);
    expect(s.world.lockHeld).toBe(false);
  });

  it("a failing flush neither retries nor duplicates: one refund row, one tracking row, record() succeeds", () => {
    const s = sandbox();
    callRecord(s, null); // creates the tracking sheet
    s.world.failFlush = 1;
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(refundSheetOf(s)[0].sheet.getLastRow()).toBe(2);
    expect(trackingSheetOf(s)[0].sheet.getLastRow()).toBe(3);
    expect(s.world.lockHeld).toBe(false);
  });

  it("tracking append fails once: the retry leaves exactly one refund row and one tracking row", () => {
    const s = sandbox();
    callRecord(s, null);
    const track = trackingSheetOf(s)[0].sheet;
    track.failAppend = 1;
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    const sh = refundSheetOf(s)[0].sheet;
    expect(sh.getLastRow()).toBe(2);
    expect(sh.cell(2, 1) === 1).toBe(true);
    expect(track.getLastRow()).toBe(3);
  });

  it("the rollback delete fails: one alert e-mail, the duplicate stays visible (documented)", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND }); // creates both sheets
    const sh = refundSheetOf(s)[0].sheet;
    trackingSheetOf(s)[0].sheet.failAppend = 1;
    sh.failDelete = 1;
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(s.world.mails).toBe(1);
    expect(sh.getLastRow()).toBe(4); // the first submission, the orphan, the retry
  });

  it("a broken tracking header (a column inserted, data present) also rolls the refund row back", () => {
    const s = sandbox();
    callRecord(s, null);
    const track = trackingSheetOf(s)[0].sheet;
    track.rows[0].splice(2, 0, "Yeni sütun");
    s.world.cache.clear();
    const threw = (() => { try { callRecord(s, { ...VALID_REFUND }); return false; } catch { return true; } })();
    expect(threw).toBe(true);
    const sheets = refundSheetOf(s);
    expect(sheets.length === 0 || sheets[0].sheet.getLastRow() <= 1).toBe(true);
  });

  it("a Geri Ödeme header renamed in place is healed; an inserted column refuses and alerts; one added at the end is fine", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const sh = refundSheetOf(s)[0].sheet;
    sh.put(1, 2, [["Ad Soyad (elle)"]]);
    s.world.cache.clear();
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(same(sh.getRange(1, 1, 1, 23).getValues()[0], EXPECTED_HEADER)).toBe(true);
    expect(s.world.mails).toBe(1);

    sh.put(1, 24, [["Not"]]); // after the last column: the 23 checked cells are intact
    s.world.cache.clear();
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(s.world.mails).toBe(1);

    sh.rows[0].splice(5, 0, "Not"); // inside A–W: positions would shift
    s.world.cache.clear();
    noSpare(s); // the yedek sheet cannot take the row either (its own tests: "Geri Ödeme yedek sheet" below)
    const rows = sh.getLastRow();
    const threw = (() => { try { callRecord(s, { ...VALID_REFUND }); return false; } catch { return true; } })();
    expect(threw).toBe(true);
    expect(sh.getLastRow()).toBe(rows);
    expect(s.world.mails).toBe(2);
  });
});

// --- The Geri Ödeme sheet under hand edits and Drive/Sheets failures ---------------------------------------------
// Refund rows exist nowhere else (they are not in the ZIPs), so a hand edit or a failure must never overwrite, lose,
// split or misplace one: the write to that sheet is refused. The row then goes to the yedek sheet (next describe);
// the tests here make the yedek unavailable too (noSpare), the case where the submission is refused (the student
// sees the known rollback message and can retry) and the TAs get the urgent e-mail instead.

describe.skipIf(!HAS_GS)("Code.gs Geri Ödeme sheet: never overwritten, split or lost (local copy present)", () => {
  const ids = (n: number) => Array.from({ length: n }, () => randomUUID());

  it("the header row deleted by hand (3 data rows): the write is refused with one e-mail, no row is overwritten", () => {
    const s = sandbox();
    const subs = ids(3);
    for (const id of subs) callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, id);
    const sh = refundSheetOf(s)[0].sheet;
    sh.deleteRow(1);
    s.world.cache.clear();
    noSpare(s);
    expect(threw(() => callRecord(s, { ...VALID_REFUND }))).toBe(true);
    expect(subs.every((id) => holds(sh, id) === 1)).toBe(true);
    expect(sh.getLastRow()).toBe(3);
    expect(s.world.mails).toBe(1);
  });

  it("the header row deleted by hand (1 data row): that row is kept (never cleared), one e-mail", () => {
    const s = sandbox();
    const [only] = ids(1);
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, only);
    const sh = refundSheetOf(s)[0].sheet;
    sh.deleteRow(1);
    s.world.cache.clear();
    noSpare(s);
    expect(threw(() => callRecord(s, { ...VALID_REFUND }))).toBe(true);
    expect(holds(sh, only)).toBe(1);
    expect(s.world.mails).toBe(1);
  });

  it("two columns swapped by hand (same column count): refused, not relabelled over the existing rows", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const sh = refundSheetOf(s)[0].sheet;
    for (const r of sh.rows) [r[2], r[3]] = [r[3], r[2]];
    s.world.cache.clear();
    noSpare(s);
    expect(threw(() => callRecord(s, { ...VALID_REFUND }))).toBe(true);
    expect(sh.getLastRow()).toBe(2);
    expect(sh.cell(1, 3) === EXPECTED_HEADER[3]).toBe(true);
    expect(s.world.mails).toBe(1);
  });

  it("a header without data rows is simply set up again (no e-mail)", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const sh = refundSheetOf(s)[0].sheet;
    sh.rows.splice(1);
    sh.put(1, 2, [["Ad"]]);
    sh.rows[0].splice(4, 0, "Yeni");
    s.world.cache.clear();
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(same(sh.getRange(1, 1, 1, 23).getValues()[0], EXPECTED_HEADER)).toBe(true);
    expect(sh.getRange(1, 24, 1, 2).getValues()[0].every((v) => v === "")).toBe(true);
    expect(sh.getLastRow()).toBe(2);
    expect(s.world.mails).toBe(0);
  });

  it("a column inserted by hand stops the very next write (the Geri Ödeme header check is not cached)", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const sh = refundSheetOf(s)[0].sheet;
    for (const r of sh.rows) r.splice(3, 0, r === sh.rows[0] ? "Yeni" : "");
    noSpare(s);
    expect(threw(() => callRecord(s, { ...VALID_REFUND }))).toBe(true); // header cache still warm
    expect(sh.getLastRow()).toBe(2);
    expect(s.world.mails).toBe(1);
  });

  it("a trashed Geri Ödeme sheet is noticed: new rows go to a new sheet, the TAs get one e-mail", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const [old] = refundSheetOf(s);
    s.world.files.get(old.getId())!.trashed = true;
    s.world.cache.clear(); // the periodic check is due
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    const fresh = refundSheetOf(s).filter((x) => x !== old);
    expect(fresh.length).toBe(1);
    expect(old.sheet.getLastRow()).toBe(2);
    expect(fresh[0].sheet.getLastRow()).toBe(2);
    expect(s.world.props.get(`refundSheetId:${s.value<string>("CONFIG.CAMPAIGN_ID")}`) === fresh[0].getId()).toBe(true);
    expect(s.world.mails).toBe(1);
  });

  it("a trashed Geri Ödeme folder is noticed the same way: a new folder and sheet, one e-mail", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const [old] = refundSheetOf(s);
    const oldFolder = s.root.children().find((f) => f.name === "Geri Ödeme")!;
    oldFolder.trashed = true;
    s.world.cache.clear();
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    const live = s.root.children().filter((f) => f.name === "Geri Ödeme" && !f.trashed);
    expect(live.length).toBe(1);
    const fresh = refundSheetOf(s).filter((x) => x !== old);
    expect(fresh.length === 1 && s.world.files.get(fresh[0].getId())!.parent === live[0]).toBe(true);
    expect(old.sheet.getLastRow()).toBe(2);
    expect(s.world.mails).toBe(1);
  });

  it("the trash check of the cached sheet runs at most once per cache period", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    s.world.fileLookups = 0;
    callRecord(s, { ...VALID_REFUND });
    expect(s.world.fileLookups).toBe(0);
    s.world.cache.clear();
    callRecord(s, { ...VALID_REFUND });
    expect(s.world.fileLookups).toBe(1);
  });

  it("a temporary Sheets error on a renamed sheet is retried, never answered with a second sheet", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const [ss] = refundSheetOf(s);
    ss.name = "Geri Ödeme 2027 Kış (TA)";
    s.world.files.get(ss.getId())!.name = ss.name;
    s.world.openByIdFail = 1;
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(anyRefundSheets(s).length).toBe(1);
    expect(ss.sheet.getLastRow()).toBe(3);
    expect(s.world.mails).toBe(0);
  });

  it("a broken header on a renamed sheet refuses; no second sheet takes the rows", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const [ss] = refundSheetOf(s);
    ss.name = "Geri Ödeme (arşiv)";
    s.world.files.get(ss.getId())!.name = ss.name;
    ss.sheet.rows[0].splice(5, 0, "Not");
    s.world.cache.clear();
    noSpare(s);
    expect(threw(() => callRecord(s, { ...VALID_REFUND }))).toBe(true);
    expect(anyRefundSheets(s).length).toBe(1);
    expect(s.world.mails).toBe(1);
  });

  it("a failing flush after a Geri Ödeme row e-mails the TAs once; without the situation it stays silent", () => {
    const s = sandbox();
    callRecord(s, null);
    s.world.failFlush = 1;
    expect(callRecord(s, null) === false).toBe(true);
    expect(s.world.mails).toBe(0);
    s.world.failFlush = 1;
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(s.world.mails).toBe(1);
  });

  it("a note or a helper column below the data moves nothing; Sıra No never repeats", () => {
    const s = sandbox();
    const [a, b, c, d] = ids(4);
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, a);
    const sh = refundSheetOf(s)[0].sheet;
    sh.put(40, 2, [["not: kontrol edildi"]]); // a note far below the data, inside A–W
    for (let r = 2; r <= 30; r++) sh.put(r, 24, [[`yardımcı ${r}`]]); // a helper column after W, filled down
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, b);
    expect(sh.cell(3, 21) === b && sh.cell(3, 1) === 2).toBe(true);
    expect(sh.cell(40, 2) === "not: kontrol edildi").toBe(true);
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, c);
    sh.deleteRow(3); // a TA deletes a row in the middle
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, d);
    const numbers = sh.rows.slice(1).filter((r) => typeof r?.[20] === "string" && r[20] !== "").map((r) => r[0]);
    expect(numbers.length).toBe(3);
    expect(new Set(numbers).size).toBe(3);
    expect(holds(sh, d) === 1 && sh.cell(4, 21) === d).toBe(true);
  });

  it("a row right under the data that is not empty is never overwritten", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const sh = refundSheetOf(s)[0].sheet;
    sh.put(3, 2, [["elle yazılmış not"]]);
    const [b] = ids(1);
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, b);
    expect(sh.cell(3, 2) === "elle yazılmış not").toBe(true);
    expect(holds(sh, b)).toBe(1);
  });

  it("a write that fails after it reached the sheet (a timeout) is undone before the retry: one refund row", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const sh = refundSheetOf(s)[0].sheet;
    sh.failValuesAfterWrite = 1;
    const [b] = ids(1);
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, b) === true).toBe(true);
    expect(holds(sh, b)).toBe(1);
    expect(sh.getLastRow()).toBe(3);
    expect(trackingSheetOf(s)[0].sheet.getLastRow()).toBe(3);
  });

  it("the rollback deletes only its own row: a row a TA inserted meanwhile survives, one e-mail", () => {
    const s = sandbox();
    const [a, b] = ids(2);
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, a);
    const sh = refundSheetOf(s)[0].sheet;
    const track = trackingSheetOf(s)[0].sheet;
    track.failAppend = 1;
    track.onAppendFail = () => { sh.rows.splice(1, 0, ["", "TA notu"]); };
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, b) === true).toBe(true);
    expect(sh.rows.some((r) => r?.[1] === "TA notu")).toBe(true);
    expect(holds(sh, a)).toBe(1);
    expect(s.world.mails).toBe(1);
  });

  it("rollback e-mails are rate-limited: a repeating failure sends one", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    trackingSheetOf(s)[0].sheet.failAppend = 2;
    refundSheetOf(s)[0].sheet.failDelete = 2;
    expect(threw(() => callRecord(s, { ...VALID_REFUND }))).toBe(true);
    expect(s.world.mails).toBe(1);
    expect(s.world.lockHeld).toBe(false);
  });

  it("one number-format call for C–M per row (plus U), and the sheet's time zone read once", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const sh = refundSheetOf(s)[0].sheet;
    s.world.tzCalls = 0;
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID());
    callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID());
    const perRow = (row: number) => s.world.formatCalls.filter((c) => c.sheet === sh && c.row === row && c.rows === 1).length;
    expect([2, 3, 4].every((row) => perRow(row) <= 2)).toBe(true);
    expect(s.world.tzCalls).toBe(0);
  });

  it("a new Geri Ödeme sheet is protected (warning only), so a TA is warned before changing its structure", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const sh = refundSheetOf(s)[0].sheet;
    expect(sh.protections.length === 1 && sh.protections[0].warningOnly).toBe(true);
  });
});

describe.skipIf(!HAS_GS)("Code.gs setupTerm (run once from the editor; local copy present)", () => {
  it("creates the term folder, both sheets and the Geri Ödeme folder under the lock; a second run changes nothing", () => {
    const s = sandbox();
    const term = s.value<string>("CONFIG.CURRENT_TERM");
    s.fn("setupTerm")();
    const counts = () => ({
      termFolders: s.root.children().filter((f) => f.name === term).length,
      refundFolders: s.root.children().filter((f) => f.name === "Geri Ödeme").length,
      refund: refundSheetOf(s).length, track: trackingSheetOf(s).length, files: s.world.files.size,
      props: [...s.world.props.keys()].sort(),
    });
    const first = counts();
    expect(first.termFolders === 1 && first.refundFolders === 1 && first.refund === 1 && first.track === 1).toBe(true);
    expect(s.world.files.get(trackingSheetOf(s)[0].getId())!.parent === s.term).toBe(true);
    expect(s.world.log.every((o) => o.lock)).toBe(true);
    expect(s.world.lockHeld).toBe(false);
    s.fn("setupTerm")();
    expect(same(counts(), first)).toBe(true);
    expect(s.world.lockHeld).toBe(false);
    expect(refundSheetOf(s)[0].sheet.protections.length).toBe(1);
    expect(s.world.mails).toBe(0);

    // Status lines only: no Drive ids, no root folder id, no form key.
    const out = s.world.consoleLines.join("\n");
    const secretish = [...s.world.folders.keys(), ...s.world.files.keys(), s.value<string>("CONFIG.FORM_KEY")];
    expect(s.world.consoleLines.length).toBeGreaterThan(0);
    expect(secretish.some((v) => v && out.includes(v))).toBe(false);

    // The first submission afterwards creates nothing.
    const sheets = s.world.spreadsheets.size, folders = s.world.folders.size;
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(s.world.spreadsheets.size === sheets && s.world.folders.size === folders).toBe(true);
    expect(refundSheetOf(s)[0].sheet.getLastRow()).toBe(2);
  });

  it("a broken Geri Ödeme header: setupTerm stops with the urgent e-mail and never starts the yedek sheet", () => {
    const s = sandbox();
    s.fn("setupTerm")();
    const sh = refundSheetOf(s)[0].sheet;
    callRecord(s, { ...VALID_REFUND });
    for (const r of sh.rows) r.splice(3, 0, r === sh.rows[0] ? "Yeni" : "");
    s.world.mailLog = [];
    expect(threw(() => s.fn("setupTerm")())).toBe(true);
    expect(s.world.lockHeld).toBe(false);
    expect(spareSheetsOf(s).length).toBe(0);
    expect(s.world.mailLog.length === 1 && /başlık satırı bozulmuş/.test(s.world.mailLog[0].subject)).toBe(true);
  });
});

// --- doPost wiring --------------------------------------------------------------------------------------------

describe.skipIf(!HAS_GS)("Code.gs doPost with the reimbursement flag (local copy present)", () => {
  const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n").toString("base64");
  const doc = (name: string) => ({ filename: name, mimeType: "application/pdf", dataB64: PDF });

  function post(s: Sandbox, patch: Record<string, unknown>) {
    s.value("CONFIG.DEADLINE = ''"); // the sandbox is always inside the submission window
    const body = {
      token: s.value<string>("CONFIG.FORM_KEY"), contractVersion: s.value<number>("CONFIG.CONTRACT_VERSION"),
      campaignId: s.value<string>("CONFIG.CAMPAIGN_ID"), requestId: randomUUID(), recaptchaToken: "",
      name: SAMPLE.nameInput, studentId: SAMPLE.sid, email: SAMPLE.email, hp: "",
      flags: { saturday: false, reimbursement: true },
      files: { rapor: doc("r.pdf"), sicil: doc("s.pdf"), anketi: doc("a.pdf"), dekont: doc("d.pdf"), ek1: doc("e.pdf") },
      refund: { ...VALID_REFUND },
      ...patch,
    };
    const out = s.fn<{ text: string }>("doPost")({ postData: { contents: JSON.stringify(body) } });
    return JSON.parse(out.text) as { ok: boolean; error?: string; refundSaved?: boolean; refundFallback?: boolean };
  }

  it("refuses bad or missing refund details with the exact message, before Drive is touched", () => {
    for (const [patch, key] of [[{ refund: { ...VALID_REFUND, iban: "TR85" + VALID_REFUND.iban.slice(4) } }, "refund_iban"],
      [{ refund: undefined }, "refund_missing"], [{ refund: { ...VALID_REFUND, workdays: 99 } }, "refund_workdays"]] as const) {
      const s = sandbox();
      const res = post(s, patch);
      expect(res.ok === false && res.error === REFUND_ERRORS[key], key).toBe(true);
      expect(s.world.driveCalls, key).toBe(0);
    }
  });

  it("valid details: one Geri Ödeme row, refundSaved, and nothing of it in _submission.json", () => {
    const s = sandbox();
    const res = post(s, {});
    expect(res.ok === true && res.refundSaved === true).toBe(true);
    expect("refundFallback" in res).toBe(false);
    expect(refundSheetOf(s)[0].sheet.getLastRow()).toBe(2);
    const meta = String(s.world.zips[0].blobs.find((b) => b.name === "_submission.json")?.data ?? "");
    expect(meta.length).toBeGreaterThan(0);
    expect(meta.includes("refund") || meta.includes(VALID_REFUND.tc) || meta.includes(VALID_REFUND.iban)).toBe(false);
  });

  it("a refused Geri Ödeme write reaches the student as the known rollback message, and the row survives", () => {
    const s = sandbox();
    expect(post(s, {}).ok === true).toBe(true);
    const sh = refundSheetOf(s)[0].sheet;
    sh.deleteRow(1); // the header row deleted by hand
    s.world.cache.clear(); // past the double-click guard
    noSpare(s); // and the yedek sheet cannot take the row either
    const res = post(s, {});
    expect(res.ok === false && serverError(res.error)?.key === "rollback").toBe(true);
    expect(sh.getLastRow()).toBe(1);
    expect(s.world.zips.length).toBe(2);
    expect([...s.world.files.values()].filter((f) => f.name.endsWith(".zip") && f.trashed).length).toBe(1);
  });

  it("flag off: refund is ignored (no validation, no sheet, no refundSaved)", () => {
    const s = sandbox();
    const res = post(s, { flags: { saturday: false, reimbursement: false }, refund: { tc: "junk" } });
    expect(res.ok === true && !("refundSaved" in res)).toBe(true);
    expect("refundFallback" in res).toBe(false);
    expect(refundSheetOf(s).length).toBe(0);
  });

  it("a broken Geri Ödeme header with the yedek sheet available: accepted, refundSaved and refundFallback, ZIP kept", () => {
    const s = sandbox();
    expect(post(s, {}).ok === true).toBe(true);
    const sh = refundSheetOf(s)[0].sheet;
    sh.deleteRow(1); // the header row deleted by hand
    s.world.cache.clear(); // past the double-click guard
    const res = post(s, {});
    expect(res.ok === true && res.refundSaved === true && res.refundFallback === true).toBe(true);
    expect(sh.getLastRow()).toBe(1); // the main sheet is not touched
    expect(spareSheetsOf(s).length === 1 && spareSheetsOf(s)[0].sheet.getLastRow() === 2).toBe(true);
    expect(trackingSheetOf(s)[0].sheet.getLastRow()).toBe(3);
    expect(s.world.zips.length).toBe(2);
    expect([...s.world.files.values()].some((f) => f.name.endsWith(".zip") && f.trashed)).toBe(false);
    expect(s.world.mails).toBe(1);
    // The idempotent replay carries the same answer.
    const cached = [...s.world.cache.entries()].filter(([k]) => k.startsWith("req:")).map(([, v]) => JSON.parse(v));
    expect(cached.some((r) => r.refundFallback === true && r.refundSaved === true)).toBe(true);
  });
});

// --- The yedek sheet: a reimbursement submission is accepted while the main sheet refuses rows --------------------
// Only the main sheet's own state sends a row there: row 1 that is not the header, or a sheet in the trash (or
// deleted) whose replacement cannot be opened or created. A temporary Google error is retried and refused as before.

describe.skipIf(!HAS_GS)("Code.gs Geri Ödeme yedek sheet (local copy present)", () => {
  const insertColumn = (sh: FakeSheet, index: number, label: string) => { for (const r of sh.rows) r.splice(index, 0, r === sh.rows[0] ? label : ""); };
  const deleteColumn = (sh: FakeSheet, index: number) => { for (const r of sh.rows) if (r) r.splice(index, 1); };
  const snapshot = (sh: FakeSheet) => JSON.stringify(sh.rows);

  it("an inserted column: the row goes to the yedek sheet in the same folder, set up like the main one", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const [main] = refundSheetOf(s);
    const mainId = main.getId();
    insertColumn(main.sheet, 3, "Yeni");
    const before = snapshot(main.sheet);
    const b = randomUUID();
    s.world.log = [];
    s.world.flushes = [];
    expect(callRecord(s, { ...VALID_REFUND }, 0, ' =HYPERLINK("https://example.invalid/";"x")', b) === "yedek").toBe(true);

    // The main sheet is untouched, and its cached id is still the main sheet's.
    expect(snapshot(main.sheet) === before).toBe(true);
    expect(sheetProp(s) === mainId).toBe(true);

    // The yedek sheet: same folder, header (bold, frozen), protection, formats before values, cleaned free text.
    const spares = spareSheetsOf(s);
    expect(spares.length).toBe(1);
    const spare = spares[0].sheet;
    expect(s.world.files.get(spares[0].getId())!.parent === s.world.files.get(mainId)!.parent).toBe(true);
    expect(same(spare.getRange(1, 1, 1, 23).getValues()[0], EXPECTED_HEADER)).toBe(true);
    expect(spare.boldRows.has(1) && spare.frozen === 1).toBe(true);
    expect(spare.protections.length === 1 && spare.protections[0].warningOnly).toBe(true);
    expect(spare.getLastRow()).toBe(2);
    const row = spare.getRange(2, 1, 1, 23).getValues()[0];
    expect(row[0] === 1 && row[2] === VALID_REFUND.tc && row[10] === VALID_REFUND.iban && row[20] === b).toBe(true);
    expect(/^[\s=+\-@']/.test(String(row[1]))).toBe(false);
    const valuesAt = s.world.log.findIndex((o) => o.sheet === spare && o.op === "values" && o.row === 2);
    expect(valuesAt).toBeGreaterThan(-1);
    expect(TEXT_COLS.every((c) => s.world.log.slice(0, valuesAt).some((o) =>
      o.sheet === spare && o.op === "format" && o.row === 2 && o.rows === 1 && o.fmt === "@" && o.col <= c && c < o.col + o.cols))).toBe(true);

    // The tracking row as usual; every write and the final flush under the lock.
    const track = trackingSheetOf(s)[0].sheet;
    expect(track.getLastRow() === 3 && track.cell(3, 4) === b).toBe(true);
    expect(s.world.log.every((o) => o.lock)).toBe(true);
    expect(s.world.flushes.some((f) => f.lock && f.at === s.world.log.length)).toBe(true);
    expect(s.world.lockHeld).toBe(false);

    // One urgent e-mail, without any submitted value (nor the Submission ID).
    expect(s.world.mails).toBe(1);
    expect(/ACİL/.test(s.world.mailLog[0].subject) && /yedek/.test(s.world.mailLog[0].subject)).toBe(true);
    expect(mailHas(s, submittedValues(b))).toBe(false);
  });

  it("a second fallback reuses the yedek sheet (Sıra No goes on) and sends no second e-mail", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    insertColumn(refundSheetOf(s)[0].sheet, 3, "Yeni");
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()) === "yedek").toBe(true);
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()) === "yedek").toBe(true);
    expect(spareSheetsOf(s).length).toBe(1);
    const spare = spareSheetsOf(s)[0].sheet;
    expect(spare.getLastRow() === 3 && spare.cell(3, 1) === 2).toBe(true);
    expect(s.world.mails).toBe(1);
  });

  it("once the main sheet is fixed, rows go to it again (record() says true)", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const main = refundSheetOf(s)[0].sheet;
    insertColumn(main, 3, "Yeni");
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()) === "yedek").toBe(true);
    deleteColumn(main, 3); // the TAs put the column back
    const c = randomUUID();
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, c) === true).toBe(true);
    expect(holds(main, c)).toBe(1);
    expect(spareSheetsOf(s)[0].sheet.getLastRow()).toBe(2);
  });

  it("the header row deleted by hand (3 data rows): every main row kept, the new row in the yedek sheet", () => {
    const s = sandbox();
    const subs = Array.from({ length: 3 }, () => randomUUID());
    for (const id of subs) callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, id);
    const main = refundSheetOf(s)[0].sheet;
    main.deleteRow(1);
    s.world.cache.clear();
    const d = randomUUID();
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, d) === "yedek").toBe(true);
    expect(subs.every((id) => holds(main, id) === 1) && main.getLastRow() === 3).toBe(true);
    expect(holds(spareSheetsOf(s)[0].sheet, d)).toBe(1);
    expect(s.world.mails).toBe(1);
  });

  it("a yedek sheet with a broken row 1 of its own: refused as before, today's e-mail only, its rows untouched", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    insertColumn(refundSheetOf(s)[0].sheet, 3, "Yeni");
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()) === "yedek").toBe(true);
    const spare = spareSheetsOf(s)[0].sheet;
    insertColumn(spare, 5, "Not");
    const before = snapshot(spare);
    s.world.cache.clear();
    s.world.mailLog = [];
    expect(threw(() => callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()))).toBe(true);
    expect(snapshot(spare) === before).toBe(true);
    expect(s.world.mailLog.length === 1 && /başlık satırı bozulmuş/.test(s.world.mailLog[0].subject)).toBe(true);
    expect(spareSheetsOf(s).length).toBe(1);
    expect(s.world.lockHeld).toBe(false);
  });

  it("the yedek sheet cannot be created: refused, one e-mail (the urgent header one), no yedek, nothing else written", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const main = refundSheetOf(s)[0].sheet;
    insertColumn(main, 3, "Yeni");
    const before = snapshot(main);
    noSpare(s);
    expect(threw(() => callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()))).toBe(true);
    expect(snapshot(main) === before && spareSheetsOf(s).length === 0).toBe(true);
    expect(trackingSheetOf(s)[0].sheet.getLastRow()).toBe(2);
    expect(s.world.mailLog.length === 1 && /başlık satırı bozulmuş/.test(s.world.mailLog[0].subject)).toBe(true);
  });

  // The urgent "teslimler durdu" e-mail says students are being refused: it goes out only when record() gives up,
  // never for a first attempt that its retry then saves.
  it("the yedek sheet cannot be created once: the retry takes the row, only the yedek e-mail (no 'durdu' alert)", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const main = refundSheetOf(s)[0].sheet;
    insertColumn(main, 3, "Yeni");
    const before = snapshot(main);
    let creates = 0;
    s.world.refuseCreate = (name) => name.endsWith("(yedek)") && creates++ === 0;
    const b = randomUUID();
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, b) === "yedek").toBe(true);
    expect(creates).toBe(2);                                  // refused on the first attempt, created on the retry
    expect(snapshot(main) === before && spareSheetsOf(s).length === 1).toBe(true);
    const spare = spareSheetsOf(s)[0].sheet;
    expect(holds(spare, b) === 1 && spare.getLastRow() === 2).toBe(true);
    expect(trackingSheetOf(s)[0].sheet.getLastRow() === 3 && trackingSheetOf(s)[0].sheet.cell(3, 4) === b).toBe(true);
    expect(s.world.mailLog.length).toBe(1);
    expect(/ACİL/.test(s.world.mailLog[0].subject) && /yedek/.test(s.world.mailLog[0].subject)).toBe(true);
    expect(s.world.mailLog.some((m) => /teslimler durdu|başlık satırı bozulmuş/.test(m.subject))).toBe(false);
    expect(s.world.lockHeld).toBe(false);
  });

  it("a yedek write that fails once while the hour's yedek e-mail is out: the retry takes the row, no e-mail at all", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    insertColumn(refundSheetOf(s)[0].sheet, 3, "Yeni");
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()) === "yedek").toBe(true);
    expect(s.world.mails).toBe(1);                            // the yedek e-mail of this hour
    s.world.mailLog = [];
    const spare = spareSheetsOf(s)[0].sheet;
    spare.failValuesAfterWrite = 1;                           // a timeout after the write, on the first attempt only
    const c = randomUUID();
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, c) === "yedek").toBe(true);
    expect(spare.failValuesAfterWrite).toBe(0);
    expect(holds(spare, c) === 1 && spare.getLastRow() === 3 && spare.cell(3, 1) === 2).toBe(true);
    expect(s.world.mailLog.length).toBe(0);
    expect(s.world.lockHeld).toBe(false);
  });

  it("tracking append fails twice on the fallback path: each yedek row is deleted again, record() throws, no e-mail", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    insertColumn(refundSheetOf(s)[0].sheet, 3, "Yeni");
    trackingSheetOf(s)[0].sheet.failAppend = 2;
    expect(threw(() => callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()))).toBe(true);
    const spare = spareSheetsOf(s)[0].sheet;
    expect(spare.getLastRow()).toBe(1);
    const deletes = s.world.log.filter((o) => o.sheet === spare && o.op === "delete");
    expect(deletes.length === 2 && deletes.every((o) => o.lock)).toBe(true);
    expect(s.world.mails).toBe(0);
    expect(s.world.lockHeld).toBe(false);
  });

  it("tracking append fails once on the fallback path: exactly one yedek row after the retry, one e-mail", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    insertColumn(refundSheetOf(s)[0].sheet, 3, "Yeni");
    trackingSheetOf(s)[0].sheet.failAppend = 1;
    const b = randomUUID();
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, b) === "yedek").toBe(true);
    const spare = spareSheetsOf(s)[0].sheet;
    expect(holds(spare, b) === 1 && spare.getLastRow() === 2).toBe(true);
    expect(trackingSheetOf(s)[0].sheet.getLastRow()).toBe(3);
    expect(s.world.mails).toBe(1);
  });

  it("a temporary Sheets error on both attempts is refused as before: no yedek, no e-mail, the cached id kept", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const id = sheetProp(s);
    s.world.openByIdFail = 2;
    expect(threw(() => callRecord(s, { ...VALID_REFUND }))).toBe(true);
    expect(spareSheetsOf(s).length === 0 && anyRefundSheets(s).length === 1).toBe(true);
    expect(sheetProp(s) === id).toBe(true);
    expect(s.world.mails).toBe(0);
  });

  it("openById and the Drive check both fail for a moment: the cached id is kept, never a second sheet", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const [ss] = refundSheetOf(s);
    ss.name = "Geri Ödeme 2027 Kış (TA)"; // renamed: a name lookup would not find it
    s.world.files.get(ss.getId())!.name = ss.name;
    s.world.openByIdFail = 1;
    s.world.getFileByIdFail = 1;
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    expect(anyRefundSheets(s).length).toBe(1);
    expect(ss.sheet.getLastRow()).toBe(3);
    expect(sheetProp(s) === ss.getId()).toBe(true);
    expect(s.world.mails).toBe(0);
  });

  it("a sheet deleted for good (Drive: not found) is replaced as before, with the e-mail", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const [old] = refundSheetOf(s);
    s.world.spreadsheets.delete(old.getId());
    s.world.files.delete(old.getId());
    expect(callRecord(s, { ...VALID_REFUND }) === true).toBe(true);
    const [fresh] = refundSheetOf(s);
    expect(fresh.getId() !== old.getId() && fresh.sheet.getLastRow() === 2 && sheetProp(s) === fresh.getId()).toBe(true);
    expect(s.world.mails).toBe(1);
  });

  it("a trashed sheet whose replacement cannot be created: the row goes to the yedek; the next one starts the new sheet", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const [old] = refundSheetOf(s);
    s.world.files.get(old.getId())!.trashed = true;
    s.world.cache.clear();
    const mainName = old.name;
    s.world.refuseCreate = (name) => name === mainName;
    const b = randomUUID();
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, b) === "yedek").toBe(true);
    expect(holds(spareSheetsOf(s)[0].sheet, b)).toBe(1);
    expect(old.sheet.getLastRow()).toBe(2);
    expect(s.world.mails).toBe(1);
    expect(/yedek/.test(s.world.mailLog[0].subject) && !mailHas(s, submittedValues(b))).toBe(true);

    s.world.refuseCreate = null; // Drive works again
    const c = randomUUID();
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, c) === true).toBe(true);
    const fresh = refundSheetOf(s).filter((x) => x !== old);
    expect(fresh.length === 1 && holds(fresh[0].sheet, c) === 1 && sheetProp(s) === fresh[0].getId()).toBe(true);
    expect(s.world.mails).toBe(2); // and the "Geri Ödeme tablosu değişti" e-mail names the new sheet
    expect(/değişti/.test(s.world.mailLog[1].subject)).toBe(true);
  });

  it("the first sheet of a term that cannot be created stays a temporary error: refused, no yedek", () => {
    const s = sandbox();
    callRecord(s, null); // the tracking sheet only
    s.world.refuseCreate = (name) => name.startsWith("Geri Ödeme");
    expect(threw(() => callRecord(s, { ...VALID_REFUND }))).toBe(true);
    expect(anyRefundSheets(s).length).toBe(0);
    expect(s.world.mails).toBe(0);
  });

  it("column W deleted: not healed in place; the row goes to the yedek, no info e-mail", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const main = refundSheetOf(s)[0].sheet;
    deleteColumn(main, 22);
    const before = snapshot(main);
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()) === "yedek").toBe(true);
    expect(snapshot(main) === before).toBe(true);
    expect(s.world.mailLog.length === 1 && /ACİL/.test(s.world.mailLog[0].subject)).toBe(true);
  });

  it("a blank row inserted above the header: not healed in place; the row goes to the yedek", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const main = refundSheetOf(s)[0].sheet;
    main.rows.splice(0, 0, []);
    const before = snapshot(main);
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()) === "yedek").toBe(true);
    expect(snapshot(main) === before).toBe(true);
    expect(main.rows.filter((r) => r?.[0] === "SIRA NO").length).toBe(1);
  });

  it("a helper column after W, then W deleted (the helper moves into W): not healed; the row goes to the yedek", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const main = refundSheetOf(s)[0].sheet;
    main.rows.forEach((r, i) => main.put(i + 1, 24, [[i === 0 ? "Not" : `kontrol ${i}`]]));
    deleteColumn(main, 22);
    const before = snapshot(main);
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, randomUUID()) === "yedek").toBe(true);
    expect(snapshot(main) === before).toBe(true);
  });

  it("a helper column after W and a header cell renamed in place: still healed, with the info e-mail only", () => {
    const s = sandbox();
    callRecord(s, { ...VALID_REFUND });
    const main = refundSheetOf(s)[0].sheet;
    main.rows.forEach((r, i) => main.put(i + 1, 24, [[i === 0 ? "Not" : `kontrol ${i}`]]));
    main.put(1, 2, [["Ad Soyad (elle)"]]);
    const c = randomUUID();
    expect(callRecord(s, { ...VALID_REFUND }, 0, SAMPLE.name, c) === true).toBe(true);
    expect(same(main.getRange(1, 1, 1, 23).getValues()[0], EXPECTED_HEADER) && main.cell(1, 24) === "Not").toBe(true);
    expect(holds(main, c)).toBe(1);
    expect(spareSheetsOf(s).length).toBe(0);
    expect(s.world.mailLog.length === 1 && /onarıldı/.test(s.world.mailLog[0].subject)).toBe(true);
  });
});
