import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as presentation from "../../src/lib/workPagePresentation";
import * as identity from "../../src/lib/songIdentity";

// Evaluate the real TSX with fixture-only server dependencies. Importing the
// page's database loaders here would defeat the isolated rendering boundary.
function fixtureModule(path: string, locale: string, extraExport = "") {
  function Link({ href, children }: { href: string; children: React.ReactNode }) {
    return React.createElement("a", { href: `${locale === "es" ? "/es" : ""}${href}` }, children);
  }
  const dependencies: Record<string, unknown> = {
    "react/jsx-runtime": jsxRuntime,
    "@/i18n/navigation": { Link },
    "next-intl/server": {
      getLocale: async () => locale,
      getTranslations: async () => (key: string) => key,
    },
    "@/lib/songIdentity": identity,
    "@/lib/workPagePresentation": presentation,
    "@/lib/queries/songCatalog": { creditItems: () => [] },
    "@/components/organisms/SongPersonnelCredits": { __esModule: true, default: () => null },
    "@/components/organisms/SongPlatformLinksSection": { __esModule: true, default: () => null },
  };
  const source = readFileSync(path, "utf8") + extraExport;
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports: Record<string, unknown> = {};
  vm.runInNewContext(compiled, {
    exports,
    require: (name: string) => {
      if (name in dependencies) return dependencies[name];
      // Unused imports in the release page must never execute backend code.
      return new Proxy({}, { get: (_target, property) => property === "__esModule" ? true :
        () => { throw new Error(`Unexpected dependency: ${name}`); } });
    },
  }, { filename: path });
  return { exports, Link };
}

function linksIn(node: React.ReactNode, linkType: unknown): React.ReactElement<{ href: string; prefetch?: boolean }>[] {
  if (Array.isArray(node)) return node.flatMap((child) => linksIn(child, linkType));
  if (!React.isValidElement<{ children?: React.ReactNode; href: string; prefetch?: boolean }>(node)) return [];
  return [...(node.type === linkType ? [node] : []), ...linksIn(node.props.children, linkType)];
}

for (const locale of ["en", "es"]) {
  test(`${locale}: release tracks retain navigable anchors without speculative prefetch`, async () => {
    const { exports, Link } = fixtureModule("src/app/[locale]/releases/[slug]/page.tsx", locale,
      "\nexport { ReleaseTrackList as FixtureTrackList };\n");
    const render = exports.FixtureTrackList as (props: object) => Promise<React.ReactNode>;
    const tree = await render({ tracks: [
      { id: "a", recordingId: "recording-a", recordingSlug: "canonical-song", title: "Fixture song", trackNumber: 1, durationMs: 180000 },
      { id: "b", recordingId: "recording-b", recordingSlug: null, title: "UUID fallback", trackNumber: 2 },
      { id: "c", recordingId: null, title: "Unlinked track", trackNumber: 3 },
    ] });
    const links = linksIn(tree, Link);
    assert.deepEqual(links.map((link) => link.props.href), ["/songs/canonical-song", "/songs/recording-b"]);
    assert.ok(links.every((link) => link.props.prefetch === false));
    const html = renderToStaticMarkup(tree);
    assert.ok(html.includes(`href="${locale === "es" ? "/es" : ""}/songs/canonical-song"`));
    assert.ok(html.includes("Unlinked track"));
  });

  test(`${locale}: work-version cards preserve all catalog destinations without prefetch`, async () => {
    const { exports, Link } = fixtureModule("src/components/organisms/SongVersionsSection.tsx", locale);
    const render = exports.default as (props: object) => Promise<React.ReactNode>;
    const tree = await render({ workPage: true, context: {
      work: { id: "work-a", slug: "fixture-work", title: "Fixture work", language: "es" },
      work_credits: [], recordings: [{
        id: "recording-a", slug: "fixture-song", title: "Fixture song",
        artist_id: "artist-a", artist_name: "Fixture artist", artist_slug: "fixture-artist",
        credits: [], platform_links: [], version: null, duration: 180000,
        appearances: [{ title: "Fixture release", slug: "fixture-release", year: 2000 }],
      }],
    } });
    const links = linksIn(tree, Link);
    assert.deepEqual(links.map((link) => link.props.href), [
      "/songs/work-fixture-work", "/artists/fixture-artist", "/releases/fixture-release", "/songs/fixture-song",
    ]);
    assert.ok(links.every((link) => link.props.prefetch === false));
    const html = renderToStaticMarkup(tree);
    for (const link of links) {
      assert.ok(html.includes(`href="${locale === "es" ? "/es" : ""}${link.props.href}"`));
    }
    assert.ok(html.includes("Fixture work"));
    assert.ok(html.includes("Fixture release"));
  });
}
