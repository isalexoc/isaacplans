/**
 * The live client profile: what the agent learns about a client during a call, as structured facts.
 *
 * One shape for everything that will read it: the live card on /presentations now, carrier eligibility
 * and quotes next (Insurance Toolkits API + our own rules for immigration status and licensed states),
 * and carrier e-application autofill after that. So the keys are the underwriting vocabulary, not the
 * words of any one form.
 *
 * Every value remembers where it came from — what the client said on the call (with their words as
 * evidence), the agent, or the CRM — because the agent must be able to see why a fact is there and
 * correct it, and a correction must stick: a value the agent set is never overwritten by the call.
 *
 * Pure and dependency-free: runs in the browser (merging what Claude returns) and on the server
 * (validating what is saved), and is unit-tested offline by scripts/test-live-profile.ts.
 */

export type ProfileLanguage = "en" | "es";
export type FactSource = "call" | "agent" | "crm";

export const PRODUCT_KEYS = [
  "iul",
  "finalExpense",
  "term",
  "aca",
  "hospitalIndemnity",
  "dentalVision",
  "shortTermMedical",
] as const;
export type ProductKey = (typeof PRODUCT_KEYS)[number];

export const IMMIGRATION_STATUSES = [
  "us_citizen",
  "permanent_resident",
  "work_visa",
  "work_permit",
  "daca",
  "tps",
  "asylum_pending",
  "other_visa",
  "no_status",
  "other",
] as const;

type FieldType = "text" | "int" | "money" | "date" | "state" | "bool" | "enum" | "phone";
export type ProfileGroup = "person" | "health" | "immigration" | "coverage" | "work";

interface FieldDef {
  group: ProfileGroup;
  type: FieldType;
  options?: readonly string[];
  es: string;
  en: string;
}

/**
 * Every single-valued fact, in display order. The order of this object IS the order of the card and of
 * the enum Claude is given, so keep related fields together.
 */
export const SCALAR_FIELDS = {
  insuredIs: { group: "person", type: "text", es: "El seguro es para", en: "Coverage is for" },
  firstName: { group: "person", type: "text", es: "Nombre", en: "First name" },
  lastName: { group: "person", type: "text", es: "Apellido", en: "Last name" },
  age: { group: "person", type: "int", es: "Edad", en: "Age" },
  dob: { group: "person", type: "date", es: "Fecha de nacimiento", en: "Date of birth" },
  sex: { group: "person", type: "enum", options: ["male", "female"], es: "Sexo", en: "Sex" },
  maritalStatus: {
    group: "person",
    type: "enum",
    options: ["single", "married", "partner", "divorced", "widowed"],
    es: "Estado civil",
    en: "Marital status",
  },
  state: { group: "person", type: "state", es: "Estado", en: "State" },
  city: { group: "person", type: "text", es: "Ciudad", en: "City" },
  zip: { group: "person", type: "text", es: "Código postal", en: "ZIP" },
  phone: { group: "person", type: "phone", es: "Teléfono", en: "Phone" },

  heightIn: { group: "health", type: "int", es: "Estatura", en: "Height" },
  weightLb: { group: "health", type: "int", es: "Peso", en: "Weight" },
  tobacco: {
    group: "health",
    type: "enum",
    options: ["never", "current", "former"],
    es: "Tabaco",
    en: "Tobacco",
  },
  tobaccoType: { group: "health", type: "text", es: "Qué usa / usaba", en: "Tobacco type" },
  tobaccoQuitYearsAgo: { group: "health", type: "int", es: "Dejó de fumar hace (años)", en: "Quit (years ago)" },

  immigrationStatus: {
    group: "immigration",
    type: "enum",
    options: IMMIGRATION_STATUSES,
    es: "Estatus migratorio",
    en: "Immigration status",
  },
  visaType: { group: "immigration", type: "text", es: "Visa / permiso", en: "Visa / permit" },
  hasSsn: { group: "immigration", type: "bool", es: "Tiene seguro social", en: "Has SSN" },
  hasItin: { group: "immigration", type: "bool", es: "Tiene ITIN", en: "Has ITIN" },
  yearsInUs: { group: "immigration", type: "int", es: "Años en EE. UU.", en: "Years in the US" },
  countryOfBirth: { group: "immigration", type: "text", es: "País de nacimiento", en: "Country of birth" },

  faceAmount: { group: "coverage", type: "money", es: "Cobertura deseada", en: "Coverage wanted" },
  monthlyBudget: { group: "coverage", type: "money", es: "Presupuesto mensual", en: "Monthly budget" },
  coveragePurpose: { group: "coverage", type: "text", es: "Para qué lo quiere", en: "Purpose" },
  beneficiary: { group: "coverage", type: "text", es: "Beneficiario", en: "Beneficiary" },

  occupation: { group: "work", type: "text", es: "Trabajo", en: "Occupation" },
  annualIncome: { group: "work", type: "money", es: "Ingreso anual", en: "Annual income" },
  dependents: { group: "work", type: "int", es: "Dependientes", en: "Dependents" },
} as const satisfies Record<string, FieldDef>;

