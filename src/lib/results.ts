// Build-only: the results list on the Sonuçlar page (RESULTS-01, RESULTS-02). Data Store writes the "All Internships"
// report (every student's internships) to public/internships/All_Internships.pdf (npm run results:publish). The build
// reads the PDF (results-parse.mjs) and writes the same records as /internships/results.json for the lookup; that file
// exists only in the build output and is never committed. The date shown is the one printed in the list; the commit
// time only versions the links.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { longDate, type Lang } from "./dates";
import { BASE } from "./paths";
import { parseResults } from "./results-parse.mjs";

/** STAJ_RESULTS_DIR: test builds only (fixture folders); deploys read public/internships. */
export const RESULTS_DIR = resolve(process.cwd(), process.env.STAJ_RESULTS_DIR || "public/internships");
export const RESULTS_NAME = "All_Internships.pdf";

export interface ResultsFile { file: string; updatedMs: number }
export type ResultsData = Awaited<ReturnType<typeof parseResults>>;

/** `?v=` changes with every new version, so browsers and the Pages CDN fetch it at once. */
const version = (f: ResultsFile) => `?v=${Math.floor(f.updatedMs / 1000)}`;
export const resultsHref = (f: ResultsFile) => `${BASE}internships/${f.file}${version(f)}`;
export const resultsDataHref = (f: ResultsFile) => `${BASE}internships/results.json${version(f)}`;
/** The date printed in the list, in words: "3 Kasım 2026". */
export function listDate(d: Pick<ResultsData, "date">, lang: Lang): string {
  const [y, m, day] = d.date.split("-").map(Number);
  return longDate(lang, { y, m, d: day });
}

const git = (dir: string, args: string[]) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** Commit time of the file. A shallow clone would answer with HEAD's time, so it is treated like missing history. */
export function commitTimeMs(dir: string, file: string): number | null {
  try {
    if (git(dir, ["rev-parse", "--is-shallow-repository"]) === "true") return null;
    const iso = git(dir, ["log", "-1", "--format=%cI", "--", file]);
    return iso ? Date.parse(iso) : null;
  } catch { return null; }
}

export function readResults(dir = RESULTS_DIR): ResultsFile | null {
  const path = join(dir, RESULTS_NAME);
  if (!existsSync(path)) return null;
    let updatedMs = commitTimeMs(dir, RESULTS_NAME);
  if (updatedMs === null) {
    updatedMs = statSync(path).mtimeMs;
    console.warn(`[results] ${RESULTS_NAME}: no git history (shallow or uncommitted); the link version uses the file time`);
  }
  return { file: RESULTS_NAME, updatedMs };
}

let parsed: Promise<ResultsData | null> | undefined;
/** The records in the published PDF; null when there is none. Throws (and stops the build) if the PDF is not as expected. */
export const resultsData = () => (parsed ??= (async () => (readResults() ? parseResults(readFileSync(join(RESULTS_DIR, RESULTS_NAME))) : null))());
