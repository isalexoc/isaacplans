"use client";

import { useEffect, useState } from "react";
import { Headphones, Loader2, TriangleAlert } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ScriptLang } from "@/components/presentation-scripts/script-portable-text";
import type { ListenEnded, ListenStatus } from "@/hooks/use-live-objection-listener";
import { END_COPY } from "@/components/objections/live-listen-copy";
import { readCaptureMic, writeCaptureMic } from "@/lib/live-objections/preferences";

/**
 * Arming live listening.
 *
 * The dialog exists because all-party consent law in roughly a dozen states regulates the act of
 * INTERCEPTING a conversation, not the storing of it — so "we don't save anything" is not a legal
 * defence, and disclosure is. Rather than a checkbox nobody reads, this is a teleprompter: it puts
 * the exact sentence, in the language of the call, one second before he needs it. One click per
 * call, and it makes the disclosure far more likely to actually happen.
 *
 * The second half is the Chrome picker, in the picker's own words. Getting this wrong is the
 * single most likely reason the feature appears dead: a Window share never carries audio at all.
 * There are two right answers, depending on where the call's sound plays: the GoHighLevel
 * softphone plays inside a Chrome TAB, while Kixie (an extension with its own window) or a desktop
 * dialer does not — for those, Entire Screen with "system audio" is what carries the client.
 */

// Updated 2026-12-17 when the live client profile started using what the client says (with Isaac's
// OK): the tool now also finds options for the client, and the call is still never recorded.
const DISCLOSURE = {
  en: "Before we go on — I use a tool on my screen that follows our conversation so I can find the right answers and options for you. The call is not being recorded. Is that okay?",
  es: "Antes de continuar: uso una herramienta en mi pantalla que sigue nuestra conversación para encontrar las respuestas y las opciones correctas para usted. La llamada no se está grabando. ¿Está bien?",
};

const RULES = {
  en: [
    "Say the line above out loud and wait for a yes. If they say no, do not start.",
    "Stop before you take payment or Social Security information.",
  ],
  es: [
    "Di la línea de arriba en voz alta y espera un sí. Si dice que no, no empieces.",
    "Para antes de tomar información de pago o del seguro social.",
  ],
};

const SHARING_STEPS = {
  en: [
    'Calling from the CRM in Chrome: "Chrome Tab" pane → the CRM tab → leave "Also share tab audio" ticked.',
    'Calling from Kixie, WhatsApp or any other dialer: "Entire Screen" pane → tick "Also share system audio" (keep the call window visible, so the client is linked by itself).',
    "Never the \"Window\" pane: a window share has no audio at all.",
  ],
  es: [
    "Si llamas desde el CRM en Chrome: «Pestaña de Chrome» → la pestaña del CRM → deja marcado «Compartir también el audio de la pestaña».",
    "Si llamas desde Kixie, WhatsApp u otro marcador: «Pantalla completa» → marca «Compartir también el audio del sistema» (deja la ventana de la llamada a la vista, así el cliente se vincula solo).",
    "Nunca «Ventana»: compartir una ventana no lleva audio.",
  ],
};

interface LiveListenControlProps {
  language: ScriptLang;
  status: ListenStatus;
  /** True while armed, including connecting and reconnecting: the button is then Stop. */
  listening: boolean;
  /** Shown here only when it failed to START; a mid-call end is shown in the dock instead. */
  ended: ListenEnded | null;
  /** captureMic: also transcribe the agent's own voice. */
  onArm: (options: { captureMic: boolean }) => void;
  onStop: () => void;
}

