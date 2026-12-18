"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Check,
  CloudUpload,
  PhoneCall,
  Database,
  Ear,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  UserRound,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { CallerState, ContactHit, LiveProfileController } from "@/lib/live-profile/controller";
import {
  GROUP_LABELS,
  OPTION_LABELS,
  PRODUCT_KEYS,
  PRODUCT_LABELS,
  SCALAR_FIELDS,
  SCALAR_KEYS,
  factCount,
  formatPhone,
  formatValue,
  type Fact,
  type FactSource,
  type ProfileGroup,
  type ProfileLanguage,
  type ScalarKey,
} from "@/lib/live-profile/profile";

/**
 * The live client profile card on /presentations.
 *
 * It fills itself from what the client says while live listening is on; every fact shows where it
 * came from (the call — hover for the client's words —, the agent, or the CRM) and can be corrected
 * with one click. A correction sticks: the call never overwrites what the agent typed.
 *
 * Right side, under the site header, independent of the objection dock (bottom-right). When it is open
 * the dashboard pads its right edge so the script is never underneath it.
 */

const COPY = {
  es: {
    title: "Perfil del cliente",
    facts: "datos",
    fact: "dato",
    listening: "Llenándose con la llamada…",
    linkPlaceholder: "Vincular contacto del CRM (nombre o teléfono)",
    noResults: "Sin resultados",
    change: "Cambiar",
    newClient: "Nuevo cliente",
    saved: "Guardado",
    saving: "Guardando…",
    saveError: "No se pudo guardar — se reintenta",
    notSaved: "Se guarda solo cuando hay datos",
    empty: "Aún no hay datos. Activa «Escuchar objeciones» y el perfil se llena solo mientras el cliente habla, o agrega datos a mano.",
    addFact: "Agregar dato",
    choose: "Elige…",
    conditions: "Condiciones de salud",
    medications: "Medicamentos",
    hospitalizations: "Hospitalizaciones",
    products: "Productos que busca",
    addCondition: "+ condición",
    addMedication: "+ medicamento",
    privacy: "Solo se guardan estos datos, cifrados. La conversación no se graba ni se guarda.",
    fromCall: "Lo dijo el cliente",
    fromAgent: "Lo escribiste tú",
    fromCrm: "Del CRM",
    close: "Cerrar",
    edit: "Editar",
    remove: "Quitar",
    saveToCrm: "Guardar en el CRM",
    savingToCrm: "Guardando en el CRM…",
    inCrm: "En el CRM",
    crmChanged: "Hay cambios que aún no están en el CRM",
    crmNever: "Aún no está en el CRM",
    crmNeedsContact: "Vincula un contacto para poder guardarlo en el CRM como nota.",
    ago: "hace",
  },
  en: {
    title: "Client profile",
    facts: "facts",
    fact: "fact",
    listening: "Filling in from the call…",
    linkPlaceholder: "Link a CRM contact (name or phone)",
    noResults: "No results",
    change: "Change",
    newClient: "New client",
    saved: "Saved",
    saving: "Saving…",
    saveError: "Could not save — retrying",
    notSaved: "Saved once there is something to save",
    empty: "No facts yet. Turn on «Listen for objections» and the profile fills itself while the client talks, or add facts by hand.",
    addFact: "Add a fact",
    choose: "Choose…",
    conditions: "Health conditions",
    medications: "Medications",
    hospitalizations: "Hospitalizations",
    products: "Products they want",
    addCondition: "+ condition",
    addMedication: "+ medication",
    privacy: "Only these facts are saved, encrypted. The conversation is never recorded or stored.",
    fromCall: "The client said it",
    fromAgent: "You typed it",
    fromCrm: "From the CRM",
    close: "Close",
    edit: "Edit",
    remove: "Remove",
    saveToCrm: "Save to CRM",
    savingToCrm: "Saving to the CRM…",
    inCrm: "In the CRM",
    crmChanged: "There are changes not in the CRM yet",
    crmNever: "Not in the CRM yet",
    crmNeedsContact: "Link a contact to save it to the CRM as a note.",
    ago: "",
  },
} as const;

const GROUP_ORDER: ProfileGroup[] = ["person", "health", "immigration", "coverage", "work"];

