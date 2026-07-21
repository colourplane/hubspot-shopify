import type { HubSpotClient } from "./client.js";

export interface PropertyOption {
  label: string;
  value: string;
  displayOrder?: number;
  hidden?: boolean;
}

export interface PropertyDefinition {
  name: string;
  label: string;
  description: string;
  groupName: string;
  type: "string" | "enumeration" | "datetime" | "bool";
  fieldType: "text" | "select" | "date" | "booleancheckbox";
  options?: PropertyOption[];
}

export const WHOLESALE_COMPANY_PROPERTIES: PropertyDefinition[] = [
  {
    name: "wholesale_status",
    label: "Wholesale Status",
    description: "Stage of this company's wholesale application, set by ops during review.",
    groupName: "companyinformation",
    type: "enumeration",
    fieldType: "select",
    options: [
      { label: "New", value: "New", displayOrder: 0 },
      { label: "Pending Review", value: "Pending Review", displayOrder: 1 },
      { label: "Approved", value: "Approved", displayOrder: 2 },
      { label: "Rejected", value: "Rejected", displayOrder: 3 },
    ],
  },
  {
    name: "shopify_catalog_id",
    label: "Shopify Catalog ID",
    description:
      "Set manually by ops after reviewing the account (product category/region/tier judgment call). " +
      "The sync job never writes this -- it only reads it to decide whether catalog assignment is ready.",
    groupName: "companyinformation",
    type: "string",
    fieldType: "text",
  },
  {
    name: "shopify_company_id",
    label: "Shopify Company ID",
    description: "Shopify Company GID once this HubSpot Company has been synced to Shopify.",
    groupName: "companyinformation",
    type: "string",
    fieldType: "text",
  },
  {
    name: "shopify_company_location_id",
    label: "Shopify Company Location ID",
    description: "Shopify CompanyLocation GID for this company's primary location.",
    groupName: "companyinformation",
    type: "string",
    fieldType: "text",
  },
  {
    name: "shopify_sync_status",
    label: "Shopify Sync Status",
    description: "Current state of this company's sync to Shopify B2B.",
    groupName: "companyinformation",
    type: "enumeration",
    fieldType: "select",
    options: [
      { label: "Not Synced", value: "Not Synced", displayOrder: 0 },
      { label: "Company Created - Catalog Pending", value: "Company Created - Catalog Pending", displayOrder: 1 },
      { label: "Synced", value: "Synced", displayOrder: 2 },
      { label: "Sync Error", value: "Sync Error", displayOrder: 3 },
    ],
  },
  {
    name: "shopify_last_synced_at",
    label: "Shopify Last Synced At",
    description: "Timestamp of the last successful full sync to Shopify.",
    groupName: "companyinformation",
    type: "datetime",
    fieldType: "date",
  },
  {
    name: "name_match_review",
    label: "Name Match Needs Review",
    description:
      "Set by Job 1 when a new wholesale application had no domain match but a fuzzy company-name " +
      "match was found. The candidate match is recorded in the run log for a human to review and " +
      "merge manually if it's a real duplicate -- this job never auto-merges on name alone.",
    groupName: "companyinformation",
    type: "bool",
    fieldType: "booleancheckbox",
    options: [
      { label: "Yes", value: "true" },
      { label: "No", value: "false" },
    ],
  },
];

export class PropertiesApi {
  constructor(private readonly client: HubSpotClient) {}

  async exists(objectType: string, name: string): Promise<boolean> {
    try {
      await this.client.get(`/crm/v3/properties/${objectType}/${name}`);
      return true;
    } catch (err: any) {
      if (err?.status === 404) return false;
      throw err;
    }
  }

  async create(objectType: string, def: PropertyDefinition): Promise<void> {
    await this.client.post(`/crm/v3/properties/${objectType}`, def);
  }

  /** Check-before-create for every definition; safe to run repeatedly. */
  async ensureAll(objectType: string, defs: PropertyDefinition[]): Promise<{ created: string[]; skipped: string[] }> {
    const created: string[] = [];
    const skipped: string[] = [];
    for (const def of defs) {
      if (await this.exists(objectType, def.name)) {
        skipped.push(def.name);
      } else {
        await this.create(objectType, def);
        created.push(def.name);
      }
    }
    return { created, skipped };
  }
}
