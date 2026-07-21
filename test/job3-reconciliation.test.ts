import { describe, expect, it, vi } from "vitest";
import { runJob3FieldPush, runJob3HourlyDriftCheck } from "../src/jobs/job3-reconciliation.js";
import type { CompaniesApi } from "../src/hubspot/companies.js";
import type { ShopifyCompaniesApi } from "../src/shopify/companies.js";
import type { FileStateStore } from "../src/state.js";
import type { EmailNotifier } from "../src/notify/email.js";
import { Logger } from "../src/logger.js";
import type { HubSpotCompany } from "../src/hubspot/types.js";

function silentLogger() {
  return new Logger("error");
}

describe("runJob3FieldPush", () => {
  it("pushes the name when hs_lastmodifieddate is newer than shopify_last_synced_at", async () => {
    const hsCompany: HubSpotCompany = {
      id: "1",
      properties: {
        name: "Acme Renamed",
        shopify_company_id: "shop-1",
        shopify_sync_status: "Synced",
        hs_lastmodifieddate: "2026-07-20T00:00:00.000Z",
        shopify_last_synced_at: "2026-07-19T00:00:00.000Z",
      },
    };
    const hubspotCompanies = { searchSynced: vi.fn(async () => [hsCompany]), update: vi.fn() };
    const shopifyCompanies = { update: vi.fn() };

    const summary = await runJob3FieldPush({
      hubspotCompanies: hubspotCompanies as unknown as CompaniesApi,
      shopifyCompanies: shopifyCompanies as unknown as ShopifyCompaniesApi,
      logger: silentLogger(),
      now: () => new Date("2026-07-21T00:00:00.000Z"),
    });

    expect(summary.pushed).toBe(1);
    expect(shopifyCompanies.update).toHaveBeenCalledWith("shop-1", { name: "Acme Renamed" });
    expect(hubspotCompanies.update).toHaveBeenCalledWith("1", { shopify_last_synced_at: "2026-07-21T00:00:00.000Z" });
  });

  it("skips companies unchanged since the last sync", async () => {
    const hsCompany: HubSpotCompany = {
      id: "2",
      properties: {
        name: "Beta",
        shopify_company_id: "shop-2",
        hs_lastmodifieddate: "2026-07-18T00:00:00.000Z",
        shopify_last_synced_at: "2026-07-19T00:00:00.000Z",
      },
    };
    const hubspotCompanies = { searchSynced: vi.fn(async () => [hsCompany]), update: vi.fn() };
    const shopifyCompanies = { update: vi.fn() };

    const summary = await runJob3FieldPush({
      hubspotCompanies: hubspotCompanies as unknown as CompaniesApi,
      shopifyCompanies: shopifyCompanies as unknown as ShopifyCompaniesApi,
      logger: silentLogger(),
    });

    expect(summary.skippedUnchanged).toBe(1);
    expect(shopifyCompanies.update).not.toHaveBeenCalled();
  });
});

describe("runJob3HourlyDriftCheck", () => {
  function fakeStateStore(lastHourlyDriftCheckAt: string | null) {
    let state = { job1Watermark: null as string | null, lastHourlyDriftCheckAt };
    return {
      load: vi.fn(async () => ({ ...state })),
      save: vi.fn(async (s: any) => {
        state = { ...state, ...s };
      }),
    } as unknown as FileStateStore;
  }

  it("skips the check if it already ran within the last hour", async () => {
    const hubspotCompanies = { searchSynced: vi.fn() };
    const shopifyCompanies = { getById: vi.fn() };
    const emailNotifier = { send: vi.fn() };
    const stateStore = fakeStateStore("2026-07-21T00:40:00.000Z");

    const summary = await runJob3HourlyDriftCheck({
      hubspotCompanies: hubspotCompanies as unknown as CompaniesApi,
      shopifyCompanies: shopifyCompanies as unknown as ShopifyCompaniesApi,
      stateStore,
      emailNotifier: emailNotifier as unknown as EmailNotifier,
      logger: silentLogger(),
      now: () => new Date("2026-07-21T01:00:00.000Z"),
    });

    expect(summary.ran).toBe(false);
    expect(hubspotCompanies.searchSynced).not.toHaveBeenCalled();
  });

  it("reports a name mismatch without overwriting either side, and emails a summary", async () => {
    const hsCompany: HubSpotCompany = {
      id: "1",
      properties: { name: "Acme HubSpot Name", shopify_company_id: "shop-1" },
    };
    const hubspotCompanies = { searchSynced: vi.fn(async () => [hsCompany]) };
    const shopifyCompanies = {
      getById: vi.fn(async () => ({ id: "shop-1", name: "Acme Renamed In Shopify", externalId: "hs-1", note: null, locations: [] })),
      update: vi.fn(),
    };
    const emailNotifier = { send: vi.fn() };
    const stateStore = fakeStateStore(null);

    const summary = await runJob3HourlyDriftCheck({
      hubspotCompanies: hubspotCompanies as unknown as CompaniesApi,
      shopifyCompanies: shopifyCompanies as unknown as ShopifyCompaniesApi,
      stateStore,
      emailNotifier: emailNotifier as unknown as EmailNotifier,
      logger: silentLogger(),
      now: () => new Date("2026-07-21T01:00:00.000Z"),
    });

    expect(summary.ran).toBe(true);
    expect(summary.discrepancies).toHaveLength(1);
    expect(summary.discrepancies[0]).toMatchObject({ kind: "name_mismatch", hsCompanyId: "1" });
    expect(shopifyCompanies.update).not.toHaveBeenCalled();
    expect(emailNotifier.send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: expect.stringContaining("1 discrepancy") }),
    );
    expect(stateStore.save).toHaveBeenCalledWith(
      expect.objectContaining({ lastHourlyDriftCheckAt: "2026-07-21T01:00:00.000Z" }),
    );
  });
});