export type ScalarKey = keyof typeof SCALAR_FIELDS;
export const SCALAR_KEYS = Object.keys(SCALAR_FIELDS) as ScalarKey[];

export const GROUP_LABELS: Record<ProfileGroup, Record<ProfileLanguage, string>> = {
  person: { es: "Datos", en: "Basics" },
  health: { es: "Salud", en: "Health" },
  immigration: { es: "Estatus migratorio", en: "Immigration" },
  coverage: { es: "Lo que busca", en: "What they want" },
  work: { es: "Trabajo y familia", en: "Work & family" },
};

/** Labels for enum values, for the card. */
export const OPTION_LABELS: Record<string, Record<ProfileLanguage, string>> = {
  male: { es: "Hombre", en: "Male" },
  female: { es: "Mujer", en: "Female" },
  single: { es: "Soltero/a", en: "Single" },
  married: { es: "Casado/a", en: "Married" },
  partner: { es: "Unión libre", en: "Partner" },
  divorced: { es: "Divorciado/a", en: "Divorced" },
  widowed: { es: "Viudo/a", en: "Widowed" },
  never: { es: "Nunca", en: "Never" },
  current: { es: "Fuma / usa ahora", en: "Current" },
  former: { es: "Lo dejó", en: "Former" },
  us_citizen: { es: "Ciudadano", en: "US citizen" },
  permanent_resident: { es: "Residente permanente", en: "Permanent resident" },
  work_visa: { es: "Visa de trabajo", en: "Work visa" },
  work_permit: { es: "Permiso de trabajo", en: "Work permit (EAD)" },
  daca: { es: "DACA", en: "DACA" },
  tps: { es: "TPS", en: "TPS" },
  asylum_pending: { es: "Asilo en trámite", en: "Asylum pending" },
  other_visa: { es: "Otra visa", en: "Other visa" },
  no_status: { es: "Sin estatus", en: "No status" },
  other: { es: "Otro", en: "Other" },
};

export const PRODUCT_LABELS: Record<ProductKey, Record<ProfileLanguage, string>> = {
  iul: { es: "IUL", en: "IUL" },
  finalExpense: { es: "Gastos finales", en: "Final expense" },
  term: { es: "Término", en: "Term" },
  aca: { es: "ACA (Obamacare)", en: "ACA" },
  hospitalIndemnity: { es: "Indemnización hospitalaria", en: "Hospital indemnity" },
  dentalVision: { es: "Dental y visión", en: "Dental & vision" },
  shortTermMedical: { es: "Médico a corto plazo", en: "Short-term medical" },
};

export const CONDITION_STATUSES = ["active", "controlled", "past", "unknown"] as const;
export type ConditionStatus = (typeof CONDITION_STATUSES)[number];

export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
  "KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM",
  "NY", "NC", "ND", "OH", "OK", "OR", "PA", "PR", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA",
  "WA", "WV", "WI", "WY",
] as const;

