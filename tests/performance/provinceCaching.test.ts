import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as jsxRuntime from "react/jsx-runtime";
import ts from "typescript";
import en from "../../messages/en.json";
import es from "../../messages/es.json";
import * as shared from "../../src/lib/artistDirectoryShared";
import * as provinceSlug from "../../src/lib/provinceSlug";
import * as publicCatalogCache from "../../src/lib/publicCatalogCache";
import * as seo from "../../src/lib/seo";

// These tests evaluate the real loaders and pages with an in-memory database.
// unstable_cache is a pass-through that records its options, so they prove what
// a loader returns or throws, NOT how Next.js stores, expires or serves it.

type Row = Record<string, unknown>;
type PageProps = { params: Promise<object>; searchParams?: Promise<object> };
type Page = (props: PageProps) => Promise<{ type: unknown; props: Row }>;
type Metadata = { title: unknown; alternates: { canonical: string; languages: Row } };
type Directory = { artists: Row[]; totalCount: number };

const row = (name: string, province: string | null, extra: Row = {}): Row => ({
  id: name, slug: name, name, province, status: "published", type: "solo_artist", ...extra,
});
const ROWS: Row[] = [
  row("Azuano Dos", "Azua"),
  row("Azuano Uno", "Azua"),
  row("Borrador Azuano", "Azua", { status: "draft" }),
  row("Borrador Dajabonero", "Dajabón", { status: "draft" }),
  row("Exterior Solista", "Nacido en el Exterior"),
  row("Exterior Grupo", "Nacido en el Exterior", { type: "group" }),
  row("Sin Provincia", null),
];

// Implements only the query methods these loaders use; any other call throws.
function fakeDatabase(rows: Row[]) {
  const state = { rows, failing: false, queries: 0 };
  const from = (table: string) => {
    assert.equal(table, "artists");
    let result = [...state.rows];
    let window: [number, number] | undefined;
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => { result = result.filter((item) => item[key] === value); return query; },
      not: (key: string, operator: string, value: unknown) => {
        assert.deepEqual([operator, value], ["is", null]);
        result = result.filter((item) => item[key] != null);
        return query;
      },
      in: (key: string, values: unknown[]) => { result = result.filter((item) => values.includes(item[key])); return query; },
      order: (key: string, { ascending }: { ascending: boolean }) => {
        result.sort((a, b) => String(a[key]).localeCompare(String(b[key])) * (ascending ? 1 : -1));
        return query;
      },
      range: (start: number, end: number) => { window = [start, end]; return query; },
      then: (resolve: (value: object) => unknown, reject: (reason: unknown) => unknown) => {
        state.queries += 1;
        const response = state.failing
          ? { data: null, count: null, error: { message: "fixture failure", code: "XX000" } }
          : { data: window ? result.slice(window[0], window[1] + 1) : result, count: result.length, error: null };
        return Promise.resolve(response).then(resolve, reject);
      },
    };
    return query;
  };
  return { state, getSupabaseClient: () => ({ from }) };
}