function SourceIcon({ source, evidence, language }: { source: FactSource; evidence?: string; language: ProfileLanguage }) {
  const t = COPY[language];
  const title =
    source === "call" ? `${t.fromCall}${evidence ? `: “${evidence}”` : ""}` : source === "agent" ? t.fromAgent : t.fromCrm;
  const Icon = source === "call" ? Ear : source === "agent" ? Pencil : Database;
  return (
    <span title={title} aria-label={title} className="shrink-0 text-slate-400 dark:text-slate-500">
      <Icon className="h-3 w-3" />
    </span>
  );
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

interface ClientProfilePanelProps {
  controller: LiveProfileController;
  language: ProfileLanguage;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listening: boolean;
  /** "floating" on /presentations (fixed right, collapsible); "page" on /admin/client-profiles/[id]. */
  variant?: "floating" | "page";
  /** After «Nuevo cliente»: look at the screen again for who is on the call. */
  onNewClient?: () => void;
}

export default function ClientProfilePanel({
  controller,
  language,
  open,
  onOpenChange,
  listening,
  variant = "floating",
  onNewClient,
}: ClientProfilePanelProps) {
  const page = variant === "page";
  const state = useSyncExternalStore(controller.state.subscribe, controller.state.get, controller.state.get);
  const t = COPY[language];
  const count = factCount(state.profile);
  const now = useNow(1_000);
  const fresh = Object.values(state.highlights).some((at) => now - at < 6_000);

  if (!open && !page) {
    if (!listening && count === 0) return null;
    return (
      <button
        type="button"
        onClick={() => onOpenChange(true)}
        className={cn(
          "fixed right-3 top-24 z-30 inline-flex items-center gap-2 rounded-full border bg-white px-3 py-1.5 text-xs font-semibold shadow-md transition-colors",
          "border-[#0077B6]/40 text-[#0077B6] hover:bg-[#0077B6]/5",
          "dark:border-[#00B4D8]/40 dark:bg-slate-900 dark:text-[#4FC3E8] dark:hover:bg-slate-800"
        )}
      >
        <UserRound className="h-3.5 w-3.5" />
        {state.contact?.name || t.title}
        <span className="rounded-full bg-[#0077B6]/10 px-1.5 tabular-nums dark:bg-[#00B4D8]/15">{count}</span>
        {(state.extracting || fresh) && <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" aria-hidden />}
      </button>
    );
  }

  return (
    <aside
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border",
        page
          ? "w-full shadow-sm"
          : "fixed right-3 top-24 z-30 max-h-[calc(100vh-12rem)] w-[22rem] shadow-xl",
        "border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
      )}
      aria-label={t.title}
    >
      <header className="flex items-center gap-2 border-b border-slate-200 px-3 py-2 dark:border-slate-700">
        <UserRound className="h-4 w-4 shrink-0 text-[#0077B6] dark:text-[#4FC3E8]" />
        <h2 className="whitespace-nowrap text-sm font-bold text-slate-900 dark:text-slate-50">{t.title}</h2>
        <span className="whitespace-nowrap rounded-full bg-slate-100 px-1.5 text-[11px] tabular-nums text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {count} {count === 1 ? t.fact : t.facts}
        </span>
        {state.extracting && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-amber-500" aria-label={t.listening} />}
        {!page && (
          <>
            <button
              type="button"
              onClick={() => void controller.reset().then(() => onNewClient?.())}
              title={t.newClient}
              aria-label={t.newClient}
              className="ml-auto shrink-0 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              aria-label={t.close}
              className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </>
        )}
      </header>

      <ContactRow controller={controller} contact={state.contact} language={language} />
      {state.caller && !state.caller.dismissed && <CallerBanner controller={controller} caller={state.caller} language={language} />}
      <CrmRow controller={controller} language={language} now={now} />

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {count === 0 && <p className="py-2 text-xs leading-snug text-slate-500 dark:text-slate-400">{t.empty}</p>}

        {GROUP_ORDER.map((group) => {
          const keys = SCALAR_KEYS.filter((key) => SCALAR_FIELDS[key].group === group && state.profile.fields[key]);
          const showLists = group === "health";
          const showProducts = group === "coverage";
          if (!keys.length && !(showLists && hasHealthLists(state.profile)) && !(showProducts && state.profile.products.length)) {
            return null;
          }
          return (
            <section key={group} className="mb-3">
              <h3 className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {GROUP_LABELS[group][language]}
              </h3>
              <dl className="space-y-0.5">
                {keys.map((key) => (
                  <FactRow
                    key={key}
                    fieldKey={key}
                    fact={state.profile.fields[key]!}
                    language={language}
                    highlighted={now - (state.highlights[`field:${key}`] ?? 0) < 6_000}
                    onSave={(value) => controller.setField(key, value)}
                    onRemove={() => controller.removeField(key)}
                  />
                ))}
              </dl>
              {showProducts && state.profile.products.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {state.profile.products.map((item) => (
                    <Chip
                      key={item.id}
                      label={PRODUCT_LABELS[item.data.product][language]}
                      source={item.source}
                      evidence={item.evidence}
                      language={language}
                      highlighted={now - (state.highlights[`product:${item.id}`] ?? 0) < 6_000}
                      onRemove={() => controller.removeItem("products", item.id)}
                    />
                  ))}
                </div>
              )}
              {showLists && <HealthLists controller={controller} language={language} now={now} />}
            </section>
          );
        })}

        <AddFact controller={controller} language={language} />
        <ProductToggles controller={controller} language={language} />
        <HealthAdders controller={controller} language={language} />
      </div>

      <footer className="border-t border-slate-200 px-3 py-1.5 text-[10px] leading-snug text-slate-500 dark:border-slate-700 dark:text-slate-400">
        <span className="font-semibold">
          {state.save === "saved"
            ? t.saved
            : state.save === "saving"
              ? t.saving
              : state.save === "error"
                ? t.saveError
                : t.notSaved}
        </span>
        {" · "}
        {t.privacy}
        {state.problem && <span className="mt-0.5 block font-mono text-amber-700 dark:text-amber-400">{state.problem}</span>}
      </footer>
    </aside>
  );
}

