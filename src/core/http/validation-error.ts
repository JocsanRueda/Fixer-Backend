import type { ValidationError } from "class-validator";
import { ApiException } from "./api-exception.js";
import { API_ERRORS } from "./api-error.const.js";

export function validationException(errors: ValidationError[]): ApiException {
  return new ApiException(...API_ERRORS.VALIDATION, toErrorDetails(errors));
}

function toErrorDetails(
  errors: ValidationError[],
  parentPath = "",
): { field: string; issue: string }[] {
  return errors.flatMap((error) => {
    const field = parentPath ? `${parentPath}.${error.property}` : error.property;
    const current = Object.values(error.constraints ?? {}).map((issue) => ({ field, issue }));
    return [...current, ...toErrorDetails(error.children ?? [], field)];
  });
}
