import { PostgresMuseStore } from "./postgres";
import { MuseService } from "./service";
import { SupabaseMusePhotos } from "./photos";

let service: MuseService | undefined;
export function getMuseService() {
  service ??= new MuseService(new PostgresMuseStore(), new SupabaseMusePhotos());
  return service;
}
