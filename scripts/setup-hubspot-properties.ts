/**
 * One-time (but safe to re-run) setup: creates the custom HubSpot Company properties this
 * sync depends on. Run with: npm run setup:hubspot-properties
 */
import { config } from "../src/config.js";
import { HubSpotClient } from "../src/hubspot/client.js";
import { PropertiesApi, WHOLESALE_COMPANY_PROPERTIES } from "../src/hubspot/properties.js";
import { Logger } from "../src/logger.js";

const logger = new Logger(config.logLevel as any);

async function main() {
  const client = new HubSpotClient();
  const properties = new PropertiesApi(client);

  const { created, skipped } = await properties.ensureAll("companies", WHOLESALE_COMPANY_PROPERTIES);

  logger.info("hubspot_properties_bootstrap_complete", { created, skipped });
  if (created.length > 0) {
    console.log(`Created ${created.length} propert${created.length === 1 ? "y" : "ies"}: ${created.join(", ")}`);
  }
  if (skipped.length > 0) {
    console.log(`Already existed, left untouched: ${skipped.join(", ")}`);
  }
}

main().catch((err) => {
  logger.error("hubspot_properties_bootstrap_failed", { error: String(err?.stack || err) });
  process.exitCode = 1;
});
