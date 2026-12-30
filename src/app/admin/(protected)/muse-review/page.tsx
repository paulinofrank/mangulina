import { getTranslations } from "next-intl/server";
import { requireAdminApiRole } from "@/lib/adminApiAuth";
import { canReviewMuseChanges } from "@/lib/adminAccess";
import { notFound } from "next/navigation";
import MuseReview from "@/components/admin/MuseReview";

export const dynamic = "force-dynamic";
export default async function MuseReviewPage() {
  const auth = await requireAdminApiRole("owner");
  if (auth.response || !canReviewMuseChanges(auth.user, auth.profile)) notFound();
  const t = await getTranslations("museReview");
  return <main className="mx-auto max-w-5xl space-y-6 p-6">
    <h1 className="text-2xl font-semibold">{t("title")}</h1>
    <p>{t("description")}</p>
    <MuseReview />
  </main>;
}
