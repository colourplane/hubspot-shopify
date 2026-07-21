import { config } from "../config.js";

export class ShopifyGraphqlError extends Error {
  constructor(public readonly errors: unknown) {
    super(`Shopify GraphQL request failed: ${JSON.stringify(errors)}`);
    this.name = "ShopifyGraphqlError";
  }
}

/** Raised when a mutation succeeds transport-wise but returns non-empty userErrors. */
export class ShopifyUserError extends Error {
  constructor(
    public readonly mutationName: string,
    public readonly userErrors: Array<{ field?: string[] | null; message: string; code?: string | null }>,
  ) {
    super(`${mutationName} returned userErrors: ${JSON.stringify(userErrors)}`);
    this.name = "ShopifyUserError";
  }
}

const MAX_RETRIES = 4;

export class ShopifyClient {
  private readonly endpoint: string;
  private readonly token: string;

  constructor(
    storeDomain: string = config.shopify.storeDomain,
    apiVersion: string = config.shopify.apiVersion,
    token: string = config.shopify.accessToken,
  ) {
    this.endpoint = `https://${storeDomain}/admin/api/${apiVersion}/graphql.json`;
    this.token = token;
  }

  async request<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
    let attempt = 0;
    for (;;) {
      const res = await fetch(this.endpoint, {
        method: "POST",
        headers: {
          "X-Shopify-Access-Token": this.token,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ query, variables }),
      });

      if (res.status === 429 && attempt < MAX_RETRIES) {
        const retryAfterHeader = res.headers.get("Retry-After");
        const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 2 ** attempt * 1000;
        await sleep(retryAfterMs);
        attempt += 1;
        continue;
      }

      if (!res.ok) {
        throw new ShopifyGraphqlError(await safeBody(res));
      }

      const json: any = await res.json();

      const throttled = json.errors?.some((e: any) => e.extensions?.code === "THROTTLED");
      if (throttled && attempt < MAX_RETRIES) {
        const waitMs = Math.max(500, (json.extensions?.cost?.throttleStatus?.restoreRate ?? 1) * 1000);
        await sleep(waitMs);
        attempt += 1;
        continue;
      }

      if (json.errors && json.errors.length > 0) {
        throw new ShopifyGraphqlError(json.errors);
      }

      return json.data as T;
    }
  }

  /** Runs a mutation and throws ShopifyUserError if payload.userErrors is non-empty. */
  async mutate<T>(mutationName: string, query: string, variables: Record<string, unknown>): Promise<T> {
    const data = await this.request<Record<string, any>>(query, variables);
    const payload = data[mutationName];
    const userErrors = payload?.userErrors ?? [];
    if (userErrors.length > 0) {
      throw new ShopifyUserError(mutationName, userErrors);
    }
    return payload as T;
  }
}

async function safeBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return res.text();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