function hasHealthLists(profile: { conditions: unknown[]; medications: unknown[]; hospitalizations: unknown[] }) {
  return profile.conditions.length + profile.medications.length + profile.hospitalizations.length > 0;
}

function FactRow({
  fieldKey,
  fact,
  language,
  highlighted,
  onSave,
  onRemove,
}: {
  fieldKey: ScalarKey;
  fact: Fact;
  language: ProfileLanguage;
  highlighted: boolean;
  onSave: (value: string) => void;
  onRemove: () => void;
}) {
  const t = COPY[language];
  const def = SCALAR_FIELDS[fieldKey];
  const [editing, setEditing] = useState(false);
  return (
    <div
      className={cn(
        "group flex items-center gap-2 rounded px-1 py-0.5 text-xs transition-colors duration-700",
        highlighted ? "bg-amber-100 dark:bg-amber-500/20" : "hover:bg-slate-50 dark:hover:bg-slate-800/60"
      )}
    >
      <dt className="w-[42%] shrink-0 truncate text-slate-500 dark:text-slate-400" title={def[language]}>
        {def[language]}
      </dt>
      <dd className="flex min-w-0 flex-1 items-center gap-1">
        {editing ? (
          <ValueEditor
            fieldKey={fieldKey}
            initial={fact.value}
            language={language}
            onDone={(value) => {
              setEditing(false);
              if (value !== null) onSave(value);
            }}
          />
        ) : (
          <>
            <button
              type="button"
              onClick={() => setEditing(true)}
              title={t.edit}
              className="min-w-0 truncate text-left font-semibold text-slate-900 dark:text-slate-50"
            >
              {formatValue(fieldKey, fact.value, language)}
            </button>
            <SourceIcon source={fact.source} evidence={fact.evidence} language={language} />
            <button
              type="button"
              onClick={onRemove}
              aria-label={`${t.remove}: ${def[language]}`}
              className="ml-auto rounded p-0.5 text-slate-300 opacity-0 hover:text-rose-600 group-hover:opacity-100 focus:opacity-100 dark:text-slate-600"
            >
              <X className="h-3 w-3" />
            </button>
          </>
        )}
      </dd>
    </div>
  );
}

