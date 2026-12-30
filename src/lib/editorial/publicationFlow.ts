/** Keep a committed save distinct from a failed cache refresh. Never replay the write. */
export async function saveAndRefreshEditorialDocument<T extends { ownerArtistId: string }>(
  save: () => Promise<T>,
  refreshOwner: (ownerArtistId: string) => Promise<void>,
) {
  const document = await save();
  try {
    await refreshOwner(document.ownerArtistId);
    return { document, refresh: { status: "refreshed" as const } };
  } catch {
    return { document, refresh: { status: "pending" as const } };
  }
}

export async function refreshBiographyOwnerPages(
  ownerArtistId: string,
  loadOwner: (id: string) => Promise<{ slug: string | null; status: string | null } | null>,
  refreshPages: (slug: string) => void,
) {
  const owner = await loadOwner(ownerArtistId);
  if (!owner) throw new Error("Biography refresh owner was not found.");
  if (owner.status !== "published") return;
  if (!owner.slug) throw new Error("Published biography owner has no slug.");
  refreshPages(owner.slug);
}