function fixture(rows: Row[] = ROWS) {
  const database = fakeDatabase(rows);
  const caches: { key: string[]; options: { revalidate: number; tags: string[] } }[] = [];
  const requestLocales: string[] = [];
  const notFound = new Error("NOT_FOUND");
  const ArtistDirectory = () => null;

  const translate = (locale: string, namespace: string) => (key: string, values: Record<string, string> = {}) => {
    let message: unknown = locale === "es" ? es : en;
    for (const part of `${namespace}.${key}`.split(".")) message = (message as Row | undefined)?.[part];
    assert.equal(typeof message, "string", `Missing ${locale} message: ${namespace}.${key}`);
    return (message as string).replace(/\{(\w+)\}/g, (_match, name: string) => {
      assert.ok(name in values, `Missing value: ${name}`);
      return values[name];
    });
  };

  const load = (path: string, dependencies: Record<string, unknown>) => {
    const { outputText } = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    });
    const exports: Record<string, unknown> = {};
    vm.runInThisContext(`(function (exports, require) {${outputText}\n})`, { filename: path })(exports, (name: string) => {
      if (name in dependencies) return dependencies[name];
      throw new Error(`Unexpected dependency in ${path}: ${name}`);
    });
    return exports;
  };

  const dependencies: Record<string, unknown> = {
    "react/jsx-runtime": jsxRuntime,
    "next/cache": {
      unstable_cache: (loader: unknown, key: string[], options: { revalidate: number; tags: string[] }) => {
        caches.push({ key, options });
        return loader;
      },
    },
    "next/navigation": { notFound: () => { throw notFound; } },
    "next-intl/server": {
      setRequestLocale: (locale: string) => { requestLocales.push(locale); },
      getTranslations: async (input: string | { locale: string; namespace: string }) => {
        if (typeof input !== "string") return translate(input.locale, input.namespace);
        const locale = requestLocales.at(-1);
        assert.ok(locale, "getTranslations ran before setRequestLocale; the page would become dynamic");
        return translate(locale, input);
      },
    },
    "@/components/artists/ArtistDirectory": { __esModule: true, default: ArtistDirectory },
    "@/lib/artistDirectoryShared": shared,
    "@/lib/provinceSlug": provinceSlug,
    "@/lib/publicCatalogCache": publicCatalogCache,
    "@/lib/seo": seo,
    "@/lib/supabase": { getSupabaseClient: database.getSupabaseClient },
  };
  const directory = load("src/lib/artistDirectoryData.ts", dependencies);
  const provinces = load("src/lib/provinces.ts", dependencies);
  const withLoaders = { ...dependencies, "@/lib/artistDirectoryData": directory, "@/lib/provinces": provinces };
  const provincePage = load("src/app/[locale]/provinces/[slug]/page.tsx", withLoaders);
  const groupsPage = load("src/app/[locale]/artists/groups/page.tsx", withLoaders);

  return {
    database: database.state, caches, notFound, ArtistDirectory, provincePage,
    renderGroups: groupsPage.default as Page,
    getDirectory: directory.getArtistDirectoryInitialData as (options: object) => Promise<Directory>,
    getBySlug: provinces.getPublishedProvinceBySlug as (slug: string) => Promise<Row | null>,
    getProvinces: provinces.getPublishedProvinces as () => Promise<Row[]>,
    render: (slug: string, locale = "en") =>
      (provincePage.default as Page)({ params: Promise.resolve({ slug, locale }) }),
    metadata: (slug: string, locale = "en") =>
      (provincePage.generateMetadata as (props: PageProps) => Promise<Metadata>)({ params: Promise.resolve({ slug, locale }) }),
  };
}

const names = (directory: unknown) => (directory as Directory).artists.map((artist) => artist.name);

// The loaders log the failures these tests cause on purpose.
async function quietly<T>(run: () => Promise<T>) {
  const original = console.error;
  console.error = () => {};
  try { return await run(); } finally { console.error = original; }
}

test("a failed directory query rejects, an empty result succeeds, and a retry recovers", async () => {
  const site = fixture();
  site.database.failing = true;
  await quietly(() => assert.rejects(site.getDirectory({ fixedProvince: "Azua" }), /could not be loaded/));

  site.database.failing = false;
  const empty = await site.getDirectory({ fixedProvince: "Samaná" });
  assert.deepEqual([empty.artists, empty.totalCount], [[], 0]);
  const recovered = await site.getDirectory({ fixedProvince: "Azua" });
  assert.deepEqual([names(recovered), recovered.totalCount], [["Azuano Dos", "Azuano Uno"], 2]);
});

test("a failed province lookup rejects instead of looking like an unknown province", async () => {
  const site = fixture();
  site.database.failing = true;
  await assert.rejects(site.getBySlug("azua"), /Unable to load published provinces/);
  // /discover and the static sitemap keep their existing tolerant behaviour.
  assert.deepEqual(await quietly(() => site.getProvinces()), []);

  site.database.failing = false;
  assert.deepEqual(await site.getBySlug("azua"), { name: "Azua", slug: "azua", count: 2 });
  assert.equal(await site.getBySlug("no-existe"), null);
  assert.equal(await fixture([]).getBySlug("azua"), null, "an empty catalog is a valid answer");
});

