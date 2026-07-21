import type { HubSpotClient } from "./client.js";

interface AssociationsV4Response {
  results: Array<{ toObjectId: number }>;
}

export class AssociationsApi {
  constructor(private readonly client: HubSpotClient) {}

  async getAssociatedCompanyIds(contactId: string): Promise<string[]> {
    const res = await this.client.get<AssociationsV4Response>(
      `/crm/v4/objects/contacts/${contactId}/associations/companies`,
    );
    return res.results.map((r) => String(r.toObjectId));
  }

  async getAssociatedContactIds(companyId: string): Promise<string[]> {
    const res = await this.client.get<AssociationsV4Response>(
      `/crm/v4/objects/companies/${companyId}/associations/contacts`,
    );
    return res.results.map((r) => String(r.toObjectId));
  }

  /** Idempotent: PUT with the default association label is a no-op if it already exists. */
  async associateContactToCompany(contactId: string, companyId: string): Promise<void> {
    await this.client.put(
      `/crm/v4/objects/contacts/${contactId}/associations/default/companies/${companyId}`,
    );
  }
}
