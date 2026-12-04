"use client";

/**
 * Plantillas. Two separate OKs:
 *   Aprobar          — the wording is right (its content hash is stored; a wording change in code
 *                      needs a new approval). An approved template still waits for Isaac's OK on
 *                      every message…
 *   Envío automático — …until he switches it to automatic: then it goes out on its own. The booking
 *                      confirmations start automatic (the appointment already exists).
 * Each template shows how many of its messages Isaac reviewed in the last 90 days and how many he
 * sent unchanged: the numbers to decide when it can go automatic. Compliance templates (HELP,
 * opt-out) always go out and have no buttons.
 */

import { useState } from "react";
import { Check, Hand, ShieldCheck, X, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ReviewStats, TemplateItem } from "./api-types";
import { BusyIcon, EmptyRow, FilterChip, Pill } from "./ui-bits";
import type { RunAction } from "./use-ai-setter-api";

/** Anchor the inbox's "Revisar plantillas" scrolls to. */
export const TEMPLATES_ANCHOR_ID = "ai-setter-templates";

const PLACEHOLDER_SPLIT = /(\{\w+\})/g;

/** When the numbers say a template can go automatic: enough reviews, almost never edited. */
const READY_MIN_REVIEWED = 30;
const READY_MIN_UNEDITED = 0.9;

function variantLabel(variant: TemplateItem["variants"][number]): string {
  if (variant.lang === "en") return "EN";
  return variant.register === "tu" ? "ES tú" : "ES usted";
}

function isReady(review: ReviewStats): boolean {
  return review.reviewed >= READY_MIN_REVIEWED && review.unedited / review.reviewed >= READY_MIN_UNEDITED;
}

function reviewLine(review: ReviewStats): string {
  if (review.reviewed === 0) return "aún sin envíos revisados";
  const pct = Math.round((review.unedited / review.reviewed) * 100);
  return `${review.reviewed} revisado${review.reviewed === 1 ? "" : "s"} · ${pct}% sin cambios`;
}

/** The raw text with its {placeholders} set apart (they are filled in when sent). */
function TemplateText({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-sm">
      {text.split(PLACEHOLDER_SPLIT).map((part, index) =>
        /^\{\w+\}$/.test(part) ? (
          <span key={index} className="rounded bg-primary/10 px-1 font-mono text-[0.8em] text-primary">
            {part}
          </span>
        ) : (
          <span key={index}>{part}</span>
        )
      )}
    </p>
  );
}

function TemplateBadge({ template }: { template: TemplateItem }) {
  if (template.compliance) {
    return (
      <Pill tone="blue">
        <ShieldCheck className="mr-1 h-3 w-3" /> Siempre automática (cumplimiento)
      </Pill>
    );
  }
  if (template.approvalOutdated) return <Pill tone="amber">Cambió el texto: apruébala de nuevo</Pill>;
  if (!template.approved) return <Pill tone="slate">Sin aprobar</Pill>;
  if (template.autoSend) {
    return (
      <Pill tone="green">
        <Zap className="mr-1 h-3 w-3" /> Envío automático
      </Pill>
    );
  }
  return (
    <Pill tone="violet">
      <Hand className="mr-1 h-3 w-3" /> Aprobada · espera tu OK
    </Pill>
  );
}

