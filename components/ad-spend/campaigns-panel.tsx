"use client";

import { useState } from "react";
import { Loader2, Megaphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDayEs, type TrackedCampaign } from "@/lib/ad-spend/core";
import {
  addBillableCampaign,
  listMetaCampaignOptions,
  removeBillableCampaign,
  updateBillableCampaign,
  type MetaCampaignOption,
} from "@/lib/ad-spend/api-client";

const STATUS_ES: Record<string, string> = {
  ACTIVE: "activa",
  PAUSED: "pausada",
  CAMPAIGN_PAUSED: "pausada",
  ARCHIVED: "archivada",
  DELETED: "borrada",
  IN_PROCESS: "en revisión",
  WITH_ISSUES: "con problemas",
};

/**
 * Which Meta campaigns count, and from when. The advertiser sees the list; Isaac picks campaigns
 * from his ad account, sets the first (and optionally last) billable day, or removes one.
 */
export function CampaignsPanel({
  account,
  campaigns,
  isAdmin,
  today,
  onChanged,
}: {
  account: string;
  campaigns: TrackedCampaign[];
  isAdmin: boolean;
  today: string;
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  if (!isAdmin && !campaigns.length) return null;

  return (
    <div className="mt-6 rounded-lg border bg-white p-5 shadow-sm dark:bg-gray-950 print:hidden">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <Megaphone className="h-5 w-5" /> Campañas que se cobran
      </h2>
      {campaigns.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">Todavía ninguna. Agregue la campaña de Legal Shield para empezar a contar.</p>
      ) : (
        <ul className="mt-3 divide-y rounded-md border">
          {campaigns.map((c) => (
            <CampaignRow key={c.id} account={account} campaign={c} isAdmin={isAdmin} onChanged={onChanged} />
          ))}
        </ul>
      )}
      {isAdmin &&
        (adding ? (
          <AddCampaign account={account} today={today} onDone={() => { setAdding(false); onChanged(); }} onCancel={() => setAdding(false)} />
        ) : (
          <Button variant="outline" size="sm" className="mt-3" onClick={() => setAdding(true)}>
            Agregar una campaña
          </Button>
        ))}
    </div>
  );
}

function CampaignRow({
  account,
  campaign,
  isAdmin,
  onChanged,
}: {
  account: string;
  campaign: TrackedCampaign;
  isAdmin: boolean;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [from, setFrom] = useState(campaign.billableFrom);
  const [until, setUntil] = useState(campaign.billableUntil ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await updateBillableCampaign(account, campaign.id, { billableFrom: from, billableUntil: until || null });
      setEditing(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(`¿Dejar de cobrar "${campaign.name}"? Su gasto sale del saldo.`)) return;
    setBusy(true);
    try {
      await removeBillableCampaign(account, campaign.id);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo quitar.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-medium">{campaign.name}</div>
          <div className="text-xs text-muted-foreground">
            Se cobra desde el {formatDayEs(campaign.billableFrom)}
            {campaign.billableUntil ? ` hasta el ${formatDayEs(campaign.billableUntil)}` : " en adelante"}
            {isAdmin ? ` · Meta ${campaign.metaCampaignId}` : ""}
          </div>
        </div>
        {isAdmin && !editing && (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              Cambiar fechas
            </Button>
            <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700" onClick={remove} disabled={busy}>
              Quitar
            </Button>
          </div>
        )}
      </div>
      {editing && (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div>
            <Label htmlFor={`from-${campaign.id}`} className="text-xs">Desde</Label>
            <Input id={`from-${campaign.id}`} type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-44" />
          </div>
          <div>
            <Label htmlFor={`until-${campaign.id}`} className="text-xs">Hasta (opcional)</Label>
            <Input id={`until-${campaign.id}`} type="date" value={until} onChange={(e) => setUntil(e.target.value)} className="mt-1 w-44" />
          </div>
          <Button size="sm" onClick={save} disabled={busy}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Guardar
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={busy}>
            Cancelar
          </Button>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </li>
  );
}

function AddCampaign({
  account,
  today,
  onDone,
  onCancel,
}: {
  account: string;
  today: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [options, setOptions] = useState<MetaCampaignOption[] | null>(null);
  const [adAccountName, setAdAccountName] = useState<string | null>(null);
  const [picked, setPicked] = useState("");
  const [from, setFrom] = useState(today);
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setBusy(true);
    setError(null);
    try {
      const result = await listMetaCampaignOptions(account);
      setOptions(result.campaigns);
      setAdAccountName(result.adAccount.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo leer Meta.");
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const campaign = options?.find((o) => o.id === picked);
    if (!campaign) return;
    setBusy(true);
    setError(null);
    try {
      await addBillableCampaign(account, { metaCampaignId: campaign.id, name: campaign.name, billableFrom: from, billableUntil: until || null });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo agregar.");
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-md border border-dashed p-4">
      {options === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={load} disabled={busy}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Buscar campañas en Meta
          </Button>
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancelar
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          {adAccountName && <p className="text-xs text-muted-foreground">Cuenta publicitaria: {adAccountName}</p>}
          <div>
            <Label htmlFor="pick-campaign">Campaña</Label>
            <select
              id="pick-campaign"
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
              className="mt-1 flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Elija una campaña…</option>
              {options.map((o) => (
                <option key={o.id} value={o.id} disabled={o.tracked}>
                  {o.name} ({STATUS_ES[o.effectiveStatus] ?? o.effectiveStatus.toLowerCase()}){o.tracked ? " · ya se cobra" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <Label htmlFor="add-from" className="text-xs">Cobrar desde</Label>
              <Input id="add-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 w-44" />
            </div>
            <div>
              <Label htmlFor="add-until" className="text-xs">Hasta (opcional)</Label>
              <Input id="add-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} className="mt-1 w-44" />
            </div>
            <Button size="sm" onClick={add} disabled={busy || !picked}>
              {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Agregar
            </Button>
            <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
              Cancelar
            </Button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}