const STATE_NAMES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY",
  louisiana: "LA", luisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI",
  minnesota: "MN", mississippi: "MS", misisipi: "MS", missouri: "MO", montana: "MT", nebraska: "NE",
  nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "nueva jersey": "NJ", "new mexico": "NM",
  "nuevo mexico": "NM", "new york": "NY", "nueva york": "NY", "north carolina": "NC",
  "carolina del norte": "NC", "north dakota": "ND", "dakota del norte": "ND", ohio: "OH",
  oklahoma: "OK", oregon: "OR", pennsylvania: "PA", pensilvania: "PA", "puerto rico": "PR",
  "rhode island": "RI", "south carolina": "SC", "carolina del sur": "SC", "south dakota": "SD",
  "dakota del sur": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA",
  washington: "WA", "west virginia": "WV", "virginia occidental": "WV", wisconsin: "WI", wyoming: "WY",
};

/** A state as a CRM or a person writes it ("Texas", "Nueva York", "tx") → its USPS code, or null. */
export function stateCode(value: string | undefined | null): string | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  if ((US_STATES as readonly string[]).includes(text.toUpperCase())) return text.toUpperCase();
  const key = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ");
  return STATE_NAMES[key] ?? null;
}

export type ScalarValue = string | number | boolean;

export interface Fact {
  value: ScalarValue;
  source: FactSource;
  /** The client's words that produced it (call facts only). Shown on hover, never sent anywhere else. */
  evidence?: string;
  at: number;
}

export interface ConditionData {
  name: string;
  since: string;
  status: ConditionStatus;
  details: string;
}
export interface MedicationData {
  name: string;
  purpose: string;
  dosage: string;
}
export interface HospitalizationData {
  reason: string;
  when: string;
}

export interface ListItem<T> {
  id: string;
  data: T;
  source: FactSource;
  evidence?: string;
  at: number;
}

export interface ClientProfile {
  version: 1;
  fields: Partial<Record<ScalarKey, Fact>>;
  conditions: ListItem<ConditionData>[];
  medications: ListItem<MedicationData>[];
  hospitalizations: ListItem<HospitalizationData>[];
  products: ListItem<{ product: ProductKey }>[];
  updatedAt: number;
}

export function emptyProfile(now = Date.now()): ClientProfile {
  return { version: 1, fields: {}, conditions: [], medications: [], hospitalizations: [], products: [], updatedAt: now };
}

export function factCount(profile: ClientProfile): number {
  return (
    Object.keys(profile.fields).length +
    profile.conditions.length +
    profile.medications.length +
    profile.hospitalizations.length +
    profile.products.length
  );
}

// ─── normalisation ──────────────────────────────────────────────────────────

const TRUE_WORDS = new Set(["true", "yes", "si", "sí", "1"]);
const FALSE_WORDS = new Set(["false", "no", "0"]);

function toInt(raw: string): number | null {
  const cleaned = raw.replace(/[$,\s]/g, "").replace(/(\d)k$/i, "$1000");
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const n = Math.round(Number(cleaned));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** A value as Claude (or the agent) wrote it, made into the field's type — or null if it is not one. */
export function normalizeScalar(key: ScalarKey, raw: unknown): ScalarValue | null {
  const def: FieldDef = SCALAR_FIELDS[key];
  if (raw === null || raw === undefined) return null;
  const text = String(raw).trim();
  if (!text) return null;
  switch (def.type) {
    case "text":
      return text.slice(0, 120);
    case "int": {
      const n = toInt(text);
      if (n === null) return null;
      if (key === "age" && (n < 0 || n > 120)) return null;
      if (key === "heightIn" && (n < 36 || n > 96)) return null;
      if (key === "weightLb" && (n < 60 || n > 700)) return null;
      return n;
    }
    case "money": {
      const n = toInt(text);
      return n === null || n > 100_000_000 ? null : n;
    }
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) ? text : null;
    case "state": {
      const code = text.toUpperCase();
      return (US_STATES as readonly string[]).includes(code) ? code : null;
    }
    case "bool": {
      const word = text.toLowerCase();
      if (TRUE_WORDS.has(word)) return true;
      if (FALSE_WORDS.has(word)) return false;
      return null;
    }
    case "enum":
      return def.options?.includes(text) ? text : null;
    case "phone":
      return phoneDigits(text);
  }
}

