import { NOTE_SEPARATOR, toBoldSans } from "@/lib/call-summary-note-format";
import {
  GROUP_LABELS,
  PRODUCT_LABELS,
  SCALAR_FIELDS,
  SCALAR_KEYS,
  formatValue,
  type ClientProfile,
  type ProfileGroup,
  type ProfileLanguage,
} from "./profile";

/**
 * The client profile as a CRM note («Guardar en el CRM»).
 *
 * GoHighLevel notes render plain text only, so the structure is emoji headers, `Key: Value` rows and
 * a unicode rule, the same layout as the call-summary and screen-share notes
 * (lib/call-summary-note-format.ts). One note per profile, updated in place each time it is saved.
 *
 * The client's own words (the evidence quotes behind each fact) are NOT copied into the CRM: the note
 * carries facts only. The full profile, with sources and quotes, stays encrypted in the database.
 */

export const PROFILE_NOTE_TITLE = "🧾 Perfil del cliente";

const GROUP_EMOJI: Record<ProfileGroup, string> = {
  person: "👤",
  health: "🩺",
  immigration: "🌎",
  coverage: "🎯",
  work: "💼",
};

const GROUP_ORDER: ProfileGroup[] = ["person", "health", "immigration", "coverage", "work"];

const STATUS: Record<string, Record<ProfileLanguage, string>> = {
  active: { es: "activa", en: "active" },
  controlled: { es: "controlada", en: "controlled" },
  past: { es: "pasada", en: "past" },
};

export function formatProfileNote(
  profile: ClientProfile,
  options: { language: ProfileLanguage; profileUrl?: string; now?: Date }
): string {
  const { language } = options;
  const es = language === "es";
  const lines: string[] = [];
  lines.push(`🧾 ${toBoldSans(es ? "Perfil del cliente" : "Client profile")}`);
  lines.push(NOTE_SEPARATOR);

  for (const group of GROUP_ORDER) {
    const rows: string[] = [];
    for (const key of SCALAR_KEYS) {
      if (SCALAR_FIELDS[key].group !== group) continue;
      const fact = profile.fields[key];
      if (!fact) continue;
      rows.push(`• ${SCALAR_FIELDS[key][language]}: ${formatValue(key, fact.value, language)}`);
    }
    if (group === "health") {
      if (profile.conditions.length) {
        const items = profile.conditions.map((c) => {
          const extra = [STATUS[c.data.status]?.[language], c.data.since, c.data.details].filter(Boolean).join(", ");
          return extra ? `${c.data.name} (${extra})` : c.data.name;
        });
        rows.push(`• ${es ? "Condiciones" : "Conditions"}: ${items.join("; ")}`);
      }
      if (profile.medications.length) {
        const items = profile.medications.map((m) => {
          const extra = [m.data.purpose, m.data.dosage].filter(Boolean).join(", ");
          return extra ? `${m.data.name} (${extra})` : m.data.name;
        });
        rows.push(`• ${es ? "Medicamentos" : "Medications"}: ${items.join("; ")}`);
      }
      if (profile.hospitalizations.length) {
        const items = profile.hospitalizations.map((h) => (h.data.when ? `${h.data.reason} (${h.data.when})` : h.data.reason));
        rows.push(`• ${es ? "Hospitalizaciones" : "Hospitalizations"}: ${items.join("; ")}`);
      }
    }
    if (group === "coverage" && profile.products.length) {
      rows.push(
        `• ${es ? "Productos" : "Products"}: ${profile.products.map((p) => PRODUCT_LABELS[p.data.product][language]).join(", ")}`
      );
    }
    if (!rows.length) continue;
    lines.push("");
    lines.push(`${GROUP_EMOJI[group]} ${toBoldSans(GROUP_LABELS[group][language])}`);
    lines.push(...rows);
  }

  if (lines.length === 2) lines.push(es ? "(Sin datos todavía)" : "(No facts yet)");

  lines.push("");
  lines.push(NOTE_SEPARATOR);
  const when = (options.now ?? new Date()).toLocaleString(es ? "es-US" : "en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  });
  lines.push(`🕒 ${es ? "Actualizado" : "Updated"}: ${when}`);
  if (options.profileUrl) lines.push(`🔗 ${es ? "Perfil completo" : "Full profile"}: ${options.profileUrl}`);
  return lines.join("\n");
}
