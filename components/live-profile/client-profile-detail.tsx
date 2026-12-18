"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, Trash2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import ClientProfilePanel from "@/components/live-profile/client-profile-panel";
import { useLiveClientProfile } from "@/hooks/use-live-client-profile";
import type { ClientProfile } from "@/lib/live-profile/profile";

/**
 * /admin/client-profiles/[id]: one saved profile in the same card as /presentations (full width).
 * Edits save themselves; «Guardar en el CRM» writes or updates the contact's note; deleting asks first.
 */
export default function ClientProfileDetail({
  record,
  crmUrl,
}: {
  record: { id: string; contactId: string | null; profile: ClientProfile; crmSyncedAt: string | null };
  crmUrl: string | null;
}) {
  const router = useRouter();
  const controller = useLiveClientProfile({ language: "es", lob: "" });
  const [ready, setReady] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const state = useSyncExternalStore(controller.state.subscribe, controller.state.get, controller.state.get);

  useEffect(() => {
    controller.openRecord(record);
    setReady(true);
    // The record is the server's snapshot at page load; after that the controller owns the state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller]);

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link
          href="/es/admin/client-profiles"
          className="inline-flex items-center gap-1 text-sm font-semibold text-[#0077B6] hover:underline dark:text-[#4FC3E8]"
        >
          <ArrowLeft className="h-4 w-4" /> Perfiles de clientes
        </Link>
        <div className="ml-auto flex items-center gap-2">
          {crmUrl && state.contact?.id === record.contactId && (
            <a
              href={crmUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ExternalLink className="h-4 w-4" /> Abrir en el CRM
            </a>
          )}
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-rose-300 px-3 py-1.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 dark:border-rose-500/50 dark:text-rose-300 dark:hover:bg-rose-950/40"
          >
            <Trash2 className="h-4 w-4" /> Eliminar
          </button>
        </div>
      </div>

      {ready && (
        <ClientProfilePanel controller={controller} language="es" open onOpenChange={() => {}} listening={false} variant="page" />
      )}
      {deleteError && <p className="mt-3 text-sm text-rose-700 dark:text-rose-300">{deleteError}</p>}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Eliminar este perfil?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borra de la base de datos y no se puede recuperar. Si ya lo guardaste en el CRM, esa nota se queda en el
              contacto.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 text-white hover:bg-rose-700"
              onClick={async () => {
                setConfirming(false);
                const ok = await controller.deleteRecord();
                if (ok) router.push("/es/admin/client-profiles");
                else setDeleteError("No se pudo eliminar. Intenta otra vez.");
              }}
            >
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
