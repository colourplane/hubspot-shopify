import { describe, expect, it } from "vitest";
import { domainFromEmail, findBestNameMatch, nameSimilarity, normalizeDomain, significantTokens } from "../src/dedupe.js";

describe("normalizeDomain", () => {
  it("strips protocol and www", () => {
    expect(normalizeDomain("https://www.Acme.com")).toBe("acme.com");
    expect(normalizeDomain("acme.com/path")).toBe("acme.com");
  });
});

describe("domainFromEmail", () => {
  it("extracts and normalizes the domain", () => {
    expect(domainFromEmail("Jane@Acme.com")).toBe("acme.com");
  });
  it("returns null for malformed input", () => {
    expect(domainFromEmail("not-an-email")).toBeNull();
  });
});

describe("significantTokens", () => {
  it("drops corp suffixes and stopwords", () => {
    expect(significantTokens("Acme Wholesale Co")).toEqual(["acme", "wholesale"]);
    expect(significantTokens("The Acme Group LLC")).toEqual(["acme"]);
  });
});

describe("nameSimilarity / findBestNameMatch", () => {
  it("scores near-identical names (suffix variation) highly", () => {
    expect(nameSimilarity("Acme Wholesale Co", "Acme Wholesale LLC")).toBeGreaterThan(0.6);
  });

  it("scores unrelated names low", () => {
    expect(nameSimilarity("Acme Wholesale Co", "Zephyr Textiles Inc")).toBeLessThan(0.3);
  });

  it("picks the best-scoring candidate above threshold, or null if none qualify", () => {
    const candidates = [
      { id: "1", name: "Zephyr Textiles" },
      { id: "2", name: "Acme Wholesale LLC" },
    ];
    const best = findBestNameMatch("Acme Wholesale Co", candidates);
    expect(best?.id).toBe("2");

    const noMatch = findBestNameMatch("Totally Different Name", candidates);
    expect(noMatch).toBeNull();
  });
});
