import type { Config } from "./config";
import type { ForwarderEvent } from "./types";

export type AllowFilter = Pick<
  Config,
  "allowedSourceNames" | "allowedInstitutionIds" | "allowedExternalInstitutionIds"
>;

export function shouldIngest(event: ForwarderEvent, allow: AllowFilter): boolean {
  if (allow.allowedSourceNames.length === 0) {
    return false;
  }
  if (
    allow.allowedInstitutionIds.length === 0 &&
    allow.allowedExternalInstitutionIds.length === 0
  ) {
    return false;
  }
  if (!allow.allowedSourceNames.includes(event.source_name)) {
    return false;
  }
  return institutionAllowed(event, allow);
}

function institutionAllowed(event: ForwarderEvent, allow: AllowFilter): boolean {
  if (event.institution_id !== undefined && allow.allowedInstitutionIds.includes(event.institution_id)) {
    return true;
  }
  return (
    event.external_institution_id !== undefined &&
    allow.allowedExternalInstitutionIds.includes(event.external_institution_id)
  );
}
