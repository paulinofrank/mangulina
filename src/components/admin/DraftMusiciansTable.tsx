"use client";

import Link from "next/link";
import { useState } from "react";

export type DraftMusicianRow = {
  id: string;
  name: string;
  instruments: string[];
  credits: { id: string; title: string; role: string; href: string; detail?: string }[];
};

export default function DraftMusiciansTable({ rows, es }: { rows: DraftMusicianRow[]; es: boolean }) {
  const [sort, setSort] = useState<"name" | "credits">("name");
  const [descending, setDescending] = useState(false);
  const [page, setPage] = useState(1);
  const compareNames = (a: DraftMusicianRow, b: DraftMusicianRow) => a.name.localeCompare(b.name, es ? "es" : "en") || a.id.localeCompare(b.id);
  const sorted = [...rows].sort((a, b) => {
    if (sort === "credits") return (descending ? b.credits.length - a.credits.length : a.credits.length - b.credits.length) || compareNames(a, b);
    return (descending ? -1 : 1) * compareNames(a, b);
  });
  const pages = Math.max(1, Math.ceil(rows.length / 25));
  function changeSort(column: "name" | "credits") {
    setDescending(sort === column ? !descending : column === "credits");
    setSort(column);
    setPage(1);
  }
  const marker = (column: typeof sort) => sort === column ? descending ? " ↓" : " ↑" : " ↕";
  return <>
    <div className="mt-6 overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="border-b bg-gray-50 text-gray-600"><tr>
          <th scope="col" aria-sort={sort === "name" ? descending ? "descending" : "ascending" : "none"} className="px-4 py-3">
            <button type="button" onClick={() => changeSort("name")} className="font-semibold hover:text-(--color-flagblue)">{es ? "Nombre" : "Name"}{marker("name")}</button>
          </th>
          <th scope="col" aria-sort={sort === "credits" ? descending ? "descending" : "ascending" : "none"} className="px-4 py-3">
            <button type="button" onClick={() => changeSort("credits")} className="font-semibold hover:text-(--color-flagblue)">{es ? "Créditos" : "Credits"}{marker("credits")}</button>
          </th>
          <th scope="col" className="px-4 py-3 font-semibold">{es ? "Instrumentos" : "Instruments"}</th>
        </tr></thead>
        <tbody className="divide-y divide-gray-100">{sorted.slice((page - 1) * 25, page * 25).map((artist) => <tr key={artist.id} className="align-top hover:bg-gray-50/60">
          <th scope="row" className="px-4 py-3 font-medium"><Link prefetch={false} href={`/admin/artists?artistId=${artist.id}`} className="text-(--color-flagblue) underline underline-offset-2">{artist.name}</Link></th>
          <td className="px-4 py-3">{artist.credits.length ? <details>
            <summary className="cursor-pointer whitespace-nowrap text-(--color-flagblue)">{es ? "Créditos" : "Credits"} ({artist.credits.length})</summary>
            <ul className="mt-2 min-w-52 space-y-2">{artist.credits.map((credit) => <li key={credit.id}>
              <Link prefetch={false} className="underline underline-offset-2" href={credit.href}>{credit.title}</Link>
              <span className="block text-xs text-gray-500">{credit.role}{credit.detail ? ` · ${credit.detail}` : ""}</span>
            </li>)}</ul>
          </details> : <span className="text-gray-500">{es ? "Créditos" : "Credits"} (0)</span>}</td>
          <td className="px-4 py-3 text-gray-600">{artist.instruments.join(", ") || (es ? "Sin documentar" : "Not documented")}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {!rows.length && <p className="mt-6">{es ? "No hay músicos en borrador." : "No draft musicians."}</p>}
    <nav aria-label={es ? "Paginación" : "Pagination"} className="mt-5 flex items-center gap-5 text-sm">
      <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)} className="underline disabled:text-gray-400">{es ? "Anterior" : "Previous"}</button>
      <span>{page} / {pages}</span>
      <button type="button" disabled={page === pages} onClick={() => setPage(page + 1)} className="underline disabled:text-gray-400">{es ? "Siguiente" : "Next"}</button>
    </nav>
  </>;
}
