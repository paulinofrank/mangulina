// src/app/admin/page.tsx
"use client";

import Image from "next/image";
import { isCollectiveArtist, newArtistWorkspaceDefaults, type ArtistWorkspace } from "@/lib/adminArtistWorkspace";
import Link from "next/link";
import { BookOpenText, UserRound } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { artistInstrumentOptions, type InstrumentOption } from "@/lib/instrumentCatalog";
import {
  buildArtistWrite,
  changedArtistFields,
  nullable,
  parseCsv,
  slugify,
  type ArtistForm,
  type ArtistStatus,
  type ArtistWrite,
} from "@/lib/adminArtistWrite";
import { usePathname } from "next/navigation";
import type { FormEvent } from "react";
import { DOMINICAN_PROVINCES } from "@/lib/artistDirectoryShared";
import { getSupabaseClient } from "@/lib/supabase";
import {
  formatArtistRelationshipType,
  formatRelationshipYears,
  type ArtistRelationship,
  type ArtistRelationshipType,
} from "@/lib/artistRelationships";
import type { Artist } from "@/types/music";
import { getArtistImageUrlIfAvailable } from "@/utils/getArtistImageUrl";
import { extractYouTubeVideoId } from "@/utils/youtube";
import ArtistBiographyEditor from "@/components/admin/editorial/ArtistBiographyEditor";
import ArtistFamilyRelationshipsManager from "@/components/admin/ArtistFamilyRelationshipsManager";
import { normalizeSearchText, rankSearchText } from "@/lib/searchRanking";
import { readApiJson } from "@/lib/clientApiResponse";
import { useMuseReviewAccess } from "@/components/admin/MuseReviewAccess";

type AdminArtist = Artist & {
  sort_name?: string | null;
  slug?: string | null;
  type?: string | null;
  primary_role?: string | null;
  primary_genre?: string | null;
  status?: ArtistStatus | string | null;
  first_name?: string | null;
  middle_name?: string | null;
  last_name?: string | null;
  second_last_name?: string | null;
  stage_name?: string | null;
  date_of_birth?: string | null;
  birth_year?: number | null;
  date_of_death?: string | null;
  death_year?: number | null;
  formation_year?: number | null;
  dissolution_year?: number | null;
  birth_place?: string | null;
  province?: string | null;
  website?: string | null;
  facebook?: string | null;
  instagram?: string | null;
  youtube?: string | null;
  spotify?: string | null;
  occupations?: string[] | Record<string, unknown> | null;
  instruments?: string[] | null;
  genres?: string[] | null;
  artist_tags?: string[] | null;
  aliases?: string[] | null;
  gender?: string | null;
  disambiguation?: string | null;
  ended?: boolean | null;
  wikidata_id?: string | null;
};


type AdminArtistMedia = {
  id: string;
  artist_id: string;
  media_type: string;
  title: string;
  url: string;
  platform: string;
  external_id: string | null;
  thumbnail_url: string | null;
  published_date: string | null;
  youtube_channel_id: string | null;
  youtube_channel_name: string | null;
  youtube_channel_url: string | null;
  youtube_channel_avatar_url: string | null;
  youtube_metadata_fetched_at: string | null;
  is_official: boolean;
  is_featured: boolean;
  display_order: number;
  notes: string | null;
};

type ArtistMediaForm = {
  media_type: string;
  title: string;
  url: string;
  platform: string;
  external_id: string;
  thumbnail_url: string;
  published_date: string;
  youtube_channel_id: string;
  youtube_channel_name: string;
  youtube_channel_url: string;
  youtube_channel_avatar_url: string;
  youtube_metadata_fetched_at: string;
  is_official: boolean;
  is_featured: boolean;
  display_order: string;
  notes: string;
};

type AdminWriteResponse = {
  ok: boolean;
  id?: string;
  artistId?: string;
  error?: string;
  code?: string;
};

type ArtistImageAuthorizationResponse = AdminWriteResponse & {
  bucket?: string;
  objectPath?: string;
  token?: string;
};

type ArtistImageFinalizationResponse = AdminWriteResponse & {
  imageUpdatedAt?: string;
};

const MAX_ARTIST_IMAGE_BYTES = 25 * 1024 * 1024;
const ARTIST_IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

type ArtistMediaListResponse = {
  ok: boolean;
  media?: AdminArtistMedia[];
  error?: string;
};

type YouTubeMetadata = {
  title: string | null;
  thumbnail_url: string | null;
  published_date: string | null;
  youtube_channel_id: string | null;
  youtube_channel_name: string | null;
  youtube_channel_url: string | null;
  youtube_channel_avatar_url: string | null;
};

type YouTubeMetadataResponse = {
  ok: boolean;
  metadata?: YouTubeMetadata;
  error?: string;
};

type ArtistRelationshipForm = {
  target_artist_id: string;
  relationship_type: ArtistRelationshipType;
  start_year: string;
  end_year: string;
  notes: string;
};

type ArtistRelationshipListResponse = {
  ok: boolean;
  outgoing?: ArtistRelationship[];
  incoming?: ArtistRelationship[];
  error?: string;
};

type GenreCatalogRow = {
  id: string | number;
  parent_id: string | number | null;
  level: number;
  name: string;
  slug?: string | null;
  display_order?: number | null;
};

type AdminGenresResponse = {
  ok: boolean;
  genres?: GenreCatalogRow[];
  error?: string;
};

type AdminArtistsListResponse = {
  ok: boolean;
  artists?: AdminArtist[];
  error?: string;
};

async function readAdminJson<T extends { ok?: boolean; error?: string }>(
  response: Response,
  fallbackMessage: string
): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";

  if (contentType.includes("application/json")) {
    return (await response.json()) as T;
  }

  return {
    ok: false,
    error: `${fallbackMessage} (${response.status} ${response.statusText})`,
  } as T;
}

type MusicalGenreOption = {
  value: string;
  label: string;
  searchValues: string[];
};

type PrimaryGenreOption = {
  value: string;
  label: string;
  isChild?: boolean;
  searchValues: string[];
};

const emptyMediaForm: ArtistMediaForm = {
  media_type: "interview",
  title: "",
  url: "",
  platform: "youtube",
  external_id: "",
  thumbnail_url: "",
  published_date: "",
  youtube_channel_id: "",
  youtube_channel_name: "",
  youtube_channel_url: "",
  youtube_channel_avatar_url: "",
  youtube_metadata_fetched_at: "",
  is_official: false,
  is_featured: false,
  display_order: "0",
  notes: "",
};

const emptyRelationshipForm: ArtistRelationshipForm = {
  target_artist_id: "",
  relationship_type: "member_of",
  start_year: "",
  end_year: "",
  notes: "",
};

const mediaTypeOptions = [
  { value: "interview", label: "Interview" },
  { value: "video", label: "Video" },
  { value: "live_performance", label: "Live Performance" },
  { value: "tv_performance", label: "TV Performance" },
  { value: "documentary", label: "Documentary" },
  { value: "behind_the_scenes", label: "Behind the Scenes" },
  { value: "short_clip", label: "Short Clip" },
  { value: "audio", label: "Audio" },
  { value: "podcast", label: "Podcast" },
  { value: "other", label: "Other" },
];

const platformOptions = [
  { value: "youtube", label: "YouTube" },
  { value: "facebook", label: "Facebook" },
  { value: "instagram", label: "Instagram" },
  { value: "tiktok", label: "TikTok" },
  { value: "vimeo", label: "Vimeo" },
  { value: "spotify", label: "Spotify" },
  { value: "apple_podcasts", label: "Apple Podcasts" },
  { value: "website", label: "Website" },
  { value: "archive", label: "Archive" },
  { value: "other", label: "Other" },
];

const artistTypeOptions = [
  { value: "", label: "-- Select Artist Type --" },
  { value: "solo_artist", label: "Solo Artist" },
  { value: "duo", label: "Duo" },
  { value: "group", label: "Group" },
];

const relationshipTypeOptions = [
  { value: "member_of", label: "Member" },
  { value: "founder_of", label: "Founder" },
  { value: "leader_of", label: "Leader" },
] satisfies { value: ArtistRelationshipType; label: string }[];

const primaryRoleOptions = [
  { value: "", label: "-- Select Primary Role --" },
  { value: "singer", label: "Singer" },
  { value: "musician", label: "Musician" },
  { value: "composer", label: "Composer" },
  { value: "songwriter", label: "Songwriter" },
  { value: "lyricist", label: "Lyricist" },
  { value: "producer", label: "Producer" },
  { value: "arranger", label: "Arranger" },
  { value: "bandleader", label: "Bandleader" },
  { value: "musical_director", label: "Musical Director" },
  { value: "orchestra", label: "Orchestra" },
  { value: "dj", label: "DJ" },
  { value: "rapper", label: "Rapper" },
];

const religiousTagOptions = ["christian", "secular"];
const careerStageTagOptions = ["legend", "emerging"];
const genderOptions = ["male", "female", "other"];

const emptyForm: ArtistForm = {
  name: "",
  sort_name: "",
  slug: "",
  stage_name: "",
  first_name: "",
  middle_name: "",
  last_name: "",
  second_last_name: "",
  date_of_birth: "",
  birth_year: "",
  date_of_death: "",
  death_year: "",
  formation_year: "",
  dissolution_year: "",
  birth_place: "",
  province: "",
  type: "solo_artist",
  primary_role: "",
  primary_genre: "",
  status: "draft",
  occupations: "",
  instruments: "",
  genres: "",
  artist_tags: "",
  aliases: "",
  website: "",
  facebook: "",
  instagram: "",
  youtube: "",
  spotify: "",
  gender: "",
  disambiguation: "",
  wikidata_id: "",
  ended: false,
};

// The province dropdown is built from the shared set the public renderer
// checks against, plus the sentinel for artists born outside the country,
// so the form can never offer a value the profile page would then drop.
const provinceOptions = ["Nacido en el Exterior", ...Array.from(DOMINICAN_PROVINCES)];


function toCsv(value: string[] | Record<string, unknown> | null | undefined) {
  if (!value) return "";

  if (Array.isArray(value)) {
    return value.filter(Boolean).join(", ");
  }

  return Object.keys(value).filter(Boolean).join(", ");
}

function toggleCsvValue(value: string, option: string) {
  const items = parseCsv(value);
  const normalized = option.toLowerCase();
  const exists = items.some((item) => item.toLowerCase() === normalized);
  const nextItems = exists
    ? items.filter((item) => item.toLowerCase() !== normalized)
    : [...items, option];

  return nextItems.join(", ");
}

function toggleExclusiveCsvValue(
  value: string,
  options: string[],
  selectedOption: string
) {
  const items = parseCsv(value);
  const isSelected = items.some(
    (item) => item.toLowerCase() === selectedOption.toLowerCase()
  );
  const optionSet = new Set(options.map((option) => option.toLowerCase()));
  const remainingItems = items.filter(
    (item) => !optionSet.has(item.toLowerCase())
  );

  return isSelected ? remainingItems.join(", ") : [...remainingItems, selectedOption].join(", ");
}



function yearFromDate(value: string) {
  const year = value.slice(0, 4);
  return /^\d{4}$/.test(year) ? year : "";
}

function normalizeStatus(value: string | null | undefined): ArtistStatus {
  if (
    value === "draft" ||
    value === "published" ||
    value === "hidden" ||
    value === "needs_review" ||
    value === "duplicate"
  ) {
    return value;
  }

  return "published";
}

const RETIRED_PRIMARY_GENRES = new Set([
  "singer-songwriter",
  "ballads-singer-songwriter",
]);

function isRetiredPrimaryGenre(genre: Pick<GenreCatalogRow, "name" | "slug">) {
  return [genre.name, genre.slug].some(
    (value) => value && RETIRED_PRIMARY_GENRES.has(value.trim().toLowerCase()),
  );
}

