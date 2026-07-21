import type { CompaniesApi } from "../hubspot/companies.js";
import type { ShopifyCompaniesApi } from "../shopify/companies.js";
import type { FileStateStore } from "../state.js";
import type { Logger } from "../logger.js";
import type { EmailNotifier } from "../notify/email.js";
import { config } from "../config.js";

export interface Job3FieldPushSummary {
  processed: number;
  pushed: number;
  skippedUnchanged: number;
  errors: number;
  errorDetails: Array<{ hsCompanyId: string; error: string }>;
}

/**
 * Runs every cycle (15 min). Only field list confirmed for push-on-change: company name.
 * (HubSpot `domain` has no equivalent field on a Shopify Company -- domain is a HubSpot-side
 * dedupe signal only, see Job 1 -- so it's compared for change-detection purposes elsewhere
 * but there is nothing to push to Shopify for it.)
 */
export async function runJob3FieldPush(deps: {
  hubspotCompanies: CompaniesApi;
  shopifyCompanies: ShopifyCompaniesApi;
  logger: Logger;
  now?: () => Date;
}): Promise<Job3FieldPushSummary> {
  const { hubspotCompanies, shopifyCompanies, logger } = deps;
  const now = deps.now ?? (() => new Date());

  const synced = await hubspotCompanies.searchSynced();
  logger.info("job3_field_push_started", { candidateCount: synced.length });

  const summary: Job3FieldPushSummary = { processed: 0, pushed: 0, skippedUnchanged: 0, errors: 0, errorDetails: [] };

  for (const hsCompany of synced) {
    summary.processed += 1;
    const log = logger.child({ hsCompanyId: hsCompany.id, name: hsCompany.properties.name });
    const lastModified = hsCompany.properties.hs_lastmodifieddate;
    const lastSynced = hsCompany.properties.shopify_last_synced_at;

    if (!lastModified || (lastSynced && Date.parse(lastModified) <= Date.parse(lastSynced))) {
      summary.skippedUnchanged += 1;
      continue;
    }

    const shopifyCompanyId = hsCompany.properties.shopify_company_id;
    if (!shopifyCompanyId) {
      summary.errors += 1;
      const error = "Synced record has no shopify_company_id -- cannot push update";
      summary.errorDetails.push({ hsCompanyId: hsCompany.id, error });
      log.error("job3_field_push_error", { error });
      continue;
    }

    try {
      if (hsCompany.properties.name) {
        await shopifyCompanies.update(shopifyCompanyId, { name: hsCompany.properties.name });
      }
      await hubspotCompanies.update(hsCompany.id, { shopify_last_synced_at: now().toISOString() });
      summary.pushed += 1;
      log.info("job3_field_push_pushed", { shopifyCompanyId, name: hsCompany.properties.name });
    } catch (err: any) {
      summary.errors += 1;
      const errorMessage = String(err?.message || err);
      summary.errorDetails.push({ hsCompanyId: hsCompany.id, error: errorMessage });
      log.error("job3_field_push_error", { error: String(err?.stack || err) });
      // Deliberately NOT setting Sync Error here -- a transient push failure on an
      // already-synced record shouldn't undo its Synced status; it'll retry next cycle
      // since shopify_last_synced_at was never advanced.
    }
  }

  logger.info("job3_field_push_complete", { ...summary, errorDetails: undefined });
  return summary;
}

export interface DriftDiscrepancy {
  hsCompanyId: string;
  hsName?: string;
  shopifyCompanyId: string;
  shopifyName?: string;
  kind: "name_mismatch" | "missing_in_shopify";
}

export interface Job3HourlyDriftSummary {
  ran: boolean;
  reason?: string;
  checked: number;
  discrepancies: DriftDiscrepancy[];
  errors: number;
}

/**
 * Runs at most once per hour regardless of how often the orchestrator invokes it (gated on
 * state.lastHourlyDriftCheckAt). Never overwrites either side on a mismatch -- only reports.
 */
export async function runJob3HourlyDriftCheck(deps: {
  hubspotCompanies: CompaniesApi;
  shopifyCompanies: ShopifyCompaniesApi;
  stateStore: FileStateStore;
  emailNotifier: EmailNotifier;
  logger: Logger;
  now?: () => Date;
}): Promise<Job3HourlyDriftSummary> {
  const { hubspotCompanies, shopifyCompanies, stateStore, emailNotifier, logger } = deps;
  const now = deps.now ?? (() => new Date());
  const nowMs = now().getTime();

  const state = await stateStore.load();
  const last = state.lastHourlyDriftCheckAt ? Date.parse(state.lastHourlyDriftCheckAt) : null;
  if (last !== null && nowMs - last < config.reconciliation.hourlyDriftIntervalMs) {
    return { ran: false, reason: "not due yet", checked: 0, discrepancies: [], errors: 0 };
  }

  const synced = await hubspotCompanies.searchSynced();
  logger.info("job3_hourly_drift_started", { candidateCount: synced.length });

  const discrepancies: DriftDiscrepancy[] = [];
  let errors = 0;

  for (const hsCompany of synced) {
    const shopifyCompanyId = hsCompany.properties.shopify_company_id;
    if (!shopifyCompanyId) continue;
    const log = logger.child({ hsCompanyId: hsCompany.id, shopifyCompanyId });

    try {
      const shopifyCompany = await shopifyCompanies.getById(shopifyCompanyId);
      if (!shopifyCompany) {
        discrepancies.push({
          hsCompanyId: hsCompany.id,
          hsName: hsCompany.properties.name,
          shopifyCompanyId,
          kind: "missing_in_shopify",
        });
        continue;
      }
      if (hsCompany.properties.name && shopifyCompany.name && hsCompany.properties.name !== shopifyCompany.name) {
        discrepancies.push({
          hsCompanyId: hsCompany.id,
          hsName: hsCompany.properties.name,
          shopifyCompanyId,
          shopifyName: shopifyCompany.name,
          kind: "name_mismatch",
        });
      }
    } catch (err: any) {
      errors += 1;
      log.error("job3_hourly_drift_check_error", { error: String(err?.stack || err) });
    }
  }

  if (discrepancies.length > 0) {
    const body = discrepancies
      .map((d) =>
        d.kind === "missing_in_shopify"
          ? `- HubSpot Company ${d.hsCompanyId} ("${d.hsName}") -> Shopify Company ${d.shopifyCompanyId} not found (deleted/deactivated in Shopify?)`
          : `- HubSpot Company ${d.hsCompanyId}: name "${d.hsName}" vs Shopify Company ${d.shopifyCompanyId}: name "${d.shopifyName}"`,
      )
      .join("\n");
    await emailNotifier.send({
      to: config.reconciliation.alertEmail,
      subject: `HubSpot/Shopify B2B reconciliation: ${discrepancies.length} discrepanc${discrepancies.length === 1 ? "y" : "ies"} found`,
      body: `The following Synced companies differ between HubSpot and Shopify. Neither side was changed automatically -- please review and reconcile manually.\n\n${body}`,
    });
  }

  await stateStore.save({ ...state, lastHourlyDriftCheckAt: now().toISOString() });

  logger.info("job3_hourly_drift_complete", { checked: synced.length, discrepancyCount: discrepancies.length, errors });
  return { ran: true, checked: synced.length, discrepancies, errors };
}
