// Distanza dei clienti dalla sede (in linea d'aria) e diritto di chiamata per fasce di km.
// Le posizioni si ricavano dall'indirizzo con OpenStreetMap (Nominatim): viene inviato solo l'indirizzo
// (via, numero, comune), mai il nome del cliente. Al massimo una richiesta al secondo, come chiede il servizio.
import { supabase } from "./supabase";

export type Posizione = { lat: number; lon: number; precisione: "indirizzo" | "comune" };
export type Fascia = { km_fino: number; importo: number };

const NOMINATIM = "https://nominatim.openstreetmap.org/search";
let ultimaRichiesta = 0;

// Attesa tra una richiesta e l'altra (il servizio chiede al massimo una al secondo: si sta larghi)
async function turno() {
  const attesa = ultimaRichiesta + 1500 - Date.now();
  if (attesa > 0) await new Promise((r) => setTimeout(r, attesa));
  ultimaRichiesta = Date.now();
}

// Chi vuole sapere delle pause (es. la pagina Diritto di chiamata mostra "riprendo tra 30 secondi")
let avvisaPausa: ((secondi: number) => void) | null = null;
export const suPausaOpenStreetMap = (f: ((secondi: number) => void) | null) => { avvisaPausa = f; };

// Ricerca libera ("q") oppure strutturata (via, comune separati: più affidabile)
async function cerca(q: string | Record<string, string>): Promise<{ lat: number; lon: number } | null> {
  const parametri = typeof q === "string" ? `q=${encodeURIComponent(q)}` : new URLSearchParams(q).toString();
  // Se OpenStreetMap chiede di rallentare (o per un momento non risponde) si aspetta e si riprova, sempre più a lungo
  const pause = [30, 60, 120, 300];
  for (let tentativo = 0; ; tentativo++) {
    await turno();
    let stato = 0;
    try {
      const r = await fetch(`${NOMINATIM}?format=jsonv2&limit=1&countrycodes=it&accept-language=it&${parametri}`);
      if (r.ok) {
        const d = (await r.json()) as { lat: string; lon: string }[];
        return d[0] ? { lat: Number(d[0].lat), lon: Number(d[0].lon) } : null;
      }
      stato = r.status;
    } catch {
      stato = -1; // nessuna risposta (spesso è il limite di richieste del servizio)
    }
    if (tentativo >= pause.length || (stato > 0 && stato !== 429 && stato < 500)) {
      throw new Error(stato === 403 ? "OpenStreetMap ha bloccato le richieste per oggi: riprova domani" : `OpenStreetMap non risponde${stato > 0 ? ` (${stato})` : ""}: riprova più tardi`);
    }
    avvisaPausa?.(pause[tentativo]);
    await new Promise((r) => setTimeout(r, pause[tentativo] * 1000));
  }
}

// "Via Volontari della Libertà N° 51, Empoli (FI)" → via "Via Volontari della Libertà 51", comune "Empoli", provincia "FI"
export function scomponiIndirizzo(indirizzo: string) {
  const pulito = indirizzo.replace(/\bN[°º.]?\s*(?=\d)/gi, "").replace(/\s+/g, " ").trim();
  const prov = /\(([A-Z]{2})\)\s*$/i.exec(pulito)?.[1]?.toUpperCase() ?? "";
  const senzaProv = pulito.replace(/\(([A-Z]{2})\)\s*$/i, "").trim();
  // Il CAP scritto da solo tra due virgole non fa parte né della via né del comune
  const parti = senzaProv.split(",").map((p) => p.trim()).filter((p) => p && !/^\d{5}$/.test(p));
  const comune = (parti.length > 1 ? parti[parti.length - 1] : "").replace(/^\d{5}\s*/, "");
  const via = parti.length > 1 ? parti.slice(0, -1).join(", ") : parti[0] ?? "";
  return { via, comune, prov };
}

/** Posizione di un indirizzo: prima la via (ricerca strutturata, poi libera), se non si trova almeno il comune (meno preciso) */
export async function trovaPosizione(indirizzo: string): Promise<Posizione | null> {
  const { via, comune, prov } = scomponiIndirizzo(indirizzo);
  if (!via && !comune) return null;
  // "Via Bechini 144/A" → via "Via Bechini", civico "144/A" (e "144" senza lettera)
  const m = /^(.*?)[\s,]+(\d+)\s*(\/?\s*[A-Za-z]{0,2})$/.exec(via);
  const strada = m ? m[1].trim() : via;
  const civico = m ? m[2] : "";
  const tentativi: (string | Record<string, string>)[] = [];
  if (comune) {
    if (civico) tentativi.push({ street: `${civico} ${strada}`, city: comune, country: "Italia" });
    tentativi.push({ street: strada, city: comune, country: "Italia" });
    tentativi.push([via, comune, "Italia"].join(", "));
  } else {
    tentativi.push([via, prov, "Italia"].filter(Boolean).join(", "));
  }
  for (const t of tentativi) {
    const p = await cerca(t);
    if (p) return { ...p, precisione: "indirizzo" };
  }
  if (!comune) return null;
  const delComune = (await cerca({ city: comune, country: "Italia" })) ?? (prov ? await cerca(`${comune}, ${prov}, Italia`) : null);
  return delComune ? { ...delComune, precisione: "comune" } : null;
}

/** Distanza in linea d'aria in km */
export function distanzaKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const r = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

