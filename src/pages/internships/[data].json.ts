// /staj/internships/results.json — the records of the published results list, read from the PDF at build time
// (src/lib/results.ts) and fetched by the Sonuçlar lookup on the first query. Not generated when there is no PDF.
import type { APIRoute, GetStaticPaths } from "astro";
import { resultsData } from "../../lib/results";

export const getStaticPaths = (async () => ((await resultsData()) ? [{ params: { data: "results" } }] : [])) satisfies GetStaticPaths;
export const GET: APIRoute = async () => {
  const { date, students } = (await resultsData())!;
  return new Response(JSON.stringify({ date, students }), { headers: { "content-type": "application/json" } });
};
