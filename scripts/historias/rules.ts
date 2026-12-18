/**
 * What every episode must respect. The prompt tells the writer; `complianceProblems` enforces the parts a
 * regex can see on every Spanish string (dialogue, narration, captions), and a separate Claude review
 * judges the rest in context.
 */
import { AGENT_LINE, IUL_URL, PHONE } from "./config";

export const COMPLIANCE_RULES = `
Insurance advertising rules (Isaac is a licensed life insurance agent; every post is advertising):
- The product is "seguro de vida" (life insurance). Never call it an investment, savings plan, savings account, retirement plan, pension or "banco infinito". It is fine for a character to say someone "never had a retirement plan" (describing their situation), never that the policy IS one.
- Cash value: only that it "puede acumular" (can accumulate) over the years and can be used "más adelante". Never amounts, rates, percentages, returns, "rendimiento", market/index names (S&P, Wall Street, la bolsa), "no pierdes", "sin riesgo", guarantees of growth, "libre de impuestos" or any tax claim.
- No insurance company names or logos. No prices or premiums. No promises of approval.
- Never present the story as true or as a real customer: no "historia real", "testimonio", "cliente mío".
- Never mention AI, artificial intelligence, actors or that it is a dramatization, in dialogue, narration or captions (Isaac's decision, 2026-12-13). The platforms' own AI-content settings are set by the pipeline.
- Never ask the viewer about their age, health, income, debts or immigration status, and never assert them ("you who are 45…", "if you have no papers…").
- No character speaks as a satisfied client of a policy, an insurer or an agent ("mi póliza nos salvó", "gracias al agente…"): testimonials must be genuine, and these are actors. Characters may decide to ask, learn or call; outcomes of a policy are never shown.
- No AI character plays an insurance agent, financial advisor or expert giving advice. Advice only ever comes from Isaac himself, outside the story (the caption).
- No fear tactics beyond honest everyday reality; no tragedy porn, no death on screen, no hospital deathbeds, no funerals with open caskets. Death or loss may drive at most about one episode in four; vary the situations and the outcomes (new baby, house, small business, aging parents, kids, retirement worries, work injuries, remittances, starting over).
- Don't imitate or name real people, brands, shows or songs.`;

export const VIDEO_MODEL_RULES = `
How the video model (Gemini Omni) behaves — write scenes it can actually make:
- Each generated scene is one continuous shot (or, for b-roll, a montage with hard cuts) of 4–15 seconds, vertical 9:16, with native Spanish dialogue and lip-sync. A scene may be extended once (the same shot continues) by 4–10 more seconds; Omni refuses longer extensions.
- Speech budget: at most 2.2 spoken words per second of scene, minus one second for the start (e.g. 8 s → ≤ 15 words, 12 s → ≤ 24 words, 15 s → ≤ 30 words). More words get cut off or garbled; far fewer leave gibberish in the gaps.
- Write numbers in words ("treinta y cinco"), never digits. Avoid acronyms. Short sentences. One speaker at a time; at most 3 lines per scene.
- Nothing is ever written on screen: no captions, titles, signs with words, phone screens or laptop screens facing the camera, documents with legible text.
- Children (under 18) may appear only as text-described characters, never with a reference photo. Scenes with a man and a child stay in family/public places (kitchen table, yard, park, car, school gate), no bedrooms or beds, no "mi amor" or tender physical wording between them, no hugs in bed; "mija/mijo" and playing are fine. An adult never watches, follows or listens to a child unseen (from a doorway, behind their back, "without her noticing"): the filter refuses it every time and it looks wrong out of context. When a parent overhears a child, put the parent openly in the same room from the first frame, doing something ordinary (washing dishes, cooking, setting the table), both faces visible, and let the camera hold them both.
- Adults keep the same look across scenes through a reference portrait; describe wardrobe so it stays the same.
- Wardrobe is clean, everyday clothes (Isaac's call, 2026-12-18): the same outfit is worn in every scene, at the table and at parties too, so it can't be work-dirty. Show the trade with the setting, a tool, a cap, the hands or what people say, never with paint splatter, plaster or drywall dust, grease or mud on the clothes: on screen it reads as a caricature of Latino workers and as fake. A work uniform is fine only when every scene of that person happens at work, and then clean.
- B-roll montages: 3–5 shots of about 3 seconds each, separated by hard cuts, no dialogue, same people throughout.
- Settings and people: modest, real US Hispanic working-family life (Mexican, Central American, Caribbean, South American families), warm natural light, handheld cinematic phone look. No stereotypes or caricature.`;

