export interface ShopifyAddressInput {
  address1?: string;
  address2?: string;
  city?: string;
  zip?: string;
  zoneCode?: string;
  countryCode?: string;
  recipient?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
}

export interface ShopifyCompany {
  id: string;
  name: string;
  externalId: string | null;
  note: string | null;
}

export interface ShopifyCompanyLocation {
  id: string;
  name: string | null;
  externalId: string | null;
  phone: string | null;
}

export interface ShopifyCompanyContact {
  id: string;
  customer: { id: string; email: string | null } | null;
}
