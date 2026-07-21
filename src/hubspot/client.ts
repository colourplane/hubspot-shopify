import { config } from "../config.js";

export class HubSpotApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly method: string,
    public readonly path: string,
    public readonly body: unknown,
  ) {
    super(`HubSpot API ${method} ${path} failed with ${status}: ${JSON.stringify(body)}`);
    this.name = "HubSpotApiError";
  }
}

const MAX_RETRIES = 4;

/**
 * Thin HubSpot REST client. Retries 429s (respecting Retry-After) and transient 5xx errors;
 * any other non-2xx surfaces as HubSpotApiError so callers can log the exact failing step
 * instead of a generic "sync failed".
 */
export class HubSpotClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(baseUrl: string = config.hubspot.apiBaseUrl, token: string = config.hubspot.accessToken) {
    this.baseUrl = baseUrl;
    this.token = token;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let attempt = 0;
    for (;;) {
      const res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });

      if (res.status === 204) return undefined as T;

      if (res.ok) {
        const text = await res.text();
        return (text ? JSON.parse(text) : undefined) as T;
      }

      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < MAX_RETRIES) {
        const retryAfterHeader = res.headers.get("Retry-After");
        const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 2 ** attempt * 1000;
        await sleep(retryAfterMs);
        attempt += 1;
        continue;
      }

      let parsedBody: unknown;
      try {
        parsedBody = await res.json();
      } catch {
        parsedBody = await res.text();
      }
      throw new HubSpotApiError(res.status, method, path, parsedBody);
    }
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }
  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>("POST", path, body);
  }
  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>("PATCH", path, body);
  }
  put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>("PUT", path, body);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