test("the province lookup reads past the first page of rows", async () => {
  const site = fixture([...Array.from({ length: 1000 }, (_, i) => row(`A${i}`, "Azua")), row("Última", "Valverde")]);
  assert.equal((await site.getBySlug("valverde"))?.count, 1);
  assert.equal(site.database.queries, 2);
});

test("drafts stay hidden and publishing one creates its province", async () => {
  const site = fixture();
  assert.deepEqual(names((await site.render("azua")).props.initialData), ["Azuano Dos", "Azuano Uno"]);
  await assert.rejects(site.render("dajabon"), site.notFound);
  assert.deepEqual(await site.metadata("dajabon"), {});

  site.database.rows = ROWS.map((item) => item.name === "Borrador Dajabonero" ? { ...item, status: "published" } : item);
  assert.deepEqual(names((await site.render("dajabon")).props.initialData), ["Borrador Dajabonero"]);
});

test("a database failure never renders as a missing or an empty province page", async () => {
  const site = fixture();
  site.database.failing = true;
  await quietly(() => assert.rejects(site.render("azua"), (error) => error !== site.notFound));
  await assert.rejects(site.metadata("azua"), /Unable to load published provinces/);
});

for (const [locale, prefix, messages] of [["en", "", en], ["es", "/es", es]] as const) {
  test(`${locale}: province page and metadata use the route locale`, async () => {
    const site = fixture();
    const { type, props } = await site.render("azua", locale);
    assert.equal(type, site.ArtistDirectory);
    assert.equal(props.heading, messages.artistDirectory.provinceHeading.replace("{province}", "Azua"));
    assert.deepEqual([props.path, props.fixedProvince, props.fixedArtistTypes], ["/provinces/azua", "Azua", undefined]);

    const metadata = await site.metadata("azua", locale);
    assert.ok(JSON.stringify(metadata.title).includes(messages.artistDirectory.provinceMetadataTitle.replace("{province}", "Azua")));
    assert.equal(metadata.alternates.canonical, `https://mangulina.do${prefix}/provinces/azua`);
    assert.equal(metadata.alternates.languages.es, "https://mangulina.do/es/provinces/azua");
  });

  test(`${locale}: the born-abroad page keeps its own wording and lists solo artists only`, async () => {
    const { props } = await fixture().render("nacido-en-el-exterior", locale);
    assert.equal(props.heading, messages.artistDirectory.abroadHeading);
    assert.deepEqual(props.fixedArtistTypes, ["solo_artist"]);
    assert.deepEqual(names(props.initialData), ["Exterior Solista"]);
  });
}

test("the page is cacheable and its data shares the directory lifetime and tag", async () => {
  const site = fixture();
  assert.equal(site.provincePage.revalidate, 86400);
  assert.equal(site.provincePage.dynamic, undefined);
  assert.deepEqual((site.provincePage.generateStaticParams as () => unknown[])(), []);
  // render() passes no searchParams, so a page that read them would have thrown.
  await site.render("azua");
  assert.equal(site.caches.length, 2);
  for (const { options } of site.caches) {
    assert.deepEqual(options, { revalidate: 86400, tags: [publicCatalogCache.PUBLIC_ARTIST_DIRECTORY_CACHE_TAG] });
  }
  assert.notDeepEqual(site.caches[0].key, site.caches[1].key);
});

test("a dynamic directory sharing the loader fails during an outage and then recovers", async () => {
  const site = fixture();
  const render = () => site.renderGroups({ params: Promise.resolve({ locale: "en" }), searchParams: Promise.resolve({}) });
  site.database.failing = true;
  await quietly(() => assert.rejects(render(), /could not be loaded/));
  site.database.failing = false;
  assert.deepEqual(names((await render()).props.initialData), ["Exterior Grupo"]);
});
