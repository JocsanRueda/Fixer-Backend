import { ROLES } from "./auth.const.js";
import { Role } from "./types/auth-user.js";

export function isRole(value: string): value is Role {
  return ROLES.some((role) => role === value);
}
