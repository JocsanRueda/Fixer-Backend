import { ConfigService } from "@nestjs/config";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "../../../generated/prisma/client.js";
import { SandboxHmacAdapter } from "../payment-webhook-adapter.js";
import { TopupRepository } from "../topup.repository.js";
import { TopupService } from "../topup.service.js";

describe("topup service", () => {
  const repository = {
    findProvider: vi.fn(),
    create: vi.fn(),
    process: vi.fn(),
  };
  const adapter = {
    providerCode: "SANDBOX_HMAC",
    isConfigured: vi.fn(),
    verifySignature: vi.fn(),
    parseEvent: vi.fn(),
  };
  const dto = {
    amount: "10.00",
    currencyIso: "HNL",
    providerCode: "SANDBOX_HMAC",
    idempotencyKey: "test-key",
  };
  const event = {
    topupRequestId: "00000000-0000-4000-8000-000000000001",
    externalRef: "payment-1",
    amount: new Prisma.Decimal("10"),
    currencyIso: "HNL",
    normalizedStatus: "PAID",
  };
  const service = new TopupService(
    repository as unknown as TopupRepository,
    adapter as unknown as SandboxHmacAdapter,
    new ConfigService({ NODE_ENV: "test" }),
  );
  beforeEach(() => {
    vi.resetAllMocks();
    repository.findProvider.mockResolvedValue({ id: 1n, active: true });
    adapter.isConfigured.mockReturnValue(true);
    adapter.verifySignature.mockReturnValue(true);
    adapter.parseEvent.mockReturnValue(event);
    repository.process.mockResolvedValue("processed");
  });

  it("creates an intention and returns only public fields", async () => {
    const requestedAt = new Date();
    repository.create.mockResolvedValue({
      id: event.topupRequestId,
      amount: event.amount,
      requestedAt,
    });
    expect(await service.create("user", dto)).toEqual({
      id: event.topupRequestId,
      statusCode: "PENDING",
      amount: "10.00",
      currencyIso: "HNL",
      providerCode: "SANDBOX_HMAC",
      requestedAt,
    });
  });

  it("rejects amounts above 10000 without a database write", async () => {
    await expect(service.create("user", { ...dto, amount: "10000.01" })).rejects.toMatchObject({
      status: 400,
    });

    expect(repository.create).not.toHaveBeenCalled();
  });

  it("accepts the exact maximum amount", async () => {
    repository.create.mockResolvedValue({
      id: event.topupRequestId,
      amount: new Prisma.Decimal("10000"),
      requestedAt: new Date(),
    });
    const result = await service.create("user", { ...dto, amount: "10000.00" });
    expect(result.amount).toBe("10000.00");
  });

  it("does not create an intention when the adapter lacks configuration", async () => {
    adapter.isConfigured.mockReturnValue(false);
    await expect(service.create("user", dto)).rejects.toMatchObject({ status: 503 });
    expect(repository.create).not.toHaveBeenCalled();
  });

  it("rejects bad signatures before parsing or writing", async () => {
    adapter.verifySignature.mockReturnValue(false);
    await expect(
      service.handleWebhook(dto.providerCode, Buffer.from("{}"), {}),
    ).rejects.toMatchObject({ status: 401 });
    expect(adapter.parseEvent).not.toHaveBeenCalled();
    expect(repository.process).not.toHaveBeenCalled();
  });

  it("returns duplicates but rejects audited mismatches", async () => {
    repository.process.mockResolvedValueOnce("already_processed").mockResolvedValueOnce("mismatch");
    await expect(service.handleWebhook(dto.providerCode, Buffer.from("{}"), {})).resolves.toEqual({
      status: "already_processed",
    });
    await expect(
      service.handleWebhook(dto.providerCode, Buffer.from("{}"), {}),
    ).rejects.toMatchObject({ status: 422 });
  });
});