export default function LiveListenControl({
  language,
  status,
  listening,
  ended,
  onArm,
  onStop,
}: LiveListenControlProps) {
  const [confirming, setConfirming] = useState(false);
  const [captureMic, setCaptureMic] = useState(true);
  useEffect(() => setCaptureMic(readCaptureMic()), []);
  const starting = status === "starting";
  const error = ended && !ended.midCall ? END_COPY[ended.reason][language] : null;

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant={listening ? "destructive" : "outline"}
        size="sm"
        disabled={starting}
        onClick={() => (listening ? onStop() : setConfirming(true))}
        className={cn(
          "h-8 gap-1.5 text-xs font-semibold",
          !listening &&
            "border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
        )}
      >
        {starting ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Headphones className="h-3.5 w-3.5" />
        )}
        {listening
          ? language === "en"
            ? "Stop listening"
            : "Dejar de escuchar"
          : language === "en"
            ? "Listen for objections"
            : "Escuchar objeciones"}
      </Button>

      {error && (
        <p className="flex max-w-xs items-start gap-1 text-right text-[11px] text-rose-700 dark:text-rose-300">
          <TriangleAlert className="mt-px h-3 w-3 shrink-0" />
          {error}
        </p>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-slate-900 dark:text-slate-50">
              {language === "en" ? "Tell the client first" : "Avísale al cliente primero"}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p className="rounded-lg border-l-4 border-[#0077B6] bg-slate-50 px-3 py-2 text-base font-medium leading-snug text-slate-900 dark:border-[#00B4D8] dark:bg-slate-800/60 dark:text-slate-100">
                  &ldquo;{DISCLOSURE[language]}&rdquo;
                </p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
                  {RULES[language].map((rule) => (
                    <li key={rule}>{rule}</li>
                  ))}
                </ul>
                <div className="rounded-md bg-slate-100 px-3 py-2 dark:bg-slate-800">
                  <p className="mb-1 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {language === "en"
                      ? "Chrome will ask what to share:"
                      : "Chrome te preguntará qué compartir:"}
                  </p>
                  <ol className="list-decimal space-y-0.5 pl-5 text-xs text-slate-600 dark:text-slate-400">
                    {SHARING_STEPS[language].map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </div>
                <label className="flex cursor-pointer items-start gap-2 rounded-md border border-slate-200 px-3 py-2 dark:border-slate-700">
                  <input
                    type="checkbox"
                    checked={captureMic}
                    onChange={(e) => {
                      setCaptureMic(e.target.checked);
                      writeCaptureMic(e.target.checked);
                    }}
                    className="mt-0.5 h-4 w-4 accent-[#0077B6]"
                  />
                  <span className="text-xs leading-snug text-slate-700 dark:text-slate-200">
                    <span className="font-semibold">
                      {language === "en" ? "Also listen to my voice" : "Escuchar también mi voz"}
                    </span>{" "}
                    {language === "en"
                      ? "— so the client profile understands short answers to your questions (“Do you smoke?” — “No”). Your words never bring up objection cards."
                      : "— así el perfil del cliente entiende las respuestas cortas a tus preguntas («¿Fuma?» — «No»). Lo que tú dices nunca muestra tarjetas de objeciones."}
                  </span>
                </label>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {language === "en"
                    ? `Only the call's audio${captureMic ? " and your microphone" : ""} ${captureMic ? "are" : "is"} used, and only while this is on.${captureMic ? "" : " Your microphone is never opened."} To link the right client, a picture of the shared screen is read now and then to see who is on the call (never saved). Nothing is recorded and the conversation is never saved: what is said brings up objection answers and fills the client profile (age, state, health, status), and only those profile facts are kept, encrypted.`
                    : `Solo se usa el audio de la llamada${captureMic ? " y tu micrófono" : ""}, y solo mientras esto esté activo.${captureMic ? "" : " Tu micrófono nunca se abre."} Para vincular al cliente correcto, de vez en cuando se lee una imagen de la pantalla compartida para ver quién está en la llamada (no se guarda). No se graba nada ni se guarda la conversación: lo que se dice sirve para mostrar respuestas a objeciones y llenar el perfil del cliente (edad, estado, salud, estatus), y solo esos datos del perfil se guardan, cifrados.`}
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{language === "en" ? "Not now" : "Ahora no"}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirming(false);
                onArm({ captureMic });
              }}
              className="bg-[#0077B6] text-white hover:bg-[#0077B6]/90 dark:bg-[#00B4D8] dark:text-slate-950 dark:hover:bg-[#00B4D8]/90"
            >
              {language === "en" ? "I said it — start listening" : "Ya lo dije — empezar"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
