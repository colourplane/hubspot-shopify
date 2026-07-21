export type WholesaleStatus = "New" | "Pending Review" | "Approved" | "Rejected";
export type ShopifySyncStatus = "Not Synced" | "Company Created - Catalog Pending" | "Synced" | "Sync Error";

export interface HubSpotCompanyProperties {
  name?: string;
  domain?: string;
  phone?: string;
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
  wholesale_status?: WholesaleStatus;
  shopify_catalog_id?: string;
  shopify_company_id?: string;
  shopify_company_location_id?: string;
  shopify_sync_status?: ShopifySyncStatus;
  shopify_last_synced_at?: string;
  name_match_review?: "true" | "false";
  [key: string]: string | undefined;
}

export interface HubSpotCompany {
  id: string;
  properties: HubSpotCompanyProperties;
  createdAt?: string;
  updatedAt?: string;
}

export interface HubSpotContactProperties {
  email?: string;
  firstname?: string;
  lastname?: string;
  company?: string;
  [key: string]: string | undefined;
}

export interface HubSpotContact {
  id: string;
  properties: HubSpotContactProperties;
  createdAt?: string;
  updatedAt?: string;
}

export interface SearchResponse<T> {
  total: number;
  results: T[];
  paging?: { next?: { after: string } };
}

export const ALL_COMPANY_SYNC_PROPERTIES = [
  "name",
  "domain",
  "hs_lastmodifieddate",
  "phone",
  "address",
  "city",
  "state",
  "zip",
  "country",
  "wholesale_status",
  "shopify_catalog_id",
  "shopify_company_id",
  "shopify_company_location_id",
  "shopify_sync_status",
  "shopify_last_synced_at",
  "name_match_review",
] as const;
