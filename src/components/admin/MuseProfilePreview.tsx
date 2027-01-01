"use client";

import { useTranslations } from "next-intl";
import ArtistFactsCard from "@/components/organisms/ArtistFactsCard";
import ArtistImage from "@/components/atoms/ArtistImage";
import BioText from "@/components/molecules/BioText";
import EditorialDocumentRenderer from "@/components/editorial/EditorialDocumentRenderer";
import { getArtistImageUrlIfAvailable } from "@/utils/getArtistImageUrl";
import type { ReviewPreview } from "@/lib/muse/reviewPresentation";

export default function MuseProfilePreview({ preview }: { preview: ReviewPreview }) {
  const t = useTranslations("museReview");
  const { artist, biography } = preview;
  const imageUrl = preview.photoProposalId ? `/api/admin/muse-review?photo=${encodeURIComponent(preview.photoProposalId)}${preview.photoRevision ? `&revision=${encodeURIComponent(preview.photoRevision)}` : ""}` : getArtistImageUrlIfAvailable(artist);
  return <div className="grid min-w-0 gap-8 p-5 sm:p-8 xl:grid-cols-[230px_minmax(0,1fr)]">
    <aside className="min-w-0 space-y-6">
      <div className="relative mx-auto aspect-square w-full max-w-64 overflow-hidden rounded-xl bg-gray-100 ring-1 ring-black/5">
        <ArtistImage imageUrl={imageUrl} name={artist.name} sizes="256px" />
      </div>
      <div><h2 className="text-3xl font-bold tracking-tight text-(--color-flagblue)">{artist.name}</h2>
        {artist.stage_name && artist.stage_name !== artist.name && <p className="mt-1 text-sm text-gray-500">{artist.stage_name}</p>}
      </div>
      <ArtistFactsCard artist={artist} shareUrl="" hideShare />
    </aside>
    <section className="min-w-0" aria-label={t("biography")}>
      <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-gray-100 pb-4">
        <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-(--color-wikicrimson)">{t("biography")}</h3>
        <span className="text-xs text-gray-400">· {biography.locale === "es" ? "Español" : "English"}</span>
        {biography.status === "draft" && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs text-amber-800">{t("draftBiography")}</span>}
      </div>
      {biography.status === "draft" && <p className="mb-5 rounded-lg bg-amber-50/70 p-3 text-sm text-amber-900">{t("draftBiographyNote")}</p>}
      {biography.document ? <EditorialDocumentRenderer resolvedDocument={biography.document} /> : biography.legacy ? <BioText bio={biography.legacy} /> : <p className="py-8 text-sm text-gray-400">{t("noBiography")}</p>}
    </section>
  </div>;
}
