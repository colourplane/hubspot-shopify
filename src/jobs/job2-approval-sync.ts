import type { CompaniesApi } from "../hubspot/companies.js";
import type { ContactsApi } from "../hubspot/contacts.js";
import type { AssociationsApi } from "../hubspot/associations.js";
import type { HubSpotCompany } from "../hubspot/types.js";
import type { ShopifyCompaniesApi } from "../shopify/companies.js";
import type { ShopifyCustomersApi } from "../shopify/customers.js";
import type { Logger } from "../logger.js";
import { addressFromHubSpotCompany, ensureBuyerContactLinked, ensureShopifyCompany, ensureShopifyLocation } from "./shopifySyncHelpers.js";

export interface Job2Summary {
  processed: number;
  createdCompany: number;
  catalogPending: number;
  synced: number;
  errors: number;
  catalogPendingDetails: Array<{ hsCompanyId: string; name?: string; shopifyCompanyId: string }>;
  errorDetails: Array<{ hsCompanyId: string; name?: string; step: string; error: string }>;
}

export async function runJob2ApprovalSync(deps: {
  hubspotCompanies: CompaniesApi;
  hubspotContacts: ContactsApi;
  associations: AssociationsApi;
  shopifyCompanies: ShopifyCompaniesApi;
  shopifyCustomers: ShopifyCustomersApi;
  logger: Logger;
  now?: () => Date;
}): Promise<Job2Summary> {
  const { hubspotCompanies, hubspotContacts, associations, shopifyCompanies, shopifyCustomers, logger } = deps;
  const now = deps.now ?? (() => new Date());

  const candidates = await hubspotCompanies.searchApprovedNotSynced();
  logger.info("job2_started", { candidateCount: candidates.length });

  const summary: Job2Summary = {
    processed: 0,
    createdCompany: 0,
    catalogPending: 0,
    synced: 0,
    errors: 0,
    catalogPendingDetails: [],
    errorDetails: [],
  };

  for (const hsCompany of candidates) {
    summary.processed += 1;
    const log = logger.child({ hsCompanyId: hsCompany.id, name: hsCompany.properties.name });
    let step = "find_or_create_company";
    let shopifyCompanyId: string | undefined;
    let locationId: string | undefined;

    try {
      const companyResult = await ensureShopifyCompany(hsCompany, hubspotCompanies, shopifyCompanies, log);
      shopifyCompanyId = companyResult.shopifyCompanyId;
      if (companyResult.wasCreated) summary.createdCompany += 1;

      if (!companyResult.wasCreated) {
        step = "update_company_fields";
        if (hsCompany.properties.name) {
          await shopifyCompanies.update(shopifyCompanyId, { name: hsCompany.properties.name });
        }
      }

      step = "find_or_create_location";
      const locationResult = await ensureShopifyLocation(hsCompany, shopifyCompanyId, hubspotCompanies, shopifyCompanies);
      locationId = locationResult.locationId;

      if (!locationResult.wasCreated) {
        step = "update_location_address";
        const address = addressFromHubSpotCompany(hsCompany);
        if (address) {
          await shopifyCompanies.assignAddress(locationId, address, ["BILLING", "SHIPPING"]);
        }
      }

      step = "link_buyer_contact";
      const contactIds = await associations.getAssociatedContactIds(hsCompany.id);
      const buyerContact = contactIds.length > 0 ? await hubspotContacts.getById(contactIds[0]) : null;
      await ensureBuyerContactLinked(
        hsCompany.id,
        shopifyCompanyId,
        buyerContact?.properties ?? null,
        shopifyCompanies,
        shopifyCustomers,
        log,
      );

      step = "catalog_gate";
      const catalogId = hsCompany.properties.shopify_catalog_id;
      if (!catalogId) {
        await hubspotCompanies.update(hsCompany.id, {
          shopify_company_id: shopifyCompanyId,
          shopify_company_location_id: locationId,
          shopify_sync_status: "Company Created - Catalog Pending",
        });
        summary.catalogPending += 1;
        summary.catalogPendingDetails.push({ hsCompanyId: hsCompany.id, name: hsCompany.properties.name, shopifyCompanyId });
        log.info("job2_catalog_pending", { shopifyCompanyId, locationId });
        continue;
      }

      step = "assign_catalog";
      await shopifyCompanies.assignCatalogToLocation(catalogId, locationId);

      step = "mark_synced";
      await hubspotCompanies.update(hsCompany.id, {
        shopify_sync_status: "Synced",
        shopify_last_synced_at: now().toISOString(),
      });
      summary.synced += 1;
      log.info("job2_synced", { shopifyCompanyId, locationId, catalogId });
    } catch (err: any) {
      summary.errors += 1;
      const errorMessage = String(err?.message || err);
      summary.errorDetails.push({ hsCompanyId: hsCompany.id, name: hsCompany.properties.name, step, error: errorMessage });
      log.error("job2_sync_error", {
        step,
        error: String(err?.stack || err),
        // Exactly what succeeded before the failure, so a retry knows not to redo it.
        shopifyCompanyIdSoFar: shopifyCompanyId,
        shopifyLocationIdSoFar: locationId,
      });
      try {
        await hubspotCompanies.update(hsCompany.id, {
          shopify_sync_status: "Sync Error",
          ...(shopifyCompanyId ? { shopify_company_id: shopifyCompanyId } : {}),
          ...(locationId ? { shopify_company_location_id: locationId } : {}),
        });
      } catch (writeErr: any) {
        log.error("job2_failed_to_persist_sync_error_status", { error: String(writeErr?.stack || writeErr) });
      }
    }
  }

  logger.info("job2_complete", {
    processed: summary.processed,
    createdCompany: summary.createdCompany,
    catalogPending: summary.catalogPending,
    synced: summary.synced,
    errors: summary.errors,
  });
  if (summary.catalogPendingDetails.length > 0) {
    logger.info("job2_catalog_pending_summary", { companies: summary.catalogPendingDetails });
  }
  if (summary.errorDetails.length > 0) {
    logger.warn("job2_error_summary", { companies: summary.errorDetails });
  }

  return summary;
}

export type { HubSpotCompany };
