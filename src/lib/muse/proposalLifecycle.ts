import type { Proposal } from "./service";
import { proposalArtistId } from "./reviewPresentation";

// One profile proposal contains distinct protected actions, never old attempts
// presented as interchangeable versions. Publication/deletion stay explicit.
export function proposalLane(p: Proposal) {
  const target = p.kind === "biographies" && p.action === "create" ? String(p.patch.locale) : p.recordId;
  return `${proposalArtistId(p)}:${p.kind}:${target}:${p.action}`;
}
export function currentProposals(rows: Proposal[]) {
  const current = new Map<string, Proposal>();
  for (const p of rows) if (p.status === "requested") current.set(proposalLane(p), p);
  return [...current.values()];
}
export type ReviewHistoryEntry = Pick<Proposal, "id" | "kind" | "action" | "reason" | "createdAt"> & { status: string };
export function proposalHistory(rows: Proposal[]): ReviewHistoryEntry[] {
  const currentIds = new Set(currentProposals(rows).map(p => p.id));
  return rows.filter(p => !currentIds.has(p.id)).map(p => ({ id: p.id, kind: p.kind, action: p.action, reason: p.reason, createdAt: p.createdAt, status: p.status === "requested" ? "superseded" : p.status })).reverse();
}
