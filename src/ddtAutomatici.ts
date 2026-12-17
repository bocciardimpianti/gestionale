import { supabase } from "./supabase";
import { leggiPdfDdt, salvaDdt, type Rec } from "./ddtImport";
import { scritteDaPdf } from "./ddtPdf";

// Importazione automatica dei DDT arrivati dalla cartella Google Drive (tabella ddt_in_arrivo, script 0057).
// Il DDT si salva da solo solo se è tutto sicuro: fornitore riconosciuto, numero e data letti, righe abbinate con
// il codice del fornitore (o abbinamenti già ricordati) oppure articoli nuovi, che vengono creati.
// Altrimenti resta "da controllare" e si apre con un tocco nella finestra "Importa DDT da PDF".
// Gli articoli nuovi e quelli del DDT senza foto vengono segnati "da rivedere" (Materiali → Filtri → Da rivedere).

export type InArrivo = { id: number; drive_id: string | null; nome_file: string; percorso: string; stato: string; messaggio: string | null; ddt_id: number | null; creato_il: string };

let inCorso: Promise<unknown> | null = null;
// Passo dell'importazione in corso (mostrato nel riquadro "DDT in arrivo")
export let passoAttuale = "";
const TEMPO_MASSIMO = 4 * 60 * 1000;
/** Messaggio messo da "Riprova": quel PDF non viene più scartato da solo */
export const RIPROVA_A_MANO = "Rimesso in coda a mano";
const NON_DDT = /\bpreventiv\w*|\bofferta\b|\bquotazione|\bfattura\b(?!\s+accompagnat)|conferma\s+d['’ ]?ordine|nota\s+di\s+credito|estratto\s+conto|\bvisura\b|sollecito/i;
const SEMBRA_DDT = /documento\s+di\s+trasporto|doc\w*\.?\s+(di\s+)?trasp|\bd\.?\s?d\.?\s?t\b|bolla\s+di\s+(consegna|accompagnamento)|documento\s+di\s+consegna/i;

/** Chiede alla funzione server di guardare subito la cartella Drive (oltre al controllo ogni 5 minuti) */
export async function controllaDrive() {
  const { data, error } = await supabase.functions.invoke("ddt-drive", { body: {} });
  if (error) throw new Error(error.message);
  if (data?.errore) throw new Error(data.errore);
  return data as { nuovi: number; cartella: number; errori?: string[] };
}

async function segnaDaRivedere(materiali: Rec[], motivo: (m: Rec) => string | null) {
  const ora = new Date().toISOString();
  for (const m of materiali) {
    const testo = motivo(m);
    if (!testo) continue;
    await supabase.from("materiali").update({ da_rivedere: testo, da_rivedere_il: ora }).eq("id", m.id).is("da_rivedere", null);
  }
}

/** Importa uno per uno i DDT in arrivo. Restituisce quanti ne ha salvati e quanti restano da controllare */
export async function importaDdtInArrivo(avanzamento: (s: string) => void = () => {}) {
  const esito = { importati: 0, daControllare: 0, errori: 0, messaggi: [] as string[], giaInCorso: false };
  // Già in corso (es. il controllo automatico): si aspetta che finisca
  if (inCorso) { avanzamento(`Importazione già in corso: ${passoAttuale}`); await inCorso.catch(() => {}); esito.giaInCorso = true; return esito; }
  let finito = () => {};
  inCorso = new Promise((ok) => { finito = () => ok(null); });
  const passo = (t: string) => { passoAttuale = t; avanzamento(t); window.dispatchEvent(new CustomEvent("ddt-avanzamento", { detail: t })); };
  try {
    for (let giro = 0; giro < 50; giro++) {
      const { data, error } = await supabase.rpc("prendi_ddt_in_arrivo");
      if (error || !data?.length) break;
      const x = data[0] as InArrivo;
      const fine = (stato: string, messaggio: string, ddt_id: number | null = null) =>
        supabase.from("ddt_in_arrivo").update({ stato, messaggio, ddt_id, aggiornato_il: new Date().toISOString() }).eq("id", x.id);
      let ultimo = "";
      const p = (t: string) => { ultimo = t; passo(`${x.nome_file}: ${t}`); };
      let timer = 0;
      try {
        await Promise.race([
          new Promise((_, no) => { timer = window.setTimeout(() => no(new Error(`tempo scaduto durante "${ultimo}"`)), TEMPO_MASSIMO); }),
          (async () => {
        p("scarico il PDF…");
        const { data: file, error: e1 } = await supabase.storage.from("ddt_acquisto").download(x.percorso);
        if (e1 || !file) throw new Error("PDF non trovato nell'archivio: " + (e1?.message ?? ""));
        const l = await leggiPdfDdt(file, x.nome_file, p);
        const fornitore = l.fornitori.find((f) => f.id === l.fornitoreId) ?? null;
        if (l.doppione) { await fine("scartato", l.doppione); return; }
        if (l.ddt.senzaPrezzi) { await fine("scartato", l.ddt.errori[0] ?? "Copia del DDT senza prezzi: scartata"); return; }
        // Dai fornitori arrivano anche preventivi, fatture, visure…: se il PDF non si legge come un DDT e il testo
        // non parla di DDT (o dice che è altro) si scarta da solo. Molti DDT (es. Palagini) hanno la scritta
        // "Documento di trasporto" solo disegnata, per questo conta soprattutto se numero e righe si leggono.
        const testo = await scritteDaPdf(file).then((s) => s.map((y) => y.s).join(" ")).catch(() => "");
        const altro = testo.match(NON_DDT)?.[0];
        const illeggibile = !l.righe.length || !l.ddt.numeroDdt.trim();
        if (x.messaggio !== RIPROVA_A_MANO && testo.replace(/\s/g, "").length > 80 && !SEMBRA_DDT.test(testo) && (illeggibile || (altro && !fornitore))) {
          await fine("scartato", `Non sembra un DDT${altro ? ` (c'è scritto: ${altro.toLowerCase()})` : ""}: scartato da solo. Se invece lo è, premi Riprova.`); return;
        }
        // Cosa impedisce il salvataggio automatico
        const problemi: string[] = [...l.ddt.errori];
        if (!fornitore) problemi.push(`fornitore non riconosciuto${l.ddt.nomeFornitore ? ` (${l.ddt.nomeFornitore})` : ""}`);
        if (!l.ddt.numeroDdt.trim() || !l.ddt.data) problemi.push("numero o data del DDT non letti");
        // Si salva da solo solo se ogni riga è già in magazzino con codice e descrizione uguali (o abbinata da te in
        // passato): per i materiali nuovi (che possono essere anche attrezzatura da non mettere in magazzino) o simili
        // si chiede sempre conferma
        const nuove = l.righe.filter((r) => !r.confermata && r.stato === "nuovo");
        const dubbie = l.righe.filter((r) => !r.confermata && r.stato !== "nuovo");
        if (dubbie.length) problemi.push(`${dubbie.length} ${dubbie.length === 1 ? "riga da abbinare" : "righe da abbinare"} (${dubbie.slice(0, 3).map((r) => r.materiale ? `${r.pdf.descrizione} → sembra ${String(r.materiale.codice_interno ?? "")} ${String(r.materiale.descrizione ?? "")}: conferma` : r.pdf.descrizione).join("; ")}${dubbie.length > 3 ? "…" : ""})`);
        if (nuove.length) problemi.push(`${nuove.length} ${nuove.length === 1 ? "articolo non in magazzino" : "articoli non in magazzino"}: scegli se crearlo o tenerlo senza magazzino (${nuove.slice(0, 3).map((r) => r.pdf.descrizione).join("; ")}${nuove.length > 3 ? "…" : ""})`);
        if (!l.righe.length) problemi.push("nessuna riga letta");
        if (problemi.length || !fornitore) { await fine("da_controllare", problemi.join(" · ")); esito.daControllare++; return; }
        const s = await salvaDdt({ ddt: l.ddt, fornitore, righe: l.righe, file, tecnicoId: l.tecnicoId, avanzamento: p });
        p("segno gli articoli da rivedere…");
        const rif = `DDT ${l.ddt.numeroDdt} ${String(fornitore.nome ?? "")}`.trim();
        const nuovi = new Set(s.nuoviMateriali.map((m) => m.id));
        await segnaDaRivedere(s.nuoviMateriali, () => `Nuovo dal ${rif}`);
        await segnaDaRivedere(s.materialiUsati.filter((m) => !nuovi.has(m.id)), (m) => (m.foto ? null : `Senza foto (${rif})`));
        await fine("importato", s.messaggio, s.id);
        esito.importati++;
        esito.messaggi.push(s.messaggio);
          })(),
        ]);
      } catch (e) {
        await fine("errore", (e as Error).message);
        esito.errori++;
      } finally {
        window.clearTimeout(timer);
      }
    }
  } finally {
    passoAttuale = "";
    finito();
    inCorso = null;
    window.dispatchEvent(new CustomEvent("ddt-avanzamento", { detail: "" }));
  }
  return esito;
}
