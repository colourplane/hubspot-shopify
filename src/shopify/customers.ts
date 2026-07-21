import type { ShopifyClient } from "./client.js";

export class ShopifyCustomersApi {
  constructor(private readonly client: ShopifyClient) {}

  /** Used to decide companyAssignCustomerAsContact (existing customer) vs companyContactCreate
   *  (brand new customer + contact) -- avoids creating duplicate Customer records for buyers
   *  who already shop D2C under the same email. */
  async findByEmail(email: string): Promise<{ id: string } | null> {
    const sanitized = email.replace(/['"\\]/g, "");
    const data = await this.client.request<{ customers: { edges: Array<{ node: { id: string } }> } }>(
      `#graphql
      query FindCustomerByEmail($query: String!) {
        customers(first: 1, query: $query) {
          edges { node { id } }
        }
      }`,
      { query: `email:'${sanitized}'` },
    );
    return data.customers.edges[0]?.node ?? null;
  }
}