/** Fascia della distanza: la prima con "fino a" maggiore o uguale; oltre l'ultima vale l'ultima */
export function fasciaPer(km: number, fasce: Fascia[]) {
  const ordinate = [...fasce].sort((a, b) => a.km_fino - b.km_fino);
  return ordinate.find((f) => km <= f.km_fino) ?? ordinate[ordinate.length - 1] ?? null;
}

export async function leggiSede(): Promise<(Posizione & { indirizzo: string }) | null> {
  const { data } = await supabase.from("impostazioni").select("valore").eq("chiave", "sede").maybeSingle();
  const v = data?.valore as { lat?: number; lon?: number; indirizzo?: string } | null;
  return v?.lat && v?.lon ? { lat: v.lat, lon: v.lon, indirizzo: v.indirizzo ?? "", precisione: "indirizzo" } : null;
}

export async function leggiFasce(): Promise<Fascia[]> {
  const { data } = await supabase.from("fasce_chiamata").select("km_fino, importo").order("km_fino");
  return (data ?? []).map((f) => ({ km_fino: Number(f.km_fino), importo: Number(f.importo) }));
}

// Accordo con un cliente sul diritto di chiamata (script 0087): prezzo fisso, sconto % sulla fascia o gratis
export type Accordo = { cliente_id: number; modo: "fisso" | "sconto" | "gratis"; importo: number; sconto: number; note: string | null; scade_il: string | null };
export const accordoValido = (a: Accordo | null | undefined) => !!a && (!a.scade_il || a.scade_il >= new Date().toISOString().slice(0, 10));
const euroBreve = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR" });
export const descriviAccordo = (a: Accordo) =>
  a.modo === "gratis" ? "gratis" : a.modo === "fisso" ? `prezzo fisso ${euroBreve(Number(a.importo))}` : `sconto ${Number(a.sconto).toLocaleString("it-IT")}% sulla fascia`;
/** Importo con l'accordo applicato (fascia = prezzo normale per distanza, se si conosce) */
export function conAccordo(a: Accordo, fascia: number | null): number | null {
  if (a.modo === "gratis") return 0;
  if (a.modo === "fisso") return Number(a.importo);
  return fascia == null ? null : Math.round(fascia * (1 - Number(a.sconto) / 100) * 100) / 100;
}
export async function leggiAccordo(clienteId: number): Promise<Accordo | null> {
  const { data, error } = await supabase.from("accordi_chiamata").select("*").eq("cliente_id", clienteId).maybeSingle();
  return error ? null : (data as Accordo | null);
}

/** Diritto di chiamata per un cliente: prima l'accordo preso col cliente, poi posizione, distanza dalla sede e fascia */
export async function dirittoPerCliente(clienteId: number): Promise<{ importo: number; km: number | null; precisione: string; accordo?: string } | { errore: string }> {
  const accordo = await leggiAccordo(clienteId);
  if (accordoValido(accordo) && accordo!.modo !== "sconto")
    return { importo: conAccordo(accordo!, null) ?? 0, km: null, precisione: "", accordo: descriviAccordo(accordo!) + (accordo!.note ? ` (${accordo!.note})` : "") };
  const normale = await dirittoPerDistanza(clienteId);
  if ("errore" in normale || !accordoValido(accordo)) return normale;
  return { ...normale, importo: conAccordo(accordo!, normale.importo) ?? normale.importo, accordo: descriviAccordo(accordo!) + (accordo!.note ? ` (${accordo!.note})` : "") };
}

async function dirittoPerDistanza(clienteId: number): Promise<{ importo: number; km: number; precisione: string } | { errore: string }> {
  const [sede, fasce, { data: c }] = await Promise.all([
    leggiSede(), leggiFasce(),
    supabase.from("clienti").select("id, indirizzo_fatturazione, lat, lon, geo_indirizzo, geo_precisione").eq("id", clienteId).maybeSingle(),
  ]);
  if (!sede && !fasce.length) return { errore: "" }; // funzione non ancora impostata: nessun messaggio
  if (!sede) return { errore: "manca la posizione della sede (Amministrazione → Diritto di chiamata, punto 1)" };
  if (!fasce.length) return { errore: "mancano le fasce di prezzo (Amministrazione → Diritto di chiamata, punto 2)" };
  if (!c) return { errore: "cliente non trovato" };
  const indirizzo = String(c.indirizzo_fatturazione ?? "").trim();
  let pos = c.lat != null && c.lon != null && c.geo_indirizzo === indirizzo ? { lat: Number(c.lat), lon: Number(c.lon), precisione: String(c.geo_precisione ?? "indirizzo") } : null;
  if (!pos) {
    if (!indirizzo) return { errore: "il cliente non ha l'indirizzo" };
    // (anche se in passato non era stato trovato: si riprova, la ricerca può essere migliorata)
    const trovata = await trovaPosizione(indirizzo).catch(() => null);
    await supabase.rpc("salva_posizione_cliente", { p_id: clienteId, p_lat: trovata?.lat ?? null, p_lon: trovata?.lon ?? null, p_indirizzo: indirizzo, p_precisione: trovata?.precisione ?? "non trovato" });
    if (!trovata) return { errore: `indirizzo "${indirizzo}" non trovato sulla mappa: controllalo nella scheda del cliente` };
    pos = trovata;
  }
  if (pos.lat == null || Number.isNaN(pos.lat)) return { errore: "indirizzo del cliente non trovato sulla mappa" };
  const km = distanzaKm(sede, pos);
  const f = fasciaPer(km, fasce);
  return f ? { importo: f.importo, km, precisione: pos.precisione } : { errore: "" };
}
