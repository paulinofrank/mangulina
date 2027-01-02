import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import ArtistDirectory from "@/components/artists/ArtistDirectory";
import { getArtistDirectoryInitialData } from "@/lib/artistDirectoryData";
import {
  getPublishedProvinceBySlug,
  isBornAbroadProvince,
} from "@/lib/provinces";
import { createPageMetadata } from "@/lib/seo";

type ProvincePageProps = {
  params: Promise<{ slug: string; locale: string }>;
};

// Same shape as /artists: the HTML no longer depends on searchParams, and
// ArtistDirectory applies filters and pages in the browser. Artist mutations
// invalidate this through PUBLIC_ARTIST_DIRECTORY_CACHE_TAG, so the TTL is a
// fallback. Literal required by Next.js.
export const revalidate = 86400;

// Nothing is queried at build time; each province is cached on first visit.
export function generateStaticParams() {
  return [];
}

export async function generateMetadata({ params }: ProvincePageProps): Promise<Metadata> {
  const { slug, locale } = await params;
  const province = await getPublishedProvinceBySlug(slug);
  if (!province) return {};
  const t = await getTranslations({ locale, namespace: "artistDirectory" });
  const bornAbroad = isBornAbroadProvince(province.name);

  return createPageMetadata({
    title: bornAbroad
      ? t("abroadMetadataTitle")
      : t("provinceMetadataTitle", { province: province.name }),
    description: bornAbroad
      ? t("abroadMetadataDescription")
      : t("provinceMetadataDescription", { province: province.name }),
    path: `/provinces/${province.slug}`,
    locale,
  });
}

export default async function ProvinceArtistsPage({ params }: ProvincePageProps) {
  const { slug, locale } = await params;
  setRequestLocale(locale);
  const province = await getPublishedProvinceBySlug(slug);
  if (!province) notFound();
  // Artists born outside the country share this page, but "Nacido en el
  // Exterior" is not a province, so it gets its own wording.
  const bornAbroad = isBornAbroadProvince(province.name);

  const t = await getTranslations("artistDirectory");
  const fixedArtistTypes = bornAbroad ? ["solo_artist"] : undefined;
  const initialData = await getArtistDirectoryInitialData({
    fixedProvince: province.name,
    fixedArtistTypes,
  });

  return (
    <ArtistDirectory
      path={`/provinces/${province.slug}`}
      heading={bornAbroad ? t("abroadHeading") : t("provinceHeading", { province: province.name })}
      mobileTitlePrefix={bornAbroad ? t("abroadMobilePrefix") : t("provinceMobilePrefix")}
      mobileTitleHighlight={bornAbroad ? t("abroadMobileHighlight") : province.name}
      intro={bornAbroad ? t("abroadIntro") : t("provinceIntro", { province: province.name })}
      fixedProvince={province.name}
      fixedArtistTypes={fixedArtistTypes}
      showProvinceSelector
      hideGenreFilter
      initialData={initialData}
    />
  );
}