function buildPrimaryGenreOptions(genres: GenreCatalogRow[]): PrimaryGenreOption[] {
  const parents = genres
    .filter((genre) => genre.parent_id === null && !isRetiredPrimaryGenre(genre))
    .sort((a, b) => a.name.localeCompare(b.name));
  const childrenByParent = new Map<string, GenreCatalogRow[]>();

  for (const genre of genres) {
    if (genre.parent_id === null || isRetiredPrimaryGenre(genre)) continue;
    const key = String(genre.parent_id);
    childrenByParent.set(key, [...(childrenByParent.get(key) ?? []), genre]);
  }

  const options: PrimaryGenreOption[] = [
    { value: "", label: "-- Select Primary Genre --", searchValues: [] },
  ];

  for (const parent of parents) {
    const parentValue = parent.slug || parent.name;
    options.push({
      value: parentValue,
      label: parent.name,
      searchValues: [parentValue, parent.name].map((value) => value.toLowerCase()),
    });

    for (const child of (childrenByParent.get(String(parent.id)) ?? [])
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const childValue = child.slug || child.name;
      options.push({
        value: childValue,
        label: child.name,
        isChild: true,
        searchValues: [childValue, child.name].map((value) => value.toLowerCase()),
      });
    }
  }

  return options;
}

function buildMusicalGenreOptions(genres: GenreCatalogRow[]): MusicalGenreOption[] {
  const options = new Map<string, MusicalGenreOption>();
  const excludedLabels = new Set([
    "afro-caribbean",
    "classic",
    "de calle",
    "popular",
    "romantic",
    "singer-songwriter",
    "de orquesta",
    "dominicana",
    "dura",
    "gospel",
    "orchestral",
    "piano",
    "tropical",
    "urbano",
  ]);

  for (const genre of genres) {
    if (!genre.name) continue;
    if (excludedLabels.has(genre.name.trim().toLowerCase())) continue;

    const value = genre.slug || genre.name;
    const key = value.toLowerCase();

    options.set(key, {
      value,
      label: genre.name,
      searchValues: [value, genre.name].map((item) => item.toLowerCase()),
    });
  }

  const sortedOptions = Array.from(options.values()).sort((a, b) =>
    a.label.localeCompare(b.label)
  );
  const preferredBolero = sortedOptions.find(
    (option) => option.value === "ballads-bolero"
  );
  let hasBolero = false;

  return sortedOptions.filter((option) => {
    if (option.label.trim().toLowerCase() !== "bolero") return true;
    if (preferredBolero && option !== preferredBolero) return false;
    if (hasBolero) return false;
    hasBolero = true;
    return true;
  });
}

function toggleMusicalGenre(value: string, option: MusicalGenreOption) {
  const items = parseCsv(value);
  const selected = items.some((item) => option.searchValues.includes(item.toLowerCase()));
  return selected
    ? items.filter((item) => !option.searchValues.includes(item.toLowerCase())).join(", ")
    : [...items, option.value].join(", ");
}

function isMusicalGenreSelected(selectedValues: string[], option: MusicalGenreOption) {
  return selectedValues.some((item) => {
    const normalized = item.toLowerCase();
    return option.searchValues.includes(normalized);
  });
}

function detectMediaPlatform(url: string) {
  const normalized = url.toLowerCase();

  if (normalized.includes("youtube.com") || normalized.includes("youtu.be")) {
    return "youtube";
  }

  if (normalized.includes("facebook.com") || normalized.includes("fb.watch")) {
    return "facebook";
  }

  if (normalized.includes("instagram.com")) return "instagram";
  if (normalized.includes("tiktok.com")) return "tiktok";
  if (normalized.includes("vimeo.com")) return "vimeo";
  if (normalized.includes("spotify.com")) return "spotify";
  if (normalized.includes("podcasts.apple.com")) return "apple_podcasts";
  if (normalized.includes("archive.org")) return "archive";

  return "other";
}

type UnpublishedStatusCategory = "draft" | "needs_review" | "other";

const unpublishedStatusFilterOptions: { value: UnpublishedStatusCategory; label: string }[] = [
  { value: "draft", label: "Draft" },
  { value: "needs_review", label: "Review" },
  { value: "other", label: "Others" },
];

function categorizeUnpublishedStatus(status: string | null | undefined): UnpublishedStatusCategory {
  if (status === "draft") return "draft";
  if (status === "needs_review") return "needs_review";
  return "other";
}