/**
 * A phone number as digits: a US number as its 10 digits, an international one (WhatsApp) as its
 * digits with the country code. Null when it is too short to be a number.
 */
export function phoneDigits(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
  if (digits.length >= 10 && digits.length <= 15) return digits;
  return null;
}

/** (540) 555-0101 for a US number, +52 55 1234 5678 style digits for others. */
export function formatPhone(digits: string): string {
  if (/^\d{10}$/.test(digits)) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  return `+${digits}`;
}

/** Whole years between a YYYY-MM-DD birth date and `now`. */
export function ageFromDob(dob: string, now = new Date()): number | null {
  const [y, m, d] = dob.split("-").map(Number);
  if (!y || !m || !d) return null;
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age -= 1;
  return age >= 0 && age <= 120 ? age : null;
}

/** For matching list items: case, accents and punctuation ignored. */
export function nameKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// ─── what Claude returns ────────────────────────────────────────────────────

/** The extraction result, exactly as the server route returns it (see lib/live-profile/extract.ts). */
export interface ProfileExtraction {
  facts: { field: string; value: string; evidence: string }[];
  conditions: { name: string; since: string; status: string; details: string; evidence: string }[];
  medications: { name: string; purpose: string; dosage: string; evidence: string }[];
  hospitalizations: { reason: string; when: string; evidence: string }[];
  products: { product: string; evidence: string }[];
}

export interface MergeResult {
  profile: ClientProfile;
  /** Keys that changed ("field:age", "condition:<id>"…), for the card's highlight. */
  changed: string[];
}

const clip = (value: string | undefined, max: number) => (value ?? "").trim().slice(0, max);

/**
 * Merges what Claude heard into the profile. The rules that matter:
 *   - a fact the AGENT set or edited is never overwritten from the call;
 *   - an unchanged value is not touched (so its evidence and time stay the first ones);
 *   - list items are matched by name (accents and case ignored) and only fill blanks or update
 *     what the client said changed — the agent's own items are left alone;
 *   - a date of birth also sets the age, unless the agent set the age.
 */
