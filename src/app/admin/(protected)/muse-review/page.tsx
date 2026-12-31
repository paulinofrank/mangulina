import { getTranslations } from "next-intl/server";
import { requireAdminApiRole } from "@/lib/adminApiAuth";
import { canReviewMuseChanges } from "@/lib/adminAccess";
import { notFound } from "next/navigation";
import MuseReview from "@/components/admin/MuseReview";
import Link from "next/link";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };
export default async function MuseReviewPage() {
  const auth = await requireAdminApiRole("owner");
  if (auth.response || !canReviewMuseChanges(auth.user, auth.profile)) notFound();
  const t = await getTranslations("museReview");
  return <main className="min-h-screen bg-gray-50 px-5 pb-10 pt-8 font-sans text-gray-900 sm:px-6 sm:pb-12 sm:pt-10">
    <div className="mx-auto max-w-7xl space-y-6">
    <header className="rounded-xl border border-black/5 bg-white p-6 shadow-sm sm:p-8">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.22em] text-(--color-wikicrimson)">{t("workspace")}</p>
          <h1 className="mt-3 text-3xl font-black uppercase tracking-tight text-(--color-flagblue) sm:text-4xl">{t("title")}</h1>
          <p className="mt-4 max-w-3xl text-sm leading-relaxed text-gray-600 sm:text-base">{t("description")}</p>
        </div>
        <Link href="/admin" prefetch={false} className="inline-flex w-fit shrink-0 items-center rounded-lg border border-(--color-wikicrimson)/25 bg-white px-4 py-2 text-xs font-medium uppercase tracking-[0.18em] text-(--color-wikicrimson) shadow-sm transition hover:border-(--color-wikicrimson) hover:bg-(--color-wikicrimson) hover:text-white">{t("backToAdmin")}</Link>
      </div>
    </header>
    <MuseReview />
    </div>
  </main>;
}