/** Inline editor: a select for choices, a text box for the rest. Enter saves, Escape cancels. */
function ValueEditor({
  fieldKey,
  initial,
  language,
  onDone,
}: {
  fieldKey: ScalarKey;
  initial: string | number | boolean | null;
  language: ProfileLanguage;
  onDone: (value: string | null) => void;
}) {
  const def = SCALAR_FIELDS[fieldKey];
  const t = COPY[language];
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const className =
    "h-6 w-full rounded border border-slate-300 bg-white px-1.5 text-xs text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-50";

  if (def.type === "enum" || def.type === "bool") {
    const options: readonly string[] = def.type === "bool" ? ["true", "false"] : ("options" in def ? def.options : []);
    return (
      <select
        autoFocus
        defaultValue={initial === null ? "" : String(initial)}
        onChange={(e) => onDone(e.target.value || null)}
        onBlur={() => onDone(null)}
        className={className}
      >
        <option value="">{t.choose}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {def.type === "bool"
              ? option === "true"
                ? language === "es" ? "Sí" : "Yes"
                : "No"
              : (OPTION_LABELS[option]?.[language] ?? option)}
          </option>
        ))}
      </select>
    );
  }

  const placeholder =
    fieldKey === "heightIn" ? (language === "es" ? "pulgadas (66 = 5'6\")" : "inches (66 = 5'6\")")
    : def.type === "date" ? "YYYY-MM-DD"
    : def.type === "state" ? "TX"
    : "";
  return (
    <input
      ref={ref}
      defaultValue={initial === null ? "" : String(initial)}
      placeholder={placeholder}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone((e.target as HTMLInputElement).value);
        if (e.key === "Escape") onDone(null);
      }}
      onBlur={(e) => onDone(e.target.value === String(initial ?? "") ? null : e.target.value)}
      className={className}
    />
  );
}

function Chip({
  label,
  detail,
  source,
  evidence,
  language,
  highlighted,
  onRemove,
}: {
  label: string;
  detail?: string;
  source: FactSource;
  evidence?: string;
  language: ProfileLanguage;
  highlighted: boolean;
  onRemove: () => void;
}) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors duration-700",
        highlighted
          ? "border-amber-300 bg-amber-100 dark:border-amber-500/50 dark:bg-amber-500/20"
          : "border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
      )}
    >
      <span className="truncate font-semibold text-slate-800 dark:text-slate-100" title={detail ? `${label} — ${detail}` : label}>
        {label}
      </span>
      {detail && <span className="truncate text-slate-500 dark:text-slate-400">· {detail}</span>}
      <SourceIcon source={source} evidence={evidence} language={language} />
      <button type="button" onClick={onRemove} aria-label={`${COPY[language].remove}: ${label}`} className="text-slate-400 hover:text-rose-600">
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}

function HealthLists({ controller, language, now }: { controller: LiveProfileController; language: ProfileLanguage; now: number }) {
  const state = useSyncExternalStore(controller.state.subscribe, controller.state.get, controller.state.get);
  const t = COPY[language];
  const { conditions, medications, hospitalizations } = state.profile;
  const statusLabel: Record<string, Record<ProfileLanguage, string>> = {
    active: { es: "activa", en: "active" },
    controlled: { es: "controlada", en: "controlled" },
    past: { es: "pasada", en: "past" },
  };
  return (
    <div className="mt-1.5 space-y-1.5">
      {conditions.length > 0 && (
        <ListBlock title={t.conditions}>
          {conditions.map((item) => (
            <Chip
              key={item.id}
              label={item.data.name}
              detail={[statusLabel[item.data.status]?.[language], item.data.since, item.data.details].filter(Boolean).join(", ")}
              source={item.source}
              evidence={item.evidence}
              language={language}
              highlighted={now - (state.highlights[`condition:${item.id}`] ?? 0) < 6_000}
              onRemove={() => controller.removeItem("conditions", item.id)}
            />
          ))}
        </ListBlock>
      )}
      {medications.length > 0 && (
        <ListBlock title={t.medications}>
          {medications.map((item) => (
            <Chip
              key={item.id}
              label={item.data.name}
              detail={[item.data.purpose, item.data.dosage].filter(Boolean).join(", ")}
              source={item.source}
              evidence={item.evidence}
              language={language}
              highlighted={now - (state.highlights[`medication:${item.id}`] ?? 0) < 6_000}
              onRemove={() => controller.removeItem("medications", item.id)}
            />
          ))}
        </ListBlock>
      )}
      {hospitalizations.length > 0 && (
        <ListBlock title={t.hospitalizations}>
          {hospitalizations.map((item) => (
            <Chip
              key={item.id}
              label={item.data.reason}
              detail={item.data.when}
              source={item.source}
              evidence={item.evidence}
              language={language}
              highlighted={now - (state.highlights[`hospitalization:${item.id}`] ?? 0) < 6_000}
              onRemove={() => controller.removeItem("hospitalizations", item.id)}
            />
          ))}
        </ListBlock>
      )}
    </div>
  );
}

