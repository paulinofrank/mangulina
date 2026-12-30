export type InstrumentOption = {
  code: string;
  display_name_en: string;
  display_name_es: string;
};

// Preserve saved values that predate the controlled catalog. Merely opening an
// artist must never silently remove or reinterpret an instrument.
export function artistInstrumentOptions(catalog: InstrumentOption[], saved: string[]): InstrumentOption[] {
  const options = new Map(catalog.map((instrument) => [instrument.code, instrument]));
  // Voice describes a profile practice; vocal recording credits use vocal roles.
  if (!options.has("voice")) options.set("voice", { code: "voice", display_name_en: "Voice", display_name_es: "Voz" });
  for (const code of saved) {
    if (!options.has(code)) options.set(code, { code, display_name_en: code, display_name_es: code });
  }
  return [...options.values()];
}
