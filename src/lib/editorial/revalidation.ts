import "server-only";

import { createServiceRoleClient } from "@/lib/supabaseService";
import { revalidateArtistBiographyPages, revalidateArtistProfilePaths } from "@/lib/revalidateArtistProfile";
import { refreshBiographyOwnerPages } from "@/lib/editorial/publicationFlow";

export async function revalidateEditorialDocumentOwner(ownerArtistId: string) {
  const supabase = createServiceRoleClient();
  await refreshBiographyOwnerPages(ownerArtistId, async (id) => {
    const { data, error } = await supabase.from("artists").select("slug,status").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  }, revalidateArtistBiographyPages);
}

export async function revalidateEditorialDocumentsReferencingArtist(targetArtistId: string) {
  const supabase = createServiceRoleClient();
  const { data: references } = await supabase
    .from("editorial_entity_references")
    .select("editorial_document:editorial_documents!inner(owner_artist_id)")
    .eq("target_artist_id", targetArtistId);
  const ownerIds = [...new Set((references ?? []).flatMap((row) => {
    const document = Array.isArray(row.editorial_document)
      ? row.editorial_document[0]
      : row.editorial_document;
    return document?.owner_artist_id ? [document.owner_artist_id] : [];
  }))];
  if (!ownerIds.length) return;
  const { data: owners } = await supabase.from("artists").select("id,slug").in("id", ownerIds);
  for (const owner of owners ?? []) if (owner.slug) revalidateArtistProfilePaths(owner.slug, owner.id);
}
