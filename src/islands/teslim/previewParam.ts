/** ?preview= screens for review (REVIEW-03 Note 3, D-136; the modes are listed in tests/states/states.ts):
 *  localhost in every build (tests, screenshots); on review builds (fake portal) also from a private LAN address,
 *  so the states open on a phone. On the live host: never. */
const LAN = /^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$|\.local$/;
export function previewParam(): string | null {
  const h = location.hostname;
  const ok = /^(localhost|127\.0\.0\.1)$/.test(h) || (import.meta.env.PUBLIC_PORTAL_MODE === "fake" && LAN.test(h));
  return ok ? new URLSearchParams(location.search).get("preview") : null;
}
