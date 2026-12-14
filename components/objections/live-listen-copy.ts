import type { LiveStopReason } from "@/lib/live-objections/session-types";
import type { ScriptLang } from "@/components/presentation-scripts/script-portable-text";

/**
 * What to tell Isaac when listening ends without him pressing Stop — one sentence that says what
 * happened AND what to do. A session that ended silently was the main reason the tool looked like
 * it "sometimes works": the dock just disappeared and nothing said so.
 */
export const END_COPY: Record<LiveStopReason, Record<ScriptLang, string>> = {
  user: { en: "Stopped.", es: "Detenido." },
  share_ended: {
    en: "Listening stopped: the screen share ended (Stop sharing was pressed, or the call tab was closed).",
    es: "Se dejó de escuchar: se terminó de compartir (se pulsó «Dejar de compartir» o se cerró la pestaña de la llamada).",
  },
  session_cap: {
    en: "Listening stopped after the maximum session length. Start again to keep going.",
    es: "Se dejó de escuchar al llegar al máximo de tiempo por sesión. Empieza de nuevo para seguir.",
  },
  silence: {
    en: "Listening stopped: no sound at all for an hour, so the call looked over.",
    es: "Se dejó de escuchar: una hora sin ningún sonido, parecía que la llamada había terminado.",
  },
  config: {
    en: "Live listening is not set up on the server (switched off, missing key, or ElevenLabs terms not accepted).",
    es: "La escucha en vivo no está lista en el servidor (apagada, falta la clave o no se aceptaron los términos de ElevenLabs).",
  },
  audio_failed: {
    en: "The browser's audio engine would not start. Reload the page and try again.",
    es: "El audio del navegador no arrancó. Recarga la página e inténtalo de nuevo.",
  },
  no_audio: {
    en: 'No audio was shared. Share the call TAB with "Also share tab audio" ticked — or, for Kixie or another dialer, share the ENTIRE SCREEN with "Also share system audio".',
    es: "No se compartió audio. Comparte la PESTAÑA de la llamada con «Compartir también el audio de la pestaña», o con Kixie u otro marcador comparte la PANTALLA COMPLETA con «Compartir también el audio del sistema».",
  },
  picker_failed: {
    en: "Chrome would not start the screen share. Try again.",
    es: "Chrome no inició la pantalla compartida. Inténtalo de nuevo.",
  },
  unsupported: {
    en: "Live listening needs Chrome or Edge on a computer, over HTTPS.",
    es: "La escucha en vivo necesita Chrome o Edge en una computadora, con HTTPS.",
  },
  page_closed: { en: "The page was closed.", es: "Se cerró la página." },
  unmount: { en: "You left the page.", es: "Saliste de la página." },
};

export const ELEVENLABS_TOP_UP_URL = "https://elevenlabs.io/app/subscription";
