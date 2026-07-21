import type { HubSpotClient } from "./client.js";
import type { HubSpotCompany, HubSpotCompanyProperties, SearchResponse } from "./types.js";
import { ALL_COMPANY_SYNC_PROPERTIES } from "./types.js";

export class CompaniesApi {
  constructor(private readonly client: HubSpotClient) {}

  async getById(id: string, properties: readonly string[] = ALL_COMPANY_SYNC_PROPERTIES): Promise<HubSpotCompany | null> {
    try {
      return await this.client.get<HubSpotCompany>(
        `/crm/v3/objects/companies/${id}?properties=${properties.join(",")}`,
      );
    } catch (err: any) {
      if (err?.status === 404) return null;
      throw err;
    }
  }

  /** Exact-match search on the `domain` property -- the authoritative dedupe signal. */
  async findByDomain(domain: string): Promise<HubSpotCompany[]> {
    const res = await this.client.post<SearchResponse<HubSpotCompany>>("/crm/v3/objects/companies/search", {
      filterGroups: [{ filters: [{ propertyName: "domain", operator: "EQ", value: domain }] }],
      properties: ALL_COMPANY_SYNC_PROPERTIES,
      limit: 10,
    });
    return res.results;
  }

  /**
   * Fuzzy candidate search by name. HubSpot search doesn't do fuzzy matching server-side, so
   * this fetches CONTAINS_TOKEN matches on each significant word of the name and lets the
   * caller (see src/dedupe.ts) score/normalize client-side.
   */
  async findCandidatesByNameToken(token: string): Promise<HubSpotCompany[]> {
    if (!token) return [];
    const res = await this.client.post<SearchResponse<HubSpotCompany>>("/crm/v3/objects/companies/search", {
      filterGroups: [{ filters: [{ propertyName: "name", operator: "CONTAINS_TOKEN", value: token }] }],
      properties: ALL_COMPANY_SYNC_PROPERTIES,
      limit: 25,
    });
    return res.results;
  }

  private async searchAllPages(filterGroups: unknown[]): Promise<HubSpotCompany[]> {
    const results: HubSpotCompany[] = [];
    let after: string | undefined;
    do {
      const res = await this.client.post<SearchResponse<HubSpotCompany>>("/crm/v3/objects/companies/search", {
        filterGroups,
        properties: ALL_COMPANY_SYNC_PROPERTIES,
        limit: 100,
        after,
      });
      results.push(...res.results);
      after = res.paging?.next?.after;
    } while (after);
    return results;
  }

  /**
   * Job 2 candidate set: wholesale_status = Approved AND shopify_sync_status != Synced.
   * Two filterGroups (OR'd) because HubSpot's NEQ operator does not match records where the
   * property has never been set -- we need "explicitly not Synced" OR "never set" to catch
   * both a fresh Approved company and one that errored out mid-sync.
   */
  async searchApprovedNotSynced(): Promise<HubSpotCompany[]> {
    return this.searchAllPages([
      {
        filters: [
          { propertyName: "wholesale_status", operator: "EQ", value: "Approved" },
          { propertyName: "shopify_sync_status", operator: "NEQ", value: "Synced" },
        ],
      },
      {
        filters: [
          { propertyName: "wholesale_status", operator: "EQ", value: "Approved" },
          { propertyName: "shopify_sync_status", operator: "NOT_HAS_PROPERTY" },
        ],
      },
    ]);
  }

  /** Job 2b candidate set: catalog now populated for a company still waiting on it. */
  async searchCatalogPending(): Promise<HubSpotCompany[]> {
    return this.searchAllPages([
      {
        filters: [
          { propertyName: "shopify_sync_status", operator: "EQ", value: "Company Created - Catalog Pending" },
          { propertyName: "shopify_catalog_id", operator: "HAS_PROPERTY" },
        ],
      },
    ]);
  }

  /** Job 3 candidate set: fully synced companies, for the ongoing reconciliation pass. */
  async searchSynced(): Promise<HubSpotCompany[]> {
    return this.searchAllPages([
      { filters: [{ propertyName: "shopify_sync_status", operator: "EQ", value: "Synced" }] },
    ]);
  }

  async create(properties: HubSpotCompanyProperties): Promise<HubSpotCompany> {
    return this.client.post<HubSpotCompany>("/crm/v3/objects/companies", { properties });
  }

  async update(id: string, properties: HubSpotCompanyProperties): Promise<HubSpotCompany> {
    return this.client.patch<HubSpotCompany>(`/crm/v3/objects/companies/${id}`, { properties });
  }
}
