import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { requireAdminUser } from "@/lib/auth";
import { createServiceRoleClient } from "@/lib/supabaseService";
import { matchesArtistWorkspace } from "@/lib/adminArtistWorkspace";
import DraftMusiciansTable from "@/components/admin/DraftMusiciansTable";

type DraftArtist = { id: string; name: string; type: string | null; primary_role: string | null; occupations: string[] | null; instruments: string[] | null };
type Credit = { id: string; artist_id: string; role: string; recording_id?: string; work_id?: string;
  metadata?: { instrument?: string; credit_detail?: string };
  recording_credit_instruments?: { instrument: { code: string; display_name_en: string; display_name_es: string } }[];
  recording?: { id: string; title: string } | null; work?: { id: string; preferred_title: string } | null };
const instrumentalRoles = new Set(["instrumentalist", "pianist", "guitar", "bass", "drums", "piano", "percussion"]);

export default async function DraftMusiciansPage() {
  await requireAdminUser();
  const es = (await getLocale()) === "es";
  const t = await getTranslations();
  const db = createServiceRoleClient();
  const artists: DraftArtist[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from("artists").select("id,name,type,primary_role,occupations,instruments")
      .eq("status", "draft").order("name").order("id").range(offset, offset + 499);
    if (error) throw new Error("Unable to load draft musicians");
    artists.push(...(data as DraftArtist[]));
    if (data.length < 500) break;
  }
  const recordingCredits: Credit[] = [];
  const workCredits: Credit[] = [];
  for (let offset = 0; offset < artists.length; offset += 40) {
    const ids = artists.slice(offset, offset + 40).map((artist) => artist.id);
    for (const table of ["recording_credits", "work_credits"] as const) {
      const target = table === "recording_credits" ? recordingCredits : workCredits;
      for (let start = 0; ; start += 500) {
        const { data, error } = await db.from(table).select(table === "recording_credits"
          ? "id,artist_id,role,metadata,recording_id,recording:recordings(id,title),recording_credit_instruments(instrument:instruments(code,display_name_en,display_name_es))"
          : "id,artist_id,role,work_id,work:works(id,preferred_title)")
          .in("artist_id", ids).order("id").range(start, start + 499);
        if (error) throw new Error("Unable to load draft musician credits");
        target.push(...(data as unknown as Credit[]));
        if (data.length < 500) break;
      }
    }
  }
  const musicianIds = new Set(recordingCredits.filter((credit) => instrumentalRoles.has(credit.role) || credit.recording_credit_instruments?.length || ["piano", "accordion"].includes(credit.metadata?.instrument ?? "")).map((credit) => credit.artist_id));
  const musicians = artists.filter((artist) => matchesArtistWorkspace(artist, "musicians") || musicianIds.has(artist.id));
  const { data: instruments, error } = await db.from("instruments").select("code,display_name_en,display_name_es");
  if (error) throw new Error("Unable to load instrument labels");
  const labels = new Map((instruments ?? []).map((instrument) => [instrument.code, es ? instrument.display_name_es : instrument.display_name_en]));
  return <main className="min-h-screen bg-gray-50 px-5 pb-10 pt-8 font-sans text-gray-900 sm:px-6 sm:pb-12 sm:pt-10">
    <div className="mx-auto max-w-6xl">
    <header className="rounded-xl border border-black/5 bg-white p-6 shadow-sm sm:p-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.22em] text-[#CE1126]">{t("admin.tools.draftMusicians.eyebrow")}</p>
          <h1 className="mt-3 text-3xl font-black uppercase tracking-tight text-[#002D62] sm:text-4xl">{t("admin.tools.draftMusicians.title")} <span className="text-gray-400">({musicians.length})</span></h1>
          <p className="mt-4 max-w-3xl text-sm leading-relaxed text-gray-600 sm:text-base">{t("admin.tools.draftMusicians.description")}</p>
        </div>
        <Link prefetch={false} href="/admin" className="inline-flex w-fit shrink-0 items-center rounded-lg border border-[#CE1126]/25 bg-white px-4 py-2 text-xs font-medium uppercase tracking-[0.18em] text-[#CE1126] shadow-sm transition hover:border-[#CE1126] hover:bg-[#CE1126] hover:text-white">{t("admin.ui.portal")}</Link>
      </div>
    </header>
    <section className="mt-6 rounded-xl border border-black/5 bg-white p-5 shadow-sm sm:p-6" aria-label={t("admin.tools.draftMusicians.title")}>
    <p className="text-sm leading-relaxed text-gray-500">{t("admin.tools.draftMusicians.note")}</p>
    <DraftMusiciansTable es={es} rows={musicians.map((artist) => {
      const credits = [...recordingCredits, ...workCredits].filter((credit) => credit.artist_id === artist.id);
      const instrumentNames = [...new Set([
        ...(artist.instruments ?? []).map((instrument) => labels.get(instrument) ?? instrument),
        ...credits.flatMap((credit) => (credit.recording_credit_instruments ?? []).map(({ instrument }) => es ? instrument.display_name_es : instrument.display_name_en)),
        ...credits.flatMap((credit) => credit.metadata?.instrument ? [labels.get(credit.metadata.instrument) ?? credit.metadata.instrument] : []),
      ])];
      return {
        id: artist.id, name: artist.name, instruments: instrumentNames,
        credits: credits.map((credit) => ({
          id: credit.id,
          title: credit.recording?.title ?? credit.work?.preferred_title ?? credit.recording_id ?? credit.work_id ?? credit.id,
          role: credit.role, detail: credit.metadata?.credit_detail,
          href: credit.recording_id ? `/admin/catalog/recordings?recordingId=${credit.recording_id}` : `/admin/authoritative-works?workId=${credit.work_id}`,
        })),
      };
    })} />
    </section>
    </div>
  </main>;
}