export function applyExtraction(
  profile: ClientProfile,
  extraction: ProfileExtraction,
  now = Date.now()
): MergeResult {
  const next: ClientProfile = {
    ...profile,
    fields: { ...profile.fields },
    conditions: [...profile.conditions],
    medications: [...profile.medications],
    hospitalizations: [...profile.hospitalizations],
    products: [...profile.products],
  };
  const changed: string[] = [];

  const setFromCall = (key: ScalarKey, value: ScalarValue, evidence: string) => {
    const existing = next.fields[key];
    if (existing?.source === "agent") return;
    if (existing && existing.value === value) return;
    next.fields[key] = { value, source: "call", evidence: clip(evidence, 200) || undefined, at: now };
    changed.push(`field:${key}`);
  };

  for (const fact of extraction.facts ?? []) {
    if (!(fact.field in SCALAR_FIELDS)) continue;
    const key = fact.field as ScalarKey;
    const value = normalizeScalar(key, fact.value);
    if (value === null) continue;
    setFromCall(key, value, fact.evidence);
    if (key === "dob" && typeof value === "string") {
      const age = ageFromDob(value, new Date(now));
      if (age !== null) setFromCall("age", age, fact.evidence);
    }
  }

  for (const c of extraction.conditions ?? []) {
    const name = clip(c.name, 120);
    if (!name) continue;
    const status = (CONDITION_STATUSES as readonly string[]).includes(c.status)
      ? (c.status as ConditionStatus)
      : "unknown";
    const incoming: ConditionData = { name, since: clip(c.since, 80), status, details: clip(c.details, 200) };
    const index = next.conditions.findIndex((item) => nameKey(item.data.name) === nameKey(name));
    if (index === -1) {
      const item = { id: newId(), data: incoming, source: "call" as const, evidence: clip(c.evidence, 200) || undefined, at: now };
      next.conditions.push(item);
      changed.push(`condition:${item.id}`);
      continue;
    }
    const current = next.conditions[index];
    if (current.source === "agent") continue;
    const merged: ConditionData = {
      name: current.data.name,
      since: incoming.since || current.data.since,
      status: incoming.status !== "unknown" ? incoming.status : current.data.status,
      details: incoming.details || current.data.details,
    };
    if (JSON.stringify(merged) !== JSON.stringify(current.data)) {
      next.conditions[index] = { ...current, data: merged, at: now };
      changed.push(`condition:${current.id}`);
    }
  }

  for (const m of extraction.medications ?? []) {
    const name = clip(m.name, 120);
    if (!name) continue;
    const incoming: MedicationData = { name, purpose: clip(m.purpose, 120), dosage: clip(m.dosage, 80) };
    const index = next.medications.findIndex((item) => nameKey(item.data.name) === nameKey(name));
    if (index === -1) {
      const item = { id: newId(), data: incoming, source: "call" as const, evidence: clip(m.evidence, 200) || undefined, at: now };
      next.medications.push(item);
      changed.push(`medication:${item.id}`);
      continue;
    }
    const current = next.medications[index];
    if (current.source === "agent") continue;
    const merged: MedicationData = {
      name: current.data.name,
      purpose: incoming.purpose || current.data.purpose,
      dosage: incoming.dosage || current.data.dosage,
    };
    if (JSON.stringify(merged) !== JSON.stringify(current.data)) {
      next.medications[index] = { ...current, data: merged, at: now };
      changed.push(`medication:${current.id}`);
    }
  }

  for (const h of extraction.hospitalizations ?? []) {
    const reason = clip(h.reason, 160);
    if (!reason) continue;
    const exists = next.hospitalizations.some((item) => nameKey(item.data.reason) === nameKey(reason));
    if (exists) continue;
    const item = {
      id: newId(),
      data: { reason, when: clip(h.when, 80) },
      source: "call" as const,
      evidence: clip(h.evidence, 200) || undefined,
      at: now,
    };
    next.hospitalizations.push(item);
    changed.push(`hospitalization:${item.id}`);
  }

  for (const p of extraction.products ?? []) {
    if (!(PRODUCT_KEYS as readonly string[]).includes(p.product)) continue;
    const product = p.product as ProductKey;
    if (next.products.some((item) => item.data.product === product)) continue;
    const item = { id: newId(), data: { product }, source: "call" as const, evidence: clip(p.evidence, 200) || undefined, at: now };
    next.products.push(item);
    changed.push(`product:${item.id}`);
  }

  if (changed.length) next.updatedAt = now;
  return { profile: changed.length ? next : profile, changed };
}

// ─── the agent's own edits ──────────────────────────────────────────────────

export function setFieldByAgent(profile: ClientProfile, key: ScalarKey, raw: unknown, now = Date.now()): ClientProfile {
  const value = normalizeScalar(key, raw);
  const fields = { ...profile.fields };
  if (value === null) delete fields[key];
  else fields[key] = { value, source: "agent", at: now };
  if (key === "dob" && typeof value === "string" && fields.age?.source !== "agent") {
    const age = ageFromDob(value, new Date(now));
    if (age !== null) fields.age = { value: age, source: "agent", at: now };
  }
  return { ...profile, fields, updatedAt: now };
}

/** Fills only what is still empty — the CRM never overrides the call or the agent. */
export function fillFromCrm(
  profile: ClientProfile,
  values: Partial<Record<ScalarKey, unknown>>,
  now = Date.now()
): ClientProfile {
  const fields = { ...profile.fields };
  let touched = false;
  for (const [key, raw] of Object.entries(values) as [ScalarKey, unknown][]) {
    if (fields[key]) continue;
    const value = normalizeScalar(key, raw);
    if (value === null) continue;
    fields[key] = { value, source: "crm", at: now };
    touched = true;
  }
  if (!touched) return profile;
  if (!fields.age && typeof fields.dob?.value === "string") {
    const age = ageFromDob(fields.dob.value, new Date(now));
    if (age !== null) fields.age = { value: age, source: "crm", at: now };
  }
  return { ...profile, fields, updatedAt: now };
}

