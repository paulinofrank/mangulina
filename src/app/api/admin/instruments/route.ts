import { NextResponse } from "next/server";
import { requireAdminApiRole } from "@/lib/adminApiAuth";
import { createServiceRoleClient } from "@/lib/supabaseService";

export async function GET() {
  const auth = await requireAdminApiRole("editor");
  if (auth.response) return auth.response;
  const { data, error } = await createServiceRoleClient().from("instruments")
    .select("code,display_name_en,display_name_es")
    .eq("status", "active").order("display_name_en");
  if (error) return NextResponse.json({ ok: false, instruments: [] }, { status: 500 });
  return NextResponse.json({ ok: true, instruments: data ?? [] });
}
