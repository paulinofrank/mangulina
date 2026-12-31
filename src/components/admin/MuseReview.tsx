"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight, Check, ChevronRight, FileText, RefreshCw, Search, ShieldCheck, Users } from "lucide-react";
import type { Proposal } from "@/lib/muse/service";
import type { ReviewProfile, ReviewPreview } from "@/lib/muse/reviewPresentation";
import MuseProfilePreview from "./MuseProfilePreview";

type Item = { proposal: Proposal; revision: string };
type Workspace = { profiles: ReviewProfile[]; proposals: Item[] };
const editorHref = (id: string) => `/admin/artists?artistId=${encodeURIComponent(id)}`;
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function MuseReview() {
  const t = useTranslations("museReview");
  const locale = useLocale();
  const [workspace, setWorkspace] = useState<Workspace>({ profiles: [], proposals: [] });
  const [selectedId, setSelectedId] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [language, setLanguage] = useState<"en" | "es">(locale === "es" ? "es" : "en");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewResult, setPreviewResult] = useState<{ key: string; data: ReviewPreview | null }>({ key: "", data: null });
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [generation, setGeneration] = useState(0);
  const busy = loading || saving;
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/muse-review", { cache: "no-store", signal });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      setWorkspace({ profiles: data.profiles, proposals: data.proposals });
      setSelectedId(current => data.profiles.some((p: ReviewProfile) => p.id === current) ? current : data.profiles[0]?.id ?? "");
      setRequestId(null); setExpanded({}); setGeneration(value => value + 1);
    } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : t("failed")); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [t]);
  useEffect(() => { const controller = new AbortController(); void Promise.resolve().then(() => { if (!controller.signal.aborted) void load(controller.signal); }); return () => controller.abort(); }, [load]);
  const selected = workspace.profiles.find(p => p.id === selectedId);
  const requests = workspace.proposals.filter(item => selected?.requestIds.includes(item.proposal.id));
  const active = requestId === "saved" || (!requestId && selected?.status === "draft") ? undefined : requests.find(item => item.proposal.id === requestId) ?? requests[0];
  const activeId = active?.proposal.id;
  const previewKey = `${selectedId}:${activeId ?? ""}:${language}:${generation}`;
  const preview = previewResult.key === previewKey ? previewResult.data : null;
  const previewLoading = Boolean(selectedId && previewResult.key !== previewKey);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ preview: selectedId, locale: language });
    if (activeId) params.set("request", activeId);
    void fetch(`/api/admin/muse-review?${params}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      if (!controller.signal.aborted) { setPreviewResult({ key: previewKey, data: data.preview }); setError(""); }
    }).catch(e => { if (!controller.signal.aborted) { setError(e instanceof Error ? e.message : t("failed")); setPreviewResult({ key: previewKey, data: null }); } });
    return () => controller.abort();
  }, [selectedId, activeId, language, generation, previewKey, t]);
  const profiles = useMemo(() => workspace.profiles.filter(p => normalize(p.name).includes(normalize(query)) && (filter === "all" || filter === "requests" && p.requestIds.length > 0 || filter === "drafts" && p.status === "draft")), [workspace.profiles, query, filter]);
  async function resolve(item: Item, resolution: "approve" | "reject") {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/muse-review", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.proposal.id, expectedProposalRevision: item.revision, resolution, expandedScope: expanded[item.proposal.id] ?? false }) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      await load();
      setNotice(t(data.outcome === "flag_reviewed" ? "flagReviewed" : data.refresh?.status === "pending" ? "refreshPending" : data.outcome === "rejected" ? "rejected" : "applied"));
    } catch (e) { setError(e instanceof Error ? e.message : t("failed")); }
    finally { setSaving(false); }
  }
  const p = active?.proposal;
  const dependencies = Object.entries(p?.dependencies ?? {}).filter(([, count]) => typeof count === "number" && count > 0);
  const canApprove = !busy && !previewLoading && preview?.proposalId === p?.id && !preview?.stale && (dependencies.length === 0 || expanded[p?.id ?? ""]);
  return <section className="space-y-5" aria-busy={busy}>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/5 bg-white p-4 shadow-sm sm:px-5">
      <div className="flex items-center gap-4 text-sm text-gray-500"><span><strong className="text-gray-900">{workspace.profiles.length}</strong> {t("profiles")}</span><span className="h-4 border-l border-gray-200" /><span><strong className="text-gray-900">{workspace.profiles.filter(profile => profile.requestIds.length > 0).length}</strong> {t("currentProposals")}</span></div>
      <button className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50" disabled={busy} onClick={() => void load()}><RefreshCw size={14} className={loading ? "animate-spin" : ""} />{t("refresh")}</button>
    </div>
    {error && <p role="alert" className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
    <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="rounded-xl border border-black/5 bg-white shadow-sm lg:sticky lg:top-6">
        <div className="space-y-4 border-b border-gray-100 p-4">
          <label className="relative block"><Search size={15} className="absolute left-3 top-3 text-gray-400" /><span className="sr-only">{t("searchProfiles")}</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder={t("searchProfiles")} className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-(--color-flagblue) focus:ring-2 focus:ring-(--color-flagblue)/10" /></label>
          <div className="flex gap-1 rounded-lg bg-gray-100 p-1">{["all", "requests", "drafts"].map(value => <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)} className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium uppercase tracking-wide transition ${filter === value ? "bg-(--color-flagblue) text-white shadow-sm" : "text-gray-500 hover:text-gray-900"}`}>{t(value)}</button>)}</div>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-2">
          {!loading && profiles.length === 0 && <p className="p-5 text-sm text-gray-500">{t("noProfiles")}</p>}
          {loading && workspace.profiles.length === 0 && <div className="space-y-3 p-3" role="status" aria-label={t("loading")}>{[1, 2, 3].map(n => <div key={n} className="h-16 animate-pulse rounded-xl bg-gray-100" />)}</div>}
          {profiles.map(profile => <button key={profile.id} aria-pressed={selectedId === profile.id} onClick={() => { setSelectedId(profile.id); setRequestId(null); }} className={`group flex w-full items-center gap-3 rounded-xl p-3 text-left transition ${selectedId === profile.id ? "bg-(--color-flagblue)/5 ring-1 ring-inset ring-(--color-flagblue)/15" : "hover:bg-gray-50"}`}>
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${selectedId === profile.id ? "bg-(--color-flagblue) text-white" : "bg-gray-100 text-gray-500"}`}>{profile.name.split(/\s+/).slice(0, 2).map(word => word[0]).join("")}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-gray-900">{profile.name}</span><span className="mt-1 block text-xs text-gray-500">{profile.requestIds.length ? t("currentProposal") : t("savedDraft")}</span></span><ChevronRight size={15} className="shrink-0 text-gray-400" />
          </button>)}
        </div>
        <p className="border-t border-gray-100 px-4 py-3 text-xs leading-relaxed text-gray-400">{t("recentDraftsNote")}</p>
      </aside>
      <div className="min-w-0 space-y-4">
        {!selected ? <div className="rounded-xl border border-dashed border-gray-200 bg-white p-14 text-center"><Users className="mx-auto mb-4 text-gray-300" size={32} /><p className="text-sm text-gray-500">{t("chooseProfile")}</p></div> : <>
          <div className="rounded-xl border border-black/5 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-4">
              <div className="flex items-center gap-2"><h2 className="text-xs font-normal uppercase tracking-[0.18em] text-(--color-wikicrimson)">{t("profilePreview")}</h2><span className="rounded-full bg-gray-100 px-2 py-1 text-[11px] text-gray-500">{t("privatePreview")}</span></div>
              <a href={editorHref(selected.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium uppercase tracking-wide text-(--color-flagblue) transition hover:border-(--color-wikicrimson) hover:text-(--color-wikicrimson)">{t("openEditor")}<ArrowUpRight size={15} /></a>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 bg-gray-50/60 px-5 py-3">
              <div className="flex flex-wrap gap-2"><button disabled={busy} onClick={() => setRequestId("saved")} className={`rounded-lg border px-3 py-2 text-xs font-medium ${!active ? "border-(--color-flagblue) bg-(--color-flagblue) text-white" : "border-gray-200 bg-white text-gray-500"}`}>{selected.status === "draft" ? t("workingDraft") : t("savedProfile")}</button>{requests.length > 0 && <button disabled={busy} onClick={() => setRequestId(requests[0].proposal.id)} className={`rounded-lg border px-3 py-2 text-xs font-medium ${active ? "border-(--color-flagblue) bg-(--color-flagblue) text-white" : "border-gray-200 bg-white text-gray-500"}`}>{t("currentProposal")} · {requests.length}</button>}</div>
              <div className="flex gap-1" aria-label={t("biographyLanguage")}>{(["en", "es"] as const).map(lang => <button key={lang} aria-pressed={language === lang} onClick={() => setLanguage(lang)} className={`rounded px-2 py-1 text-xs ${language === lang ? "bg-white font-semibold text-gray-800 shadow-sm ring-1 ring-gray-200" : "text-gray-400"}`}>{lang.toUpperCase()}</button>)}</div>
            </div>
            {preview?.stale && <p role="alert" className="m-5 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t("stalePreview")}</p>}
            {previewLoading ? <div className="grid animate-pulse gap-8 p-8 sm:grid-cols-[160px_1fr]" role="status" aria-label={t("loading")}><div className="h-40 rounded-xl bg-gray-100" /><div className="space-y-4">{[1, 2, 3, 4].map(n => <div key={n} className="h-4 rounded bg-gray-100" />)}</div></div> : preview && <MuseProfilePreview preview={preview} />}
            <p className="border-t border-gray-100 px-5 py-3 text-xs leading-relaxed text-gray-400">{active ? t("singleRequestNote") : t("previewScope")}</p>
          </div>
          {active && requests.length > 1 && <label className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600"><span>{t("protectedChange")}</span><select className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2" value={activeId} onChange={event => setRequestId(event.target.value)}>{requests.map(item => <option key={item.proposal.id} value={item.proposal.id}>{item.proposal.kind === "artists" && item.proposal.action === "edit" ? t("profileDetails") : t(item.proposal.action)}{item.proposal.kind === "biographies" ? ` · ${String(item.proposal.patch.locale ?? item.proposal.before.locale ?? "")}` : ""}</option>)}</select></label>}
          {active && p ? <section className="rounded-xl border border-black/5 bg-white p-5 shadow-sm sm:p-6">
            <div className="mb-4 flex items-center gap-2"><ShieldCheck size={18} className="text-(--color-flagblue)" /><h3 className="text-base font-semibold tracking-normal text-gray-900">{t(p.action)}</h3></div>
            <p className="text-sm leading-relaxed text-gray-600">{p.action === "duplicate_flag" ? t("duplicateNotice") : p.action === "photo" ? t("photoReview") : p.action === "delete" ? t("deleteWarning") : t("approvalNote")}</p>
            {p.action === "edit" && <p className="mt-3 text-xs text-gray-500">{t("fieldsIncluded")}: {Object.keys(p.patch).map(field => field.replaceAll("_", " ")).join(" · ")}</p>}
            {p.action === "duplicate_flag" && typeof p.patch.retainedArtistId === "string" && <a href={editorHref(p.patch.retainedArtistId)} className="mt-3 inline-flex items-center gap-1 text-sm text-(--color-flagblue) hover:underline">{t("openRetained")}<ArrowUpRight size={14} /></a>}
            <details className="mt-5 rounded-lg bg-gray-50 p-3 text-sm text-gray-600"><summary className="cursor-pointer font-medium"><FileText size={14} className="mr-2 inline" />{t("evidence")}</summary><p className="mt-4 leading-relaxed">{p.reason}</p><ul className="mt-4 space-y-4">{p.evidence.map((e, i) => <li key={i} className="border-t border-gray-200 pt-3"><strong className="text-xs uppercase tracking-wide">{e.field.replaceAll("_", " ")}</strong><p className="my-1 leading-relaxed">{e.claim}</p>{/^https?:\/\//i.test(e.source) ? <a href={e.source} target="_blank" rel="noopener noreferrer" className="break-all text-xs text-(--color-flagblue) underline underline-offset-2">{e.source}</a> : <span className="break-all text-xs">{e.source}</span>}</li>)}</ul></details>
            {dependencies.length > 0 && <div className="mt-4 rounded-lg border border-amber-100 bg-amber-50/50 p-4 text-sm">
              <details><summary className="cursor-pointer font-medium text-amber-950">{t("dependencies")}</summary><ul className="mt-3 space-y-3 text-xs text-gray-600">{dependencies.map(([name, count]) => <li key={name}><strong>{name.split(".")[0].replaceAll("_", " ")} · {String(count)}</strong>{Array.isArray(p.dependencies[`${name}.records`]) && <ul className="mt-1 space-y-1">{(p.dependencies[`${name}.records`] as string[]).map((record, index) => { let id = ""; let recordRevision = ""; try { const reference = JSON.parse(record); id = String(reference.id ?? ""); recordRevision = String(reference.revision ?? ""); } catch { id = record; } return <li key={index} className="break-all font-mono text-[11px]"><span>{id}</span>{recordRevision && <span className="mt-0.5 block text-gray-400">{t("revision")}: {recordRevision}</span>}</li>; })}</ul>}</li>)}</ul></details>
              <label className="mt-3 flex cursor-pointer items-start gap-2 leading-relaxed text-amber-950"><input type="checkbox" className="mt-1 accent-blue-900" disabled={busy} checked={expanded[p.id] ?? false} onChange={e => setExpanded({ ...expanded, [p.id]: e.target.checked })} />{t("expandedScope")}</label>
            </div>}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-5"><button disabled={busy} onClick={() => void resolve(active, "reject")} className="rounded-lg border border-gray-200 px-4 py-2.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-40">{t(p.action === "duplicate_flag" ? "dismissFlag" : "reject")}</button><button disabled={!canApprove} onClick={() => void resolve(active, "approve")} className={`inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-35 ${p.action === "delete" ? "bg-red-700 hover:bg-red-800" : "bg-(--color-flagblue) hover:bg-blue-950"}`}><Check size={15} />{t(p.action === "duplicate_flag" ? "acknowledgeFlag" : "approve")}</button></div>
          </section> : <div className="flex items-center justify-between gap-4 rounded-xl border border-gray-200 bg-white px-5 py-4"><p className="text-sm text-gray-500">{t("savedDraftNote")}</p><a href={editorHref(selected.id)} className="shrink-0 rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs font-medium uppercase tracking-wide text-(--color-flagblue) transition hover:border-(--color-wikicrimson) hover:text-(--color-wikicrimson)">{t("openEditor")} ↗</a></div>}
          <details className="rounded-xl border border-gray-200 bg-white px-5 py-4 text-sm text-gray-500"><summary className="cursor-pointer font-medium text-gray-700">{t("history")} · {preview?.history?.length ?? 0}</summary><p className="mt-3 text-xs leading-relaxed">{t("historyNote")}</p><ul className="mt-4 space-y-4">{preview?.history?.map(entry => <li key={entry.id} className="border-t border-gray-100 pt-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm text-gray-700">{t(entry.action)}</strong><span className="rounded-full bg-gray-100 px-2 py-1 text-xs">{t.has(`historyStatus_${entry.status}`) ? t(`historyStatus_${entry.status}`) : entry.status}</span></div>{entry.createdAt && <time className="mt-1 block text-xs text-gray-400">{new Date(entry.createdAt).toLocaleString(locale)}</time>}<p className="mt-2 text-sm leading-relaxed">{entry.reason}</p></li>)}</ul></details>
        </>}
      </div>
    </div>
  </section>;
}
