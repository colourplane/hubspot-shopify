import type { CompaniesApi } from "../hubspot/companies.js";
import type { HubSpotCompany } from "../hubspot/types.js";
import type { ShopifyCompaniesApi } from "../shopify/companies.js";
import { hubspotExternalId } from "../shopify/companies.js";
import type { ShopifyCustomersApi } from "../shopify/customers.js";
import type { ShopifyAddressInput } from "../shopify/types.js";
import { countryNameToCode, stateNameToZoneCode } from "../addressCodes.js";
import type { Logger } from "../logger.js";

export class SyncStepError extends Error {
  constructor(
    public readonly step: string,
    public readonly cause: unknown,
  ) {
    super(`Failed at step "${step}": ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "SyncStepError";
  }
}

export function addressFromHubSpotCompany(company: HubSpotCompany): ShopifyAddressInput | undefined {
  const p = company.properties;
  if (!p.address && !p.city && !p.zip) return undefined;
  const countryCode = countryNameToCode(p.country);
  return {
    address1: p.address,
    city: p.city,
    zip: p.zip,
    zoneCode: stateNameToZoneCode(p.state, countryCode),
    countryCode,
    phone: p.phone,
  };
}

/**
 * Find-or-create the Shopify Company for a HubSpot Company, writing shopify_company_id back
 * to HubSpot the moment it's known (not batched at the end) so a crash immediately after
 * creation still leaves a retry-safe trail -- next run's fast path picks it up directly
 * instead of risking a duplicate companyCreate.
 */
export async function ensureShopifyCompany(
  hsCompany: HubSpotCompany,
  hubspotCompanies: CompaniesApi,
  shopifyCompanies: ShopifyCompaniesApi,
  log: Logger,
): Promise<{ shopifyCompanyId: string; wasCreated: boolean }> {
  const existingId = hsCompany.properties.shopify_company_id;
  if (existingId) {
    const found = await shopifyCompanies.getById(existingId);
    if (found) return { shopifyCompanyId: found.id, wasCreated: false };
    log.warn("job2_stored_shopify_company_id_not_found", { staleId: existingId });
  }

  const byExternalId = await shopifyCompanies.findByExternalId(hsCompany.id);
  if (byExternalId) {
    await hubspotCompanies.update(hsCompany.id, { shopify_company_id: byExternalId.id });
    return { shopifyCompanyId: byExternalId.id, wasCreated: false };
  }

  const name = hsCompany.properties.name;
  if (name) {
    const byName = await shopifyCompanies.findByName(name);
    if (byName.length > 0) {
      const match = byName[0];
      log.warn("job2_matched_shopify_company_by_name_only", {
        shopifyCompanyId: match.id,
        shopifyCompanyName: match.name,
        note: "Matched by name, not by our own external_id tag -- verify this is really the same company.",
      });
      await shopifyCompanies.update(match.id, { externalId: hubspotExternalId(hsCompany.id) });
      await hubspotCompanies.update(hsCompany.id, { shopify_company_id: match.id });
      return { shopifyCompanyId: match.id, wasCreated: false };
    }
  }

  const created = await shopifyCompanies.create({
    name: name || `HubSpot Company ${hsCompany.id}`,
    externalId: hubspotExternalId(hsCompany.id),
  });
  await hubspotCompanies.update(hsCompany.id, { shopify_company_id: created.id });
  return { shopifyCompanyId: created.id, wasCreated: true };
}

export async function ensureShopifyLocation(
  hsCompany: HubSpotCompany,
  shopifyCompanyId: string,
  hubspotCompanies: CompaniesApi,
  shopifyCompanies: ShopifyCompaniesApi,
): Promise<{ locationId: string; wasCreated: boolean }> {
  const existingId = hsCompany.properties.shopify_company_location_id;
  if (existingId) {
    return { locationId: existingId, wasCreated: false };
  }

  const shopifyCompany = await shopifyCompanies.getById(shopifyCompanyId);
  if (shopifyCompany && shopifyCompany.locations.length > 0) {
    const locationId = shopifyCompany.locations[0].id;
    await hubspotCompanies.update(hsCompany.id, { shopify_company_location_id: locationId });
    return { locationId, wasCreated: false };
  }

  const address = addressFromHubSpotCompany(hsCompany);
  const location = await shopifyCompanies.createLocation(shopifyCompanyId, {
    name: `${hsCompany.properties.name || "Primary"} - Primary Location`,
    externalId: hubspotExternalId(hsCompany.id),
    phone: hsCompany.properties.phone,
    ...(address ? { billingAddress: address, shippingAddress: address, billingSameAsShipping: true } : {}),
  });
  await hubspotCompanies.update(hsCompany.id, { shopify_company_location_id: location.id });
  return { locationId: location.id, wasCreated: true };
}

/** Idempotent: no-op if this email is already linked as a company contact. */
export async function ensureBuyerContactLinked(
  hsCompanyId: string,
  shopifyCompanyId: string,
  buyer: { email?: string; firstname?: string; lastname?: string } | null,
  shopifyCompanies: ShopifyCompaniesApi,
  shopifyCustomers: ShopifyCustomersApi,
  log: Logger,
): Promise<void> {
  if (!buyer?.email) {
    log.warn("job2_no_buyer_contact_to_link", { hsCompanyId });
    return;
  }

  const alreadyLinked = await shopifyCompanies.findContactByEmail(shopifyCompanyId, buyer.email);
  if (alreadyLinked) return;

  const existingCustomer = await shopifyCustomers.findByEmail(buyer.email);
  if (existingCustomer) {
    await shopifyCompanies.assignCustomerAsContact(shopifyCompanyId, existingCustomer.id);
  } else {
    await shopifyCompanies.createContact(shopifyCompanyId, {
      email: buyer.email,
      firstName: buyer.firstname,
      lastName: buyer.lastname,
    });
  }
}
