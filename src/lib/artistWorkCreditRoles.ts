export const ARTIST_WORK_CREDIT_ROLES = [
  "composer",
  "songwriter",
  "lyricist",
  "writer",
  "producer",
  "co_producer",
  "executive_producer",
  "arranger",
  "orchestrator",
  "conductor",
  "engineer",
  "recording_engineer",
  "mixing_engineer",
  "mix_engineer",
  "mixing",
  "mastering_engineer",
  "mastering",
  "beat_programmer",
  "remixer",
  "instrumentalist",
  "pianist",
  "guitar",
  "bass",
  "drums",
  "backing_vocalist",
] as const;

const allowedRoles = new Set<string>(ARTIST_WORK_CREDIT_ROLES);
const roleOrder = new Map<string, number>(
  ARTIST_WORK_CREDIT_ROLES.map((role, index) => [role, index]),
);

export const RECORDING_PERFORMER_ROLES = [
  "lead_performer",
  "performer",
  "featured_performer",
  "guest_performer",
  "vocalist",
  "featured_artist",
] as const;

// Historical performer rows with a documented instrument describe session
// musicians, so they do not establish headline billing or self-performance.
export const RECORDING_BILLED_PERFORMER_FILTER =
  "role.neq.performer,metadata->>instrument.is.null,metadata->>instrument.not.in.(piano,accordion)";

export function normalizeArtistWorkCreditRole(role: string): string {
  const normalized = role.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return ["guitar", "bass", "drums"].includes(normalized) ? "instrumentalist" : normalized;
}

// Some historical instrumental credits used the general performer role.
export function normalizeArtistRecordingCreditRole(role: string, metadata: unknown): string {
  const normalized = normalizeArtistWorkCreditRole(role);
  const instrument = metadata && typeof metadata === "object" && "instrument" in metadata
    ? metadata.instrument : null;
  return normalized === "performer" && (instrument === "piano" || instrument === "accordion")
    ? "instrumentalist" : normalized;
}

export function isArtistWorkCreditRole(role: string): boolean {
  return allowedRoles.has(normalizeArtistWorkCreditRole(role));
}

export function compareArtistWorkCreditRoles(a: string, b: string): number {
  const normalizedA = normalizeArtistWorkCreditRole(a);
  const normalizedB = normalizeArtistWorkCreditRole(b);
  return (
    (roleOrder.get(normalizedA) ?? Number.MAX_SAFE_INTEGER) -
      (roleOrder.get(normalizedB) ?? Number.MAX_SAFE_INTEGER) ||
    normalizedA.localeCompare(normalizedB)
  );
}
