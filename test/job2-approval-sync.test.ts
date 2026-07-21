import { describe, expect, it, vi } from "vitest";
import { runJob2ApprovalSync } from "../src/jobs/job2-approval-sync.js";
import type { CompaniesApi } from "../src/hubspot/companies.js";
import type { ContactsApi } from "../src/hubspot/contacts.js";
import type { AssociationsApi } from "../src/hubspot/associations.js";
import type { ShopifyCompaniesApi } from "../src/shopify/companies.js";
import type { ShopifyCustomersApi } from "../src/shopify/customers.js";
import { Logger } from "../src/logger.js";
import type { HubSpotCompany } from "../src/hubspot/types.js";

function silentLogger() {
  return new Logger("error");
}

describe("runJob2ApprovalSync", () => {
  it("creates company + location + contact and stops at Catalog Pending when shopify_catalog_id is empty", async () => {
    const hsCompany: HubSpotCompany = { id: "1", properties: { name: "Acme", wholesale_status: "Approved" } };
    const hubspotCompanies = {
      searchApprovedNotSynced: vi.fn(async () => [hsCompany]),
      update: vi.fn(async () => hsCompany),
    };
    const hubspotContacts = {
      getById: vi.fn(async () => ({ id: "c1", properties: { email: "buyer@acme.com", firstname: "Bob", lastname: "Buyer" } })),
    };
    const associations = { getAssociatedContactIds: vi.fn(async () => ["c1"]) };
    const shopifyCompanies = {
      findByExternalId: vi.fn(async () => null),
      findByName: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: "shop-1", name: "Acme", externalId: "hs-1", note: null })),
      getById: vi.fn(async () => ({ id: "shop-1", name: "Acme", externalId: "hs-1", note: null, locations: [] })),
      createLocation: vi.fn(async () => ({ id: "loc-1", name: "Primary", externalId: "hs-1", phone: null })),
      findContactByEmail: vi.fn(async () => null),
      createContact: vi.fn(async () => ({ id: "cc-1", customer: { id: "cust-1", email: "buyer@acme.com" } })),
      update: vi.fn(),
      assignAddress: vi.fn(),
      assignCatalogToLocation: vi.fn(),
    };
    const shopifyCustomers = { findByEmail: vi.fn(async () => null) };

    const summary = await runJob2ApprovalSync({
      hubspotCompanies: hubspotCompanies as unknown as CompaniesApi,
      hubspotContacts: hubspotContacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      shopifyCompanies: shopifyCompanies as unknown as ShopifyCompaniesApi,
      shopifyCustomers: shopifyCustomers as unknown as ShopifyCustomersApi,
      logger: silentLogger(),
    });

    expect(summary.createdCompany).toBe(1);
    expect(summary.catalogPending).toBe(1);
    expect(summary.errors).toBe(0);
    expect(shopifyCompanies.createContact).toHaveBeenCalledWith("shop-1", expect.objectContaining({ email: "buyer@acme.com" }));
    expect(hubspotCompanies.update).toHaveBeenCalledWith(
      "1",
      expect.objectContaining({ shopify_sync_status: "Company Created - Catalog Pending" }),
    );
    expect(shopifyCompanies.assignCatalogToLocation).not.toHaveBeenCalled();
  });

  it("assigns the catalog and marks Synced when an existing Shopify company/location/catalog id are all present", async () => {
    const hsCompany: HubSpotCompany = {
      id: "2",
      properties: {
        name: "Beta",
        wholesale_status: "Approved",
        shopify_company_id: "shop-2",
        shopify_company_location_id: "loc-2",
        shopify_catalog_id: "cat-1",
      },
    };
    const hubspotCompanies = {
      searchApprovedNotSynced: vi.fn(async () => [hsCompany]),
      update: vi.fn(async () => hsCompany),
    };
    const hubspotContacts = {
      getById: vi.fn(async () => ({ id: "c2", properties: { email: "buyer@beta.com" } })),
    };
    const associations = { getAssociatedContactIds: vi.fn(async () => ["c2"]) };
    const shopifyCompanies = {
      getById: vi.fn(async () => ({ id: "shop-2", name: "Beta", externalId: "hs-2", note: null, locations: [{ id: "loc-2", name: null, externalId: "hs-2", phone: null }] })),
      findContactByEmail: vi.fn(async () => ({ id: "cc-2", customer: { id: "cust-2", email: "buyer@beta.com" } })),
      update: vi.fn(),
      assignAddress: vi.fn(),
      assignCatalogToLocation: vi.fn(),
      createContact: vi.fn(),
      findByExternalId: vi.fn(),
      findByName: vi.fn(),
      create: vi.fn(),
      createLocation: vi.fn(),
    };
    const shopifyCustomers = { findByEmail: vi.fn() };

    const summary = await runJob2ApprovalSync({
      hubspotCompanies: hubspotCompanies as unknown as CompaniesApi,
      hubspotContacts: hubspotContacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      shopifyCompanies: shopifyCompanies as unknown as ShopifyCompaniesApi,
      shopifyCustomers: shopifyCustomers as unknown as ShopifyCustomersApi,
      logger: silentLogger(),
    });

    expect(summary.synced).toBe(1);
    expect(summary.createdCompany).toBe(0);
    expect(shopifyCompanies.assignCatalogToLocation).toHaveBeenCalledWith("cat-1", "loc-2");
    expect(shopifyCompanies.createContact).not.toHaveBeenCalled();
    expect(hubspotCompanies.update).toHaveBeenCalledWith(
      "2",
      expect.objectContaining({ shopify_sync_status: "Synced" }),
    );
  });

  it("sets Sync Error and preserves the partially-created shopify_company_id when location creation fails", async () => {
    const hsCompany: HubSpotCompany = { id: "3", properties: { name: "Gamma", wholesale_status: "Approved" } };
    const hubspotCompanies = {
      searchApprovedNotSynced: vi.fn(async () => [hsCompany]),
      update: vi.fn(async () => hsCompany),
    };
    const hubspotContacts = { getById: vi.fn() };
    const associations = { getAssociatedContactIds: vi.fn(async () => []) };
    const shopifyCompanies = {
      findByExternalId: vi.fn(async () => null),
      findByName: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: "shop-3", name: "Gamma", externalId: "hs-3", note: null })),
      getById: vi.fn(async () => ({ id: "shop-3", name: "Gamma", externalId: "hs-3", note: null, locations: [] })),
      createLocation: vi.fn(async () => {
        throw new Error("Shopify 500");
      }),
      update: vi.fn(),
    };
    const shopifyCustomers = { findByEmail: vi.fn() };

    const summary = await runJob2ApprovalSync({
      hubspotCompanies: hubspotCompanies as unknown as CompaniesApi,
      hubspotContacts: hubspotContacts as unknown as ContactsApi,
      associations: associations as unknown as AssociationsApi,
      shopifyCompanies: shopifyCompanies as unknown as ShopifyCompaniesApi,
      shopifyCustomers: shopifyCustomers as unknown as ShopifyCustomersApi,
      logger: silentLogger(),
    });

    expect(summary.errors).toBe(1);
    expect(summary.errorDetails[0]).toMatchObject({ hsCompanyId: "3", step: "find_or_create_location" });
    expect(hubspotCompanies.update).toHaveBeenCalledWith(
      "3",
      expect.objectContaining({ shopify_sync_status: "Sync Error", shopify_company_id: "shop-3" }),
    );
    const lastCall = (hubspotCompanies.update as any).mock.calls.at(-1);
    expect(lastCall[1]).not.toHaveProperty("shopify_company_location_id");
  });
});
