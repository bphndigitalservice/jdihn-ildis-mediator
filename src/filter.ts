import type { Config } from "./config";
import type { ForwarderEvent } from "./types";

export function shouldIngest(event: ForwarderEvent, config: Config): boolean {
  if (config.allowedSourceNames.length === 0) {
    return false;
  }
  if (
    config.allowedInstitutionIds.length === 0 &&
    config.allowedExternalInstitutionIds.length === 0
  ) {
    return false;
  }
  if (!config.allowedSourceNames.includes(event.source_name)) {
    return false;
  }
  if (!jenisAllowed(event.document.jenis, config.allowedJenis)) {
    return false;
  }
  return institutionAllowed(event, config);
}

function jenisAllowed(jenis: string | undefined, allowedJenis: string[]): boolean {
  if (jenis === undefined) {
    return false;
  }
  const needle = jenis.toLowerCase();
  return allowedJenis.some((allowed) => allowed.toLowerCase() === needle);
}

function institutionAllowed(event: ForwarderEvent, config: Config): boolean {
  if (event.institution_id !== undefined && config.allowedInstitutionIds.includes(event.institution_id)) {
    return true;
  }
  return (
    event.external_institution_id !== undefined &&
    config.allowedExternalInstitutionIds.includes(event.external_institution_id)
  );
}
