import { getMuseService } from "@/lib/muse/localStore";
import { createRemoteMuseHandler } from "@/lib/muse/remote";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handler = createRemoteMuseHandler(getMuseService);
export { handler as GET, handler as POST, handler as DELETE, handler as OPTIONS };