function TemplateRow({ template, busyKey, run }: { template: TemplateItem; busyKey: string | null; run: RunAction }) {
  const approveKey = `approve_template:${template.id}`;
  const revokeKey = `revoke_template:${template.id}`;
  const autoKey = `auto_template:${template.id}`;
  const manualKey = `manual_template:${template.id}`;
  const disabled = busyKey !== null;
  const ready = template.approved && !template.autoSend && isReady(template.review);
  return (
    <div className="rounded-lg border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium">{template.description.es}</p>
          <p className="font-mono text-[11px] text-muted-foreground">{template.id}</p>
        </div>
        <TemplateBadge template={template} />
      </div>
      <div className="mt-2 grid gap-2 md:grid-cols-3">
        {template.variants.map((variant) => (
          <div key={`${variant.lang}-${variant.register}`} className="rounded-md bg-muted/50 p-2">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{variantLabel(variant)}</p>
            <TemplateText text={variant.text} />
          </div>
        ))}
      </div>
      {!template.compliance && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {!template.approved && (
            <Button
              type="button"
              size="sm"
              disabled={disabled}
              onClick={() => void run(approveKey, { action: "approve_template", templateId: template.id }, "Plantilla aprobada")}
            >
              <BusyIcon busy={busyKey === approveKey} icon={<Check />} /> Aprobar
            </Button>
          )}
          {template.approved && !template.autoSend && (
            <Button
              type="button"
              size="sm"
              variant={ready ? "default" : "outline"}
              disabled={disabled}
              onClick={() =>
                void run(autoKey, { action: "auto_template", templateId: template.id }, "Desde ahora sale sola, sin esperar tu OK")
              }
            >
              <BusyIcon busy={busyKey === autoKey} icon={<Zap />} /> Envío automático
            </Button>
          )}
          {template.approved && template.autoSend && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={disabled}
              onClick={() =>
                void run(manualKey, { action: "manual_template", templateId: template.id }, "Desde ahora espera tu OK en cada envío")
              }
            >
              <BusyIcon busy={busyKey === manualKey} icon={<Hand />} /> Que espere mi OK
            </Button>
          )}
          {(template.approved || template.approvalOutdated) && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => void run(revokeKey, { action: "revoke_template", templateId: template.id }, "Aprobación revocada")}
            >
              <BusyIcon busy={busyKey === revokeKey} icon={<X />} /> Revocar
            </Button>
          )}
          <span className="text-xs text-muted-foreground">
            {reviewLine(template.review)}
            {ready ? " · lista para envío automático" : ""}
          </span>
        </div>
      )}
    </div>
  );
}

export function TemplatesPanel({
  templates,
  freeTextReview,
  busyKey,
  run,
}: {
  templates: TemplateItem[];
  freeTextReview: ReviewStats;
  busyKey: string | null;
  run: RunAction;
}) {
  const reviewable = templates.filter((t) => !t.compliance);
  const pending = reviewable.filter((t) => !t.approved);
  const automatic = reviewable.filter((t) => t.autoSend);
  const [onlyPending, setOnlyPending] = useState(pending.length > 0);
  const shown = onlyPending ? pending : templates;

  return (
    <Card id={TEMPLATES_ANCHOR_ID} className="scroll-mt-24">
      <CardHeader className="space-y-2 p-4">
        <CardTitle className="text-base">Plantillas</CardTitle>
        <CardDescription>
          Aprobar una plantilla dice que el texto está bien; aun así cada mensaje espera tu OK en la Bandeja o en Telegram, donde
          puedes editarlo antes de enviarlo. Cuando confíes en una, pásala a <strong>Envío automático</strong> y saldrá sola. Las
          confirmaciones de cita ya salen solas.
          {` ${reviewable.length - pending.length} de ${reviewable.length} aprobadas · ${automatic.length} automáticas.`}
        </CardDescription>
        <p className="text-xs text-muted-foreground">
          Texto propio de la IA (sin plantilla): {reviewLine(freeTextReview)}. Siempre espera tu OK, y aprende de tus ediciones.
        </p>
        <div className="flex flex-wrap gap-2">
          <FilterChip active={onlyPending} onClick={() => setOnlyPending(true)}>
            Sin aprobar ({pending.length})
          </FilterChip>
          <FilterChip active={!onlyPending} onClick={() => setOnlyPending(false)}>
            Todas ({templates.length})
          </FilterChip>
        </div>
      </CardHeader>
      <CardContent className="space-y-3 p-4 pt-0">
        {shown.length === 0 ? (
          <EmptyRow>Todas las plantillas están aprobadas.</EmptyRow>
        ) : (
          shown.map((template) => <TemplateRow key={template.id} template={template} busyKey={busyKey} run={run} />)
        )}
      </CardContent>
    </Card>
  );
}
