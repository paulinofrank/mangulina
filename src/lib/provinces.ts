import { unstable_cache } from "next/cache";

import {
  PUBLIC_ARTIST_DIRECTORY_CACHE_TAG,
  PUBLIC_ARTIST_DIRECTORY_REVALIDATE_SECONDS,
} from "@/lib/publicCatalogCache";
import { getSupabaseClient } from "@/lib/supabase";
import { isValidProvinceName, provinceToSlug } from "@/lib/provinceSlug";

const PAGE_SIZE = 1000;

export type PublishedProvince = {
  name: string;
  slug: string;
  count: number;
};

export { isBornAbroadProvince } from "@/lib/provinceSlug";

async function loadPublishedProvinces(): Promise<PublishedProvince[]> {
  const supabase = getSupabaseClient();
  const counts = new Map<string, number>();

  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("artists")
      .select("province")
      .eq("status", "published")
      .not("province", "is", null)
      .range(from, from + PAGE_SIZE - 1);

    if (error) throw new Error(`Unable to load published provinces: ${error.message}`);

    const page = (data ?? []) as Array<{ province: string | null }>;
    for (const row of page) {
      const province = row.province?.trim();
      if (!isValidProvinceName(province)) continue;
      counts.set(province!, (counts.get(province!) ?? 0) + 1);
    }

    if (page.length < PAGE_SIZE) break;
  }

  return [...counts.entries()]
    .map(([name, count]) => ({ name, slug: provinceToSlug(name), count }))
    .filter((province) => province.slug)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getPublishedProvinces(): Promise<PublishedProvince[]> {
  try {
    return await loadPublishedProvinces();
  } catch (error) {
    console.error(error);
    return [];
  }
}

// Used by the cached province route. Errors must escape: an empty list would
// become a cached 404 for a real province. The tag lets an artist edit refresh
// a province that had no published artists when it was first requested.
const getCachedPublishedProvinces = unstable_cache(
  loadPublishedProvinces,
  ["published-provinces-v1"],
  {
    revalidate: PUBLIC_ARTIST_DIRECTORY_REVALIDATE_SECONDS,
    tags: [PUBLIC_ARTIST_DIRECTORY_CACHE_TAG],
  },
);

export async function getPublishedProvinceBySlug(slug: string) {
  const provinces = await getCachedPublishedProvinces();
  return provinces.find((province) => province.slug === slug) ?? null;
}
