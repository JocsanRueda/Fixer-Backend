import { createHmac } from "node:crypto";
import { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import { SandboxHmacAdapter } from "../payment-webhook-adapter.js";

const secret = "test-secret-with-at-least-32-characters";
const adapter = new SandboxHmacAdapter(
  new ConfigService({
    NODE_ENV: "test",
    WALLET_WEBHOOK_HMAC_SECRET: secret,
    WALLET_WEBHOOK_TOLERANCE_SECONDS: 300,
  }),
);
const body = Buffer.from(
  JSON.stringify({
    externalRef: "x".repeat(120),
    topupRequestId: "00000000-0000-4000-8000-000000000001",
    amount: "10.00",
    currencyIso: "HNL",
    normalizedStatus: "PAID",
  }),
);

function headers(payload: Buffer, timestamp = Math.floor(Date.now() / 1000).toString()) {
  return {
    "x-wallet-timestamp": timestamp,
    "x-wallet-signature": createHmac("sha256", secret)
      .update(`${timestamp}.`)
      .update(payload)
      .digest("hex"),
  };
}

describe("sandbox payment HMAC", () => {
  it("verifies the exact bytes and parses a 120-character reference", () => {
    expect(adapter.verifySignature(body, headers(body))).toBe(true);
    expect(adapter.parseEvent(body)).toMatchObject({
      externalRef: "x".repeat(120),
      currencyIso: "HNL",
      normalizedStatus: "PAID",
    });
    expect(adapter.parseEvent(body).amount.toFixed(2)).toBe("10.00");
  });

  it("rejects missing, altered and expired signatures", () => {
    expect(adapter.verifySignature(body, {})).toBe(false);
    expect(adapter.verifySignature(Buffer.from(`${body} `), headers(body))).toBe(false);
    expect(
      adapter.verifySignature(body, { ...headers(body), "x-wallet-signature": "0".repeat(64) }),
    ).toBe(false);
    expect(
      adapter.verifySignature(
        body,
        headers(body, (Math.floor(Date.now() / 1000) - 301).toString()),
      ),
    ).toBe(false);
  });

  it("rejects a signature over the same JSON in a different order", () => {
    const reordered = Buffer.from(
      JSON.stringify(
        JSON.parse(body.toString()),
        Object.keys(JSON.parse(body.toString())).reverse(),
      ),
    );
    expect(adapter.verifySignature(reordered, headers(body))).toBe(false);
  });

  it("does not authenticate in production", () => {
    const production = new SandboxHmacAdapter(
      new ConfigService({ NODE_ENV: "production", WALLET_WEBHOOK_HMAC_SECRET: secret }),
    );
    expect(production.verifySignature(body, headers(body))).toBe(false);
  });

  it("is unavailable without a configured secret", () => {
    const unconfigured = new SandboxHmacAdapter(new ConfigService({ NODE_ENV: "test" }));
    expect(unconfigured.isConfigured()).toBe(false);
    expect(unconfigured.verifySignature(body, headers(body))).toBe(false);
  });

  it("rejects oversized references and numeric amounts", () => {
    const parsed = JSON.parse(body.toString()) as Record<string, unknown>;
    expect(() =>
      adapter.parseEvent(Buffer.from(JSON.stringify({ ...parsed, externalRef: "x".repeat(121) }))),
    ).toThrow();
    expect(() =>
      adapter.parseEvent(Buffer.from(JSON.stringify({ ...parsed, amount: 10 }))),
    ).toThrow();
  });
});
