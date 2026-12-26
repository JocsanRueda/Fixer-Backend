import { ApiException } from "../core/http/api-exception.js";
import { Cursor } from "../modules/wallet/types/wallet.type.js";
import { WALLET_ERRORS } from "../modules/wallet/wallet.const.js";

export function decodeCursor(value: string): Cursor {
  try {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
    const bytes = Buffer.from(value, "base64url");
    if (bytes.toString("base64url") !== value) throw new Error();
    const parsed: unknown = JSON.parse(bytes.toString("utf8"));
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("id" in parsed) ||
      typeof parsed.id !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parsed.id) ||
      !("createdAt" in parsed) ||
      typeof parsed.createdAt !== "string"
    )
      throw new Error();
    const date = new Date(parsed.createdAt);
    if (Number.isNaN(date.getTime()) || date.toISOString() !== parsed.createdAt) throw new Error();
    return { id: parsed.id, createdAt: parsed.createdAt };
  } catch {
    throw new ApiException(...WALLET_ERRORS.INVALID_CURSOR);
  }
}
