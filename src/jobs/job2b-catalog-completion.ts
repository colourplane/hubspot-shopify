import type { CompaniesApi } from "../hubspot/companies.js";
import type { ShopifyCompaniesApi } from "../shopify/companies.js";
import type { Logger } from "../logger.js";

export interface Job2bSummary {
  processed: number;
  synced: number;
  errors: number;
  errorDetails: Array<{ hsCompanyId: string; error: string }>;
}

/**
 * Companies already at "Company Created - Catalog Pending" where ops has since filled in
 * shopify_catalog_id. Only does the catalog assignment + status flip -- company/location
 * already exist from Job 2, so there's nothing to recheck or recreate.
 */
export async function runJob2bCatalogCompletion(deps: {
  hubspotCompanies: CompaniesApi;
  shopifyCompanies: ShopifyCompaniesApi;
  logger: Logger;
  now?: () => Date;
}): Promise<Job2bSummary> {
  const { hubspotCompanies, shopifyCompanies, logger } = deps;
  const now = deps.now ?? (() => new Date());

  const candidates = await hubspotCompanies.searchCatalogPending();
  logger.info("job2b_started", { candidateCount: candidates.length });

  const summary: Job2bSummary = { processed: 0, synced: 0, errors: 0, errorDetails: [] };

  for (const hsCompany of candidates) {
    summary.processed += 1;
    const log = logger.child({ hsCompanyId: hsCompany.id, name: hsCompany.properties.name });
    const catalogId = hsCompany.properties.shopify_catalog_id;
    const locationId = hsCompany.properties.shopify_company_location_id;

    try {
      if (!catalogId || !locationId) {
        throw new Error(
          `Missing ${!catalogId ? "shopify_catalog_id" : "shopify_company_location_id"} -- cannot assign catalog`,
        );
      }
      await shopifyCompanies.assignCatalogToLocation(catalogId, locationId);
      await hubspotCompanies.update(hsCompany.id, {
        shopify_sync_status: "Synced",
        shopify_last_synced_at: now().toISOString(),
      });
      summary.synced += 1;
      log.info("job2b_synced", { catalogId, locationId });
    } catch (err: any) {
      summary.errors += 1;
      const errorMessage = String(err?.message || err);
      summary.errorDetails.push({ hsCompanyId: hsCompany.id, error: errorMessage });
      log.error("job2b_error", { error: String(err?.stack || err) });
      try {
        await hubspotCompanies.update(hsCompany.id, { shopify_sync_status: "Sync Error" });
      } catch (writeErr: any) {
        log.error("job2b_failed_to_persist_sync_error_status", { error: String(writeErr?.stack || writeErr) });
      }
    }
  }

  logger.info("job2b_complete", { ...summary, errorDetails: undefined });
  if (summary.errorDetails.length > 0) {
    logger.warn("job2b_error_summary", { companies: summary.errorDetails });
  }

  return summary;
}
