"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight, Check, ChevronRight, FileText, RefreshCw, Search, ShieldCheck, Users } from "lucide-react";
import type { WorkingDraftService } from "@/lib/muse/workingDraftService";
import MuseProfilePreview from "./MuseProfilePreview";

type Workspace = Awaited<ReturnType<WorkingDraftService["workspace"]>>;
type Preview = Awaited<ReturnType<WorkingDraftService["preview"]>>;
type SeparateRequest = Workspace["profiles"][number]["separateRequests"][number];
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function MuseReview() {
  const t = useTranslations("museReview");
  const locale = useLocale();
  const [workspace, setWorkspace] = useState<Workspace>({ profiles: [] });
  const [selectedId, setSelectedId] = useState("");
  const [language, setLanguage] = useState<"en" | "es">(locale === "es" ? "es" : "en");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [generation, setGeneration] = useState(0);
  const [scope, setScope] = useState(false);
  const [publish, setPublish] = useState(false);
  const [separateConsent, setSeparateConsent] = useState<Record<string, boolean>>({});
  const [previewResult, setPreviewResult] = useState<{ key: string; data: Preview | null }>({ key: "", data: null });
  const selected = workspace.profiles.find(p => p.id === selectedId);
  const key = `${selectedId}:${language}:${generation}`;
  const preview = previewResult.key === key ? previewResult.data : null;
  const previewLoading = Boolean(selectedId && previewResult.key !== key);
  const busy = loading || saving;
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/muse-review", { cache: "no-store", signal });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      setWorkspace({ profiles: data.profiles });
      setSelectedId(current => data.profiles.some((p: Workspace["profiles"][number]) => p.id === current) ? current : data.profiles[0]?.id ?? "");
      setScope(false); setPublish(false); setSeparateConsent({}); setGeneration(v => v + 1);
    } catch (e) { if (!signal?.aborted) setError(e instanceof Error ? e.message : t("failed")); }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [t]);
  useEffect(() => { const controller = new AbortController(); void Promise.resolve().then(() => { if (!controller.signal.aborted) void load(controller.signal); }); return () => controller.abort(); }, [load]);
  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ preview: selectedId, locale: language });
    void fetch(`/api/admin/muse-review?${params}`, { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      if (!controller.signal.aborted) { setPreviewResult({ key, data: data.preview }); setError(""); }
    }).catch(e => { if (!controller.signal.aborted) { setPreviewResult({ key, data: null }); setError(e instanceof Error ? e.message : t("failed")); } });
    return () => controller.abort();
  }, [selectedId, language, generation, key, t]);
  const profiles = useMemo(() => workspace.profiles.filter(p => normalize(p.name).includes(normalize(query))), [workspace.profiles, query]);
  async function send(body: unknown, success: string) {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/muse-review", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      await load();
      setNotice(t(data.refresh?.status === "pending" ? "refreshPending" : success));
    } catch (e) { setError(e instanceof Error ? e.message : t("failed")); }
    finally { setSaving(false); }
  }
  function review(action: "approve" | "discard") {
    if (!preview?.workingDraft) return;
    return send({ mode: "working_draft", artistId: selectedId, expectedRevision: preview.workingDraft.revision,
      reviewRevision: preview.reviewRevision, action, expandedScope: scope, publishProfile: publish }, action === "approve" ? "applied" : "workingDiscarded");
  }
  function separate(item: SeparateRequest, resolution: "approve" | "reject") {
    return send({ id: item.proposal.id, expectedProposalRevision: item.revision, resolution, expandedScope: separateConsent[item.proposal.id] ?? false },
      item.proposal.action === "duplicate_flag" ? "flagReviewed" : resolution === "approve" ? "applied" : "rejected");
  }
  const canApprove = !busy && !previewLoading && Boolean(preview?.workingDraft) && !preview?.conflicts.length && (!preview?.needsExpandedScope || scope);
  return <section className="space-y-5" aria-busy={busy}>
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/5 bg-white p-4 shadow-sm sm:px-5">
      <div className="flex flex-wrap gap-4 text-sm text-gray-500"><span><strong className="text-gray-900">{workspace.profiles.length}</strong> {t("profiles")}</span><span><strong className="text-gray-900">{workspace.profiles.filter(p => p.hasWorkingDraft).length}</strong> {t("workingDrafts")}</span></div>
      <button disabled={busy} onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50"><RefreshCw size={14} className={loading ? "animate-spin" : ""} />{t("refresh")}</button>
    </div>
    {error && <p role="alert" className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</p>}
    <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="rounded-xl border border-black/5 bg-white shadow-sm lg:sticky lg:top-6">
        <div className="border-b border-gray-100 p-4"><label className="relative block"><Search size={15} className="absolute left-3 top-3 text-gray-400" /><span className="sr-only">{t("searchProfiles")}</span><input value={query} onChange={e => setQuery(e.target.value)} placeholder={t("searchProfiles")} className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-(--color-flagblue) focus:ring-2 focus:ring-(--color-flagblue)/10" /></label></div>
        <div className="max-h-[65vh] overflow-y-auto p-2">
          {!loading && profiles.length === 0 && <p className="p-5 text-sm text-gray-500">{t("noProfiles")}</p>}
          {profiles.map(profile => <button key={profile.id} aria-pressed={selectedId === profile.id} onClick={() => { setSelectedId(profile.id); setScope(false); setPublish(false); }} className={`flex w-full items-center gap-3 rounded-xl p-3 text-left transition ${selectedId === profile.id ? "bg-(--color-flagblue)/5 ring-1 ring-inset ring-(--color-flagblue)/15" : "hover:bg-gray-50"}`}>
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${selectedId === profile.id ? "bg-(--color-flagblue) text-white" : "bg-gray-100 text-gray-500"}`}>{profile.name.split(/\s+/).slice(0, 2).map(word => word[0]).join("")}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-gray-900">{profile.name}</span><span className="mt-1 block text-xs text-gray-500">{t(profile.hasWorkingDraft ? "workingDraft" : profile.status === "draft" ? "savedDraft" : "savedProfile")}</span></span><ChevronRight size={15} className="shrink-0 text-gray-400" />
          </button>)}
        </div>
        <p className="border-t border-gray-100 px-4 py-3 text-xs leading-relaxed text-gray-400">{t("singleDraftNote")}</p>
      </aside>
      <div className="min-w-0 space-y-4">
        {!selected ? <div className="rounded-xl border border-dashed border-gray-200 bg-white p-14 text-center"><Users className="mx-auto mb-4 text-gray-300" size={32} /><p className="text-sm text-gray-500">{t("chooseProfile")}</p></div> : <>
          <div className="rounded-xl border border-black/5 bg-white shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-5 py-4"><div><h2 className="text-xs font-normal uppercase tracking-[0.18em] text-(--color-wikicrimson)">{t(preview?.workingDraft ? "workingDraft" : "savedProfile")}</h2><p className="mt-1 text-xs text-gray-500">{t("privatePreview")}</p></div><a href={`/admin/artists?artistId=${encodeURIComponent(selected.id)}`} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-2 text-xs font-medium uppercase tracking-wide text-(--color-flagblue) transition hover:border-(--color-wikicrimson)">{t("openEditor")}<ArrowUpRight size={15} /></a></div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 bg-gray-50/60 px-5 py-3"><p className="max-w-xl text-xs leading-relaxed text-gray-500">{t(selected.status === "published" ? "liveProtected" : "privateWorkingNote")}</p><div className="flex gap-1" aria-label={t("biographyLanguage")}>{(["en", "es"] as const).map(lang => <button key={lang} aria-pressed={language === lang} onClick={() => setLanguage(lang)} className={`rounded px-2 py-1 text-xs ${language === lang ? "bg-white font-semibold text-gray-800 shadow-sm ring-1 ring-gray-200" : "text-gray-400"}`}>{lang.toUpperCase()}</button>)}</div></div>
            {previewLoading ? <div className="animate-pulse p-10 text-sm text-gray-400" role="status" aria-label={t("loading")}>{t("loading")}</div> : preview && <MuseProfilePreview preview={preview} />}
          </div>
          {preview?.conflicts.length ? <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950"><p>{t("workingConflicts")}</p><ul className="mt-3 list-inside list-disc">{preview.conflicts.map((c, i) => <li key={i}>{c.kind === "biographies" ? t("biography") : t("profileDetails")}: {c.field.replaceAll("_", " ")}</li>)}</ul></div> : null}
          {preview?.workingDraft && <section className="rounded-xl border border-black/5 bg-white p-5 shadow-sm sm:p-6">
            <div className="flex items-center gap-2"><ShieldCheck size={18} className="text-(--color-flagblue)" /><h3 className="font-semibold text-gray-900">{t("reviewWorkingDraft")}</h3></div>
            <p className="mt-3 text-sm leading-relaxed text-gray-600">{t("approveWholeDraftNote")}</p>
            {preview.publicationRequested && <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">{t("includesPublication")}</p>}
            {preview.relatedEffects.length > 0 && <details className="mt-4 rounded-lg bg-gray-50 p-3 text-sm text-gray-600"><summary className="cursor-pointer font-medium">{t("dependencies")}</summary><ul className="mt-3 space-y-3">{preview.relatedEffects.map((effect, i) => <li key={i}><strong className="font-medium capitalize">{effect.name} · {effect.count}</strong><ul className="mt-1 space-y-1 text-xs text-gray-500">{effect.records.map((record, index) => { let id = record; try { id = String(JSON.parse(record).id ?? record); } catch { /* Keep the exact existing reference if it is not JSON. */ } return <li key={index} className="break-all">{id}</li>; })}</ul></li>)}</ul></details>}
            {preview.needsExpandedScope && <label className="mt-4 flex items-start gap-2 rounded-lg border border-amber-100 bg-amber-50 p-4 text-sm text-amber-950"><input type="checkbox" checked={scope} disabled={busy} onChange={e => setScope(e.target.checked)} className="mt-1" />{t("expandedScope")}</label>}
            {selected.status === "draft" && <label className="mt-4 flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" checked={publish} disabled={busy} onChange={e => setPublish(e.target.checked)} className="mt-1" />{t("publishWholeProfile")}</label>}
            {preview.evidence.length > 0 && <details className="mt-5 rounded-lg bg-gray-50 p-3 text-sm text-gray-600"><summary className="cursor-pointer font-medium"><FileText size={14} className="mr-2 inline" />{t("evidence")}</summary><ul className="mt-4 space-y-4">{preview.evidence.map((e, i) => <li key={i} className="border-t border-gray-200 pt-3"><p className="leading-relaxed">{e.claim}</p>{/^https?:\/\//i.test(e.source) ? <a href={e.source} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all text-xs text-(--color-flagblue) underline">{e.source}</a> : <p className="mt-1 break-all text-xs">{e.source}</p>}</li>)}</ul></details>}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-5"><button disabled={busy || previewLoading} onClick={() => void review("discard")} className="rounded-lg border border-gray-200 px-4 py-2.5 text-sm text-gray-600 disabled:opacity-40">{t("discardWorking")}</button><button disabled={!canApprove} onClick={() => void review("approve")} className="inline-flex items-center gap-2 rounded-lg bg-(--color-flagblue) px-5 py-2.5 text-sm font-medium text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-35"><Check size={15} />{t(publish || preview.publicationRequested ? "approvePublishWorking" : "approveWorking")}</button></div>
          </section>}
          {selected.separateRequests.map(item => <section key={item.proposal.id} className="rounded-xl border border-amber-200 bg-white p-5 shadow-sm"><h3 className="font-semibold text-gray-900">{t(item.proposal.action === "delete" ? "separateDeletion" : "duplicateNoticeTitle")}</h3><p className="mt-2 text-sm leading-relaxed text-gray-600">{item.proposal.reason}</p><p className="mt-2 text-xs text-gray-500">{item.proposal.kind === "biographies" ? `${t("biography")} · ${String(item.proposal.before.locale ?? "")}` : t("profileDetails")}</p><label className="mt-4 flex items-start gap-2 text-sm text-gray-700"><input type="checkbox" checked={separateConsent[item.proposal.id] ?? false} disabled={busy} onChange={e => setSeparateConsent({ ...separateConsent, [item.proposal.id]: e.target.checked })} className="mt-1" />{t(item.proposal.action === "delete" ? "confirmSeparateDeletion" : "duplicateNoticeConsent")}</label><div className="mt-4 flex flex-wrap justify-between gap-3"><button disabled={busy} onClick={() => void separate(item, "reject")} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-600">{t("reject")}</button><button disabled={busy || !separateConsent[item.proposal.id]} onClick={() => void separate(item, "approve")} className="rounded-lg bg-red-700 px-4 py-2 text-sm text-white disabled:opacity-35">{t(item.proposal.action === "delete" ? "approveSeparateDeletion" : "acknowledgeFlag")}</button></div></section>)}
        </>}
      </div>
    </div>
  </section>;
}
