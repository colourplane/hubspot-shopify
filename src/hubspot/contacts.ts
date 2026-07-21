import type { HubSpotClient } from "./client.js";
import type { HubSpotContact, HubSpotContactProperties, SearchResponse } from "./types.js";

const CONTACT_PROPERTIES = ["email", "firstname", "lastname", "company"] as const;

export class ContactsApi {
  constructor(private readonly client: HubSpotClient) {}

  async getById(id: string): Promise<HubSpotContact | null> {
    try {
      return await this.client.get<HubSpotContact>(
        `/crm/v3/objects/contacts/${id}?properties=${CONTACT_PROPERTIES.join(",")}`,
      );
    } catch (err: any) {
      if (err?.status === 404) return null;
      throw err;
    }
  }

  /**
   * Contacts created/updated since `sinceIso` (Job 1's watermark). Paginates through all
   * results -- callers filter down to "no associated company yet" themselves via
   * AssociationsApi.getAssociatedCompanyIds, since the search API can't express
   * "has no association of type X" directly.
   */
  async modifiedSince(sinceIso: string): Promise<HubSpotContact[]> {
    const results: HubSpotContact[] = [];
    let after: string | undefined;
    do {
      const res = await this.client.post<SearchResponse<HubSpotContact>>("/crm/v3/objects/contacts/search", {
        filterGroups: [
          { filters: [{ propertyName: "lastmodifieddate", operator: "GTE", value: String(Date.parse(sinceIso)) }] },
        ],
        properties: CONTACT_PROPERTIES,
        sorts: [{ propertyName: "lastmodifieddate", direction: "ASCENDING" }],
        limit: 100,
        after,
      });
      results.push(...res.results);
      after = res.paging?.next?.after;
    } while (after);
    return results;
  }

  async update(id: string, properties: HubSpotContactProperties): Promise<HubSpotContact> {
    return this.client.patch<HubSpotContact>(`/crm/v3/objects/contacts/${id}`, { properties });
  }
}