function ListBlock({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-0.5 text-[11px] text-slate-500 dark:text-slate-400">{title}</p>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  );
}

function ContactRow({
  controller,
  contact,
  language,
}: {
  controller: LiveProfileController;
  contact: { id: string; name: string } | null;
  language: ProfileLanguage;
}) {
  const t = COPY[language];
  const [searching, setSearching] = useState(!contact);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ContactHit[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => setSearching(!contact), [contact]);

  useEffect(() => {
    if (!searching || query.trim().length < 2) {
      setHits(null);
      return;
    }
    let cancelled = false;
    const id = setTimeout(async () => {
      setBusy(true);
      const found = await controller.searchContacts(query.trim());
      if (!cancelled) {
        setHits(found);
        setBusy(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [controller, query, searching]);

  if (contact && !searching) {
    return (
      <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-1.5 text-xs dark:border-slate-700">
        <Link2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
        <span className="truncate font-semibold text-slate-800 dark:text-slate-100">{contact.name || contact.id}</span>
        <button
          type="button"
          onClick={() => setSearching(true)}
          className="ml-auto text-[11px] font-semibold text-[#0077B6] hover:underline dark:text-[#4FC3E8]"
        >
          {t.change}
        </button>
      </div>
    );
  }

  return (
    <div className="relative border-b border-slate-200 px-3 py-1.5 dark:border-slate-700">
      <div className="flex items-center gap-1.5">
        <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.linkPlaceholder}
          className="h-7 w-full bg-transparent text-xs text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-50"
        />
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />}
        {contact && (
          <button type="button" onClick={() => setSearching(false)} className="text-slate-400 hover:text-slate-700" aria-label={t.close}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {hits && (
        <ul className="absolute inset-x-2 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
          {hits.length === 0 && <li className="px-3 py-2 text-xs text-slate-500">{t.noResults}</li>}
          {hits.map((hit) => (
            <li key={hit.id}>
              <button
                type="button"
                onClick={async () => {
                  setHits(null);
                  setQuery("");
                  setBusy(true);
                  await controller.linkContact(hit);
                  setBusy(false);
                  setSearching(false);
                }}
                className="flex w-full flex-col items-start px-3 py-1.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span className="font-semibold text-slate-800 dark:text-slate-100">{hit.name || hit.email || hit.phone}</span>
                <span className="text-[11px] text-slate-500">{[hit.phone, hit.email].filter(Boolean).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AddFact({ controller, language }: { controller: LiveProfileController; language: ProfileLanguage }) {
  const state = useSyncExternalStore(controller.state.subscribe, controller.state.get, controller.state.get);
  const t = COPY[language];
  const [key, setKey] = useState<ScalarKey | "">("");
  const missing = useMemo(() => SCALAR_KEYS.filter((k) => !state.profile.fields[k]), [state.profile.fields]);
  return (
    <div className="mt-2 flex items-center gap-1.5">
      <Plus className="h-3.5 w-3.5 shrink-0 text-slate-400" />
      <select
        value={key}
        onChange={(e) => setKey(e.target.value as ScalarKey | "")}
        className="h-6 w-[45%] rounded border border-slate-300 bg-white px-1 text-[11px] text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
        aria-label={t.addFact}
      >
        <option value="">{t.addFact}…</option>
        {missing.map((k) => (
          <option key={k} value={k}>
            {SCALAR_FIELDS[k][language]}
          </option>
        ))}
      </select>
      {key && (
        <div className="min-w-0 flex-1">
          <ValueEditor
            key={key}
            fieldKey={key}
            initial={null}
            language={language}
            onDone={(value) => {
              if (value !== null && value.trim()) controller.setField(key, value);
              setKey("");
            }}
          />
        </div>
      )}
    </div>
  );
}

function ProductToggles({ controller, language }: { controller: LiveProfileController; language: ProfileLanguage }) {
  const state = useSyncExternalStore(controller.state.subscribe, controller.state.get, controller.state.get);
  const t = COPY[language];
  const chosen = new Set(state.profile.products.map((p) => p.data.product));
  return (
    <div className="mt-2">
      <p className="mb-0.5 text-[11px] text-slate-500 dark:text-slate-400">{t.products}</p>
      <div className="flex flex-wrap gap-1">
        {PRODUCT_KEYS.map((product) => (
          <button
            key={product}
            type="button"
            onClick={() => controller.toggleProduct(product)}
            className={cn(
              "inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold transition-colors",
              chosen.has(product)
                ? "border-[#0077B6] bg-[#0077B6] text-white dark:border-[#00B4D8] dark:bg-[#00B4D8] dark:text-slate-950"
                : "border-slate-200 text-slate-500 hover:border-slate-400 dark:border-slate-700 dark:text-slate-400"
            )}
          >
            {chosen.has(product) && <Check className="h-3 w-3" />}
            {PRODUCT_LABELS[product][language]}
          </button>
        ))}
      </div>
    </div>
  );
}

function HealthAdders({ controller, language }: { controller: LiveProfileController; language: ProfileLanguage }) {
  const t = COPY[language];
  return (
    <div className="mt-2 grid grid-cols-2 gap-1.5">
      <QuickAdd placeholder={t.addCondition} onAdd={(name) => controller.addCondition(name)} />
      <QuickAdd placeholder={t.addMedication} onAdd={(name) => controller.addMedication(name)} />
    </div>
  );
}

function QuickAdd({ placeholder, onAdd }: { placeholder: string; onAdd: (value: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && value.trim()) {
          onAdd(value.trim());
          setValue("");
        }
      }}
      placeholder={placeholder}
      className="h-6 rounded border border-dashed border-slate-300 bg-transparent px-1.5 text-[11px] text-slate-800 placeholder:text-slate-400 dark:border-slate-600 dark:text-slate-100"
    />
  );
}

function ago(iso: string, now: number, language: ProfileLanguage): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return language === "es" ? "ahora" : "just now";
  if (minutes < 60) return language === "es" ? `hace ${minutes} min` : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return language === "es" ? `hace ${hours} h` : `${hours} h ago`;
  return new Date(iso).toLocaleDateString(language === "es" ? "es-US" : "en-US", { day: "numeric", month: "short" });
}

/** «Guardar en el CRM»: one note on the linked contact, created once and updated in place. */
function CrmRow({ controller, language, now }: { controller: LiveProfileController; language: ProfileLanguage; now: number }) {
  const state = useSyncExternalStore(controller.state.subscribe, controller.state.get, controller.state.get);
  const t = COPY[language];
  if (!state.contact) {
    if (factCount(state.profile) === 0) return null;
    return (
      <p className="border-b border-slate-200 px-3 py-1.5 text-[11px] text-slate-500 dark:border-slate-700 dark:text-slate-400">
        {t.crmNeedsContact}
      </p>
    );
  }
  const { syncing, syncedAt, error } = state.crm;
  const changed = syncedAt ? state.profile.updatedAt > Date.parse(syncedAt) + 1_000 : true;
  const status = syncing
    ? t.savingToCrm
    : !syncedAt
      ? t.crmNever
      : changed
        ? t.crmChanged
        : `${t.inCrm} · ${ago(syncedAt, now, language)}`;
  return (
    <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-1.5 text-[11px] dark:border-slate-700">
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          error ? "text-rose-700 dark:text-rose-300" : changed && !syncing ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"
        )}
        title={error ?? status}
      >
        {error ?? status}
      </span>
      <button
        type="button"
        disabled={syncing}
        onClick={() => void controller.saveToCrm()}
        className={cn(
          "inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60",
          changed
            ? "bg-[#0077B6] text-white hover:bg-[#0077B6]/90 dark:bg-[#00B4D8] dark:text-slate-950"
            : "border border-slate-300 text-slate-600 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-300 dark:hover:bg-slate-800"
        )}
      >
        {syncing ? <Loader2 className="h-3 w-3 animate-spin" /> : <CloudUpload className="h-3 w-3" />}
        {t.saveToCrm}
      </button>
    </div>
  );
}

const APP_LABEL: Record<string, string> = { crm_dialer: "CRM", kixie: "Kixie", whatsapp: "WhatsApp", other: "", none: "" };

/** Who the shared screen shows on the call, and what was done about it (LiveProfileController.onCallerSeen). */
function CallerBanner({
  controller,
  caller,
  language,
}: {
  controller: LiveProfileController;
  caller: CallerState;
  language: ProfileLanguage;
}) {
  const es = language === "es";
  const who = caller.name || (caller.phone ? formatPhone(caller.phone) : "");
  const app = APP_LABEL[caller.app] ?? "";
  const via = app ? (es ? ` · llamada de ${app}` : ` · ${app} call`) : "";
  if (caller.status === "linked" && !caller.auto) return null;

  const box = (tone: "ok" | "info" | "warn", body: React.ReactNode) => (
    <div
      className={cn(
        "flex items-start gap-2 border-b px-3 py-1.5 text-[11px] leading-snug",
        tone === "ok" && "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200",
        tone === "info" && "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100",
        tone === "warn" && "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100"
      )}
    >
      <PhoneCall className="mt-0.5 h-3 w-3 shrink-0" />
      <div className="min-w-0 flex-1">{body}</div>
      <button type="button" onClick={() => controller.dismissCaller()} aria-label={es ? "Cerrar" : "Close"} className="shrink-0 opacity-60 hover:opacity-100">
        <X className="h-3 w-3" />
      </button>
    </div>
  );
  const pick = (hit: ContactHit, onPick: () => void) => (
    <button
      key={hit.id}
      type="button"
      onClick={onPick}
      className="mr-1 mt-1 inline-flex items-center rounded-full border border-current/30 bg-white/70 px-2 py-0.5 font-semibold hover:bg-white dark:bg-slate-900/60"
    >
      {hit.name || hit.phone}
      {hit.phone && hit.name && <span className="ml-1 font-normal opacity-70">{hit.phone}</span>}
    </button>
  );

  if (caller.status === "linked") {
    return box("ok", <>{es ? "Vinculado solo: " : "Linked automatically: "}<b>{who}</b>{via}</>);
  }
  if (caller.status === "suggest") {
    return box(
      "info",
      <>
        {es ? "En la llamada: " : "On the call: "}
        <b>{who}</b>
        {via}. {es ? "¿Es alguno de estos contactos?" : "Is it one of these contacts?"}
        <div>{caller.contacts.map((hit) => pick(hit, () => void controller.confirmCaller(hit)))}</div>
      </>
    );
  }
  if (caller.status === "unknown") {
    return box(
      "info",
      <>
        {es ? "En la llamada: " : "On the call: "}
        <b>{who}</b>
        {via}. {es ? "No está en tu CRM; el número quedó en el perfil." : "Not in your CRM; the number is in the profile."}
      </>
    );
  }
  // new-call: a different caller while this profile already belongs to someone.
  return box(
    "warn",
    <>
      {es ? "Nueva llamada: " : "New call: "}
      <b>{who}</b>
      {via}.{" "}
      <button
        type="button"
        onClick={() => void controller.startNewProfileFor(caller.exact ? caller.contacts[0] : null)}
        className="mt-1 inline-flex items-center rounded-md bg-amber-600 px-2 py-0.5 font-semibold text-white hover:bg-amber-700"
      >
        {caller.exact
          ? es
            ? `Perfil nuevo para ${caller.contacts[0].name || who}`
            : `New profile for ${caller.contacts[0].name || who}`
          : es
            ? "Perfil nuevo para esta llamada"
            : "New profile for this call"}
      </button>
    </>
  );
}
