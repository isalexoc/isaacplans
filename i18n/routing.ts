import { createNavigation } from "next-intl/navigation";
import { defineRouting } from "next-intl/routing";

export type Locale = (typeof routing.locales)[number];

export const routing = defineRouting({
  // A list of all locales that are supported
  locales: ["en", "es"],

  // Used when no locale matches
  defaultLocale: "en",
  // The path to the locale segment in the URL
  pathnames: {
    "/": {
      en: "/",
      es: "/",
    },
    "/contact": {
      en: "/contact-me",
      es: "/contacto",
    },
    "/contact/calendar": {
      en: "/contact-me/calendar",
      es: "/contacto/calendario",
    },
    "/book-appointment": {
      en: "/book-appointment",
      es: "/agendar-cita",
    },
    "/dental-vision": {
      en: "/dental-vision",
      es: "/dental-vision",
    },
    "/dental-vision/calendar": {
      en: "/dental-vision/calendar",
      es: "/dental-vision/calendario",
    },
    "/dental-vision/self-enrollment": {
      en: "/dental-vision/self-enrollment",
      es: "/dental-vision/autoinscripcion",
    },
    "/dental-vision/apply": {
      en: "/dental-vision/apply",
      es: "/dental-vision/aplicar",
    },
    "/dental-vision/apply/start": {
      en: "/dental-vision/apply/start",
      es: "/dental-vision/aplicar/start",
    },
    "/dental-vision/intake": {
      en: "/dental-vision/intake",
      es: "/dental-vision/admision",
    },
    "/dental-vision/intake/[token]": {
      en: "/dental-vision/intake/[token]",
      es: "/dental-vision/admision/[token]",
    },
    "/dental-vision/intake/[token]/view": {
      en: "/dental-vision/intake/[token]/view",
      es: "/dental-vision/admision/[token]/view",
    },
    "/hospital-indemnity": {
      en: "/hospital-indemnity",
      es: "/indemnizacion-hospitalaria",
    },
    "/hospital-indemnity/calendar": {
      en: "/hospital-indemnity/calendar",
      es: "/indemnizacion-hospitalaria/calendario",
    },
    "/hospital-indemnity/self-enrollment": {
      en: "/hospital-indemnity/self-enrollment",
      es: "/indemnizacion-hospitalaria/autoinscripcion",
    },
    "/hospital-indemnity/apply": {
      en: "/hospital-indemnity/apply",
      es: "/indemnizacion-hospitalaria/aplicar",
    },
    "/hospital-indemnity/apply/start": {
      en: "/hospital-indemnity/apply/start",
      es: "/indemnizacion-hospitalaria/aplicar/start",
    },
    "/hospital-indemnity/intake": {
      en: "/hospital-indemnity/intake",
      es: "/indemnizacion-hospitalaria/admision",
    },
    "/hospital-indemnity/intake/[token]": {
      en: "/hospital-indemnity/intake/[token]",
      es: "/indemnizacion-hospitalaria/admision/[token]",
    },
    "/hospital-indemnity/intake/[token]/view": {
      en: "/hospital-indemnity/intake/[token]/view",
      es: "/indemnizacion-hospitalaria/admision/[token]/view",
    },
    "/aca": {
      en: "/aca",
      es: "/aca",
    },
    "/aca/calendar": {
      en: "/aca/calendar",
      es: "/aca/calendario",
    },
    "/aca/intake": {
      en: "/aca/intake",
      es: "/aca/admision",
    },
    "/aca/intake/[token]": {
      en: "/aca/intake/[token]",
      es: "/aca/admision/[token]",
    },
    "/aca/intake/[token]/view": {
      en: "/aca/intake/[token]/view",
      es: "/aca/admision/[token]/view",
    },
    // The client's CMS application-review signing link. Two segments on purpose: a one-segment
    // path would collide with /aca/[state].
    "/aca/confirmation/[token]": {
      en: "/aca/confirmation/[token]",
      es: "/aca/confirmacion/[token]",
    },
    "/aca/get-covered": {
      en: "/aca/get-covered",
      es: "/aca/obtener-cobertura",
    },
    "/aca/apply": {
      en: "/aca/apply",
      es: "/aca/aplicar",
    },
    "/aca/apply/start": {
      en: "/aca/apply/start",
      es: "/aca/aplicar/start",
    },
    "/about": {
      en: "/about",
      es: "/sobre-mi",
    },
    "/privacy-policy": {
      en: "/privacy-policy",
      es: "/politica-de-privacidad",
    },
    "/terms-of-service": {
      en: "/terms-of-service",
      es: "/terminos-y-condiciones",
    },
    "/carriers": {
      en: "/carriers",
      es: "/carriers",
    },
    "/carriers/uhone": {
      en: "/carriers/uhone",
      es: "/carriers/uhone",
    },
    "/carriers/uhone/shortterm": {
      en: "/carriers/uhone/shortterm",
      es: "/carriers/uhone/shortterm",
    },
    "/carriers/uhone/[product]": {
      en: "/carriers/uhone/[product]",
      es: "/carriers/uhone/[product]",
    },
    "/carriers/allstate": {
      en: "/carriers/allstate",
      es: "/carriers/allstate",
    },
    "/carriers/allstate/shortterm": {
      en: "/carriers/allstate/shortterm",
      es: "/carriers/allstate/shortterm",
    },
    "/carriers/allstate/cancer-only": {
      en: "/carriers/allstate/cancer-only",
      es: "/carriers/allstate/cancer-only",
    },
    "/carriers/pivot/shortterm": {
      en: "/carriers/pivot/shortterm",
      es: "/carriers/pivot/shortterm",
    },
    "/carriers/manhattan": {
      en: "/carriers/manhattan",
      es: "/carriers/manhattan",
    },
    "/carriers/manhattan/[product]": {
      en: "/carriers/manhattan/[product]",
      es: "/carriers/manhattan/[product]",
    },
    "/carriers/manhattan/shortterm": {
      en: "/carriers/manhattan/shortterm",
      es: "/carriers/manhattan/shortterm",
    },
    "/get-covered-fast": {
      en: "/get-covered-fast",
      es: "/cobertura-rapida",
    },
    "/get-health-coverage-fast": {
      en: "/get-health-coverage-fast",
      es: "/cobertura-salud-rapida",
    },
    "/short-term-medical": {
      en: "/short-term-medical",
      es: "/cobertura-a-corto-plazo",
    },
    "/short-term-medical/calendar": {
      en: "/short-term-medical/calendar",
      es: "/cobertura-a-corto-plazo/calendario",
    },
    "/short-term-medical/apply": {
      en: "/short-term-medical/apply",
      es: "/cobertura-a-corto-plazo/aplicar",
    },
    "/short-term-medical/apply/start": {
      en: "/short-term-medical/apply/start",
      es: "/cobertura-a-corto-plazo/aplicar/start",
    },
    "/short-term-medical/intake": {
      en: "/short-term-medical/intake",
      es: "/cobertura-a-corto-plazo/admision",
    },
    "/short-term-medical/intake/[token]": {
      en: "/short-term-medical/intake/[token]",
      es: "/cobertura-a-corto-plazo/admision/[token]",
    },
    "/short-term-medical/intake/[token]/view": {
      en: "/short-term-medical/intake/[token]/view",
      es: "/cobertura-a-corto-plazo/admision/[token]/view",
    },
    "/iul": {
      en: "/iul",
      es: "/iul",
    },
    "/iul/calendar": {
      en: "/iul/calendar",
      es: "/iul/calendario",
    },
    "/iul/presentation": {
      en: "/iul/presentation",
      es: "/iul/presentacion",
    },
    "/iul/application": {
      en: "/iul/application",
      es: "/iul/aplicacion",
    },
    "/iul/apply": {
      en: "/iul/apply",
      es: "/iul/aplicar",
    },
    "/iul/apply/start": {
      en: "/iul/apply/start",
      es: "/iul/aplicar/start",
    },
    "/iul/intake": {
      en: "/iul/intake",
      es: "/iul/admision",
    },
    "/iul/intake/[token]": {
      en: "/iul/intake/[token]",
      es: "/iul/admision/[token]",
    },
    "/iul/intake/[token]/view": {
      en: "/iul/intake/[token]/view",
      es: "/iul/admision/[token]/view",
    },
    // The secure-capture page: a client types their own SSN and bank details here. Public by
    // design — the capture token is the credential — which is why middleware must keep matching
    // the IUL agent routes at exact paths and never add a wildcard under /iul.
    "/iul/secure/[captureToken]": {
      en: "/iul/secure/[captureToken]",
      es: "/iul/seguro/[captureToken]",
    },
    "/iul/documents/[captureToken]": {
      en: "/iul/documents/[captureToken]",
      es: "/iul/documentos/[captureToken]",
    },
    "/iul/referrals": {
      en: "/iul/referrals",
      es: "/iul/referidos",
    },
    "/iul/quote": {
      en: "/iul/quote",
      es: "/iul/cotizacion",
    },
    // The lead-magnet opt-in. Spanish-only like the LegalShield funnel, so both locales resolve
    // to the same path — entries still have to exist for both or <Link href="/iul/guia"> will
    // not typecheck.
    "/iul/guia": {
      en: "/iul/guia",
      es: "/iul/guia",
    },
    "/iul/get-covered": {
      en: "/iul/get-covered",
      es: "/iul/obtener-cobertura",
    },
    "/final-expense": {
      en: "/final-expense",
      es: "/gastos-finales",
    },
    "/final-expense/calendar": {
      en: "/final-expense/calendar",
      es: "/gastos-finales/calendario",
    },
    "/final-expense/presentation": {
      en: "/final-expense/presentation",
      es: "/gastos-finales/presentacion",
    },
    "/final-expense/qualification": {
      en: "/final-expense/qualification",
      es: "/gastos-finales/calificacion",
    },
    "/final-expense/referrals": {
      en: "/final-expense/referrals",
      es: "/gastos-finales/referidos",
    },
    "/final-expense/leave-behind": {
      en: "/final-expense/leave-behind",
      es: "/gastos-finales/dejar-imagen",
    },
    "/final-expense/sale-sticker": {
      en: "/final-expense/sale-sticker",
      es: "/gastos-finales/sticker-de-venta",
    },
    "/final-expense/get-covered": {
      en: "/final-expense/get-covered",
      es: "/gastos-finales/obtener-cobertura",
    },
    "/final-expense/apply": {
      en: "/final-expense/apply",
      es: "/gastos-finales/aplicar",
    },
    "/final-expense/apply/start": {
      en: "/final-expense/apply/start",
      es: "/gastos-finales/aplicar/start",
    },
    "/final-expense/intake": {
      en: "/final-expense/intake",
      es: "/gastos-finales/admision",
    },
    "/final-expense/intake/[token]": {
      en: "/final-expense/intake/[token]",
      es: "/gastos-finales/admision/[token]",
    },
    "/final-expense/intake/[token]/view": {
      en: "/final-expense/intake/[token]/view",
      es: "/gastos-finales/admision/[token]/view",
    },
    "/final-expense/[state]": {
      en: "/final-expense/[state]",
      es: "/final-expense/[state]",
    },
    "/life-insurance": {
      en: "/life-insurance",
      es: "/seguro-de-vida",
    },
    "/life-insurance/calendar": {
      en: "/life-insurance/calendar",
      es: "/seguro-de-vida/calendario",
    },
    "/life-insurance/get-covered": {
      en: "/life-insurance/get-covered",
      es: "/seguro-de-vida/obtener-cobertura",
    },
    "/life-insurance/apply": {
      en: "/life-insurance/apply",
      es: "/seguro-de-vida/aplicar",
    },
    "/life-insurance/apply/start": {
      en: "/life-insurance/apply/start",
      es: "/seguro-de-vida/aplicar/start",
    },
    "/life-insurance/intake": {
      en: "/life-insurance/intake",
      es: "/seguro-de-vida/admision",
    },
    "/life-insurance/intake/[token]": {
      en: "/life-insurance/intake/[token]",
      es: "/seguro-de-vida/admision/[token]",
    },
    "/life-insurance/intake/[token]/view": {
      en: "/life-insurance/intake/[token]/view",
      es: "/seguro-de-vida/admision/[token]/view",
    },
    "/health-alternative": {
      en: "/health-alternative",
      es: "/alternativa-de-salud",
    },
    "/health-alternative/calendar": {
      en: "/health-alternative/calendar",
      es: "/alternativa-de-salud/calendario",
    },
    "/health-alternative/get-covered": {
      en: "/health-alternative/get-covered",
      es: "/alternativa-de-salud/obtener-cobertura",
    },
    "/health-alternative/apply": {
      en: "/health-alternative/apply",
      es: "/alternativa-de-salud/aplicar",
    },
    "/health-alternative/apply/start": {
      en: "/health-alternative/apply/start",
      es: "/alternativa-de-salud/aplicar/start",
    },
    "/health-alternative/intake": {
      en: "/health-alternative/intake",
      es: "/alternativa-de-salud/admision",
    },
    "/health-alternative/intake/[token]": {
      en: "/health-alternative/intake/[token]",
      es: "/alternativa-de-salud/admision/[token]",
    },
    "/health-alternative/intake/[token]/view": {
      en: "/health-alternative/intake/[token]/view",
      es: "/alternativa-de-salud/admision/[token]/view",
    },
    // The self-serve Impact presentation Isaac shares by link.
    "/impact": {
      en: "/impact",
      es: "/impacto",
    },
    // A client's secure link for the shared intake engine. No product name in it: it is texted.
    "/secure/[captureToken]": {
      en: "/secure/[captureToken]",
      es: "/seguro/[captureToken]",
    },
    "/health-alternative/intake/[token]/presentation": {
      en: "/health-alternative/intake/[token]/presentation",
      es: "/alternativa-de-salud/admision/[token]/presentacion",
    },
    "/faq": {
      en: "/faq",
      es: "/preguntas-frecuentes",
    },
    "/testimonials": {
      en: "/testimonials",
      es: "/testimonios",
    },
    "/glossary": {
      en: "/glossary",
      es: "/glosario",
    },
    "/subsidy-calculator": {
      en: "/subsidy-calculator",
      es: "/calculadora-de-subsidios",
    },
    "/plan-comparison": {
      en: "/plan-comparison",
      es: "/comparador-de-planes",
    },
    "/renewal-support": {
      en: "/renewal-support",
      es: "/apoyo-en-renovaciones",
    },
    "/consumer-guides": {
      en: "/consumer-guides",
      es: "/guias-para-consumidores",
    },
    "/consumer-guides/[guideId]": {
      en: "/consumer-guides/[guideId]",
      es: "/guias-para-consumidores/[guideId]",
    },
    "/blog": {
      en: "/blog",
      es: "/blog",
    },
    "/blog/[slug]": {
      en: "/blog/[slug]",
      es: "/blog/[slug]",
    },
    "/blog/category/[category]": {
      en: "/blog/category/[category]",
      es: "/blog/category/[category]",
    },
    "/blog/categories": {
      en: "/blog/categories",
      es: "/blog/categorias",
    },
    "/newsletter": {
      en: "/newsletter",
      es: "/boletín",
    },
    "/admin": {
      en: "/admin",
      es: "/admin",
    },
    "/admin/call-study": {
      en: "/admin/call-study",
      es: "/admin/call-study",
    },
    "/admin/meet": {
      en: "/admin/meet",
      es: "/admin/meet",
    },
    "/admin/blog-generator": {
      en: "/admin/blog-generator",
      es: "/admin/blog-generator",
    },
    "/lead-magnets": {
      en: "/lead-magnets",
      es: "/imanes-de-leads",
    },
    "/lead-magnets/[slug]": {
      en: "/lead-magnets/[slug]",
      es: "/imanes-de-leads/[slug]",
    },
    // Referral partners: the co-branded landing page a partner shares with their clients, and
    // the read-only dashboard that same partner signs into.
    "/partners/[slug]": {
      en: "/partners/[slug]",
      es: "/socios/[slug]",
    },
    "/partner": {
      en: "/partner",
      es: "/socio",
    },
    // Agent CRM affiliate page. Same slug in both languages on purpose: it's a product name, and
    // one address Isaac can say out loud on a call works better than two he has to keep straight.
    "/agent-crm": {
      en: "/agent-crm",
      es: "/agent-crm",
    },
    // LegalShield funnel — Spanish only. The slug is identical in both locales because there is no
    // English version to point at: next.config redirects /en/legal-shield/* to /es/, so there is
    // exactly one canonical destination for the ads. Entries still have to exist for both locales
    // or <Link href="/legal-shield/apply"> will not typecheck.
    "/legal-shield/proteccion-legal": {
      en: "/legal-shield/proteccion-legal",
      es: "/legal-shield/proteccion-legal",
    },
    "/legal-shield/apply": {
      en: "/legal-shield/apply",
      es: "/legal-shield/apply",
    },
    // The self-serve presentation Ysmael sends by WhatsApp; ends by starting the client's own
    // application. Public, Spanish only (/en 308s to /es like every /legal-shield page).
    "/legal-shield/plan": {
      en: "/legal-shield/plan",
      es: "/legal-shield/plan",
    },
    // Ysmael's own clients (the intake engine's "legal-shield" line): the associate's dashboard,
    // a client's form, its summary, the 9:16 deck and the client's private link. Spanish only too,
    // so the same slug again. "privado" is a static segment, so it wins over [token].
    "/legal-shield/intake": {
      en: "/legal-shield/intake",
      es: "/legal-shield/intake",
    },
    // What the associate owes Isaac for his Meta ads. A static segment: it wins over [token].
    "/legal-shield/intake/anuncios": {
      en: "/legal-shield/intake/anuncios",
      es: "/legal-shield/intake/anuncios",
    },
    "/legal-shield/intake/[token]": {
      en: "/legal-shield/intake/[token]",
      es: "/legal-shield/intake/[token]",
    },
    "/legal-shield/intake/[token]/view": {
      en: "/legal-shield/intake/[token]/view",
      es: "/legal-shield/intake/[token]/view",
    },
    "/legal-shield/intake/[token]/presentation": {
      en: "/legal-shield/intake/[token]/presentation",
      es: "/legal-shield/intake/[token]/presentation",
    },
    "/legal-shield/intake/privado/[captureToken]": {
      en: "/legal-shield/intake/privado/[captureToken]",
      es: "/legal-shield/intake/privado/[captureToken]",
    },
  },
});

export const { Link, redirect, usePathname, useRouter } =
  createNavigation(routing);
