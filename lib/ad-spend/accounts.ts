/**
 * Who pays Isaac back for ad spend. Today one account: Legal Shield, Isaac's dad Ysmael, whose
 * Meta campaign runs on Isaac's card since 2026-12-01. The campaigns that count live in the
 * database (Isaac picks them on the page), so a new campaign needs no deploy.
 *
 * Pure: shared by routes, pages, the cron and `pnpm test:ad-spend`.
 */

export type AdSpendAccount = {
  key: string;
  /** The intake line whose operators may open the account (canOperateLine). */
  line: string;
  /** The advertiser, for the page and the notices. */
  advertiserName: string;
  /** Env var holding the advertiser's Clerk id: his email gets the confirmations. */
  advertiserUserEnv: string;
  /** The page (Spanish). */
  pagePath: string;
  /** Where "back" goes. */
  homePath: string;
};

export const AD_SPEND_ACCOUNTS: Record<string, AdSpendAccount> = {
  "legal-shield": {
    key: "legal-shield",
    line: "legal-shield",
    advertiserName: "Ysmael",
    advertiserUserEnv: "LEGAL_SHIELD_DEFAULT_OWNER_USER_ID",
    pagePath: "/es/legal-shield/intake/anuncios",
    homePath: "/es/legal-shield/intake",
  },
};

export function getAdSpendAccount(key: string): AdSpendAccount | null {
  return Object.prototype.hasOwnProperty.call(AD_SPEND_ACCOUNTS, key) ? AD_SPEND_ACCOUNTS[key] : null;
}
