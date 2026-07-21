import type { HubSpotClient } from "./client.js";
import type { HubSpotContact, HubSpotContactProperties, SearchResponse } from "./types.js";

const CONTACT_PROPERTIES = ["email", "firstname", "lastname", "company", "recent_conversion_event_name"] as const;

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
   * Contacts created/updated since `sinceIso` (Job 1's watermark) whose most recent form
   * conversion is exactly `wholesaleFormGuid` -- a hard GUID match, never a name match,
   * since this portal has several near-duplicate/clone forms (Facebook lead ads, a cloned
   * copy of the real application form) whose display names could collide with the real one.
   * Paginates through all results -- callers still filter down to "no associated company
   * yet" themselves via AssociationsApi.getAssociatedCompanyIds, since the search API can't
   * express "has no association of type X" directly.
   */
  async wholesaleApplicationsModifiedSince(sinceIso: string, wholesaleFormGuid: string): Promise<HubSpotContact[]> {
    const results: HubSpotContact[] = [];
    let after: string | undefined;
    do {
      const res = await this.client.post<SearchResponse<HubSpotContact>>("/crm/v3/objects/contacts/search", {
        filterGroups: [
          {
            filters: [
              { propertyName: "lastmodifieddate", operator: "GTE", value: String(Date.parse(sinceIso)) },
              { propertyName: "recent_conversion_event_name", operator: "EQ", value: wholesaleFormGuid },
            ],
          },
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
