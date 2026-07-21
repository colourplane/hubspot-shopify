import type { ShopifyClient } from "./client.js";
import type { ShopifyAddressInput, ShopifyCompany, ShopifyCompanyContact, ShopifyCompanyLocation } from "./types.js";

/** We tag every Shopify Company we create with this as its native `externalId` -- the
 *  fast-path idempotency check that survives crashes between "company created in Shopify"
 *  and "wrote shopify_company_id back to HubSpot". */
export function hubspotExternalId(hubspotCompanyId: string): string {
  return `hs-${hubspotCompanyId}`;
}

/** Shopify's search query syntax treats quotes/colons/backslashes specially -- strip them
 *  from free-text terms rather than trying to escape (a slightly looser match is safer than
 *  a query that silently fails to parse). */
function sanitizeSearchTerm(term: string): string {
  return term.replace(/['":\\]/g, " ").trim();
}

export class ShopifyCompaniesApi {
  constructor(private readonly client: ShopifyClient) {}

  async findByExternalId(hubspotCompanyId: string): Promise<ShopifyCompany | null> {
    const query = `external_id:'${hubspotExternalId(hubspotCompanyId)}'`;
    const data = await this.client.request<{ companies: { edges: Array<{ node: ShopifyCompany }> } }>(
      `#graphql
      query FindCompanyByExternalId($query: String!) {
        companies(first: 1, query: $query) {
          edges { node { id name externalId note } }
        }
      }`,
      { query },
    );
    return data.companies.edges[0]?.node ?? null;
  }

  async findByName(name: string): Promise<ShopifyCompany[]> {
    const sanitized = sanitizeSearchTerm(name);
    if (!sanitized) return [];
    const query = `name:'${sanitized}'`;
    const data = await this.client.request<{ companies: { edges: Array<{ node: ShopifyCompany }> } }>(
      `#graphql
      query FindCompanyByName($query: String!) {
        companies(first: 10, query: $query) {
          edges { node { id name externalId note } }
        }
      }`,
      { query },
    );
    return data.companies.edges.map((e) => e.node);
  }

  async getById(id: string): Promise<(ShopifyCompany & { locations: ShopifyCompanyLocation[] }) | null> {
    const data = await this.client.request<{
      company: (ShopifyCompany & { locations: { edges: Array<{ node: ShopifyCompanyLocation }> } }) | null;
    }>(
      `#graphql
      query GetCompany($id: ID!) {
        company(id: $id) {
          id name externalId note
          locations(first: 10) { edges { node { id name externalId phone } } }
        }
      }`,
      { id },
    );
    if (!data.company) return null;
    return { ...data.company, locations: data.company.locations.edges.map((e) => e.node) };
  }

  async create(input: {
    name: string;
    externalId: string;
    note?: string;
  }): Promise<ShopifyCompany> {
    const payload = await this.client.mutate<{ company: ShopifyCompany }>(
      "companyCreate",
      `#graphql
      mutation CompanyCreate($input: CompanyCreateInput!) {
        companyCreate(input: $input) {
          company { id name externalId note }
          userErrors { field message code }
        }
      }`,
      { input: { company: input } },
    );
    return payload.company;
  }

  async update(companyId: string, input: { name?: string; externalId?: string; note?: string }): Promise<ShopifyCompany> {
    const payload = await this.client.mutate<{ company: ShopifyCompany }>(
      "companyUpdate",
      `#graphql
      mutation CompanyUpdate($companyId: ID!, $input: CompanyInput!) {
        companyUpdate(companyId: $companyId, input: $input) {
          company { id name externalId note }
          userErrors { field message code }
        }
      }`,
      { companyId, input },
    );
    return payload.company;
  }

  async createLocation(
    companyId: string,
    input: {
      name?: string;
      externalId?: string;
      phone?: string;
      billingAddress?: ShopifyAddressInput;
      shippingAddress?: ShopifyAddressInput;
      billingSameAsShipping?: boolean;
      taxExempt?: boolean;
      taxRegistrationId?: string;
    },
  ): Promise<ShopifyCompanyLocation> {
    const payload = await this.client.mutate<{ companyLocation: ShopifyCompanyLocation }>(
      "companyLocationCreate",
      `#graphql
      mutation CompanyLocationCreate($companyId: ID!, $input: CompanyLocationInput!) {
        companyLocationCreate(companyId: $companyId, input: $input) {
          companyLocation { id name externalId phone }
          userErrors { field message code }
        }
      }`,
      { companyId, input },
    );
    return payload.companyLocation;
  }

  /** companyLocationUpdate only accepts name/phone/locale/externalId/note/buyerExperienceConfiguration --
   *  address changes must go through assignAddress, tax changes through updateTaxSettings. */
  async updateLocation(
    companyLocationId: string,
    input: { name?: string; phone?: string; externalId?: string; note?: string },
  ): Promise<ShopifyCompanyLocation> {
    const payload = await this.client.mutate<{ companyLocation: ShopifyCompanyLocation }>(
      "companyLocationUpdate",
      `#graphql
      mutation CompanyLocationUpdate($companyLocationId: ID!, $input: CompanyLocationUpdateInput!) {
        companyLocationUpdate(companyLocationId: $companyLocationId, input: $input) {
          companyLocation { id name externalId phone }
          userErrors { field message code }
        }
      }`,
      { companyLocationId, input },
    );
    return payload.companyLocation;
  }

  async assignAddress(
    locationId: string,
    address: ShopifyAddressInput,
    addressTypes: Array<"BILLING" | "SHIPPING">,
  ): Promise<void> {
    await this.client.mutate(
      "companyLocationAssignAddress",
      `#graphql
      mutation AssignAddress($locationId: ID!, $address: CompanyAddressInput!, $addressTypes: [CompanyAddressType!]!) {
        companyLocationAssignAddress(locationId: $locationId, address: $address, addressTypes: $addressTypes) {
          addresses { id }
          userErrors { field message code }
        }
      }`,
      { locationId, address, addressTypes },
    );
  }

  async updateTaxSettings(
    companyLocationId: string,
    input: { taxExempt?: boolean; taxRegistrationId?: string },
  ): Promise<void> {
    await this.client.mutate(
      "companyLocationTaxSettingsUpdate",
      `#graphql
      mutation UpdateTaxSettings($companyLocationId: ID!, $taxExempt: Boolean, $taxRegistrationId: String) {
        companyLocationTaxSettingsUpdate(
          companyLocationId: $companyLocationId
          taxExempt: $taxExempt
          taxRegistrationId: $taxRegistrationId
        ) {
          companyLocation { id }
          userErrors { field message code }
        }
      }`,
      { companyLocationId, ...input },
    );
  }

  /** Idempotency guard for contact-linking: if this email is already a contact on the
   *  company, skip re-linking rather than risk companyContactCreate making a duplicate
   *  Customer on a retried run. */
  async findContactByEmail(companyId: string, email: string): Promise<ShopifyCompanyContact | null> {
    const sanitized = email.replace(/['"\\]/g, "");
    const data = await this.client.request<{
      company: { contacts: { edges: Array<{ node: ShopifyCompanyContact }> } } | null;
    }>(
      `#graphql
      query FindCompanyContactByEmail($id: ID!, $query: String!) {
        company(id: $id) {
          contacts(first: 1, query: $query) {
            edges { node { id customer { id email } } }
          }
        }
      }`,
      { id: companyId, query: `email:'${sanitized}'` },
    );
    return data.company?.contacts.edges[0]?.node ?? null;
  }

  async createContact(
    companyId: string,
    input: { firstName?: string; lastName?: string; email: string; phone?: string },
  ): Promise<ShopifyCompanyContact> {
    const payload = await this.client.mutate<{ companyContact: ShopifyCompanyContact }>(
      "companyContactCreate",
      `#graphql
      mutation CompanyContactCreate($companyId: ID!, $input: CompanyContactInput!) {
        companyContactCreate(companyId: $companyId, input: $input) {
          companyContact { id customer { id email } }
          userErrors { field message code }
        }
      }`,
      { companyId, input },
    );
    return payload.companyContact;
  }

  async assignCustomerAsContact(companyId: string, customerId: string): Promise<ShopifyCompanyContact> {
    const payload = await this.client.mutate<{ companyContact: ShopifyCompanyContact }>(
      "companyAssignCustomerAsContact",
      `#graphql
      mutation AssignCustomerAsContact($companyId: ID!, $customerId: ID!) {
        companyAssignCustomerAsContact(companyId: $companyId, customerId: $customerId) {
          companyContact { id customer { id email } }
          userErrors { field message code }
        }
      }`,
      { companyId, customerId },
    );
    return payload.companyContact;
  }

  async assignMainContact(companyId: string, companyContactId: string): Promise<void> {
    await this.client.mutate(
      "companyAssignMainContact",
      `#graphql
      mutation AssignMainContact($companyId: ID!, $companyContactId: ID!) {
        companyAssignMainContact(companyId: $companyId, companyContactId: $companyContactId) {
          company { id }
          userErrors { field message code }
        }
      }`,
      { companyId, companyContactId },
    );
  }

  async assignCatalogToLocation(catalogId: string, companyLocationId: string): Promise<void> {
    await this.client.mutate(
      "catalogContextUpdate",
      `#graphql
      mutation AssignCatalog($catalogId: ID!, $contextsToAdd: CatalogContextInput) {
        catalogContextUpdate(catalogId: $catalogId, contextsToAdd: $contextsToAdd) {
          catalog { id }
          userErrors { field message code }
        }
      }`,
      { catalogId, contextsToAdd: { companyLocationIds: [companyLocationId] } },
    );
  }
}
