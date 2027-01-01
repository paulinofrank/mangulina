import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMuseServer } from "../../src/lib/muse/server";
import { MuseService } from "../../src/lib/muse/service";
import { fixture } from "./fixtureStore";

// Child-process fixture only. It never constructs the PostgreSQL adapter.
await createMuseServer(new MuseService(fixture())).connect(new StdioServerTransport());
