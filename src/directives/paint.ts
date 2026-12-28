// client:paint — hydrate an island after the first paint, when idle; client:paint="eager" (Teslim): right after it.
import type { ClientDirective } from "astro";
import { afterPaint } from "../lib/after-paint";

const paint: ClientDirective = (load, opts) =>
  afterPaint(() => void load().then((hydrate) => hydrate()), opts.value === "eager");
export default paint;
