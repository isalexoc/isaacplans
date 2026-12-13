/** Episode folder extras: the Google Business card (branded, no phone number, no AI people) and the manifest. */
import { unlinkSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { BRAND_DIR, CHROME, FFMPEG } from "./config";
import { buildCaptions, type Plan } from "./planner";
import { run, writeJson } from "./util";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function coverCard(plan: Plan, outJpg: string): Promise<string> {
  const font = (w: string, f: string) => `@font-face{font-family:M;font-weight:${w};src:url("file:///${BRAND_DIR}/${f}")}`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
${font("500", "Montserrat-Medium.ttf")}${font("600", "Montserrat-SemiBold.ttf")}${font("700", "Montserrat-Bold.ttf")}${font("800", "Montserrat-ExtraBold.ttf")}
html,body{margin:0;width:1200px;height:900px;overflow:hidden}
body{font-family:M,sans-serif;background:linear-gradient(180deg,#0d2240 0%,#16365e 60%,#1b416d 100%);color:#fff;display:flex;flex-direction:column;align-items:center;text-align:center}
img{width:150px;height:150px;margin-top:70px}
.k{margin-top:34px;color:#ffc800;font-weight:800;font-size:34px;letter-spacing:2px}
h1{margin:14px 60px 0;font-weight:800;font-size:${plan.captions.gbp_title.length > 24 ? 66 : 84}px;line-height:1.08}
p{margin:26px 120px 0;font-weight:500;font-size:40px;line-height:1.35;color:#dbe6f5}
.b{margin-top:48px;background:#ffc800;color:#0d2240;font-weight:800;font-size:36px;padding:22px 44px;border-radius:60px}
.f{position:absolute;bottom:52px;font-weight:500;font-size:26px;color:#c3d2e6}
</style></head><body>
<img src="file:///${BRAND_DIR}/logo.png">
<div class="k">NUEVA HISTORIA</div>
<h1>${esc(plan.captions.gbp_title)}</h1>
<p>${esc(plan.captions.gbp_subtitle)}</p>
<div class="b">Escríbenos por WhatsApp</div>
<div class="f">Isaac Plans Insurance · Agentes de seguros con licencia</div>
</body></html>`;
  const htmlPath = outJpg.replace(/\.jpg$/, ".html"), png = outJpg.replace(/\.jpg$/, ".png");
  writeFileSync(htmlPath, html, "utf8");
  await run(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--allow-file-access-from-files",
    `--user-data-dir=${outJpg}.chrome`, "--timeout=15000", `--screenshot=${png}`, "--window-size=1200,900", `file:///${htmlPath}`]);
  await run(FFMPEG, ["-hide_banner", "-y", "-i", png, "-q:v", "2", outJpg]);
  unlinkSync(png);
  return outJpg;
}

/** publicacion.json in the format `pnpm social:post` reads (paths relative to the episode folder). */
export function writeManifest(folder: string, episodeId: string, title: string, plan: Plan, video: string, cover: string): string {
  const p = `${folder}/publicacion.json`;
  writeJson(p, { id: episodeId, title, video: basename(video), cover: basename(cover), aiGenerated: true, platforms: buildCaptions(plan) });
  return p;
}
