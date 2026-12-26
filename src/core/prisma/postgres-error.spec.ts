import { hasPostgresErrorCode } from "./postgres-error.js";

describe("hasPostgresErrorCode", () => {
  it.each([
    { code: "P0001" },
    { meta: { code: "P0001" } },
    { code: "P2039", meta: { driverAdapterError: { cause: { originalCode: "P0001" } } } },
  ])("detects SQLSTATE in supported error shapes", (error) => {
    expect(hasPostgresErrorCode(error, "P0001")).toBe(true);
  });

  it.each([null, "P0001", {}, { meta: null }, { meta: { driverAdapterError: { cause: null } } }])(
    "ignores unrelated or malformed errors",
    (error) => {
      expect(hasPostgresErrorCode(error, "P0001")).toBe(false);
    },
  );
});
