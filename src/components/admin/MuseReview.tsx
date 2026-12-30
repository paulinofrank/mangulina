"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import type { Proposal } from "@/lib/muse/service";

type Item = { proposal: Proposal; revision: string };
export default function MuseReview() {
  const t = useTranslations("museReview");
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/muse-review", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      setItems(data.proposals);
      setExpanded({});
    } catch (error) { setError(error instanceof Error ? error.message : t("failed")); }
    finally { setBusy(false); }
  }, [t]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/muse-review", { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      setItems(data.proposals);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : t("failed"));
    }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [t]);
  async function resolve(item: Item, resolution: "approve" | "reject") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/muse-review", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.proposal.id, expectedProposalRevision: item.revision, resolution, expandedScope: expanded[item.proposal.id] ?? false }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.error || t("failed"));
      await load();
      setNotice(t(data.outcome === "flag_reviewed" ? "flagReviewed" : data.refresh?.status === "pending" ? "refreshPending" : data.outcome === "rejected" ? "rejected" : "applied"));
    } catch (error) { setError(error instanceof Error ? error.message : t("failed")); setBusy(false); }
  }
  return <section className="space-y-5" aria-busy={busy}>
    <button className="rounded border px-4 py-2 disabled:opacity-50" disabled={busy} onClick={() => void load()}>{t("refresh")}</button>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!busy && !error && items.length === 0 && <p>{t("empty")}</p>}
    {items.map(item => {
      const p = item.proposal;
      const dependencies = Object.entries(p.dependencies).filter(([, count]) => typeof count === "number" && count > 0);
      const after = p.action === "duplicate_flag" ? p.before : p.action === "photo" ? { ...p.before, has_image: true, image_updated_at: t("onApproval") } : p.action === "delete" ? null : p.action === "create" ? p.patch : p.action === "publish" ? { ...p.before, status: "published" } : { ...p.before, ...p.patch };
      return <article key={p.id} className="space-y-4 rounded-lg border p-5">
        <h2 className="text-lg font-semibold">{String(p.before.name ?? p.before.locale ?? p.recordId)} · {t(p.action)}</h2>
        <p className="break-all text-sm">{p.kind} · {p.recordId}</p>
        <p>{p.reason}</p>
        {p.action === "photo" && <figure className="space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- owner-only authenticated image response */}
          <img src={`/api/admin/muse-review?photo=${encodeURIComponent(p.id)}`} alt={t("photoPreview")} width={300} height={300} className="rounded border" />
          <figcaption>{t("photoReview")}</figcaption>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(p.patch.photo, null, 2)}</pre>
        </figure>}
        {p.action === "duplicate_flag" && <aside className="rounded border p-3">
          <p>{t("duplicateNotice")}</p>
          <pre className="whitespace-pre-wrap break-all text-xs">{JSON.stringify(p.patch, null, 2)}</pre>
        </aside>}
        <div className="grid gap-4 md:grid-cols-2">
          <div><h3 className="font-semibold">{t("before")}</h3><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-50 p-3 text-xs">{JSON.stringify(p.before, null, 2)}</pre></div>
          <div><h3 className="font-semibold">{t("after")}</h3><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-50 p-3 text-xs">{JSON.stringify(after, null, 2)}</pre></div>
        </div>
        <details><summary>{t("evidence")}</summary><ul className="space-y-2 py-2">{p.evidence.map((e, i) => <li key={i}><strong>{e.field}</strong>: {e.claim}<br /><span className="break-all text-sm">{e.source}</span></li>)}</ul></details>
        {dependencies.length > 0 && <div className="space-y-2">
          <h3 className="font-semibold">{t("dependencies")}</h3>
          <ul>{dependencies.map(([name, count]) => <li key={name}>{name}: {String(count)}
            {Array.isArray(p.dependencies[`${name}.records`]) && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(p.dependencies[`${name}.records`], null, 2)}</pre>}
          </li>)}</ul>
          <label className="flex items-start gap-2"><input type="checkbox" disabled={busy} checked={expanded[p.id] ?? false} onChange={event => setExpanded({ ...expanded, [p.id]: event.target.checked })} />{t("expandedScope")}</label>
        </div>}
        <div className="flex gap-3">
          <button className="rounded border px-4 py-2 disabled:opacity-50" disabled={busy || (dependencies.length > 0 && !expanded[p.id])} onClick={() => void resolve(item, "approve")}>{t(p.action === "duplicate_flag" ? "acknowledgeFlag" : "approve")}</button>
          <button className="rounded border px-4 py-2 disabled:opacity-50" disabled={busy} onClick={() => void resolve(item, "reject")}>{t(p.action === "duplicate_flag" ? "dismissFlag" : "reject")}</button>
        </div>
      </article>;
    })}
  </section>;
}