export type ListName = "conditions" | "medications" | "hospitalizations" | "products";

export function removeListItem(profile: ClientProfile, list: ListName, id: string, now = Date.now()): ClientProfile {
  return { ...profile, [list]: (profile[list] as ListItem<unknown>[]).filter((item) => item.id !== id), updatedAt: now };
}

export function addConditionByAgent(profile: ClientProfile, name: string, now = Date.now()): ClientProfile {
  const clean = clip(name, 120);
  if (!clean || profile.conditions.some((c) => nameKey(c.data.name) === nameKey(clean))) return profile;
  return {
    ...profile,
    conditions: [...profile.conditions, { id: newId(), data: { name: clean, since: "", status: "unknown", details: "" }, source: "agent", at: now }],
    updatedAt: now,
  };
}

export function addMedicationByAgent(profile: ClientProfile, name: string, now = Date.now()): ClientProfile {
  const clean = clip(name, 120);
  if (!clean || profile.medications.some((m) => nameKey(m.data.name) === nameKey(clean))) return profile;
  return {
    ...profile,
    medications: [...profile.medications, { id: newId(), data: { name: clean, purpose: "", dosage: "" }, source: "agent", at: now }],
    updatedAt: now,
  };
}

export function toggleProductByAgent(profile: ClientProfile, product: ProductKey, now = Date.now()): ClientProfile {
  const has = profile.products.some((p) => p.data.product === product);
  return {
    ...profile,
    products: has
      ? profile.products.filter((p) => p.data.product !== product)
      : [...profile.products, { id: newId(), data: { product }, source: "agent", at: now }],
    updatedAt: now,
  };
}

// ─── for Claude, and for the server ─────────────────────────────────────────

/** What the profile already says, compact, for Claude's context (no evidence, no ids). */
export function summarizeForModel(profile: ClientProfile): Record<string, unknown> {
  const fields = Object.fromEntries(Object.entries(profile.fields).map(([k, f]) => [k, f?.value]));
  return {
    ...fields,
    conditions: profile.conditions.map((c) => [c.data.name, c.data.status, c.data.since, c.data.details].filter(Boolean).join(" · ")),
    medications: profile.medications.map((m) => [m.data.name, m.data.purpose, m.data.dosage].filter(Boolean).join(" · ")),
    hospitalizations: profile.hospitalizations.map((h) => [h.data.reason, h.data.when].filter(Boolean).join(" · ")),
    products: profile.products.map((p) => p.data.product),
  };
}

/** Server-side sanity check of a profile sent by the browser for saving. */
export function isClientProfile(value: unknown): value is ClientProfile {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<ClientProfile>;
  return (
    p.version === 1 &&
    typeof p.fields === "object" &&
    p.fields !== null &&
    Array.isArray(p.conditions) &&
    Array.isArray(p.medications) &&
    Array.isArray(p.hospitalizations) &&
    Array.isArray(p.products)
  );
}

/** The card's text for a value: 5'6", $25,000, "Mujer"… */
export function formatValue(key: ScalarKey, value: ScalarValue, language: ProfileLanguage): string {
  const def: FieldDef = SCALAR_FIELDS[key];
  if (typeof value === "boolean") return value ? (language === "es" ? "Sí" : "Yes") : "No";
  if (key === "heightIn" && typeof value === "number") return `${Math.floor(value / 12)}'${value % 12}"`;
  if (key === "weightLb" && typeof value === "number") return `${value} lb`;
  if (def.type === "money" && typeof value === "number") return `$${value.toLocaleString("en-US")}`;
  if (def.type === "enum") return OPTION_LABELS[String(value)]?.[language] ?? String(value);
  if (def.type === "phone") return formatPhone(String(value));
  return String(value);
}
