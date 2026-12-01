/**
 * Read-only check of the Meta connection behind "Gastos de anuncios". Writes nothing anywhere.
 *
 *   pnpm ad-spend:check                       → the ad account, its time zone, every campaign (id, name, status)
 *   pnpm ad-spend:check <campaignId> [since]  → that campaign's spend per day since `since` (default 30 days ago)
 *
 * Reads META_ADS_READ_TOKEN (and META_AD_ACCOUNT_ID / META_GRAPH_API_VERSION if set) from .env.
 * Never prints the token.
 */

import "dotenv/config";
import { addDays, formatUsd, todayIn } from "../lib/ad-spend/core";
import { fetchDailySpend, getAdAccount, listMetaCampaigns, metaAdsConfig } from "../lib/ad-spend/meta";

async function main() {
  const config = metaAdsConfig();
  if (!config.token) {
    console.log("✗ META_ADS_READ_TOKEN is not set in .env.");
    process.exit(1);
  }
  console.log(`Graph API ${config.version}${config.adAccountId ? ` · META_AD_ACCOUNT_ID ${config.adAccountId}` : ""}`);

  const account = await getAdAccount();
  if (!account.ok) {
    console.log(`✗ ${account.error}`);
    process.exit(1);
  }
  const { id, name, timezone, currency } = account.data;
  console.log(`✓ Ad account: ${name} (${id}) · ${timezone} · ${currency}`);

  const [campaignId, sinceArg] = process.argv.slice(2);
  if (!campaignId) {
    const campaigns = await listMetaCampaigns(id);
    if (!campaigns.ok) {
      console.log(`✗ ${campaigns.error}`);
      process.exit(1);
    }
    console.log(`✓ ${campaigns.data.length} campaigns:`);
    for (const c of campaigns.data) console.log(`  ${c.id}  ${c.effectiveStatus.padEnd(10)}  ${c.name}`);
    console.log("\nNext: pnpm ad-spend:check <campaignId> 2026-12-01");
    return;
  }

  const today = todayIn(timezone);
  const since = sinceArg && /^\d{4}-\d{2}-\d{2}$/.test(sinceArg) ? sinceArg : addDays(today, -30);
  const spend = await fetchDailySpend(campaignId, since, today);
  if (!spend.ok) {
    console.log(`✗ ${spend.error}`);
    process.exit(1);
  }
  let total = 0;
  for (const row of spend.data) {
    total += row.spendCents;
    console.log(`  ${row.day}  ${formatUsd(row.spendCents).padStart(10)}`);
  }
  console.log(`✓ ${spend.data.length} days with spend, ${since} → ${today}: ${formatUsd(total)}`);
}

main().catch((error) => {
  console.error("✗", error instanceof Error ? error.message : error);
  process.exit(1);
});
