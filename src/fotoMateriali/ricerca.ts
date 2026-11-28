import { supabase } from "../supabase";
import { riduci } from "../components/CampoImmagine";
import { ricercheFoto } from "../testoFoto";
export { codiciProdotto } from "./codici";

// Ricerca delle foto dei materiali su internet (funzione server "cerca-foto"), più veloce e precisa:
//  1. prima con il CODICE DEL PRODUTTORE (es. MSZ-AY20VGKP, ST17322): quasi sempre la foto esatta;
//  2. poi sul sito del fornitore (CLLAT per l'idraulica, L'Elettrica e MEF per l'elettrico);
//  3. infine con le parole della descrizione e del nome articolo.
// Le ricerche partono insieme (tre alla volta) e le foto si mostrano appena arriva la prima risposta.

export type Risultato = { immagine: string; miniatura: string; titolo: string; fonte: string; larghezza?: number; altezza?: number };
export type Ricerca = { testo: string; gruppo: "codice" | "fornitore" | "parole" };
export type DatiFoto = { siti: string[]; testi: string[]; codici: string[] };

export async function chiamaCercaFoto(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("cerca-foto", { body });
  if (error) {
    const msg = await error.context?.json?.().then((j: { errore?: string }) => j.errore).catch(() => null);
    throw new Error(msg ?? (/fetch|Failed to send/i.test(error.message)
      ? "Ricerca foto non raggiungibile: va pubblicata su Supabase la funzione \"cerca-foto\""
      : error.message));
  }
  return data;
}

/** Ricerche in ordine di precisione: codice del produttore, sito del fornitore, parole */
export function ricercheMateriale(testo: string, dati?: DatiFoto | null): Ricerca[] {
  const out: Ricerca[] = [];
  for (const c of dati?.codici ?? []) out.push({ testo: c, gruppo: "codice" });
  const testi = [...new Set([testo, ...(dati?.testi ?? []).slice(1)].filter((x) => x.trim().length >= 3))];
  for (const s of dati?.siti ?? []) {
    for (const c of (dati?.codici ?? []).slice(0, 1)) out.push({ testo: `${c} site:${s}`, gruppo: "fornitore" });
    for (const t of testi) out.push({ testo: `${t} site:${s}`, gruppo: "fornitore" });
  }
  // Varianti di alcune parole (es. raccordi multistrato blu/giallo)
  for (const t of testi) for (const v of ricercheFoto(t).testi) out.push({ testo: v, gruppo: "parole" });
  const visti = new Set<string>();
  return out.filter((r) => !visti.has(r.testo) && !!visti.add(r.testo));
}

/**
 * Esegue le ricerche (tre alla volta) e a ogni risposta chiama onAggiorna con tutte le foto trovate finora,
 * in ordine di precisione (quelle del codice prima). "basta": quante foto bastano per smettere prima.
 */
export async function cercaProgressiva(ricerche: Ricerca[], onAggiorna: (r: Risultato[], finito: boolean) => void, basta = Infinity, annullata = () => false) {
  const risposte: (Risultato[] | null)[] = ricerche.map(() => null);
  const unisci = () => {
    const visti = new Set<string>();
    const out: Risultato[] = [];
    for (const e of risposte) for (const x of e ?? []) if (!visti.has(x.immagine)) { visti.add(x.immagine); out.push(x); }
    return out;
  };
  let prossima = 0, errore: Error | null = null;
  const lavoratore = async () => {
    while (prossima < ricerche.length && !annullata()) {
      // Abbastanza foto dalle ricerche più precise: le altre non servono
      if (unisci().length >= basta && risposte.slice(0, prossima).every((x) => x !== null)) return;
      const i = prossima++;
      try { risposte[i] = ((await chiamaCercaFoto({ azione: "cerca", testo: ricerche[i].testo })) as { risultati?: Risultato[] }).risultati ?? []; }
      catch (e) { risposte[i] = []; errore = e as Error; }
      if (!annullata()) onAggiorna(unisci(), false);
    }
  };
  await Promise.all([lavoratore(), lavoratore(), lavoratore()]);
  const tutte = unisci();
  if (!tutte.length && errore) throw errore;
  if (!annullata()) onAggiorna(tutte, true);
  return tutte;
}

/** Scarica la foto scelta (grande; se non si può, la miniatura) e la riduce */
export async function scaricaFoto(r: Risultato): Promise<Blob> {
  let ultimo: Error | null = null;
  for (const u of [r.immagine, r.miniatura]) {
    try {
      const b = await chiamaCercaFoto({ azione: "scarica", url: u });
      if (b instanceof Blob && b.size > 500) return riduci(new File([b], "foto", { type: b.type || "image/jpeg" }));
    } catch (e) { ultimo = e as Error; }
  }
  throw ultimo ?? new Error("Questa foto non si riesce a scaricare: scegline un'altra");
}

export const dominio = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
