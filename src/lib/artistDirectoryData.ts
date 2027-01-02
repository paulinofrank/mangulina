import type { ArtistBrowseRole } from "@/components/artists/ArtistDirectory";
import { unstable_cache } from "next/cache";
import type { FilteredArtistGenreOptions } from "@/lib/artistGenreOptions";
import {
  ARTIST_DIRECTORY_ITEMS_PER_PAGE,
  ARTIST_LIST_SELECT,
  getArtistBrowseRoles,
  type ArtistDirectoryInitialData,
} from "@/lib/artistDirectoryShared";
import { getSupabaseClient } from "@/lib/supabase";
import {
  PUBLIC_ARTIST_DIRECTORY_CACHE_TAG,
  PUBLIC_ARTIST_DIRECTORY_REVALIDATE_SECONDS,
} from "@/lib/publicCatalogCache";
import type { Artist } from "@/types/music";

type ArtistDirectoryQueryOptions = {
  searchParams?: Record<string, string | string[] | undefined>;
  role?: ArtistBrowseRole;
  fixedContext?: "secular" | "christian";
  filteredGenreOptions?: FilteredArtistGenreOptions;
  fixedProvince?: string;
  fixedArtistStatus?: "legend" | "emerging";
  rankedArtistIds?: string[];
  fixedArtistTypes?: string[];
  fixedOrFilter?: string;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function quotePostgrestValue(value: string) {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function buildGenreMatchFilter(values: string[]) {
  return values
    .flatMap((value) => {
      const quoted = quotePostgrestValue(value);
      return [`primary_genre.eq.${quoted}`, `genres.cs.{${quoted}}`];
    })
    .join(",");
}

function toSearchParamsString(searchParams?: Record<string, string | string[] | undefined>) {
  const params = new URLSearchParams();

  Object.entries(searchParams ?? {}).forEach(([key, value]) => {
    const firstValue = firstParam(value);
    if (firstValue) params.set(key, firstValue);
  });

  params.sort();

  return params.toString();
}

export function createArtistDirectoryInitialDataKey({
  searchParams,
  role,
  fixedContext,
  filteredGenreOptions,
  fixedProvince,
  fixedArtistStatus,
  rankedArtistIds,
  fixedArtistTypes,
  fixedOrFilter,
}: ArtistDirectoryQueryOptions) {
  const params = new URLSearchParams(toSearchParamsString(searchParams));
  const currentPage = Number.parseInt(params.get("page") ?? "1", 10) || 1;
  const tag = params.get("tag");
  const genreFilter =
    params.get("genre") ??
    (params.get("classical") === "1" || tag === "classical" ? "classical" : null);
  const subgenreFilter = params.get("subgenre");
  const province = fixedProvince ?? params.get("province") ?? params.get("region");
  // Must match the default in ArtistDirectory.tsx, or the server page is sorted
  // differently and the client discards it and fetches again.
  const sort = params.get("sort") ?? "name";
  const artistStatuses = fixedArtistStatus ? [fixedArtistStatus] : [];
  const genreOptions = filteredGenreOptions?.genres ?? [];
  const subgenreOptions = filteredGenreOptions?.subgenres ?? [];

  return [
    params.toString(),
    currentPage,
    role ?? "",
    fixedContext ?? "",
    artistStatuses.join(","),
    genreFilter ?? "",
    subgenreFilter ?? "",
    params.get("occupation") ?? "",
    params.get("instrument") ?? "",
    province ?? "",
    sort,
    params.get("letter") ?? "",
    rankedArtistIds?.join(",") ?? "",
    fixedArtistTypes ? [...fixedArtistTypes].sort().join(",") : "",
    fixedOrFilter ?? "",
    genreOptions.map((item) => `${item.id}:${item.slug ?? item.name}`).join("|"),
    subgenreOptions.map((item) => `${item.id}:${item.name}`).join("|"),
  ].join("::");
}

async function loadArtistDirectoryInitialData(
  options: ArtistDirectoryQueryOptions,
): Promise<ArtistDirectoryInitialData> {
  const supabase = getSupabaseClient();
  const params = new URLSearchParams(toSearchParamsString(options.searchParams));
  const currentPage = Number.parseInt(params.get("page") ?? "1", 10) || 1;
  const from = (currentPage - 1) * ARTIST_DIRECTORY_ITEMS_PER_PAGE;
  const to = from + ARTIST_DIRECTORY_ITEMS_PER_PAGE - 1;
  const tag = params.get("tag");
  const genreFilter =
    params.get("genre") ??
    (params.get("classical") === "1" || tag === "classical" ? "classical" : null);
  const subgenreFilter = params.get("subgenre");
  const occupationFilter = params.get("occupation");
  const instrumentFilter = params.get("instrument");
  const province = options.fixedProvince ?? params.get("province") ?? params.get("region");
  // Must match the default in ArtistDirectory.tsx, or the server page is sorted
  // differently and the client discards it and fetches again.
  const sort = params.get("sort") ?? "name";
  const artistStatuses = options.fixedArtistStatus ? [options.fixedArtistStatus] : [];
  const genreOptions = options.filteredGenreOptions?.genres ?? [];
  const subgenreOptions = options.filteredGenreOptions?.subgenres ?? [];

  let query = supabase
    .from("artists")
    .select(ARTIST_LIST_SELECT, { count: "exact" })
    .eq("status", "published");

  const search = params.get("search");
  if (search) query = query.ilike("name", `%${search}%`);
  if (options.role) query = query.in("primary_role", getArtistBrowseRoles(options.role));
  if (options.fixedArtistTypes?.length) query = query.in("type", options.fixedArtistTypes);
  if (options.fixedContext) query = query.contains("artist_tags", [options.fixedContext]);
  if (options.fixedOrFilter) query = query.or(options.fixedOrFilter);
  if (artistStatuses.length === 1) query = query.contains("artist_tags", [artistStatuses[0]]);
  if (genreFilter) {
    const option = genreOptions.find((item) => (item.slug || item.name) === genreFilter);
    if (options.role === "singer") {
      query = query.in("primary_genre", option?.matchValues?.length ? option.matchValues : [genreFilter]);
    } else {
      query = option?.matchValues?.length
        ? query.or(buildGenreMatchFilter(option.matchValues))
        : query.eq("primary_genre", genreFilter);
    }
  }
  if (subgenreFilter) {
    const option = subgenreOptions.find((item) => item.name === subgenreFilter);
    query = option?.matchValues?.length
      ? query.or(buildGenreMatchFilter(option.matchValues))
      : query.contains("genres", [subgenreFilter]);
  }
  if (occupationFilter) query = query.filter("occupations", "cs", JSON.stringify([occupationFilter]));
  if (instrumentFilter) query = query.contains("instruments", [instrumentFilter]);
  if (province) query = query.eq("province", province);

  const response = options.rankedArtistIds?.length
    ? await query.in("id", options.rankedArtistIds)
    : await query
        .order(sort === "name" ? "name" : "views", {
          ascending: sort === "name",
        })
        .range(from, to);

  if (response.error) {
    console.error("Unable to load public artist directory data", {
      code: response.error.code,
      message: response.error.message,
      details: response.error.details,
      hint: response.error.hint,
      role: options.role ?? null,
      fixedContext: options.fixedContext ?? null,
      fixedProvince: options.fixedProvince ?? null,
      fixedArtistStatus: options.fixedArtistStatus ?? null,
      fixedArtistTypes: options.fixedArtistTypes ?? null,
      page: currentPage,
    });
    // Throw instead of returning an empty list: this runs inside
    // unstable_cache, so an empty result would be served for the whole TTL.
    throw new Error("Public artist directory data could not be loaded.");
  }

  const loadedArtists = ((response.data ?? []) as unknown) as Artist[];
  if (options.rankedArtistIds?.length) {
    const rank = new Map(options.rankedArtistIds.map((id, index) => [id, index]));
    loadedArtists.sort(
      (left, right) =>
        (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
        (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER),
    );
  }

  return {
    artists: options.rankedArtistIds?.length ? loadedArtists.slice(from, to + 1) : loadedArtists,
    totalCount: options.rankedArtistIds?.length ? loadedArtists.length : response.count ?? 0,
    cacheKey: createArtistDirectoryInitialDataKey(options),
  };
}

export const getArtistDirectoryInitialData = unstable_cache(
  loadArtistDirectoryInitialData,
  // v4: the singers and rappers directory filters by primary genre.
  ["public-artist-directory-initial-data-v4"],
  {
    revalidate: PUBLIC_ARTIST_DIRECTORY_REVALIDATE_SECONDS,
    tags: [PUBLIC_ARTIST_DIRECTORY_CACHE_TAG],
  },
);
