import { leggiTutto, prossimiCodiciInterni, registra, supabase } from "./supabase";
import { codiciDi, compatto, senzaZeri, ugualePerDescrizione } from "./ddtImport";
import { categoriaDa } from "./categorie";

// Righe di documenti (DDT, rapportini, preventivi) scritte senza un articolo di magazzino: diventano articoli.
// Per ogni descrizione diversa si cerca un materiale con la stessa descrizione (o lo stesso codice del fornitore);
// se non c'è si crea (segnato "da rivedere"), poi le righe vengono collegate. Nei DDT il collegamento carica
// anche la giacenza (lo fa il database).

export type TabellaRighe = "righe_ddt_acquisto" | "righe_rapporto" | "righe_preventivo";
type Riga = { id: number; descrizione: string | null; unita_misura: string | null; prezzo?: number | null; prezzo_base?: number | null; costo?: number | null; sconto?: number | null; codice_originale?: string | null; codice_barre?: string | null };

const RICARICO = 35;
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();
const umDi = (u: unknown) => {
  const t = norm(u);
  if (/^(mt|m|metri?)$/.test(t)) return "Mt";
  if (/^(kg)$/.test(t)) return "Kg";
  if (/^(nr|n|pz|pezzi?)$/.test(t) || !t) return "Pz";
  return String(u);
};
const costoDi = (tabella: TabellaRighe, r: Riga) =>
  tabella === "righe_ddt_acquisto" ? Number(r.costo ?? 0) * (1 - Number(r.sconto ?? 0) / 100)
  : tabella === "righe_preventivo" ? Number(r.prezzo_base ?? 0) : Number(r.prezzo ?? 0);

/** Collega al magazzino le righe senza materiale (filtro: righe di un documento o elenco di id). Restituisce quante ne ha sistemate. */
export async function mettiInMagazzino(tabella: TabellaRighe, filtro: { campo: string; valori: number[] }, fornitore?: string | null) {
  if (!filtro.valori.length) return { righe: 0, creati: 0, trovati: 0 };
  const campi = tabella === "righe_ddt_acquisto" ? "id, descrizione, unita_misura, costo, sconto, codice_originale, codice_barre"
    : tabella === "righe_preventivo" ? "id, descrizione, unita_misura, prezzo_base, codice_barre, solo_preventivo" : "id, descrizione, unita_misura, prezzo, codice_barre";
  const leggi = (sel: string) => supabase.from(tabella).select(sel).in(filtro.campo, filtro.valori).is("materiale_id", null) as unknown as Promise<{ data: unknown[] | null; error: { message: string } | null }>;
  let { data, error } = await leggi(campi);
  if (error && /codice_originale/.test(error.message)) ({ data, error } = await leggi(campi.replace(", codice_originale", "")));
  if (error && /solo_preventivo/.test(error.message)) ({ data, error } = await leggi(campi.replace(", solo_preventivo", "")));
  if (error) throw new Error(error.message);
  // Ore, diritto di chiamata e simili non sono materiali
  // Le voci "solo per questo preventivo" non vanno mai in magazzino
  const righe = ((data ?? []) as unknown as (Riga & { solo_preventivo?: boolean })[]).filter((r) => !r.solo_preventivo && norm(r.descrizione) && !/^(ore |diritto|trasferta|manodopera|contributo)/i.test(String(r.descrizione)));
  if (!righe.length) return { righe: 0, creati: 0, trovati: 0 };

  const gruppi = new Map<string, Riga[]>();
  for (const r of righe) gruppi.set(norm(r.descrizione), [...(gruppi.get(norm(r.descrizione)) ?? []), r]);
  // Materiali già in magazzino con lo stesso codice del fornitore o la stessa descrizione (anche scritta in modo
  // un po' diverso: spazi, punteggiatura, "2,5" / "2.5", parole in più o in ordine diverso con le stesse misure)
  const tutti = await leggiTutto("materiali", "id, codice_interno, descrizione, nome_articolo, codice_fornitore1, codice_fornitore2", true);
  const esistenti = new Map<string, number>();
  for (const [k, lista] of gruppi) {
    const codice = lista.find((r) => r.codice_originale)?.codice_originale ?? null;
    const cc = compatto(senzaZeri(codice));
    const perCodice = cc.length >= 3 ? tutti.filter((m) => [m.codice_fornitore1, m.codice_fornitore2].some((c) => codiciDi(c).some((x) => compatto(x) === cc))) : [];
    if (perCodice.length === 1) { esistenti.set(k, Number(perCodice[0].id)); continue; }
    // Trovato solo per descrizione: si usa quel materiale solo se lo confermi
    const m = ugualePerDescrizione(String(lista[0].descrizione), tutti);
    if (m && window.confirm(`"${String(lista[0].descrizione).trim()}"\n\nsembra lo stesso materiale già in magazzino:\n${String(m.codice_interno ?? "")} - ${String(m.descrizione ?? "").trim()}\n\nOK = usa quello esistente\nAnnulla = crea un materiale nuovo`))
      esistenti.set(k, Number(m.id));
  }
  const daCreare = [...gruppi.entries()].filter(([k]) => !esistenti.has(k));
  if (daCreare.length) {
    const codici = await prossimiCodiciInterni(daCreare.length);
    const nuovi = daCreare.map(([, lista], i) => {
      const r = lista[0];
      const costo = Math.round(costoDi(tabella, r) * 10000) / 10000;
      return {
        codice_interno: codici[i], codice_barre: codici[i], descrizione: String(r.descrizione).trim(), categoria: categoriaDa(String(r.descrizione)),
        unita_misura: umDi(r.unita_misura), fornitore1: fornitore ?? null, codice_fornitore1: r.codice_originale ?? null,
        prezzo_base: costo, ricarico: RICARICO, prezzo_ricaricato: Math.round(costo * (1 + RICARICO / 100) * 10000) / 10000, giacenza: 0,
        da_rivedere: "Creato da una riga senza articolo di magazzino", da_rivedere_il: new Date().toISOString(),
      };
    });
    let ins = await supabase.from("materiali").insert(nuovi).select("id");
    if (ins.error && /da_rivedere/.test(ins.error.message)) ins = await supabase.from("materiali").insert(nuovi.map(({ da_rivedere: _a, da_rivedere_il: _b, ...m }) => m)).select("id");
    if (ins.error || !ins.data) throw new Error("Nuovi materiali: " + (ins.error?.message ?? "non creati"));
    daCreare.forEach(([k], i) => esistenti.set(k, Number(ins.data![i].id)));
  }
  // Collegamento delle righe (una richiesta per materiale)
  const { data: mats } = await supabase.from("materiali").select("id, codice_interno, codice_barre").in("id", [...new Set(esistenti.values())]);
  const codiceDi = new Map((mats ?? []).map((m) => [Number(m.id), String(m.codice_interno ?? m.codice_barre ?? "")]));
  for (const [k, lista] of gruppi) {
    const id = esistenti.get(k)!;
    const { error: e } = await supabase.from(tabella).update({ materiale_id: id, codice_barre: codiceDi.get(id) || null }).in("id", lista.map((r) => r.id));
    if (e) throw new Error(e.message);
  }
  await registra("righe_messe_in_magazzino", { tabella, righe: righe.length, creati: daCreare.length });
  return { righe: righe.length, creati: daCreare.length, trovati: gruppi.size - daCreare.length };
}