const BANNED: { re: RegExp; why: string }[] = [
  { re: /invers[ií]on|invertir|invierte|invierta|inversionista/i, why: "calls it an investment" },
  { re: /plan(es)? de ahorro|cuenta de ahorro/i, why: "calls it a savings plan" },
  { re: /banco infinito|s[eé] tu propio banco/i, why: "'banco infinito' concept" },
  { re: /garantiz/i, why: "guarantee language" },
  { re: /sin riesgo|cero riesgo|no pierdes|nunca pierdes|no vas a perder|jam[aá]s pierdes/i, why: "no-loss / no-risk claim" },
  { re: /libre(s)? de impuestos|sin (pagar )?impuestos|exent[oa]s? de impuestos|tax[ -]?free|impuestos?/i, why: "tax claim" },
  { re: /\d+\s?%|por ciento|porcentaje/i, why: "rates or percentages" },
  { re: /rendimiento|rentabilidad|tasa de inter[eé]s|intereses|ganancias? garantizad/i, why: "returns/interest language" },
  { re: /s\s?&\s?p|wall street|bolsa de valores|mercado de valores|la bolsa\b|[ií]ndice burs/i, why: "market/index names" },
  { re: /millonari|hacerte rico|hazte rico|riqueza/i, why: "get-rich language" },
  { re: /historia real|testimonio|caso real|cliente m[ií]o|mi cliente|basad[oa] en hechos reales/i, why: "presents the story as real" },
  { re: /(nos|me|le|les) salv[oó] (el|la|mi|su|ese|esa) (seguro|p[oó]liza)|gracias (al|a mi|a nuestro) agente|gracias a isaac/i, why: "testimonial-style outcome" },
  { re: /inteligencia artificial|cread[oa]s? con ia\b|hech[oa]s? con ia\b|personajes de ia|dramatizad|dramatizaci[oó]n|\bactor(es)?\b|\bactriz\b/i, why: "mentions AI or dramatization (Isaac's rule: never say it)" },
  { re: /\bIA\b|\bAI\b/, why: "mentions AI (Isaac's rule: never say it)" },
  { re: /asesor(a)? financier|planificador(a)? financier|plan de retiro privado|pensi[oó]n privada/i, why: "advisor title or pension wording" },
  { re: /national life|\bnlg\b|transamerica|allianz|pacific life|north american|mutual of omaha|\bf&g\b|corebridge|lincoln financial|nationwide|penn mutual|prudential|john hancock|protective life|americo|foresters|ethos|state farm|new york life|northwestern mutual|mass ?mutual|aflac|metlife|banner life/i, why: "names an insurance company" },
  { re: /\$\s?\d|\d+\s?d[oó]lares|mil d[oó]lares/i, why: "money amounts" },
];
/** Phrases that are required disclaimers and must not trip the filters above. */
const ALLOWED = [/no (es|son) una inversi[oó]n/gi, /no una inversi[oó]n/gi, /no (est[aá]|es) garantizad[oa]/gi, /no est[aá]n garantizad[oa]s/gi];

export function complianceProblems(label: string, text: string): string[] {
  let t = text;
  for (const a of ALLOWED) t = t.replace(a, " ");
  return BANNED.filter((b) => b.re.test(t)).map((b) => `${label}: ${b.why} → "${(t.match(b.re) ?? [""])[0]}"`);
}

/**
 * Lines added by code to every caption, so they can never be forgotten (wording from the 2026-12-13
 * compliance research; to be confirmed once by Isaac's IMO/carrier compliance desk).
 */
export const FOOTER = {
  long: `\n\n${AGENT_LINE}`,
  iulDisclaimer: "El IUL (seguro de vida universal indexado) es un seguro de vida, no una inversión ni una cuenta de ahorro, y no invierte directamente en la bolsa. Los topes, las tasas de participación y los valores proyectados no están garantizados y pueden cambiar; los cargos de la póliza continúan. Los préstamos y retiros reducen el valor en efectivo y el beneficio por muerte. Sujeto a suscripción y aprobación de la aseguradora. Información educativa; no es asesoría fiscal ni legal.",
  iulShort: "El IUL es un seguro de vida, no una inversión; topes y tasas no garantizados; préstamos y retiros reducen el beneficio.",
  /** Texas: a lead solicitation says an agent may contact the person. */
  contactLine: "como agente de seguros con licencia, te contacto para orientarte",
};

export const CONTACT = { phone: PHONE, url: IUL_URL };
