/**
 * Detects a SQLSTATE exposed directly or wrapped by Prisma's PostgreSQL adapter.
 * Do not interpret an error message or expose adapter metadata to clients.
 */
export function hasPostgresErrorCode(error: unknown, code: string): boolean {
  if (typeof error !== "object" || error === null) return false;
  if ("code" in error && error.code === code) return true;
  if (!("meta" in error) || typeof error.meta !== "object" || error.meta === null) return false;
  const meta = error.meta;
  if ("code" in meta && meta.code === code) return true;
  if (
    !("driverAdapterError" in meta) ||
    typeof meta.driverAdapterError !== "object" ||
    meta.driverAdapterError === null ||
    !("cause" in meta.driverAdapterError)
  ) {
    return false;
  }
  const cause = meta.driverAdapterError.cause;
  return (
    typeof cause === "object" &&
    cause !== null &&
    "originalCode" in cause &&
    cause.originalCode === code
  );
}
