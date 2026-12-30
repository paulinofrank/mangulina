import { formatDurationMilliseconds } from "@/lib/artistPortfolioPresentation";
import { resolveSeoLocale, type SeoLocale } from "@/lib/seo";
import { workSongSlug } from "@/lib/songIdentity";
import { absoluteUrl, breadcrumbSchema } from "@/lib/structuredData";
import type { SongContext } from "@/lib/queries/songCatalog";
import type { RawCredit } from "@/lib/queries/songs";

export type WorkRecordingCardFacts = {
  releaseTitle: string | null;
  releaseSlug: string | null;
  releaseYear: number | null;
  durationLabel: string | null;
};

/**
 * Translate ISO-639-1 / ISO-639-2/3 language codes (e.g. "es", "spa", "en")
 * to localized display names, falling back cleanly to the trimmed code.
 */
export function formatLanguageName(
  code: string | null | undefined,
  locale: SeoLocale | string = "en",
): string | null {
  const trimmed = code?.trim();
  if (!trimmed) return null;

  const resolvedLocale = resolveSeoLocale(locale);
  try {
    const displayNames = new Intl.DisplayNames([resolvedLocale], { type: "language" });
    const localized = displayNames.of(trimmed);
    if (!localized || localized.toLowerCase() === trimmed.toLowerCase()) {
      return trimmed;
    }
    return localized.charAt(0).toLocaleUpperCase(resolvedLocale) + localized.slice(1);
  } catch {
    return trimmed;
  }
}

/**
 * Extract unique credited composer names from existing work credits.
 * Prefers explicit `composer` credits; falls back to `songwriter` when none exist.
 */
export function extractComposerNames(workCredits: readonly RawCredit[] | null | undefined): string[] {
  if (!workCredits?.length) return [];

  const collectByRoles = (roles: Set<string>) => {
    const seen = new Set<string>();
    const names: string[] = [];
    for (const credit of workCredits) {
      const normalizedRole = credit.role?.trim().toLowerCase().replace(/[\s-]+/g, "_") ?? "";
      if (!roles.has(normalizedRole)) continue;
      const name = credit.display_name?.trim();
      if (!name) continue;
      const key = name.toLocaleLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
    return names;
  };

  const composers = collectByRoles(new Set(["composer"]));
  if (composers.length > 0) return composers;
  return collectByRoles(new Set(["songwriter"]));
}

function formatNameList(names: readonly string[], locale: SeoLocale): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) {
    return locale === "es" ? `${names[0]} y ${names[1]}` : `${names[0]} & ${names[1]}`;
  }
  if (names.length === 3) {
    return locale === "es"
      ? `${names[0]}, ${names[1]} y ${names[2]}`
      : `${names[0]}, ${names[1]} & ${names[2]}`;
  }
  return locale === "es"
    ? `${names[0]}, ${names[1]} y otros`
    : `${names[0]}, ${names[1]} & others`;
}

export function buildWorkSeoMetadata(
  context: SongContext | null,
  cleanSlug: string,
  rawLocale: SeoLocale | string,
  fallbackTitle: string,
  fallbackDescription: string,
) {
  const locale = resolveSeoLocale(rawLocale);
  const work = context?.work;

  if (!work) {
    return {
      title: fallbackTitle,
      description: fallbackDescription,
      path: `/songs/${cleanSlug}`,
      locale,
      noIndex: true,
    };
  }

  const composers = extractComposerNames(context.work_credits);
  const composerList = formatNameList(composers, locale);
  const canonicalPath = `/songs/${workSongSlug(work)}`;

  const title =
    locale === "es"
      ? composerList
        ? `${work.title} - Composición de ${composerList}`
        : `${work.title} - Composición`
      : composerList
        ? `${work.title} - Composition by ${composerList}`
        : `${work.title} - Composition`;

  const description =
    locale === "es"
      ? composerList
        ? `Composición «${work.title}» de ${composerList} en la Base de Datos de Música Dominicana. Explora sus grabaciones documentadas, créditos e historial de lanzamientos.`
        : `Composición «${work.title}» en la Base de Datos de Música Dominicana. Explora sus grabaciones documentadas, créditos e historial de lanzamientos.`
      : composerList
        ? `Composition "${work.title}" by ${composerList} in the Dominican Music Database. Explore documented recordings, credits and release history.`
        : `Composition "${work.title}" in the Dominican Music Database. Explore documented recordings, credits and release history.`;

  return {
    title,
    description,
    path: canonicalPath,
    locale,
    noIndex: false,
  };
}

export function buildWorkStructuredData(
  context: SongContext,
  rawLocale: SeoLocale | string,
  labels: { home: string; songs: string },
) {
  const locale = resolveSeoLocale(rawLocale);
  const work = context.work;
  if (!work) return [];

  const workPath = `/songs/${workSongSlug(work)}`;
  const compositionSchema = {
    "@context": "https://schema.org",
    "@type": "MusicComposition",
    name: work.title,
    url: absoluteUrl(workPath, locale),
    inLanguage: work.language ?? undefined,
    recordedAs: context.recordings.map((recording) => ({
      "@type": "MusicRecording",
      name: recording.title,
      url: absoluteUrl(`/songs/${recording.slug ?? recording.id}`, locale),
    })),
  };

  const breadcrumbs = breadcrumbSchema(
    [
      { name: labels.home, path: "/" },
      { name: labels.songs, path: "/songs" },
      { name: work.title, path: workPath },
    ],
    locale,
  );

  return [compositionSchema, breadcrumbs];
}

/**
 * Derive release, release year, and duration display facts for a recording card
 * strictly from fields already present on the SongContext recording entry.
 */
export function getWorkRecordingCardFacts(
  recording: SongContext["recordings"][number],
): WorkRecordingCardFacts {
  const primaryAppearance = recording.appearances?.[0] ?? null;
  const releaseTitle = primaryAppearance?.title?.trim() || null;
  const releaseSlug = primaryAppearance?.slug?.trim() || null;
  // The projection's recording.year can fall back to recording_year. It cannot
  // establish a release date, or the date of this particular appearance.
  const releaseYear = primaryAppearance?.year ?? null;
  const durationLabel = formatDurationMilliseconds(recording.duration);

  return {
    releaseTitle,
    releaseSlug,
    releaseYear,
    durationLabel,
  };
}