export default function AdminDashboard() {
  const canReviewMuse = useMuseReviewAccess();
  const t = useTranslations();
  const locale = useLocale();
  const [instrumentCatalog, setInstrumentCatalog] = useState<InstrumentOption[]>([]);
  const [instrumentCatalogError, setInstrumentCatalogError] = useState(false);
  // The row as it looked when this editor loaded it. Saves send the difference
  // against this, never the whole row, so fields changed elsewhere survive.
  const loadedArtistRef = useRef<ArtistWrite | null>(null);
  const newArtistBaselineRef = useRef(buildArtistWrite(emptyForm));
  const supabase = getSupabaseClient();

  const [mounted, setMounted] = useState(false);
  const [artists, setArtists] = useState<AdminArtist[]>([]);
  const [selectedArtistId, setSelectedArtistId] = useState("");
  const [search, setSearch] = useState("");
  const [artistPickerOpen, setArtistPickerOpen] = useState(false);
  const [activeArtistIndex, setActiveArtistIndex] = useState(-1);
  const [workspace, setWorkspace] = useState<ArtistWorkspace>("solo");
  const [form, setForm] = useState<ArtistForm>(emptyForm);
  const [primaryGenreOptions, setPrimaryGenreOptions] = useState<PrimaryGenreOption[]>([
    { value: "", label: "-- Select Primary Genre --", searchValues: [] },
  ]);
  const [musicalGenreOptions, setMusicalGenreOptions] = useState<MusicalGenreOption[]>([]);
  const [artistMedia, setArtistMedia] = useState<AdminArtistMedia[]>([]);
  const [mediaForm, setMediaForm] = useState<ArtistMediaForm>(emptyMediaForm);
  const [editingMediaId, setEditingMediaId] = useState("");
  const [outgoingRelationships, setOutgoingRelationships] = useState<ArtistRelationship[]>([]);
  const [incomingRelationships, setIncomingRelationships] = useState<ArtistRelationship[]>([]);
  const [relationshipForm, setRelationshipForm] = useState<ArtistRelationshipForm>(emptyRelationshipForm);
  const [editingRelationshipId, setEditingRelationshipId] = useState("");
  const [relationshipArtistSearch, setRelationshipArtistSearch] = useState("");
  const [relationshipArtistPickerOpen, setRelationshipArtistPickerOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("");
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [editorialBiographyDirty, setEditorialBiographyDirty] = useState(false);
  const [artistWorkspaceTab, setArtistWorkspaceTab] = useState("facts");
  const [unpublishedModalOpen, setUnpublishedModalOpen] = useState(false);
  const [unpublishedSearch, setUnpublishedSearch] = useState("");
  const [unpublishedStatusFilters, setUnpublishedStatusFilters] = useState<Set<UnpublishedStatusCategory>>(new Set());
  const [unpublishedActiveIndex, setUnpublishedActiveIndex] = useState(-1);
  const artistPickerRef = useRef<HTMLDivElement>(null);
  const artistSearchInputRef = useRef<HTMLInputElement>(null);
  const unpublishedSearchInputRef = useRef<HTMLInputElement>(null);
  const unpublishedRowRef = useRef<HTMLTableRowElement>(null);
  const activeArtistOptionRef = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();

  const closeArtistPicker = useCallback(() => {
    setArtistPickerOpen(false);
    setActiveArtistIndex(-1);
  }, [setArtistPickerOpen, setActiveArtistIndex]);

  const selectedArtist = useMemo(
    () => artists.find((artist) => artist.id === selectedArtistId) || null,
    [artists, selectedArtistId]
  );
  const isCollective = isCollectiveArtist(form.type);
  const isMusicianWorkspace = workspace === "musicians" && !isCollective;
  const managedRelationships = isCollective ? [...incomingRelationships, ...outgoingRelationships] : outgoingRelationships;
  const matchedPrimaryGenreOption = primaryGenreOptions.find((option) =>
    option.searchValues.includes((form.primary_genre ?? "").toLowerCase()),
  );
  const primaryGenreSelectValue = matchedPrimaryGenreOption?.value ?? form.primary_genre ?? "";

  const selectedArtistImageUrl = previewImageUrl || getArtistImageUrlIfAvailable(selectedArtist) || null;

  const mediaYouTubeVideoId =
    mediaForm.platform === "youtube"
      ? mediaForm.external_id.trim() || extractYouTubeVideoId(mediaForm.url)
      : "";
  const canAutofillYouTubeMetadata = Boolean(
    mediaForm.platform === "youtube" && mediaYouTubeVideoId && !loading
  );

  const unpublishedArtists = useMemo(
    () => artists
      .filter((artist) => (artist.status ?? "published") !== "published")
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")),
    [artists]
  );

  const unpublishedStatusCounts = useMemo(() => {
    const counts: Record<UnpublishedStatusCategory, number> = { draft: 0, needs_review: 0, other: 0 };
    for (const artist of unpublishedArtists) counts[categorizeUnpublishedStatus(artist.status)] += 1;
    return counts;
  }, [unpublishedArtists]);

  const filteredUnpublishedArtists = useMemo(() => {
    const query = normalizeSearchText(unpublishedSearch);

    return unpublishedArtists.filter((artist) => {
      if (unpublishedStatusFilters.size > 0 && !unpublishedStatusFilters.has(categorizeUnpublishedStatus(artist.status))) {
        return false;
      }
      if (!query) return true;
      return rankSearchText([artist.name, artist.stage_name, artist.slug], query) !== Number.MAX_SAFE_INTEGER;
    });
  }, [unpublishedArtists, unpublishedSearch, unpublishedStatusFilters]);

  function toggleUnpublishedStatusFilter(category: UnpublishedStatusCategory) {
    setUnpublishedStatusFilters((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  const filteredArtists = useMemo(() => {
    const query = normalizeSearchText(search);

    // The picker searches every artist regardless of the active workspace tab —
    // selecting one switches the tab to match instead of hiding artists that
    // don't belong to whichever tab happens to be open.
    if (!query) return artists.slice(0, 40);

    return artists
      .map((artist) => ({
        artist,
        rank: rankSearchText([
        artist.name,
        artist.stage_name,
        artist.sort_name,
        artist.slug,
        artist.province,
        artist.status,
        ...(artist.aliases ?? []),
        ], query),
      }))
      .filter(({ rank }) => rank !== Number.MAX_SAFE_INTEGER)
      .sort((a, b) => a.rank - b.rank || (a.artist.name ?? "").localeCompare(b.artist.name ?? ""))
      .slice(0, 40)
      .map(({ artist }) => artist);
  }, [artists, search, workspace]);

  const selectedRelationshipArtist = useMemo(
    () => artists.find((artist) => artist.id === relationshipForm.target_artist_id) || null,
    [artists, relationshipForm.target_artist_id]
  );

  const filteredRelationshipArtists = useMemo(() => {
    const query = relationshipArtistSearch.trim().toLowerCase();

    return artists
      .filter((artist) => artist.id !== selectedArtistId)
      .filter((artist) => {
        if (!query) return true;

        return [
          artist.name,
          artist.stage_name,
          artist.sort_name,
          artist.slug,
          artist.type,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(query));
      })
      .slice(0, 40);
  }, [artists, relationshipArtistSearch, selectedArtistId]);

  const fetchData = useCallback(async () => {
    setLoading(true);

    // Loaded through the admin API instead of the browser client: the only
    // SELECT policy on `artists` is `status = 'published'` for anon/authenticated,
    // so a direct query hides draft, hidden, duplicate and needs_review artists
    // from the editor whose job is to review them.
    const response = await fetch("/api/admin/artists?all=1", { cache: "no-store" });
    const result = await readApiJson<AdminArtistsListResponse>(
      response,
      "Admin artists endpoint"
    );

    if (!response.ok || !result.ok) {
      console.error("Error fetching artists:", result.error);
      setStatus(`Error loading artists: ${result.error || response.statusText}`);
    } else {
      setArtists(result.artists ?? []);
    }

    setLoading(false);
  }, []);

  const fetchGenreCatalog = useCallback(async () => {
    const genresResponse = await fetch("/api/admin/genres?hierarchy=1");
    const genresResult = await readAdminJson<AdminGenresResponse>(
      genresResponse,
      "Genres endpoint did not return JSON"
    );
    if (!genresResponse.ok || !genresResult.ok) {
      setStatus(`Error loading genres: ${genresResult.error || genresResponse.statusText}`);
      return;
    }

    const taxonomy = genresResult.genres ?? [];
    setPrimaryGenreOptions(buildPrimaryGenreOptions(taxonomy));
    setMusicalGenreOptions(buildMusicalGenreOptions(taxonomy));
  }, []);

  const fetchInstrumentCatalog = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/instruments", { cache: "no-store" });
      const result = await readApiJson<{ ok: boolean; instruments?: InstrumentOption[] }>(response, "Instruments endpoint");
      if (!response.ok || !result.ok) throw new Error("Instrument catalog unavailable");
      setInstrumentCatalog(result.instruments ?? []);
      setInstrumentCatalogError(false);
    } catch {
      setInstrumentCatalogError(true);
    }
  }, []);

  const fetchArtistMedia = useCallback(
    async (artistId: string) => {
      const response = await fetch(
        `/api/admin/artist-media?artistId=${encodeURIComponent(artistId)}`
      );
      const result = await readApiJson<ArtistMediaListResponse>(response, "Artist media endpoint");

      if (!response.ok || !result.ok) {
        setStatus(`Error loading artist media: ${result.error || response.statusText}`);
        setArtistMedia([]);
        return;
      }

      setArtistMedia(result.media ?? []);
    },
    []
  );

  const fetchArtistRelationships = useCallback(
    async (artistId: string) => {
      const response = await fetch(
        `/api/admin/artist-relationships?artistId=${encodeURIComponent(artistId)}`
      );
      const result = await readApiJson<ArtistRelationshipListResponse>(response, "Artist relationships endpoint");

      if (!response.ok || !result.ok) {
        setStatus(`Error loading artist relationships: ${result.error || response.statusText}`);
        setOutgoingRelationships([]);
        setIncomingRelationships([]);
        return;
      }

      setOutgoingRelationships(result.outgoing ?? []);
      setIncomingRelationships(result.incoming ?? []);
    },
    []
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setMounted(true), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!mounted) return;

    const timer = window.setTimeout(() => {
      void fetchData();
      void fetchGenreCatalog();
      void fetchInstrumentCatalog();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchData, fetchGenreCatalog, fetchInstrumentCatalog, mounted]);

  useEffect(() => {
    const handlePointerDown = (event: PointerEvent) => {
      if (artistPickerRef.current && !artistPickerRef.current.contains(event.target as Node)) {
        closeArtistPicker();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [closeArtistPicker]);

  useEffect(() => {
    const timer = window.setTimeout(closeArtistPicker, 0);
    return () => window.clearTimeout(timer);
  }, [closeArtistPicker, pathname]);

  useEffect(() => {
    activeArtistOptionRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeArtistIndex]);

  useEffect(() => {
    unpublishedRowRef.current?.scrollIntoView({ block: "nearest" });
  }, [unpublishedActiveIndex]);

  useEffect(() => {
    if (unpublishedModalOpen) {
      unpublishedSearchInputRef.current?.focus();
      setUnpublishedActiveIndex(-1);
    }
  }, [unpublishedModalOpen]);

  useEffect(() => {
    return () => {
      if (previewImageUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(previewImageUrl);
      }
    };
  }, [previewImageUrl]);

  function updateForm<K extends keyof ArtistForm>(key: K, value: ArtistForm[K]) {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function updatePrimaryGenre(value: string) {
    setForm((current) => ({
      ...current,
      primary_genre: value,
    }));
  }

  function updateArtistName(value: string) {
    setForm((current) => ({
      ...current,
      name: value,
      slug:
        selectedArtistId ||
        (current.slug.trim() && current.slug !== slugify(current.name))
          ? current.slug
          : slugify(value),
    }));
  }

  function updateDateWithYear(
    dateKey: "date_of_birth" | "date_of_death",
    yearKey: "birth_year" | "death_year",
    value: string
  ) {
    const nextYear = yearFromDate(value);

    setForm((current) => ({
      ...current,
      [dateKey]: value,
      [yearKey]: nextYear || current[yearKey],
    }));
  }

  function updateMediaForm<K extends keyof ArtistMediaForm>(
    key: K,
    value: ArtistMediaForm[K]
  ) {
    setMediaForm((current) => {
      if (key !== "url" || typeof value !== "string") {
        return {
          ...current,
          [key]: value,
        };
      }

      const platform = detectMediaPlatform(value);
      const externalId = platform === "youtube" ? extractYouTubeVideoId(value) : "";

      return {
        ...current,
        url: value,
        platform,
        external_id: externalId || current.external_id,
      };
    });
  }

  function updateRelationshipForm<K extends keyof ArtistRelationshipForm>(
    key: K,
    value: ArtistRelationshipForm[K]
  ) {
    setRelationshipForm((current) => ({
      ...current,
      [key]: value,
    }));
  }

  function resetMediaForm() {
    setMediaForm({ ...emptyMediaForm });
    setEditingMediaId("");
  }

  function resetRelationshipForm() {
    setRelationshipForm({ ...emptyRelationshipForm });
    setEditingRelationshipId("");
    setRelationshipArtistSearch("");
    setRelationshipArtistPickerOpen(false);
  }

  function resetForm(nextWorkspace: ArtistWorkspace = workspace) {
    setArtistWorkspaceTab("facts");
    setSelectedArtistId("");
    setSearch("");
    closeArtistPicker();
    setForm({ ...emptyForm, ...newArtistWorkspaceDefaults(nextWorkspace) });
    setPreviewImageUrl(null);
    loadedArtistRef.current = null;
    newArtistBaselineRef.current = buildArtistWrite({ ...emptyForm, ...newArtistWorkspaceDefaults(nextWorkspace) });
    setArtistMedia([]);
    setOutgoingRelationships([]);
    setIncomingRelationships([]);
    resetMediaForm();
    resetRelationshipForm();
    setStatus("");
    setEditorialBiographyDirty(false);
  }

  function confirmDiscardWorkspace() {
    const baseline = loadedArtistRef.current ?? newArtistBaselineRef.current;
    const dirty = Object.keys(changedArtistFields(baseline, buildArtistWrite(form))).length > 0 ||
      editorialBiographyDirty || JSON.stringify(mediaForm) !== JSON.stringify(emptyMediaForm) ||
      JSON.stringify(relationshipForm) !== JSON.stringify(emptyRelationshipForm);
    return !dirty || window.confirm(t("admin.workspaces.discard"));
  }

  // Each workspace tab doubles as "start a new artist of this kind": picking
  // one always discards whatever is open (after confirmation) for a blank form.
  function switchWorkspace(next: ArtistWorkspace) {
    if (!confirmDiscardWorkspace()) return;
    setWorkspace(next);
    resetForm(next);
  }

  function requestResetForm() {
    if (!confirmDiscardWorkspace()) return;
    resetForm();
  }

  function submitArtistProfileFromHero() {
    const profileForm = document.getElementById("artist-profile-form");
    if (!(profileForm instanceof HTMLFormElement)) return;

    if (!profileForm.checkValidity()) {
      setArtistWorkspaceTab("facts");
      window.requestAnimationFrame(() => profileForm.reportValidity());
      return;
    }

    profileForm.requestSubmit();
  }

  function handleSelectArtistForEdit(id: string) {
    if (id === selectedArtistId) { closeArtistPicker(); return true; }
    if (!confirmDiscardWorkspace()) return false;
    closeArtistPicker();
    const artist = artists.find((item) => item.id === id);

    if (!artist) {
      resetForm();
      return true;
    }

    setSelectedArtistId(artist.id);
    setSearch(artist.name ?? "");
    setPreviewImageUrl(null);
    resetMediaForm();
    resetRelationshipForm();
    setWorkspace(resolveArtistWorkspace(artist));
    void fetchArtistMedia(artist.id);
    void fetchArtistRelationships(artist.id);

    const nextForm: ArtistForm = {
      name: artist.name ?? "",
      sort_name: artist.sort_name ?? "",
      slug: artist.slug ?? "",
      stage_name: artist.stage_name ?? "",
      first_name: artist.first_name ?? "",
      middle_name: artist.middle_name ?? "",
      last_name: artist.last_name ?? "",
      second_last_name: artist.second_last_name ?? "",
      date_of_birth: artist.date_of_birth ?? "",
      birth_year: artist.birth_year ? String(artist.birth_year) : "",
      date_of_death: artist.date_of_death ?? "",
      death_year: artist.death_year ? String(artist.death_year) : "",
      formation_year: artist.formation_year ? String(artist.formation_year) : "",
      dissolution_year: artist.dissolution_year ? String(artist.dissolution_year) : "",
      birth_place: artist.birth_place ?? "",
      province:
        artist.province === "X - Born Outside" || artist.province === "Born Abroad"
          ? "Nacido en el Exterior"
          : artist.province ?? "",
      type: artist.type ?? "",
      primary_role: artist.primary_role ?? "",
      primary_genre: artist.primary_genre ?? "",
      status: normalizeStatus(artist.status),
      occupations: toCsv(artist.occupations),
      instruments: toCsv(artist.instruments),
      genres: toCsv(artist.genres),
      artist_tags: toCsv(artist.artist_tags),
      aliases: toCsv(artist.aliases),
      website: artist.website ?? "",
      facebook: artist.facebook ?? "",
      instagram: artist.instagram ?? "",
      youtube: artist.youtube ?? "",
      spotify: artist.spotify ?? "",
      gender: artist.gender ?? "",
      disambiguation: artist.disambiguation ?? "",
      wikidata_id: artist.wikidata_id ?? "",
      ended: Boolean(artist.ended),
    };

    setForm(nextForm);
    loadedArtistRef.current = buildArtistWrite(nextForm);

    setStatus("");
    return true;
  }

  const openedLinkedArtist = useRef(false);
  const openLinkedArtist = useEffectEvent(() => {
    if (openedLinkedArtist.current) return;
    openedLinkedArtist.current = true;
    const id = new URLSearchParams(window.location.search).get("artistId");
    if (id && artists.some((artist) => artist.id === id)) {
      handleSelectArtistForEdit(id);
    }
  });

  useEffect(() => {
    if (artists.length > 0) openLinkedArtist();
  }, [artists]);

  // "Musicians" is a browsing filter over solo artists, not a distinct stored
  // category (many solo artists match it alongside "solo"), so opening a
  // profile from elsewhere must never guess into it — only the real type
  // distinction (collective vs. not) decides the workspace here.
  function resolveArtistWorkspace(artist: AdminArtist): ArtistWorkspace {
    return isCollectiveArtist(artist.type) ? "groups" : "solo";
  }

  function handleOpenUnpublishedArtist(artist: AdminArtist) {
    const selected = handleSelectArtistForEdit(artist.id);
    if (!selected) return;
    setUnpublishedModalOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function handleUploadArtistImage(file: File) {
    if (!selectedArtistId) {
      setStatus("Select an artist before uploading an image.");
      return;
    }

    if (!ARTIST_IMAGE_MIME_TYPES.has(file.type)) {
      setStatus(t("admin.imageUpload.unsupportedType"));
      return;
    }
    if (file.size <= 0 || file.size > MAX_ARTIST_IMAGE_BYTES) {
      setStatus(t("admin.imageUpload.tooLarge"));
      return;
    }

    setLoading(true);
    setStatus(t("admin.imageUpload.uploading"));
    const filePath = `${selectedArtistId}.webp`;
    let imageUpdatedAt: string;

    try {
      const authorizationResponse = await fetch("/api/admin/artist-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "authorize",
          artistId: selectedArtistId,
          mimeType: file.type,
          fileSize: file.size,
        }),
      });
      const authorization = await readApiJson<ArtistImageAuthorizationResponse>(
        authorizationResponse,
        "Artist image authorization",
      );
      if (
        !authorizationResponse.ok ||
        !authorization.ok ||
        !authorization.bucket ||
        !authorization.objectPath ||
        !authorization.token
      ) {
        throw new Error(authorization.code || "upload_failed");
      }

      const { error: directUploadError } = await supabase.storage
        .from(authorization.bucket)
        .uploadToSignedUrl(authorization.objectPath, authorization.token, file, {
          contentType: file.type,
          upsert: true,
        });
      if (directUploadError) {
        console.error("Direct artist original upload failed:", directUploadError);
        throw new Error("storage_upload_failed");
      }

      setStatus(t("admin.imageUpload.processing"));
      const finalizationResponse = await fetch("/api/admin/artist-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "finalize",
          artistId: selectedArtistId,
          objectPath: authorization.objectPath,
        }),
      });
      const finalization = await readApiJson<ArtistImageFinalizationResponse>(
        finalizationResponse,
        "Artist image finalization",
      );
      if (!finalizationResponse.ok || !finalization.ok || !finalization.imageUpdatedAt) {
        throw new Error(finalization.code || "processing_failed");
      }

      imageUpdatedAt = finalization.imageUpdatedAt;
    } catch (error) {
      console.error("Artist image upload failed:", error);
      const code = error instanceof Error ? error.message : "upload_failed";
      setStatus(
        code === "unsupported_type"
          ? t("admin.imageUpload.unsupportedType")
          : code === "file_too_large"
            ? t("admin.imageUpload.tooLarge")
            : t("admin.imageUpload.failed"),
      );
      setLoading(false);
      return;
    }

    setArtists((current) =>
      current.map((artist) =>
        artist.id === selectedArtistId
          ? {
              ...artist,
              has_image: true,
              image_updated_at: imageUpdatedAt,
            }
          : artist,
      ),
    );

    setStatus(t("admin.imageUpload.success", { filePath }));
    setPreviewImageUrl((currentUrl) => {
      if (currentUrl?.startsWith("blob:")) {
        URL.revokeObjectURL(currentUrl);
      }

      return URL.createObjectURL(file);
    });
    await fetchData();

    setLoading(false);
  }

  function handleEditArtistMedia(item: AdminArtistMedia) {
    setEditingMediaId(item.id);
    setMediaForm({
      media_type: item.media_type ?? "interview",
      title: item.title ?? "",
      url: item.url ?? "",
      platform: item.platform ?? "other",
      external_id: item.external_id ?? "",
      thumbnail_url: item.thumbnail_url ?? "",
      published_date: item.published_date ?? "",
      youtube_channel_id: item.youtube_channel_id ?? "",
      youtube_channel_name: item.youtube_channel_name ?? "",
      youtube_channel_url: item.youtube_channel_url ?? "",
      youtube_channel_avatar_url: item.youtube_channel_avatar_url ?? "",
      youtube_metadata_fetched_at: item.youtube_metadata_fetched_at ?? "",
      is_official: Boolean(item.is_official),
      is_featured: Boolean(item.is_featured),
      display_order: String(item.display_order ?? 0),
      notes: item.notes ?? "",
    });
  }

  function handleArtistPickerKeyDown(event: React.KeyboardEvent) {
    if (event.target !== artistSearchInputRef.current) return;
    if (event.key === "Tab") return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeArtistPicker();
      return;
    }
    if (event.key === "Enter") {
      if (artistPickerOpen && activeArtistIndex >= 0 && activeArtistIndex < filteredArtists.length) {
        event.preventDefault();
        handleSelectArtistForEdit(filteredArtists[activeArtistIndex].id);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      if (!artistPickerOpen || !filteredArtists.length) return;
      event.preventDefault();
      setActiveArtistIndex((current) => current < 0 ? 0 : Math.min(current + 1, filteredArtists.length - 1));
      return;
    }
    if (event.key === "ArrowUp") {
      if (!artistPickerOpen || !filteredArtists.length) return;
      event.preventDefault();
      setActiveArtistIndex((current) => current <= 0 ? 0 : current - 1);
    }
  }

  function handleUnpublishedModalKeyDown(event: React.KeyboardEvent) {
    if (event.target !== unpublishedSearchInputRef.current) return;
    if (event.key === "Tab") return;
    if (event.key === "Escape") {
      event.preventDefault();
      setUnpublishedModalOpen(false);
      return;
    }
    if (event.key === "Enter") {
      if (unpublishedActiveIndex >= 0 && unpublishedActiveIndex < filteredUnpublishedArtists.length) {
        event.preventDefault();
        handleOpenUnpublishedArtist(filteredUnpublishedArtists[unpublishedActiveIndex]);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      if (!filteredUnpublishedArtists.length) return;
      event.preventDefault();
      setUnpublishedActiveIndex((current) => current < 0 ? 0 : Math.min(current + 1, filteredUnpublishedArtists.length - 1));
      return;
    }
    if (event.key === "ArrowUp") {
      if (!filteredUnpublishedArtists.length) return;
      event.preventDefault();
      setUnpublishedActiveIndex((current) => current <= 0 ? 0 : current - 1);
    }
  }

  async function handleAutofillYouTubeMetadata() {
    const videoId = mediaYouTubeVideoId;

    if (!videoId && !mediaForm.url.trim()) {
      setStatus("Paste a YouTube URL or enter a YouTube video ID first.");
      return;
    }

    setLoading(true);
    setStatus("Loading YouTube metadata...");

    try {
      const response = await fetch("/api/admin/youtube-metadata", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          videoId: videoId || undefined,
          url: mediaForm.url.trim() || undefined,
        }),
      });
      const result = (await response.json()) as YouTubeMetadataResponse;

      if (!response.ok || !result.ok || !result.metadata) {
        setStatus(
          `Could not load YouTube metadata: ${result.error || response.statusText}`
        );
        return;
      }

      const metadata = result.metadata;
      setMediaForm((current) => ({
        ...current,
        title: current.title.trim() || metadata.title || current.title,
        thumbnail_url:
          current.thumbnail_url.trim() ||
          metadata.thumbnail_url ||
          current.thumbnail_url,
        published_date: metadata.published_date || current.published_date,
        youtube_channel_id:
          metadata.youtube_channel_id || current.youtube_channel_id,
        youtube_channel_name:
          metadata.youtube_channel_name || current.youtube_channel_name,
        youtube_channel_url:
          metadata.youtube_channel_url || current.youtube_channel_url,
        youtube_channel_avatar_url:
          metadata.youtube_channel_avatar_url ||
          current.youtube_channel_avatar_url,
        youtube_metadata_fetched_at: new Date().toISOString(),
      }));
      setStatus("YouTube metadata loaded.");
    } catch (error) {
      setStatus(
        `Could not load YouTube metadata: ${
          error instanceof Error ? error.message : "Unknown error"
        }`
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleSaveArtistMedia() {
    if (!selectedArtistId) {
      setStatus("Select and save an artist before adding media.");
      return;
    }

    if (!mediaForm.title.trim() || !mediaForm.url.trim()) {
      setStatus("Media title and URL are required.");
      return;
    }

    setLoading(true);
    setStatus("");

    const payload = {
      artist_id: selectedArtistId,
      media_type: mediaForm.media_type || "interview",
      title: mediaForm.title.trim(),
      url: mediaForm.url.trim(),
      platform: mediaForm.platform || detectMediaPlatform(mediaForm.url),
      external_id: nullable(mediaForm.external_id),
      thumbnail_url: nullable(mediaForm.thumbnail_url),
      published_date: nullable(mediaForm.published_date),
      youtube_channel_id: nullable(mediaForm.youtube_channel_id),
      youtube_channel_name: nullable(mediaForm.youtube_channel_name),
      youtube_channel_url: nullable(mediaForm.youtube_channel_url),
      youtube_channel_avatar_url: nullable(mediaForm.youtube_channel_avatar_url),
      youtube_metadata_fetched_at: nullable(mediaForm.youtube_metadata_fetched_at),
      is_official: mediaForm.is_official,
      is_featured: mediaForm.is_featured,
      display_order: mediaForm.display_order
        ? Number(mediaForm.display_order)
        : 0,
      notes: nullable(mediaForm.notes),
      updated_at: new Date().toISOString(),
    };

    const response = await fetch("/api/admin/artist-media", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        mediaId: editingMediaId || null,
        mediaData: payload,
      }),
    });
    const result = await readApiJson<AdminWriteResponse>(response, "Artist media endpoint");

    if (!response.ok || !result.ok) {
      setStatus(`Error saving artist media: ${result.error || response.statusText}`);
    } else {
      setStatus(editingMediaId ? "Artist media updated." : "Artist media added.");
      resetMediaForm();
      await fetchArtistMedia(selectedArtistId);
    }

    setLoading(false);
  }

  async function handleDeleteArtistMedia(item: AdminArtistMedia) {
    if (!selectedArtistId) return;

    const confirmed = window.confirm(`Delete this media link?\n\n${item.title}`);
    if (!confirmed) return;

    setLoading(true);
    setStatus("");

    const response = await fetch("/api/admin/artist-media", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        mediaId: item.id,
        artistId: selectedArtistId,
      }),
    });
    const result = await readApiJson<AdminWriteResponse>(response, "Artist media endpoint");

    if (!response.ok || !result.ok) {
      setStatus(`Error deleting artist media: ${result.error || response.statusText}`);
    } else {
      setStatus("Artist media deleted.");
      if (editingMediaId === item.id) resetMediaForm();
      await fetchArtistMedia(selectedArtistId);
    }

    setLoading(false);
  }

  function handleSelectRelationshipArtist(artist: AdminArtist) {
    updateRelationshipForm("target_artist_id", artist.id);
    setRelationshipArtistSearch(artist.name ?? "");
    setRelationshipArtistPickerOpen(false);
  }

  function handleEditRelationship(item: ArtistRelationship) {
    setEditingRelationshipId(item.id);
    setRelationshipForm({
      target_artist_id: item.target_artist_id === selectedArtistId ? item.source_artist_id : item.target_artist_id,
      relationship_type: item.relationship_type,
      start_year: item.start_year ? String(item.start_year) : "",
      end_year: item.end_year ? String(item.end_year) : "",
      notes: item.notes ?? "",
    });
    setRelationshipArtistSearch((item.target_artist_id === selectedArtistId ? item.source_artist : item.target_artist)?.name ?? "");
    setRelationshipArtistPickerOpen(false);
  }

  async function handleSaveRelationship() {
    if (!selectedArtistId) {
      setStatus("Select and save an artist before adding groups or projects.");
      return;
    }

    if (!relationshipForm.target_artist_id) {
      setStatus("Choose a related artist, group, duo, or orchestra.");
      return;
    }

    if (relationshipForm.target_artist_id === selectedArtistId) {
      setStatus("An artist cannot be related to itself.");
      return;
    }

    setLoading(true);
    setStatus("");

    const existingRelationship = [...incomingRelationships, ...outgoingRelationships].find((item) => item.id === editingRelationshipId);
    const editingIncoming = existingRelationship ? existingRelationship.target_artist_id === selectedArtistId : isCollective;
    const payload = {
      source_artist_id: editingIncoming ? relationshipForm.target_artist_id : selectedArtistId,
      target_artist_id: editingIncoming ? selectedArtistId : relationshipForm.target_artist_id,
      relationship_type: relationshipForm.relationship_type,
      start_year: relationshipForm.start_year ? Number(relationshipForm.start_year) : null,
      end_year: relationshipForm.end_year ? Number(relationshipForm.end_year) : null,
      notes: nullable(relationshipForm.notes),
    };

    const response = await fetch("/api/admin/artist-relationships", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        relationshipId: editingRelationshipId || null,
        relationshipData: payload,
      }),
    });
    const result = await readApiJson<AdminWriteResponse>(response, "Artist relationships endpoint");

    if (!response.ok || !result.ok) {
      setStatus(`Error saving artist relationship: ${result.error || response.statusText}`);
    } else {
      setStatus(editingRelationshipId ? "Artist relationship updated." : "Artist relationship added.");
      resetRelationshipForm();
      await fetchArtistRelationships(selectedArtistId);
    }

    setLoading(false);
  }

  async function handleDeleteRelationship(item: ArtistRelationship) {
    if (!selectedArtistId) return;

    const relatedName = (item.target_artist_id === selectedArtistId ? item.source_artist : item.target_artist)?.name ?? "this relationship";
    const confirmed = window.confirm(`Delete this artist relationship?\n\n${relatedName}`);
    if (!confirmed) return;

    setLoading(true);
    setStatus("");

    const response = await fetch("/api/admin/artist-relationships", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        relationshipId: item.id,
        artistId: item.source_artist_id,
      }),
    });
    const result = await readApiJson<AdminWriteResponse>(response, "Artist relationships endpoint");

    if (!response.ok || !result.ok) {
      setStatus(`Error deleting artist relationship: ${result.error || response.statusText}`);
    } else {
      setStatus("Artist relationship deleted.");
      if (editingRelationshipId === item.id) resetRelationshipForm();
      await fetchArtistRelationships(selectedArtistId);
    }

    setLoading(false);
  }

  async function handleSaveArtist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (editorialBiographyDirty && !window.confirm("The structured biography has unsaved changes. Save the legacy artist profile and leave those changes unsaved?")) return;

    setLoading(true);
    setStatus("");

    const isEditing = Boolean(selectedArtistId);
    const baseline = loadedArtistRef.current;
    const nextWrite = buildArtistWrite(form);

    // On an update send only what changed. Creating still sends everything.
    const artistData = isEditing && baseline
      ? changedArtistFields(baseline, nextWrite)
      : { ...nextWrite, status: "draft" as const };

    if (isEditing && baseline && Object.keys(artistData).length === 0) {
      setStatus("No changes to save.");
      setLoading(false);
      return;
    }

    const response = await fetch("/api/admin/artists", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        artistId: selectedArtistId || null,
        artistData,
      }),
    });

    const result = (await response.json()) as AdminWriteResponse;

    const wasEditing = Boolean(selectedArtistId);

    if (!response.ok || !result.ok) {
      setStatus(`Error saving artist: ${result.error || response.statusText}`);
    } else {
      const successMessage = wasEditing
        ? "Artist profile updated. Ready for a new artist."
        : "New artist created. Ready for another profile.";

      await fetchData();
      if (!editorialBiographyDirty && JSON.stringify(mediaForm) === JSON.stringify(emptyMediaForm) && JSON.stringify(relationshipForm) === JSON.stringify(emptyRelationshipForm)) {
        resetForm();
      } else {
        loadedArtistRef.current = nextWrite;
      }
      setStatus(editorialBiographyDirty ? t("admin.workspaces.factsSaved") : successMessage);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }

    setLoading(false);
  }

  async function handleDeleteArtist() {
    if (!selectedArtistId || !selectedArtist) return;

    const confirmed = window.confirm(
      `Permanently delete this artist?\n\n${selectedArtist.name}\n\nThis will also delete associated releases, recordings, credits, media, links, lyrics, and other cascaded data. This cannot be undone.`
    );

    if (!confirmed) return;

    setLoading(true);
    setStatus("");

    const response = await fetch("/api/admin/artists", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        artistId: selectedArtistId,
      }),
    });
    const result = (await response.json()) as AdminWriteResponse;

    if (!response.ok || !result.ok) {
      setStatus(`Error deleting artist: ${result.error || response.statusText}`);
    } else {
      setStatus(`Artist deleted: ${selectedArtist.name}`);
      resetForm();
      await fetchData();
    }

    setLoading(false);
  }

  const genderField = (
    <Field label={t("admin.labels.gender")}>
      <div className="flex gap-4">
        {genderOptions.map((gender) => (
          <label key={gender} className="flex items-center gap-2 text-sm capitalize">
            <input type="checkbox" checked={form.gender === gender}
              onChange={() => updateForm("gender", form.gender === gender ? "" : gender)} />
            {gender}
          </label>
        ))}
      </div>
    </Field>
  );

  const instrumentSection = (
    <section className="rounded-xl border border-blue-100 bg-blue-50/40 p-4">
      <Field label={t("admin.labels.instruments")}>
        {instrumentCatalogError && <p role="alert" className="mb-2 text-sm text-red-700">{t("instrumentCatalogLoadError")}</p>}
        <div className="grid grid-cols-2 gap-2 rounded-lg border border-gray-200 bg-white p-3 md:grid-cols-4">
          {artistInstrumentOptions(instrumentCatalog, parseCsv(form.instruments)).map((option) => {
            const instrument = option.code;
            const selected = parseCsv(form.instruments).some(
              (item) => item.toLowerCase() === instrument.toLowerCase()
            );
            return (
              <label key={instrument} className="flex items-center gap-2 text-sm capitalize text-gray-700">
                <input type="checkbox" checked={selected}
                  onChange={() => updateForm("instruments", toggleCsvValue(form.instruments, instrument))}
                  className="h-4 w-4" />
                {locale === "es" ? option.display_name_es : option.display_name_en}
              </label>
            );
          })}
        </div>
      </Field>
    </section>
  );

  if (!mounted) {
    return null;
  }

  return (
    <div className="mx-auto max-w-6xl px-5 pb-10 pt-8 font-sans text-(--color-ink) sm:pt-10">
      <header className="mb-8 rounded-xl border border-black/5 bg-white p-6 shadow-sm sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-stretch sm:justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.22em] text-(--color-wikicrimson)">
              Mangulina Admin
            </p>
            <h1 className="mt-3 text-3xl font-black uppercase tracking-tight text-(--color-flagblue) sm:text-4xl">
              Artist Profile Editor
            </h1>

            <p className="mt-4 max-w-3xl text-sm leading-relaxed text-gray-600 sm:text-base">
              Create, review, update, and safely remove curated artist profiles
              from Mangulina.
            </p>
          </div>

          <div className="flex w-fit flex-col items-stretch justify-between gap-1">
            <Link
              href="/admin"
              className="inline-flex w-fit items-center rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-normal uppercase tracking-[0.18em] text-(--color-flagblue) shadow-sm transition hover:border-(--color-wikicrimson) hover:text-(--color-wikicrimson)"
            >
              Admin Portal
            </Link>
            <button
              type="button"
              onClick={() => {
                setUnpublishedSearch("");
                setUnpublishedStatusFilters(new Set());
                setUnpublishedModalOpen(true);
              }}
              className="inline-flex w-fit items-center rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-normal uppercase tracking-[0.18em] text-(--color-flagblue) shadow-sm transition hover:border-(--color-wikicrimson) hover:text-(--color-wikicrimson)"
            >
              Unpublisheds
            </button>
            {canReviewMuse && (
              <Link
                href="/admin/muse-review"
                className="inline-flex w-fit items-center rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs font-normal uppercase tracking-[0.18em] text-(--color-flagblue) shadow-sm transition hover:border-(--color-wikicrimson) hover:text-(--color-wikicrimson)"
              >
                Muse Review
              </Link>
            )}
          </div>
        </div>
      </header>

      {unpublishedModalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-16 sm:pt-24"
          onClick={() => setUnpublishedModalOpen(false)}
        >
          <div
            className="w-full max-w-3xl rounded-xl bg-white p-6 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold uppercase tracking-tight text-(--color-flagblue)">
                  Unpublished Artists
                </h2>
                <p className="mt-1 text-sm text-gray-600">
                  {unpublishedArtists.length} profile{unpublishedArtists.length === 1 ? "" : "s"} not yet published.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUnpublishedModalOpen(false)}
                className="rounded-md px-2 py-1 text-sm text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
                aria-label="Close"
              >
                ✕
              </button>
            </div>

            <div className="mb-4 flex flex-wrap gap-2">
              {unpublishedStatusFilterOptions.map((option) => {
                const active = unpublishedStatusFilters.has(option.value);
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleUnpublishedStatusFilter(option.value)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium uppercase tracking-[0.1em] transition ${
                      active
                        ? "border-(--color-flagblue) bg-(--color-flagblue) text-white"
                        : "border-gray-200 bg-white text-gray-600 hover:border-(--color-flagblue) hover:text-(--color-flagblue)"
                    }`}
                  >
                    {option.label} ({unpublishedStatusCounts[option.value]})
                  </button>
                );
              })}
            </div>

            <input
              ref={unpublishedSearchInputRef}
              autoFocus
              value={unpublishedSearch}
              onChange={(event) => setUnpublishedSearch(event.target.value)}
              onKeyDown={handleUnpublishedModalKeyDown}
              placeholder="Filter by name..."
              className="mb-3 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm outline-none focus:border-(--color-flagblue)"
            />

            <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-gray-100">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-gray-50 text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="px-3 py-2">Artist Name</th>
                    <th className="px-3 py-2">Has Image</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Type</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUnpublishedArtists.length ? (
                    filteredUnpublishedArtists.map((artist, index) => (
                      <tr
                        key={artist.id}
                        ref={index === unpublishedActiveIndex ? unpublishedRowRef : null}
                        onClick={() => handleOpenUnpublishedArtist(artist)}
                        onMouseEnter={() => setUnpublishedActiveIndex(index)}
                        onMouseLeave={() => setUnpublishedActiveIndex(-1)}
                        className={`border-t border-gray-100 cursor-pointer transition last:border-b-0 ${
                          index === unpublishedActiveIndex
                            ? "bg-(--color-flagblue)/5"
                            : "hover:bg-gray-50"
                        }`}
                      >
                        <td className="px-3 py-2">
                          <span className="font-medium text-(--color-flagblue)">
                            {artist.name}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-gray-600">
                          {artist.has_image ? "Yes" : "No"}
                        </td>
                        <td className="px-3 py-2 text-gray-600 capitalize">
                          {artist.status ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-gray-600">
                          {artist.type ?? "—"}
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={4} className="px-3 py-6 text-center text-gray-400">
                        No unpublished artists found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      <nav aria-label={t("admin.workspaces.navigation")} className="mb-6 grid gap-2 rounded-xl border border-gray-200 bg-white p-2 sm:grid-cols-3">
        {(["solo", "groups", "musicians"] as const).map((tab) => (
          <button key={tab} type="button" aria-pressed={workspace === tab}
            onClick={() => switchWorkspace(tab)}
            className={`rounded-lg px-4 py-4 text-sm font-medium uppercase tracking-wide focus-visible:outline-2 ${workspace === tab ? "bg-(--color-flagblue) text-white" : "text-(--color-flagblue) hover:bg-gray-50"}`}>
            {t(`admin.workspaces.${tab}`)}
          </button>
        ))}
      </nav>
      <p className="mb-6 text-sm text-gray-600">{t(`admin.workspaces.${workspace}Help`)}</p>
      {(selectedArtistId || form.name) && (
        <p className="mb-6 rounded-lg bg-blue-50 p-3 text-sm text-(--color-flagblue)">
          {t("admin.workspaces.retained", { name: form.name || t("admin.workspaces.unsaved") })}
        </p>
      )}

      {status && (
        <div className="mb-6 rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700 shadow-sm">
          {status}
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[320px_1fr]">
        <aside className="space-y-5">
          <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-xs font-normal uppercase tracking-[0.2em] text-(--color-wikicrimson)">
              Select Artist
            </h2>

            <div ref={artistPickerRef} className="relative">
              <input
                ref={artistSearchInputRef}
                value={search ?? ""}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setArtistPickerOpen(true);
                  setActiveArtistIndex(-1);
                }}
                onFocus={() => {
                  if (!selectedArtist || normalizeSearchText(search) !== normalizeSearchText(selectedArtist.name ?? "")) {
                    setArtistPickerOpen(true);
                  }
                }}
                onKeyDown={handleArtistPickerKeyDown}
                placeholder="Search or select artist..."
                className="w-full rounded-lg border border-gray-200 px-3 py-2 pr-9 text-sm outline-none focus:border-(--color-flagblue)"
                role="combobox"
                aria-expanded={artistPickerOpen}
                aria-controls="admin-artist-picker-results"
                aria-activedescendant={artistPickerOpen && activeArtistIndex >= 0 && activeArtistIndex < filteredArtists.length ? `admin-artist-option-${filteredArtists[activeArtistIndex].id}` : undefined}
                aria-autocomplete="list"
                aria-haspopup="listbox"
              />

              <button
                type="button"
                onClick={() => {
                  artistSearchInputRef.current?.focus();
                  if (artistPickerOpen) closeArtistPicker();
                  else {
                    setActiveArtistIndex(-1);
                    setArtistPickerOpen(true);
                  }
                }}
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-gray-400 transition hover:bg-gray-100 hover:text-(--color-flagblue)"
                aria-label="Toggle artist list"
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 20 20"
                  className="h-4 w-4"
                  fill="currentColor"
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {artistPickerOpen && (
                <div
                  className="absolute left-0 right-0 top-[calc(100%+0.35rem)] z-30 max-h-72 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg"
                >
                  <button
                    type="button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={requestResetForm}
                    className="block w-full border-b border-gray-100 px-3 py-2 text-left text-sm font-medium text-(--color-flagblue) transition hover:bg-(--color-flagblue)/5"
                  >
                    Create New Artist
                  </button>

                  <div id="admin-artist-picker-results" role="listbox" aria-label="Artist search results">
                  {filteredArtists.length ? (
                    filteredArtists.map((artist, index) => (
                      <button
                        key={artist.id}
                        id={`admin-artist-option-${artist.id}`}
                        ref={index === activeArtistIndex ? activeArtistOptionRef : null}
                        type="button"
                        role="option"
                        aria-selected={index === activeArtistIndex}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => handleSelectArtistForEdit(artist.id)}
                        onMouseEnter={() => setActiveArtistIndex(index)}
                        onMouseLeave={() => setActiveArtistIndex(-1)}
                        className={`block w-full border-b border-gray-100 px-3 py-2 text-left text-sm transition last:border-none hover:bg-(--color-flagblue)/5 ${
                          index === activeArtistIndex
                            ? "bg-(--color-flagblue)/8 text-(--color-flagblue)"
                            : "text-gray-700"
                        }`}
                      >
                        <span className="block truncate font-medium">{artist.name}</span>
                        {artist.status && artist.status !== "published" && (
                          <span className="mt-0.5 block text-[10px] uppercase tracking-[0.14em] text-gray-400">
                            {artist.status}
                          </span>
                        )}
                      </button>
                    ))
                  ) : (
                    <p className="px-3 py-2 text-sm text-gray-400">
                      No artists found.
                    </p>
                  )}
                  </div>
                </div>
              )}
            </div>

            {selectedArtist && (
              <div className="mt-5">
                <div className="relative aspect-square w-full overflow-hidden rounded-xl bg-gray-100">
                  {selectedArtistImageUrl ? (
                    selectedArtistImageUrl.startsWith("blob:") ? (
                      <img
                        src={selectedArtistImageUrl}
                        alt={selectedArtist.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Image
                        src={selectedArtistImageUrl}
                        alt={selectedArtist.name}
                        fill
                        className="object-cover"
                        sizes="320px"
                        unoptimized
                      />
                    )
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-gray-400 text-sm">
                      No image
                    </div>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <p className="text-sm text-gray-600">{selectedArtist.name}</p>

                  <span className="rounded-full bg-gray-100 px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-gray-500">
                    {normalizeStatus(selectedArtist.status)}
                  </span>
                </div>

                <label className="mt-4 block">
                  <span className="mb-1 block text-[10px] font-normal uppercase tracking-[0.18em] text-gray-400">
                    Upload Artist Image
                  </span>

                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                    disabled={Boolean(!selectedArtistId || loading)}
                    onChange={(event) => {
                      const file = event.target.files?.[0];

                      if (file) {
                        void handleUploadArtistImage(file);
                      }

                      event.target.value = "";
                    }}
                    className="block w-full text-sm text-gray-600 file:mr-4 file:rounded-lg file:border-0 file:bg-(--color-flagblue) file:px-4 file:py-2 file:text-sm file:text-white disabled:opacity-40"
                  />

                  <p className="mt-2 text-xs text-gray-400">
                    JPG, PNG, or WebP. Resized to 300x300 and uploaded as {selectedArtist.id}.webp
                  </p>
                </label>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-xs font-normal uppercase tracking-[0.2em] text-(--color-wikicrimson)">
              Spotify
            </h2>

            <label className="block">
              <span className="mb-1 block text-[10px] font-normal uppercase tracking-[0.18em] text-gray-400">
                Spotify Artist ID
              </span>

              <input
                value={form.spotify ?? ""}
                onChange={(event) => updateForm("spotify", event.target.value)}
                placeholder="2sSqkk6j5gRa7MzeQqMfIN"
                className={inputClass}
              />
            </label>

            <p className="mt-2 text-xs text-gray-400">
              The artist ID from open.spotify.com/artist/&lt;id&gt; — a full URL is fine too. Saved with the rest of the profile below.
            </p>
          </section>

          <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-xs font-normal uppercase tracking-[0.2em] text-(--color-wikicrimson)">
                  Artist Media / Interviews
                  {selectedArtistId ? ` (${artistMedia.length})` : ""}
                </h2>
                <p className="mt-1 text-xs text-gray-400">
                  Interviews, performances, and other artist media.
                </p>
              </div>

              {editingMediaId && (
                <button
                  type="button"
                  onClick={resetMediaForm}
                  className="shrink-0 text-xs font-semibold text-(--color-wikicrimson)"
                >
                  Cancel
                </button>
              )}
            </div>

            {!selectedArtistId ? (
              <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-500">
                Select an artist before adding media links.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2">
                  {artistMedia.length ? (
                    artistMedia.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-3"
                      >
                        <p className="line-clamp-2 text-sm font-semibold leading-snug text-(--color-flagblue)">
                          {item.title}
                        </p>
                        <p className="mt-1 text-xs text-gray-400">
                          {item.platform} - {item.media_type} - order {item.display_order}
                        </p>
                        {(item.youtube_channel_name || item.published_date) && (
                          <p className="mt-1 text-xs text-gray-500">
                            {[item.youtube_channel_name, item.published_date]
                              .filter(Boolean)
                              .join(" - ")}
                          </p>
                        )}
                        {item.notes && (
                          <p className="mt-1 line-clamp-2 text-xs text-gray-500">
                            {item.notes}
                          </p>
                        )}

                        <div className="mt-3 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleEditArtistMedia(item)}
                            className="rounded-md border border-gray-200 bg-white px-3 py-2 text-xs text-(--color-flagblue) transition hover:border-(--color-flagblue)"
                          >
                            Edit
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDeleteArtistMedia(item)}
                            className="rounded-md border border-red-100 bg-white px-3 py-2 text-xs text-(--color-wikicrimson) transition hover:border-(--color-wikicrimson)"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-400">
                      No media links saved for this artist yet.
                    </p>
                  )}
                </div>

                <div className="space-y-3 border-t border-gray-100 pt-4">
                  <p className="text-[10px] font-normal uppercase tracking-[0.18em] text-gray-400">
                    {editingMediaId ? "Edit Media Link" : "Add Media Link"}
                  </p>

                  <Field label="Media Title">
                    <input
                      value={mediaForm.title ?? ""}
                      onChange={(event) => updateMediaForm("title", event.target.value)}
                      placeholder="Original video or interview title"
                      className={inputClass}
                    />
                  </Field>

                  <Field label="URL">
                    <input
                      value={mediaForm.url ?? ""}
                      onChange={(event) => updateMediaForm("url", event.target.value)}
                      placeholder="https://www.youtube.com/watch?v=..."
                      className={inputClass}
                    />
                  </Field>

                  <Field label="Media Type">
                    <select
                      value={mediaForm.media_type ?? "interview"}
                      onChange={(event) => updateMediaForm("media_type", event.target.value)}
                      className={inputClass}
                    >
                      {mediaTypeOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label="Platform">
                    <select
                      value={mediaForm.platform ?? "other"}
                      onChange={(event) => updateMediaForm("platform", event.target.value)}
                      className={inputClass}
                    >
                      {platformOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>

                  <Field label="External ID">
                    <input
                      value={mediaForm.external_id ?? ""}
                      onChange={(event) => updateMediaForm("external_id", event.target.value)}
                      placeholder="YouTube video ID, Facebook post ID..."
                      className={inputClass}
                    />
                  </Field>

                  <button
                    type="button"
                    onClick={() => void handleAutofillYouTubeMetadata()}
                    disabled={!canAutofillYouTubeMetadata}
                    className="w-full rounded-lg border border-(--color-flagblue)/20 bg-white px-4 py-2.5 text-xs font-medium uppercase tracking-[0.16em] text-(--color-flagblue) transition hover:border-(--color-flagblue) disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Auto-fill from YouTube
                  </button>

                  <Field label="Thumbnail URL">
                    <input
                      value={mediaForm.thumbnail_url ?? ""}
                      onChange={(event) => updateMediaForm("thumbnail_url", event.target.value)}
                      placeholder="Optional custom thumbnail"
                      className={inputClass}
                    />
                  </Field>

                  <Field label="YouTube Channel ID">
                    <input
                      value={mediaForm.youtube_channel_id ?? ""}
                      onChange={(event) =>
                        updateMediaForm("youtube_channel_id", event.target.value)
                      }
                      placeholder="YouTube channel ID"
                      className={inputClass}
                    />
                  </Field>

                  <Field label="YouTube Channel Name">
                    <input
                      value={mediaForm.youtube_channel_name ?? ""}
                      onChange={(event) =>
                        updateMediaForm("youtube_channel_name", event.target.value)
                      }
                      placeholder="Channel name"
                      className={inputClass}
                    />
                  </Field>

                  <Field label="YouTube Channel URL">
                    <input
                      value={mediaForm.youtube_channel_url ?? ""}
                      onChange={(event) =>
                        updateMediaForm("youtube_channel_url", event.target.value)
                      }
                      placeholder="https://www.youtube.com/channel/..."
                      className={inputClass}
                    />
                  </Field>

                  <Field label="YouTube Channel Logo URL">
                    <input
                      value={mediaForm.youtube_channel_avatar_url ?? ""}
                      onChange={(event) =>
                        updateMediaForm(
                          "youtube_channel_avatar_url",
                          event.target.value
                        )
                      }
                      placeholder="Channel avatar/logo URL"
                      className={inputClass}
                    />
                  </Field>

                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Published Date">
                      <input
                        type="date"
                        value={mediaForm.published_date ?? ""}
                        onChange={(event) =>
                          updateMediaForm("published_date", event.target.value)
                        }
                        className={inputClass}
                      />
                    </Field>

                    <Field label="Display Order">
                      <input
                        type="number"
                        value={mediaForm.display_order ?? "0"}
                        onChange={(event) =>
                          updateMediaForm("display_order", event.target.value)
                        }
                        className={inputClass}
                      />
                    </Field>
                  </div>

                  <Field label="Notes">
                    <textarea
                      value={mediaForm.notes ?? ""}
                      onChange={(event) => updateMediaForm("notes", event.target.value)}
                      className={`${inputClass} min-h-24 resize-y`}
                      placeholder="Channel name, context, source note..."
                    />
                  </Field>

                  <div className="flex flex-wrap gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <input
                        type="checkbox"
                        checked={Boolean(mediaForm.is_official)}
                        onChange={(event) =>
                          updateMediaForm("is_official", event.target.checked)
                        }
                        className="h-4 w-4"
                      />
                      Official
                    </label>

                    <label className="flex items-center gap-2 text-sm text-gray-700">
                      <input
                        type="checkbox"
                        checked={Boolean(mediaForm.is_featured)}
                        onChange={(event) =>
                          updateMediaForm("is_featured", event.target.checked)
                        }
                        className="h-4 w-4"
                      />
                      Featured
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveArtistMedia}
                    disabled={Boolean(loading)}
                    className="w-full rounded-lg bg-(--color-flagblue) px-5 py-3 text-xs uppercase tracking-[0.18em] text-white transition disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {editingMediaId ? "Update Media Link" : "Add Media Link"}
                  </button>
                </div>
              </div>
            )}
          </section>
        </aside>

        <main className="flex flex-col gap-6">
          <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
            <div className="sticky top-2 z-30 -mx-5 -mt-5 mb-6 border-b border-gray-100 bg-white/95 px-5 py-4 shadow-sm backdrop-blur sm:top-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <h2 className="text-xs font-normal uppercase tracking-[0.2em] text-(--color-wikicrimson)">
                    {selectedArtistId ? t("admin.forms.editArtistProfile") : t("admin.forms.createNewArtist")}
                  </h2>
                  <p className="mt-1 truncate text-lg font-semibold text-(--color-flagblue)">
                    {form.name || t("admin.forms.createNewArtist")}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2 sm:shrink-0 sm:justify-end">
                  <button
                    type="button"
                    onClick={submitArtistProfileFromHero}
                    disabled={Boolean(loading)}
                    className="flex-1 rounded-lg bg-(--color-flagblue) px-4 py-2 text-xs font-medium uppercase tracking-[0.14em] text-white shadow-sm transition hover:bg-(--color-flagblue)/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-flagblue) disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
                  >
                    {loading
                      ? t("admin.buttons.processing")
                      : selectedArtistId
                        ? t("admin.buttons.updateArtistProfile")
                        : t("admin.buttons.createArtist")}
                  </button>
                  <button
                    type="button"
                    aria-controls={artistWorkspaceTab === "facts" ? "artist-biography-workspace" : "artist-facts-workspace"}
                    onClick={() => setArtistWorkspaceTab((current) => current === "facts" ? "biography" : "facts")}
                    disabled={!selectedArtistId || !selectedArtist}
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-(--color-flagblue)/25 bg-white px-3 py-2 text-xs font-medium uppercase tracking-[0.14em] text-(--color-flagblue) shadow-sm transition hover:border-(--color-flagblue) hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--color-flagblue) disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none sm:px-4"
                  >
                    {artistWorkspaceTab === "facts" ? <BookOpenText aria-hidden="true" className="h-4 w-4 shrink-0"/> : <UserRound aria-hidden="true" className="h-4 w-4 shrink-0"/>}
                    <span>{t(artistWorkspaceTab === "facts" ? "admin.buttons.editBiography" : "admin.buttons.editArtistFacts")}</span>
                  </button>
                </div>
              </div>
            </div>

              <div id="artist-facts-workspace" hidden={artistWorkspaceTab !== "facts"}>
                <h2 className="sr-only">{t("admin.forms.artistFacts")}</h2>
                <form id="artist-profile-form" onSubmit={handleSaveArtist} className="space-y-6">
              {!isCollective && workspace === "musicians" && instrumentSection}
              <div className="grid gap-4 md:grid-cols-2">
                <Field label={t("admin.labels.artistName")}>
                  <input
                    value={form.name ?? ""}
                    onChange={(event) => updateArtistName(event.target.value)}
                    required
                    className={inputClass}
                  />
                </Field>

                <Field label={t("admin.labels.sortName")}>
                  <input
                    value={form.sort_name ?? ""}
                    onChange={(event) =>
                      updateForm("sort_name", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label={t("admin.labels.slug")}>
                  <input
                    value={form.slug ?? ""}
                    onChange={(event) => updateForm("slug", event.target.value)}
                    placeholder="Auto-created from artist name"
                    className={inputClass}
                  />
                </Field>

                {!isCollective && <Field label={t("admin.labels.stageName")}>
                  <input
                    value={form.stage_name ?? ""}
                    onChange={(event) =>
                      updateForm("stage_name", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>}
              </div>

              {!isCollective && <div className="grid gap-4 md:grid-cols-4">
                <Field label={t("admin.labels.firstName")}>
                  <input
                    value={form.first_name ?? ""}
                    onChange={(event) =>
                      updateForm("first_name", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label={t("admin.labels.middleName")}>
                  <input
                    value={form.middle_name ?? ""}
                    onChange={(event) =>
                      updateForm("middle_name", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label={t("admin.labels.lastName")}>
                  <input
                    value={form.last_name ?? ""}
                    onChange={(event) =>
                      updateForm("last_name", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label={t("admin.labels.secondLastName")}>
                  <input
                    value={form.second_last_name ?? ""}
                    onChange={(event) =>
                      updateForm("second_last_name", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>
              </div>}

              <div className="grid gap-4 md:grid-cols-2">
                <Field label={t("admin.labels.aliases")}>
                  <input
                    value={form.aliases ?? ""}
                    onChange={(event) => updateForm("aliases", event.target.value)}
                    placeholder="El Mayimbe, El Caballo Mayor"
                    className={inputClass}
                  />
                </Field>

                <Field label={t("admin.labels.disambiguation")}>
                  <input
                    value={form.disambiguation ?? ""}
                    onChange={(event) =>
                      updateForm("disambiguation", event.target.value)
                    }
                    placeholder="Dominican merengue singer, not the composer..."
                    className={inputClass}
                  />
                </Field>
              </div>

              {isCollective ? (
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label={t("admin.labels.formationYear")}>
                    <input
                      type="number"
                      value={form.formation_year ?? ""}
                      onChange={(event) =>
                        updateForm("formation_year", event.target.value)
                      }
                      className={inputClass}
                    />
                  </Field>

                  <Field label={t("admin.labels.dissolutionYear")}>
                    <input
                      type="number"
                      value={form.dissolution_year ?? ""}
                      onChange={(event) =>
                        updateForm("dissolution_year", event.target.value)
                      }
                      className={inputClass}
                    />
                  </Field>
                </div>
              ) : (
                <div className="grid gap-4 md:grid-cols-4">
                  <Field label={t("admin.labels.dateOfBirth")}>
                    <input
                      type="date"
                      value={form.date_of_birth ?? ""}
                      onChange={(event) =>
                        updateDateWithYear(
                          "date_of_birth",
                          "birth_year",
                          event.target.value
                        )
                      }
                      className={inputClass}
                    />
                  </Field>

                  <Field label={t("admin.labels.birthYear")}>
                    <input
                      type="number"
                      value={form.birth_year ?? ""}
                      onChange={(event) =>
                        updateForm("birth_year", event.target.value)
                      }
                      className={inputClass}
                    />
                  </Field>

                  <Field label={t("admin.labels.dateOfDeath")}>
                    <input
                      type="date"
                      value={form.date_of_death ?? ""}
                      onChange={(event) =>
                        updateDateWithYear(
                          "date_of_death",
                          "death_year",
                          event.target.value
                        )
                      }
                      className={inputClass}
                    />
                  </Field>

                  <Field label={t("admin.labels.deathYear")}>
                    <input
                      type="number"
                      value={form.death_year ?? ""}
                      onChange={(event) =>
                        updateForm("death_year", event.target.value)
                      }
                      className={inputClass}
                    />
                  </Field>
                </div>
              )}

              {!isCollective && !isMusicianWorkspace && genderField}
              {isCollective && <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={Boolean(form.ended)}
                  onChange={(event) => updateForm("ended", event.target.checked)} />
                {t("admin.workspaces.ended")}
              </label>}

              <div className="grid gap-4 md:grid-cols-2">
                <Field label={t(isCollective ? "admin.workspaces.origin" : "admin.labels.placeOfBirth")}>
                  <input
                    value={form.birth_place ?? ""}
                    onChange={(event) =>
                      updateForm("birth_place", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label={t("admin.labels.province")}>
                  <select
                    value={form.province ?? ""}
                    onChange={(event) =>
                      updateForm("province", event.target.value)
                    }
                    className={inputClass}
                  >
                    <option value="">-- Select Province --</option>
                    {provinceOptions.map((province) => (
                      <option key={province} value={province}>
                        {province}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>

              <div className="grid gap-4 md:grid-cols-4">
                {isMusicianWorkspace ? <div className="md:col-span-2">{genderField}</div> : <>
                <Field label={t(isCollective ? "admin.workspaces.collectiveType" : "admin.labels.artistType")}>
                  {isCollective ? (
                    <div role="radiogroup" aria-label={t("admin.workspaces.collectiveType")} className="flex gap-4 rounded-lg border border-gray-200 bg-white px-3 py-2">
                      {(["duo", "group"] as const).map((type) => (
                        <label key={type} className="flex items-center gap-2 text-sm text-gray-700">
                          <input type="radio" name="collective-type" value={type}
                            checked={form.type === type}
                            onChange={() => updateForm("type", type)} />
                          {t(`artistFields.types.${type}`)}
                        </label>
                      ))}
                    </div>
                  ) : <select
                    value={form.type ?? ""}
                    onChange={(event) => updateForm("type", event.target.value)}
                    className={inputClass}
                  >
                    {form.type && !artistTypeOptions.some((option) => option.value === form.type) && <option value={form.type}>{form.type}</option>}
                    {artistTypeOptions.map((option) => (
                      <option key={option.value || "empty-artist-type"} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>}
                </Field>

                <Field label={t("admin.labels.primaryRole")}>
                  <select
                    value={form.primary_role ?? ""}
                    onChange={(event) =>
                      updateForm("primary_role", event.target.value)
                    }
                    className={inputClass}
                  >
                    {primaryRoleOptions.map((option) => (
                      <option key={option.value || "empty-primary-role"} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </Field>

                </>}

                <Field label={t("admin.labels.primaryGenre")}>
                  <select
                    value={primaryGenreSelectValue}
                    onChange={(event) => updatePrimaryGenre(event.target.value)}
                    className={inputClass}
                  >
                    {form.primary_genre &&
                      !matchedPrimaryGenreOption &&
                      !RETIRED_PRIMARY_GENRES.has(form.primary_genre.trim().toLowerCase()) && (
                      <option value={form.primary_genre}>{form.primary_genre}</option>
                    )}
                    {primaryGenreOptions.map((option) => (
                      <option
                        key={option.value || "empty-primary-genre"}
                        value={option.value}
                      >
                        {option.isChild ? `\u00A0\u00A0${option.label}` : option.label}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field label={t("admin.labels.profileStatus")}>
                  <select
                    value={form.status ?? "draft"}
                    disabled={!selectedArtistId}
                    onChange={(event) =>
                      updateForm(
                        "status",
                        normalizeStatus(event.target.value)
                      )
                    }
                    className={inputClass}
                  >
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                    <option value="hidden">Hidden</option>
                    <option value="needs_review">Needs Review</option>
                    <option value="duplicate">Duplicate</option>
                  </select>
                </Field>
              </div>

              <Field label={t("admin.labels.otherRoles")}>
                <input
                  value={form.occupations ?? ""}
                  onChange={(event) =>
                    updateForm("occupations", event.target.value)
                  }
                  placeholder="singer, composer, producer"
                  className={inputClass}
                />
              </Field>

              {!isCollective && workspace !== "musicians" && instrumentSection}

              <Field label={t("admin.labels.musicalGenres")}>
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-gray-200 bg-white p-3 md:grid-cols-4">
                  {musicalGenreOptions.length ? (
                    musicalGenreOptions.map((option) => {
                      const selected = isMusicalGenreSelected(
                        parseCsv(form.genres),
                        option
                      );

                      return (
                        <label
                          key={option.value}
                          className="flex items-center gap-2 text-sm text-gray-700"
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={() =>
                              updateForm(
                                "genres",
                                toggleMusicalGenre(form.genres, option)
                              )
                            }
                            className="h-4 w-4"
                          />
                          {option.label}
                        </label>
                      );
                    })
                  ) : (
                    <p className="text-sm text-gray-400">
                      Loading subgenres...
                    </p>
                  )}
                </div>
              </Field>

              <Field label={t("admin.labels.artistTags")}>
                <div className="flex flex-wrap items-stretch gap-2 rounded-lg border border-gray-200 bg-white p-3">
                    {religiousTagOptions.map((tag) => {
                      const selected = parseCsv(form.artist_tags).some(
                        (item) => item.toLowerCase() === tag.toLowerCase()
                      );

                      return (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={selected}
                          onClick={() =>
                            updateForm(
                              "artist_tags",
                              toggleExclusiveCsvValue(
                                form.artist_tags,
                                religiousTagOptions,
                                tag
                              )
                            )
                          }
                          className={`rounded-lg border px-3 py-2 text-sm capitalize transition ${
                            selected
                              ? "border-(--color-flagblue) bg-(--color-flagblue) text-white"
                              : "border-gray-200 bg-white text-gray-700 hover:border-(--color-flagblue)"
                          } flex min-w-24 flex-1 items-center justify-center text-center`}
                        >
                          {tag}
                        </button>
                      );
                    })}

                    <span
                      aria-hidden="true"
                      className="mx-1 h-8 w-px bg-linear-to-b from-transparent via-gray-300 to-transparent"
                    />

                    {careerStageTagOptions.map((tag) => {
                      const selected = parseCsv(form.artist_tags).some(
                        (item) => item.toLowerCase() === tag.toLowerCase()
                      );

                      return (
                        <button
                          key={tag}
                          type="button"
                          aria-pressed={selected}
                          onClick={() =>
                            updateForm(
                              "artist_tags",
                              toggleExclusiveCsvValue(
                                form.artist_tags,
                                careerStageTagOptions,
                                tag
                              )
                            )
                          }
                          className={`rounded-lg border px-3 py-2 text-sm capitalize transition ${
                            selected
                              ? "border-(--color-flagblue) bg-(--color-flagblue) text-white"
                              : "border-gray-200 bg-white text-gray-700 hover:border-(--color-flagblue)"
                          } flex min-w-24 flex-1 items-center justify-center text-center`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                </div>
              </Field>

              <div className="grid gap-4 md:grid-cols-2">
                <Field label={t("admin.labels.officialWebsite")}>
                  <input
                    value={form.website ?? ""}
                    onChange={(event) =>
                      updateForm("website", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="YouTube">
                  <input
                    value={form.youtube ?? ""}
                    onChange={(event) =>
                      updateForm("youtube", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="Facebook">
                  <input
                    value={form.facebook ?? ""}
                    onChange={(event) =>
                      updateForm("facebook", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>

                <Field label="Instagram">
                  <input
                    value={form.instagram ?? ""}
                    onChange={(event) =>
                      updateForm("instagram", event.target.value)
                    }
                    className={inputClass}
                  />
                </Field>
              </div>

              <button
                type="submit"
                disabled={Boolean(loading)}
                className="w-full rounded-lg bg-(--color-flagblue) px-5 py-4 text-sm uppercase tracking-[0.18em] text-white transition disabled:cursor-not-allowed disabled:opacity-40"
              >
                {loading
                  ? t("admin.buttons.processing")
                  : selectedArtistId
                    ? t("admin.buttons.updateArtistProfile")
                    : t("admin.buttons.createArtist")}
              </button>
                </form>
              </div>

              <div id="artist-biography-workspace" hidden={artistWorkspaceTab !== "biography"}>
                <h2 className="sr-only">{t("admin.forms.biography")}</h2>
                {selectedArtistId && selectedArtist && (
                  <ArtistBiographyEditor artistId={selectedArtistId} artistName={selectedArtist.name ?? "Selected artist"} onDirtyChange={setEditorialBiographyDirty} />
                )}
              </div>

            {selectedArtistId && selectedArtist && (
              <div className="mt-5 rounded-xl border border-red-100 bg-red-50/70 p-4">
                <p className="text-[10px] font-normal uppercase tracking-[0.18em] text-red-700">
                  Danger Zone
                </p>
                <p className="mt-2 text-sm leading-relaxed text-red-900">
                  Permanently delete {selectedArtist.name} and all associated
                  cascaded data after verification.
                </p>
                <button
                  type="button"
                  onClick={handleDeleteArtist}
                  disabled={Boolean(loading)}
                  className="mt-4 w-full rounded-lg border border-red-300 bg-white px-5 py-3 text-sm uppercase tracking-[0.18em] text-red-700 transition hover:bg-red-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Delete Artist Permanently
                </button>
              </div>
            )}
          </section>

          {selectedArtistId && !isCollective && <ArtistFamilyRelationshipsManager artistId={selectedArtistId} />}

          <details className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm" open>
            <summary className="cursor-pointer text-xs font-normal uppercase tracking-[0.2em] text-(--color-wikicrimson)">
              {t(isCollective ? "admin.workspaces.members" : "admin.workspaces.groupsProjects")}
              {selectedArtistId ? ` (${managedRelationships.length})` : ""}
            </summary>

            <div className="mt-5 space-y-5">
              {!selectedArtistId ? (
                <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-500">
                  Select and save an artist before adding groups or projects.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-lg border border-gray-100">
                    <table className="min-w-full divide-y divide-gray-100 text-sm">
                      <thead className="bg-gray-50 text-left text-[10px] uppercase tracking-[0.16em] text-gray-400">
                        <tr>
                          <th className="px-3 py-2 font-normal">Artist</th>
                          <th className="px-3 py-2 font-normal">Relationship</th>
                          <th className="px-3 py-2 font-normal">From</th>
                          <th className="px-3 py-2 font-normal">To</th>
                          <th className="px-3 py-2 font-normal">Notes</th>
                          <th className="px-3 py-2 text-right font-normal">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {managedRelationships.length ? (
                          managedRelationships.map((item) => (
                            <tr key={item.id} className="align-top">
                              <td className="px-3 py-3 text-(--color-flagblue)">
                                {(item.target_artist_id === selectedArtistId ? item.source_artist : item.target_artist)?.name ?? "Unknown artist"}
                              </td>
                              <td className="px-3 py-3 text-gray-700">
                                {formatArtistRelationshipType(item.relationship_type)}{item.end_year && item.relationship_type !== "founder_of" ? ` \u00b7 ${t("admin.workspaces.former")}` : ""}
                              </td>
                              <td className="px-3 py-3 text-gray-500">
                                {item.start_year ?? "-"}
                              </td>
                              <td className="px-3 py-3 text-gray-500">
                                {item.end_year ?? "-"}
                              </td>
                              <td className="max-w-52 px-3 py-3 text-gray-500">
                                <span className="line-clamp-2">{item.notes || "-"}</span>
                              </td>
                              <td className="px-3 py-3">
                                <div className="flex justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleEditRelationship(item)}
                                    className="rounded-md border border-gray-200 bg-white px-3 py-1.5 text-xs text-(--color-flagblue) transition hover:border-(--color-flagblue)"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteRelationship(item)}
                                    className="rounded-md border border-red-100 bg-white px-3 py-1.5 text-xs text-(--color-wikicrimson) transition hover:border-(--color-wikicrimson)"
                                  >
                                    Delete
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={6} className="px-3 py-4 text-sm text-gray-400">
                              {t("admin.workspaces.noRelationships")}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="rounded-lg border border-gray-100 bg-gray-50 p-4">
                    <div className="mb-4 flex items-center justify-between gap-3">
                      <p className="text-[10px] font-normal uppercase tracking-[0.18em] text-gray-400">
                        {editingRelationshipId ? "Edit Relationship" : "Add Relationship"}
                      </p>

                      {editingRelationshipId && (
                        <button
                          type="button"
                          onClick={resetRelationshipForm}
                          className="text-xs font-semibold text-(--color-wikicrimson)"
                        >
                          Cancel
                        </button>
                      )}
                    </div>

                    <div className="grid gap-4 md:grid-cols-2">
                      <Field label="Related Artist">
                        <div className="relative">
                          <input
                            value={
                              relationshipArtistSearch ||
                              selectedRelationshipArtist?.name ||
                              ""
                            }
                            onChange={(event) => {
                              setRelationshipArtistSearch(event.target.value);
                              updateRelationshipForm("target_artist_id", "");
                              setRelationshipArtistPickerOpen(true);
                            }}
                            onFocus={() => setRelationshipArtistPickerOpen(true)}
                            onBlur={() => {
                              window.setTimeout(
                                () => setRelationshipArtistPickerOpen(false),
                                120
                              );
                            }}
                            placeholder={t("admin.workspaces.relatedSearch")}
                            className={inputClass}
                            role="combobox"
                            aria-expanded={relationshipArtistPickerOpen}
                            aria-controls="relationship-artist-picker-results"
                          />

                          {relationshipArtistPickerOpen && (
                            <div
                              id="relationship-artist-picker-results"
                              className="absolute left-0 right-0 top-[calc(100%+0.35rem)] z-30 max-h-64 overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg"
                            >
                              {filteredRelationshipArtists.length ? (
                                filteredRelationshipArtists.map((artist) => (
                                  <button
                                    key={artist.id}
                                    type="button"
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => handleSelectRelationshipArtist(artist)}
                                    className="block w-full border-b border-gray-100 px-3 py-2 text-left text-sm text-gray-700 transition last:border-none hover:bg-(--color-flagblue)/5"
                                  >
                                    <span className="block truncate font-medium">
                                      {artist.name}
                                    </span>
                                    <span className="mt-0.5 block text-[10px] uppercase tracking-[0.14em] text-gray-400">
                                      {artist.type || "artist"}
                                    </span>
                                  </button>
                                ))
                              ) : (
                                <p className="px-3 py-2 text-sm text-gray-400">
                                  No artists found.
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </Field>

                      <Field label="Relationship Type">
                        <select
                          value={relationshipForm.relationship_type}
                          onChange={(event) =>
                            updateRelationshipForm(
                              "relationship_type",
                              event.target.value as ArtistRelationshipType
                            )
                          }
                          className={inputClass}
                        >
                          {relationshipTypeOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </Field>

                      <Field label="Start Year">
                        <input
                          type="number"
                          value={relationshipForm.start_year}
                          onChange={(event) =>
                            updateRelationshipForm("start_year", event.target.value)
                          }
                          className={inputClass}
                        />
                      </Field>

                      <Field label="End Year">
                        <input
                          type="number"
                          value={relationshipForm.end_year}
                          onChange={(event) =>
                            updateRelationshipForm("end_year", event.target.value)
                          }
                          className={inputClass}
                        />
                      </Field>
                    </div>

                    <div className="mt-4">
                      <Field label="Notes">
                        <textarea
                          value={relationshipForm.notes}
                          onChange={(event) =>
                            updateRelationshipForm("notes", event.target.value)
                          }
                          className={`${inputClass} min-h-20 resize-y`}
                          placeholder="Optional context for this group or project."
                        />
                      </Field>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleSaveRelationship()}
                      disabled={Boolean(loading)}
                      className="mt-4 w-full rounded-lg bg-(--color-flagblue) px-5 py-3 text-xs uppercase tracking-[0.18em] text-white transition disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {editingRelationshipId ? "Update Relationship" : "Add Relationship"}
                    </button>
                  </div>

                  {!isCollective && incomingRelationships.length > 0 && (
                    <div className="rounded-lg border border-gray-100 bg-white p-4">
                      <h3 className="text-[10px] font-normal uppercase tracking-[0.18em] text-gray-400">
                        Members
                      </h3>
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {incomingRelationships.map((item) => {
                          const years = formatRelationshipYears(
                            item.start_year,
                            item.end_year
                          );

                          return (
                            <div
                              key={item.id}
                              className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2"
                            >
                              <p className="truncate text-sm font-medium text-(--color-flagblue)">
                                {item.source_artist?.name ?? "Unknown artist"}
                              </p>
                              <p className="mt-0.5 text-xs text-gray-500">
                                {[
                                  formatArtistRelationshipType(item.relationship_type),
                                  years,
                                ]
                                  .filter(Boolean)
                                  .join(", ")}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </details>

        </main>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="block">
      <span className="mb-1 block text-[10px] font-normal uppercase tracking-[0.18em] text-gray-400">
        {label}
      </span>

      {children}
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm font-normal text-gray-800 outline-none transition focus:border-(--color-flagblue)";
