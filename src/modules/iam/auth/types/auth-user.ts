import { ROLES } from "../auth.const.js";

export type Role = (typeof ROLES)[number];

export type AuthenticatedUser = {
  id: string;
  roles: Role[];
};
