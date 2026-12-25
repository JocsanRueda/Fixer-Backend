import { createHmac } from "node:crypto";

export function hashDni(dni: string, pepper: string) {
  return {
    numberHash: createHmac("sha256", pepper).update(`HN:DNI:${dni}`).digest("hex"),
    numberLast4: dni.slice(-4),
  };
}
