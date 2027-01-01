import { requireAdminUser } from "@/lib/auth";
import { canReviewMuseChanges, getAdminAccessProfile } from "@/lib/adminAccess";
import { MuseReviewAccessProvider } from "@/components/admin/MuseReviewAccess";

export default async function AdminArtistsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireAdminUser();
  const profile = await getAdminAccessProfile(user);

  return <MuseReviewAccessProvider value={canReviewMuseChanges(user, profile)}>{children}</MuseReviewAccessProvider>;
}
