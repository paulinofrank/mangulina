import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdminApiRole } from "@/lib/adminApiAuth";
import { canReviewMuseChanges } from "@/lib/adminAccess";
import { assertMuseReviewRequest } from "@/lib/muse/config";
import { getMuseService } from "@/lib/muse/localStore";
import { refreshApprovedMuseArtists } from "@/lib/muse/revalidation";
import { revalidateHomepageData } from "@/lib/homepageCache";
import { revalidateEditorialDocumentOwner } from "@/lib/editorial/revalidation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };
async function owner(request: Request) {
  assertMuseReviewRequest(request);
  const auth = await requireAdminApiRole("owner");
  if (auth.response) return auth;
  if (!canReviewMuseChanges(auth.user, auth.profile)) {
    return { ...auth, response: NextResponse.json({ ok: false, error: "Only the configured human owner can review Muse changes." }, { status: 403, headers }) };
  }
  return auth;
}
export async function GET(request: Request) {
  try {
    const auth = await owner(request);
    if (auth.response) return auth.response;
    const photoId = new URL(request.url).searchParams.get("photo");
    if (photoId) {
      const id = z.uuid().parse(photoId);
      const output = await getMuseService().photoPreview(id, new URL(request.url).searchParams.get("revision") ?? undefined);
      return new Response(new Uint8Array(output), { headers: { ...headers, "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" } });
    }
    const params = new URL(request.url).searchParams;
    if (params.has("preview")) {
      const artistId = z.uuid().parse(params.get("preview"));
      const proposalId = params.get("request") ? z.uuid().parse(params.get("request")) : undefined;
      const locale = z.enum(["en", "es"]).parse(params.get("locale") ?? "en");
      return NextResponse.json({ ok: true, preview: await getMuseService().reviewPreview(artistId, proposalId, locale) }, { headers });
    }
    return NextResponse.json({ ok: true, ...await getMuseService().reviewWorkspace() }, { headers });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : "Unable to load Muse review." }, { status: 400, headers });
  }
}
const reviewSchema = z.object({
  id: z.uuid(), expectedProposalRevision: z.string().regex(/^[0-9a-f]{64}$/),
  resolution: z.enum(["approve", "reject"]), expandedScope: z.boolean(),
}).strict();
export async function POST(request: Request) {
  try {
    const auth = await owner(request);
    if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ ok: false, error: "Owner authentication required." }, { status: 401, headers });
    if (Number(request.headers.get("content-length") ?? 0) > 8192) return NextResponse.json({ ok: false, error: "Review request is too large." }, { status: 413, headers });
    const body = await request.json();
    const args = body?.mode === "working_draft" ? null : reviewSchema.parse(body);
    const result = args
      ? await getMuseService().review(args.id, args.expectedProposalRevision, args.resolution, auth.user.id, args.expandedScope)
      : await getMuseService().reviewWorkingDraft(body, auth.user.id);
    const biographyOwnerId = result.outcome === "executed" ? result.biographyOwnerArtistId : undefined;
    // Biography publication runs in this Next request: no authenticated HTTP
    // round-trip or shared directory/portfolio invalidation is needed.
    const refresh = biographyOwnerId
      ? { status: "refreshed" as "refreshed" | "pending" | "skipped", artists: result.refreshArtists }
      : await refreshApprovedMuseArtists(result.outcome === "executed" ? result.refreshArtists : []);
    if (biographyOwnerId) {
      try { await revalidateEditorialDocumentOwner(biographyOwnerId); }
      catch { refresh.status = "pending"; }
    }
    if (result.outcome === "executed" && result.photoApplied && result.refreshArtists.length > 0) {
      // Preserve the existing admin photo flow's homepage-image freshness, only
      // after an owner-approved public photo commits. No catalog-wide refresh.
      try { revalidateHomepageData(); }
      catch { refresh.status = "pending"; }
    }
    return NextResponse.json({ ok: true, ...result, refresh }, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Review failed.";
    return NextResponse.json({ ok: false, error: message }, { status: message.includes("conflict") ? 409 : 400, headers });
  }
}
