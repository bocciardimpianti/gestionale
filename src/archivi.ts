import { codiciProdotto } from "./fotoMateriali/codici";
import { recuperaOriginali } from "./ddtOriginali";
import { mettiInMagazzino, type TabellaRighe } from "./mettiInMagazzino";
import { ddtEasyfattDaRapporti } from "./ddtEasyfatt";
import { totaliDivisi } from "./dividiRapportino";
import type { Colonna } from "./components/Griglia";
import { maschioFemmina } from "./testoFoto";
import { CATEGORIE_IMPIANTI, TIPI_IMPIANTO_TERMICO } from "./impiantiAuto";
import { TIPI_SPESA } from "./speseAziendali";
import { chiaveOrdineMateriale } from "./ordineMateriali";
import { dataIso, dataIt, mioTecnico, prossimiCodiciInterni, supabase } from "./supabase";
import { stampaPreventivo, stampaRapporto } from "./stampe";
import { stampaEtichette } from "./etichette";
import { COLORI_STATO, euro } from "./components/Griglia";
import { CATEGORIE, DA_CONTROLLARE, categoriaDa } from "./categorie";

export interface Campo {
  chiave: string;
  etichetta: string;
  tipo?: "testo" | "area" | "scelta" | "telefono" | "titolo" | "data" | "riferimento" | "ora" | "numero" | "euro" | "booleano" | "foto" | "firma" | "email" | "pdf" | "video" | "moduli_fv";
  // Sul telefono il campo va in cima alla scheda (es. il cliente nel rapportino)
  primoSuTelefono?: boolean;
  // Solo per titolari e amministrazione (admin o mansione Titolare / Amministrativo), es. il guadagno sul preventivo
  soloUfficio?: boolean;
  // Il campo si vede solo se… (es. i componenti della caldaia solo negli impianti "Caldaie")
  mostraSe?: (dati: Record<string, unknown>) => boolean;
  // Campo evidenziato (classe CSS) finché va ancora compilato, es. il cliente del rapportino
  evidenzia?: (dati: Record<string, unknown>) => string | null;
  // Toccando il campo si apre l'elenco dei preventivi del cliente (es. "Rif. Preventivo" del rapportino)
  scegliPreventivo?: boolean;
  /** Sul telefono il campo va mostrato sotto le righe dei materiali */
  sottoMaterialiSuTelefono?: boolean;
  // Microfono nel campo per dettare il testo (si aggiunge a quello già scritto)
  dettatura?: boolean;
  /** Pulsante Maps accanto al campo: indirizzo da cercare sulla mappa (vuoto = niente pulsante) */
  mappa?: (dati: Record<string, unknown>) => string;
  // Campi a scelta: colore del quadratino accanto a ogni valore (es. stato del documento)
  colori?: Record<string, string>;
  // Campi a scelta: scegliendo un'opzione copia questi valori dalla sua riga (es. importi della tariffa)
  copiaDaOpzione?: string[];
  // Campi numerici aggiuntivi nella finestra di gestione delle opzioni
  colonneOpzioni?: { chiave: string; etichetta: string }[];
  // Foto: testo per "Cerca foto" su Google Immagini
  cercaFoto?: (dati: Record<string, unknown>) => string;
  // Ricerca foto: sito del fornitore dove cercare per primo (es. CLLAT per l'idraulica) e testi da cercarci
  cercaFotoSito?: (dati: Record<string, unknown>) => { siti: string[]; testi: string[]; codici: string[] } | null;
  // Linguetta in cui mostrare il campo (default: Principale)
  linguetta?: string;
  // Campo non modificabile (es. numero automatico, totali calcolati)
  solaLettura?: boolean;
  segnaposto?: string;
  // Opzioni fisse per i campi a scelta (es. Si / No)
  opzioniFisse?: string[];
  // Suggerimenti presi da record collegati: scegliendone uno vengono copiati alcuni campi
  suggerisciDa?: {
    tabella: string;
    filtro: { colonna: string; campo: string };
    etichetta: (r: Record<string, unknown>) => string;
    copia: string[];
    salvaId: string;
  };
  // Per i campi "riferimento": tabella collegata (si sceglie per nome, si salva l'id)
  riferimentoA?: string;
  // Colonne occupate su 4 (come nella scheda originale); 0.5 = mezza colonna
  larghezza?: 0.5 | 1 | 2 | 4;
  // Per i titoli di sezione: fascia grigia (default), blu o blu scuro
  stile?: "grigio" | "blu" | "blu-scuro";
  // Campo di testo con suggerimenti presi dai nomi di un'altra tabella (es. fornitori)
  suggerimentiDa?: string;
  // Lascia vuoto il resto della riga dopo questo campo
  finisciRiga?: boolean;
  // Per i campi a scelta: tabella da cui leggere le opzioni (colonna "nome")
  opzioniDa?: string;
  // In alternativa: funzione del database che restituisce { id, nome } (es. elenco utenti)
  opzioniRpc?: string;
  // Titolo della finestra di gestione delle opzioni (solo admin)
  titoloOpzioni?: string;
  obbligatorio?: boolean;
}

export interface Archivio {
  sezione: string;
  titolo: string;
  // Titolo della scheda per un nuovo record (es. "Nuovo cliente")
  titoloNuovo: string;
  // Linguette aggiuntive della scheda, dopo "Principale"
  linguette?: string[];
  tabella: string;
  colonne: (Colonna & {
    excel: string;
    // Colonna che mostra il nome di un record collegato: in importazione il nome diventa l'id
    riferimento?: { campo: string; tabella: string };
    // Colonne data con ora: in importazione l'ora viene copiata in questi campi (es. ora inizio/fine)
    oraIn?: string[];
    // Calcolata dal database: si vede e si esporta, ma non si importa
    calcolata?: boolean;
  })[];
  campi: Campo[];
  // Colonne che possono esserci nell'export Excel ma non nella griglia (es. Ora inizio): nomi alternativi accettati
  importaExtra?: { chiave: string; excel: string[]; tipo?: "ora" | "numero" | "euro" | "data" }[];
  // Campo (o campi) usati per riconoscere i doppioni in importazione
  chiaveImport: string | string[];
  // Colonne da leggere, con eventuali tabelle collegate (default "*")
  select?: string;
  // Ricalcola altri campi quando uno cambia (es. data prossimo intervento)
  quandoCambia?: (dati: Record<string, unknown>, chiave: string) => Record<string, unknown> | null;
  // Linguette della scheda che mostrano i record collegati (es. gli impianti di un cliente)
  // Più figli con la stessa linguetta vengono mostrati uno sotto l'altro, ciascuno con il suo "titolo"
  figli?: {
    linguetta: string; titolo?: string; tabella: string; campo: string; colonne: Colonna[]; ordine?: string; crescente?: boolean; select?: string;
    // Con "select" i record nel cestino vengono esclusi solo se la tabella ha il cestino (es. rapporti)
    cestino?: boolean;
    // Ordinamento (dal più recente) su un campo collegato, es. "rapporto.data"; esclusione di righe (es. documento nel cestino)
    recentiPer?: string; escludi?: (r: Record<string, unknown>) => boolean;
    // Valore da cercare preso da un campo della scheda invece del suo id (es. gli altri interventi dello stesso cliente)
    valoreDa?: string;
    // Clic sulla riga: apre la scheda del documento (sezione e id del record da aprire)
    apri?: { sezione: string; id: (r: Record<string, unknown>) => unknown };
    // Righe che si possono togliere (✕) e aggiungere a mano (es. materiali di un impianto); restituiscono l'errore o null
    modifica?: {
      togli: (r: Record<string, unknown>) => Promise<string | null>;
      aggiungi: (idPadre: number, descrizione: string, quantita: number, unita: string) => Promise<string | null>;
      // Spiegazione sotto l'elenco
      nota?: string;
    };
  }[];
  // Ordinamento iniziale della griglia
  ordineIniziale?: { chiave: string; su: boolean };
  // "Salva" salva e lascia la scheda aperta (es. preventivi, su cui si lavora a lungo)
  restaApertaDopoSalva?: boolean;
  // Classe CSS di una riga dell'elenco (es. colore tenue in base al giorno della settimana)
  classeRiga?: (r: Record<string, unknown>) => string | null;
  // Elenco diviso con un titolo per gruppo (es. un titolo per ogni giorno) quando è ordinato per "chiave"
  // "per": per ogni colonna di ordinamento, il valore che forma il gruppo (es. il giorno); "titolo" lo trasforma nel titolo
  gruppoRiga?: { per: Record<string, (r: Record<string, unknown>) => string>; titolo: (g: string) => string; conteggio?: (n: number) => string };
  // Valori proposti per un nuovo record
  valoriNuovo?: (ctx: { utenteId: string; admin: boolean }) => Promise<Record<string, unknown>>;
  // Titolo della scheda di un record esistente
  titoloScheda?: (valori: Record<string, unknown>) => string;
  // Righe di dettaglio modificabili (es. materiali del rapporto)
  righe?: {
    tabella: string;
    campo: string;
    colonne: { chiave: string; titolo: string; larghezza: number; tipo?: "testo" | "numero" | "euro"; solaLettura?: boolean;
      // Calcolata dal database (campo calcolato nella "select"): si mostra ma non si salva
      calcolata?: boolean;
      // Testo con il nome del tecnico tra parentesi (mostrato in blu)
      conTecnici?: boolean; classe?: string }[];
    // Colonne da leggere per le righe (predefinito "*"); se manca un campo calcolato si legge "*"
    select?: string;
    // "chiave" è il campo appena modificato (assente per una riga nuova); "testata" i dati del documento
    ricalcola: (riga: Record<string, unknown>, chiave?: string, testata?: Record<string, unknown>) => Record<string, unknown>;
    // Campi della testata che cambiano il calcolo delle righe (es. "senza_ricarico"): cambiandoli si ricalcolano tutte
    dipendeDa?: string[];
    // Riga creata da un materiale di magazzino (codice a barre o ricerca)
    daMateriale?: (m: Record<string, unknown>) => Record<string, unknown>;
  };
  // Campi sotto le righe (caselle e totali)
  piede?: Campo[];
  // In alternativa: riquadri con titolo sotto le righe (es. Sconto e Tasse, Pagamenti, Totali)
  piedeGruppi?: { titolo: string; campi: Campo[] }[];
  // Campi calcolati al salvataggio e mostrati nel piede (es. imponibile e totale)
  calcolaTotali?: (dati: Record<string, unknown>, righe: Record<string, unknown>[]) => Record<string, number>;
  // Pillole in cima all'elenco per filtrare un campo (es. categoria degli impianti)
  pillole?: { campo: string; valori: readonly { nome: string; icona?: string; colore?: string }[] };
  // Viste rapide nel menu Filtri (es. materiali senza foto)
  visteRapide?: { nome: string; filtro: (r: Record<string, unknown>) => boolean; ordine?: { chiave: string; su: boolean }; fotoVeloce?: boolean }[];
  // Vista Galleria (schede con foto) oltre alla Tabella
  galleria?: { foto: string; titolo: string; dettagli: (r: Record<string, unknown>) => string };
  // Voci aggiuntive del menu Azioni della scheda (es. etichetta QR del materiale)
  azioniScheda?: {
    etichetta: string | ((dati: Record<string, unknown>) => string);
    // Quando mostrare la voce (es. "Prendi in carico" solo se la richiesta non è chiusa)
    mostra?: (dati: Record<string, unknown>) => boolean;
    // Mostrata anche come pulsante in fondo alla scheda, accanto a Salva
    inEvidenza?: boolean;
    // Prima si salvano le modifiche della scheda (se ce ne sono), poi si esegue (es. "Impagina preventivo")
    salvaPrima?: boolean;
    // "aggiorna" ricarica l'elenco e chiude la scheda (dopo un'azione che cambia il record)
    esegui: (dati: Record<string, unknown>, ctx: { aggiorna: () => void }) => void;
  }[];
  // Documento da stampare dalla scheda (HTML)
  stampa?: (dati: Record<string, unknown>, righe: Record<string, unknown>[], senzaPrezzi?: boolean) => string;
}

// Mesi di ogni periodicità, per proporre la data del prossimo intervento
const MESI_PERIODO: Record<string, number> = {
  Mensile: 1, Trimestrale: 3, Quadrimestrale: 4, Semestrale: 6, Annuale: 12, Biennale: 24, Triennale: 36,
};

// Colonne della linguetta Storico (rapporti di intervento collegati)
const COLONNE_STORICO: Colonna[] = [
  { chiave: "data", titolo: "Data", larghezza: 90, tipo: "data", classe: "cella-data" },
  // Tecnico che ha eseguito l'intervento (per i rapportini vecchi, quello scritto in ReportOne), in blu accanto alla data
  { chiave: "tecnico", titolo: "Tecnico", larghezza: 140, classe: "cella-tecnico",
    valore: (r) => (r.tecnico as { nome?: string } | null)?.nome || r.tecnico_vecchio || "" },
  { chiave: "numero", titolo: "Numero", larghezza: 70 },
  { chiave: "attivita", titolo: "Attività svolte", larghezza: 300 },
  { chiave: "stato", titolo: "Stato", larghezza: 90 },
  { chiave: "imponibile", titolo: "Imponibile", larghezza: 90, tipo: "euro" },
];

const n = (v: unknown) => (v === null || v === undefined || v === "" || isNaN(Number(v)) ? 0 : Number(v));

// Totale ore = ora fine - ora inizio - pausa
function oreRapporto(dati: Record<string, unknown>, chiave: string) {
  if (!["ora_inizio", "ora_fine", "ore_pausa"].includes(chiave)) return null;
  const minuti = (t: unknown) => {
    const m = String(t ?? "").match(/^(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  const inizio = minuti(dati.ora_inizio);
  const fine = minuti(dati.ora_fine);
  if (inizio === null || fine === null) return null;
  const ore = Math.max(0, (fine - inizio) / 60 - n(dati.ore_pausa));
  return { totale_ore: Math.round(ore * 100) / 100 };
}

// Imponibile = materiali + diritto di chiamata + tariffa fissa + ore × tariffa oraria + km × tariffa km.
// Rapportino diviso (dividiRapportino.ts): le voci messe nei "Preventivi non approvati" non entrano nell'imponibile.
function totaliRapporto(dati: Record<string, unknown>, righe: Record<string, unknown>[]) {
  const prezzoOre = Math.round(n(dati.totale_ore) * n(dati.tariffa_oraria) * 100) / 100;
  const prezzoKm = Math.round(n(dati.km_percorsi) * n(dati.tariffa_km) * 100) / 100;
  const tutteTariffe = n(dati.diritto_chiamata) + n(dati.tariffa_fissa) + prezzoOre + prezzoKm;
  const d = totaliDivisi(dati, righe);
  // I rapporti importati non hanno righe né tariffe: si conserva l'imponibile originale
  const calcolato = righe.length || tutteTariffe ? d.daFatturare : n(dati.imponibile);
  const imponibile = dati.azzera_imponibile ? 0 : calcolato;
  return {
    imponibile,
    totale_non_approvato: d.nonApprovato,
    _totale: dati.considera_totale_preventivo ? n(dati.totale_preventivo) : imponibile,
    // Totale del lavoro fatto (materiali, ore, km, diritto di chiamata) e differenza con il preventivo
    _totale_effettivo: calcolato,
    _guadagno: Math.round((n(dati.totale_preventivo) - calcolato) * 100) / 100,
    _prezzo_ore: prezzoOre,
    _prezzo_km: prezzoKm,
    _totale_servizi: d.serviziSi,
  };
}

// Preventivo: imponibile (somma righe + manodopera) - sconto % + iva %
// Manodopera = ore di lavoro × numero di tecnici × tariffa oraria (script 0068)
function totaliPreventivo(dati: Record<string, unknown>, righe: Record<string, unknown>[]) {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const manodopera = r2(n(dati.ore_lavoro) * (dati.numero_tecnici == null || dati.numero_tecnici === "" ? 1 : n(dati.numero_tecnici)) * n(dati.tariffa_oraria));
  const imponibile = righe.length || manodopera ? r2(righe.reduce((t, r) => t + n(r.totale), 0) + manodopera) : n(dati.imponibile);
  const scontoTotale = r2(imponibile * n(dati.sconto) / 100);
  const scontato = r2(imponibile - scontoTotale);
  const ivaTotale = r2(scontato * n(dati.iva) / 100);
  return { imponibile, ...(manodopera || dati.ore_lavoro != null ? { manodopera } : {}), sconto_totale: scontoTotale, prezzo_scontato: scontato, iva_totale: ivaTotale, totale: r2(scontato + ivaTotale) };
}

// DDT di acquisto: costo × quantità, sconto % e iva % per riga; materiali e servizi separati
function totaliDdt(_dati: Record<string, unknown>, righe: Record<string, unknown>[]): Record<string, number> {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  if (!righe.length) return {};
  const somma = (f: (r: Record<string, unknown>) => number) => r2(righe.reduce((t, r) => t + f(r), 0));
  const materiali = somma((r) => (r.servizio ? 0 : n(r.totale_scontato)));
  const servizi = somma((r) => (r.servizio ? n(r.totale_scontato) : 0));
  return {
    totale_materiali: materiali,
    totale_servizi: servizi,
    totale_materiali_servizi: r2(materiali + servizi),
    imponibile: somma((r) => n(r.totale)),
    sconto_totale: somma((r) => n(r.totale) - n(r.totale_scontato)),
    iva_totale: somma((r) => n(r.totale_iva)),
    totale: somma((r) => n(r.totale_ivato)),
  };
}

const oraAttuale = () => new Date().toTimeString().slice(0, 5);

// Prezzo ricaricato = prezzo base + ricarico %
function prezzoRicaricato(dati: Record<string, unknown>, chiave: string) {
  if (chiave !== "prezzo_base" && chiave !== "ricarico") return null;
  return { prezzo_ricaricato: Math.round(n(dati.prezzo_base) * (1 + n(dati.ricarico) / 100) * 10000) / 10000 };
}

function prossimoIntervento(dati: Record<string, unknown>, chiave: string) {
  if (chiave !== "periodo" && chiave !== "data_ultimo") return null;
  const mesi = MESI_PERIODO[String(dati.periodo ?? "")];
  const ultimo = dataIso(dati.data_ultimo);
  if (!mesi || !ultimo) return null;
  const [a, m, g] = ultimo.split("-").map(Number);
  const d = new Date(a, m - 1 + mesi, g);
  return { data_prossimo: dataIso(d) };
}

// Richieste di intervento: presa in carico (il tecnico è quello collegato all'utente) e rapportino precompilato
export async function prendiInCarico(r: Record<string, unknown>) {
  const assegnato = String(r.tecnico ?? "");
  if (r.stato === "Assegnata" && assegnato && !confirm(`La richiesta è assegnata a ${assegnato}. Prenderla in carico tu?`)) return false;
  const { data, error } = await supabase.rpc("prendi_in_carico", { p_richiesta: r.id });
  if (error) { alert(error.message); return false; }
  alert(`Richiesta presa in carico da ${data}`);
  return true;
}
export function creaRapportinoDa(r: Record<string, unknown>) {
  const righe = [r.descrizione, r.indirizzo ? `Indirizzo: ${r.indirizzo}` : "", r.telefono ? `Tel. ${r.telefono}` : "", !r.cliente_id && r.nominativo ? `Cliente: ${r.nominativo}` : ""];
  sessionStorage.setItem("nuovo-rapporto", JSON.stringify({
    _richiesta_id: r.id,
    cliente_id: r.cliente_id ?? null, cliente: r.cliente ?? "",
    ...(r.tecnico_id ? { tecnico_id: r.tecnico_id, tecnico: r.tecnico ?? "" } : {}),
    note: righe.filter(Boolean).join("\n"),
  }));
  location.hash = "#/s/rapporti";
}

// Configurazione delle sezioni a griglia, colonne nello stesso ordine e con gli stessi titoli dell'originale
// F-gas: giorni che mancano ai 30 dall'installazione per depositare il documento
export function giorniFgas(r: Record<string, unknown>) {
  const d = dataIso(r.data_installazione);
  if (!d) return null;
  const oggi = new Date(dataIso(new Date())!);
  return 30 - Math.round((oggi.getTime() - new Date(d).getTime()) / 86400000);
}
export function scadenzaFgas(r: Record<string, unknown>) {
  if (r.documento || r.depositato_il) return "✅ Depositato";
  const g = giorniFgas(r);
  if (g === null) return "";
  if (g < 0) return `❗ Scaduto da ${-g} ${-g === 1 ? "giorno" : "giorni"}`;
  if (g === 0) return "❗ Scade oggi";
  return `${g <= 10 ? "⚠️" : "⏳"} ${g} ${g === 1 ? "giorno" : "giorni"}`;
}
const fgasDaDepositare = (r: Record<string, unknown>) => !r.documento && !r.depositato_il;

// Titolo del gruppo di un giorno negli elenchi, es. "Lunedì 23 novembre 2026"
export const titoloGiorno = (v: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
  if (!m) return "Senza data";
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// Azione delle schede con righe: le righe scritte senza articolo di magazzino diventano articoli (o si collegano a uno uguale)
const azioneInMagazzino = (tabella: TabellaRighe, campo: string, fornitore?: (d: Record<string, unknown>) => string | null) => ({
  etichetta: "Metti in magazzino le righe senza articolo", salvaPrima: true,
  mostra: (d: Record<string, unknown>) => !!d.id,
  esegui: async (d: Record<string, unknown>, { aggiorna }: { aggiorna: () => void }) => {
    try {
      const e = await mettiInMagazzino(tabella, { campo, valori: [Number(d.id)] }, fornitore?.(d) ?? null);
      alert(e.righe ? `${e.righe} righe collegate al magazzino: ${e.trovati} articoli già esistenti, ${e.creati} creati nuovi (segnati "da rivedere" in Materiali).` : "Tutte le righe sono già collegate a un articolo di magazzino.");
      if (e.righe) aggiorna();
    } catch (err) { alert((err as Error).message); }
  },
});

// Duplica un preventivo: apre un NUOVO preventivo (non ancora salvato) già compilato con cliente, voci, manodopera,
// foglio guidato e impaginato; diventa un preventivo nuovo solo premendo Salva. Data di oggi, stato "Aperto", senza firma.
async function duplicaPreventivo(id: number) {
  const { data: p, error } = await supabase.from("preventivi").select("*, cliente:clienti(nome)").eq("id", id).maybeSingle();
  if (error || !p) return alert("Preventivo non trovato: " + (error?.message ?? ""));
  const { data: righe, error: e2 } = await supabase.from("righe_preventivo").select("*").eq("preventivo_id", id).order("ordine").order("id");
  if (e2) return alert("Materiali del preventivo non letti: " + e2.message);
  const nuovo: Record<string, unknown> = { ...p, cliente: (p.cliente as { nome?: string } | null)?.nome ?? "" };
  for (const k of ["id", "creato_il", "modificato_il", "eliminato_il", "gguid_reportone", "firma", "pagata", "data_pagamento", "abbinamenti_confronto", "rapporti_confronto", "creato_da", "configurazione", "impaginato"]) delete nuovo[k];
  nuovo.data = dataIso(new Date());
  nuovo.stato = "Aperto";
  nuovo._righe = ((righe ?? []) as Record<string, unknown>[]).map(({ id: _id, preventivo_id: _p, ...r }) => r);
  // Non sono campi della scheda: si scrivono insieme al nuovo preventivo quando si salva
  const extra: Record<string, unknown> = {};
  if (p.configurazione) extra.configurazione = p.configurazione;
  if (p.impaginato && typeof p.impaginato === "object") {
    const imp = { ...(p.impaginato as Record<string, unknown>) };
    delete imp.cliente_testo;
    extra.impaginato = imp;
  }
  if (Object.keys(extra).length) nuovo._extraNuovo = extra;
  try { sessionStorage.setItem("nuovo:preventivi", JSON.stringify(nuovo)); } catch { return alert("Non riesco a preparare il nuovo preventivo"); }
  location.hash = "#/s/preventivi?nuovo=1";
}

export const ARCHIVI: Record<string, Archivio> = {
  fgas: {
    sezione: "fgas",
    titolo: "F-gas",
    titoloNuovo: "Nuovo impianto F-gas",
    titoloScheda: (v) => `F-gas – ${v.cliente ?? ""}${v.macchina ? ` – ${v.macchina}` : ""}`,
    linguette: ["Log Cloud"],
    tabella: "fgas",
    select: "*, cliente:clienti(nome), tecnico:tecnici(nome)",
    // Foto della targhetta (matricola) scattata nel rapportino in cui è stata installata l'unità esterna
    azioniScheda: [{
      etichetta: "📷 Foto targhetta",
      inEvidenza: true,
      mostra: (d) => !!d.rapporto_id,
      esegui: async (d) => {
        const finestra = window.open("", "_blank");
        const { data: r, error } = await supabase.from("rapporti").select("numero, foto_matricola").eq("id", d.rapporto_id).maybeSingle();
        const percorso = r?.foto_matricola as string | null | undefined;
        if (error || !percorso) {
          finestra?.close();
          alert(error ? `Rapportino non leggibile: ${error.message}`
            : `Nel rapportino n. ${r?.numero ?? d.rapporto_numero ?? ""} non c'è ancora la foto della targhetta.\nAggiungila dal rapportino (scheda Dettaglio → Foto matricola unità esterna).`);
          return;
        }
        const { data: firmato } = await supabase.storage.from("rapporti").createSignedUrl(percorso, 3600);
        if (firmato?.signedUrl && finestra) finestra.location.href = firmato.signedUrl;
        else { finestra?.close(); alert("Foto della targhetta non trovata nell'archivio"); }
      },
    }],
    chiaveImport: ["data_installazione", "cliente"],
    ordineIniziale: { chiave: "data_installazione", su: false },
    valoriNuovo: async () => ({ data_installazione: dataIso(new Date()) }),
    visteRapide: [
      { nome: "Da depositare", filtro: fgasDaDepositare, ordine: { chiave: "data_installazione", su: true } },
      { nome: "In scadenza (dal 20° giorno)", filtro: (r) => fgasDaDepositare(r) && (giorniFgas(r) ?? 99) <= 10, ordine: { chiave: "data_installazione", su: true } },
      { nome: "Scaduti", filtro: (r) => fgasDaDepositare(r) && (giorniFgas(r) ?? 99) < 0, ordine: { chiave: "data_installazione", su: true } },
      { nome: "Depositati", filtro: (r) => !fgasDaDepositare(r) },
    ],
    colonne: [
      { chiave: "scadenza", titolo: "Countdown", excel: "Countdown", calcolata: true, larghezza: 150, valore: scadenzaFgas },
      { chiave: "cliente", titolo: "Cliente", excel: "Cliente", larghezza: 200, riferimento: { campo: "cliente_id", tabella: "clienti" } },
      { chiave: "impianto", titolo: "Impianto", excel: "Impianto", larghezza: 170 },
      { chiave: "macchina", titolo: "Unità esterna", excel: "Unità esterna", larghezza: 260 },
      { chiave: "unita_interne", titolo: "Unità interne", excel: "Unità interne", larghezza: 280 },
      { chiave: "lunghezza_tubazione", titolo: "Tubazione (m)", excel: "Tubazione (m)", larghezza: 85, tipo: "numero" },
      { chiave: "tipo_gas", titolo: "Gas", excel: "Gas", larghezza: 65 },
      { chiave: "gas_aggiunto_kg", titolo: "Gas aggiunto (kg)", excel: "Gas aggiunto (kg)", larghezza: 90, tipo: "numero" },
      { chiave: "matricola", titolo: "Matricola", excel: "Matricola", larghezza: 110 },
      { chiave: "data_installazione", titolo: "Installata il", excel: "Installata il", larghezza: 90, tipo: "data" },
      { chiave: "rapporto_numero", titolo: "Rapportino", excel: "Rapportino", larghezza: 75 },
      { chiave: "tecnico", titolo: "Tecnico", excel: "Tecnico", larghezza: 130, riferimento: { campo: "tecnico_id", tabella: "tecnici" }, classe: "cella-tecnico" },
      { chiave: "depositato_il", titolo: "Depositato il", excel: "Depositato il", larghezza: 90, tipo: "data" },
      { chiave: "note", titolo: "Note", excel: "Note", larghezza: 200, nascostaInElenco: true },
    ],
    campi: [
      { chiave: "cliente_id", etichetta: "Cliente", tipo: "riferimento", riferimentoA: "clienti", larghezza: 2 },
      { chiave: "impianto", etichetta: "Impianto", larghezza: 2 },
      { chiave: "macchina", etichetta: "Unità esterna installata", larghezza: 2 },
      { chiave: "unita_interne", etichetta: "Unità interne installate", tipo: "area", larghezza: 4 },
      // Calcolata dai tubi 1/4" 3/8" 1/2" 5/8" 7/8" del rapportino (script 0044); si può correggere a mano
      { chiave: "lunghezza_tubazione", etichetta: "Lunghezza complessiva tubazione (m)", tipo: "numero", larghezza: 1 },
      { chiave: "tubazione_dettaglio", etichetta: "Tubi usati nel rapportino", larghezza: 2, solaLettura: true },
      { chiave: "tipo_gas", etichetta: "Tipo di gas", tipo: "scelta", opzioniFisse: ["R32", "R410A", "R290", "R454B", "R134A", "R407C", "R22"], larghezza: 1 },
      { chiave: "gas_aggiunto_kg", etichetta: "Gas aggiunto (kg)", tipo: "numero", larghezza: 1 },
      { chiave: "matricola", etichetta: "Matricola", larghezza: 1 },
      { chiave: "data_installazione", etichetta: "Data installazione", tipo: "data", larghezza: 1, obbligatorio: true },
      { chiave: "tecnico_id", etichetta: "Tecnico", tipo: "riferimento", riferimentoA: "tecnici", larghezza: 2 },
      { chiave: "rapporto_numero", etichetta: "Rapportino n.", larghezza: 1, solaLettura: true },
      { chiave: "depositato_il", etichetta: "Documento depositato il", tipo: "data", larghezza: 1 },
      { chiave: "documento", etichetta: "Documento F-gas (PDF o foto)", tipo: "pdf", larghezza: 4, finisciRiga: true },
      { chiave: "note", etichetta: "Note", tipo: "area", larghezza: 4 },
    ],
  },
  clienti: {
    sezione: "clienti",
    titolo: "Clienti",
    titoloNuovo: "Nuovo cliente",
    linguette: ["Impianti", "Progetti e schede", "Preventivi da fornitori", "Storico", "Log Cloud"],
    tabella: "clienti",
    figli: [{
      linguetta: "Storico",
      tabella: "rapporti",
      campo: "cliente_id",
      apri: { sezione: "rapporti", id: (r) => r.id },
      ordine: "data",
      select: "*, tecnico:tecnici(nome)",
      cestino: true,
      colonne: COLONNE_STORICO,
    }, {
      linguetta: "Impianti",
      tabella: "impianti",
      campo: "cliente_id",
      apri: { sezione: "impianti", id: (r) => r.id },
      colonne: [
        { chiave: "categoria", titolo: "Categoria", larghezza: 110,
          valore: (r) => (r.categoria ? `${CATEGORIE_IMPIANTI.find((c) => c.nome === r.categoria)?.icona ?? ""} ${r.categoria}` : "") },
        { chiave: "marca", titolo: "Marca", larghezza: 130 },
        { chiave: "anno", titolo: "Anno", larghezza: 70 },
        { chiave: "impianto", titolo: "Impianto", larghezza: 200 },
        { chiave: "tipo_impianto", titolo: "Tipo impianto", larghezza: 150 },
        { chiave: "modello", titolo: "Modello", larghezza: 130 },
        { chiave: "periodo", titolo: "Periodo", larghezza: 100 },
        { chiave: "data_prossimo", titolo: "Data prossimo intervento", larghezza: 160, tipo: "data" },
      ],
    }],
    chiaveImport: "nome",
    // Codice SDI sempre in maiuscolo e senza spazi
    quandoCambia: (d, chiave) => (chiave === "codice_sdi" ? { codice_sdi: String(d.codice_sdi ?? "").toUpperCase().replace(/\s+/g, "") } : null),
    colonne: [
      { chiave: "nome", titolo: "Nome Cliente", excel: "Nome Cliente", larghezza: 345 },
      { chiave: "codice_fiscale", titolo: "Codice fiscale", excel: "CODICE FISCALE", larghezza: 121 },
      { chiave: "email", titolo: "E-Mail", excel: "E-Mail", larghezza: 130 },
      { chiave: "indirizzo_fatturazione", titolo: "Indirizzo Fatturazione", excel: "Indirizzo Fatturazione", larghezza: 248 },
      { chiave: "nome_contatto", titolo: "Nome contatto", excel: "Nome contatto", larghezza: 95 },
      { chiave: "telefono", titolo: "Telefono", excel: "Telefono", larghezza: 79 },
      { chiave: "cellulare", titolo: "Cellulare", excel: "Cellulare", larghezza: 117 },
      { chiave: "piva", titolo: "P.IVA", excel: "P.IVA", larghezza: 91 },
      { chiave: "codice_sdi", titolo: "Codice SDI", excel: "Codice SDI", larghezza: 80 },
      { chiave: "note", titolo: "Note", excel: "Note", larghezza: 200, nascostaInElenco: true },
      { chiave: "tipologia_pagamento", titolo: "Tipologia Pagamento", excel: "Tipologia Pagamento", larghezza: 178 },
    ],
    campi: [
      { chiave: "nome", etichetta: "Nome Cliente", obbligatorio: true, larghezza: 2 },
      { chiave: "email", etichetta: "E-Mail", larghezza: 2 },
      { chiave: "indirizzo_fatturazione", etichetta: "Indirizzo Fatturazione", larghezza: 2, finisciRiga: true, mappa: (d) => String(d.indirizzo_fatturazione ?? "") },
      { chiave: "_dati_contatto", etichetta: "Dati contatto", tipo: "titolo" },
      { chiave: "nome_contatto", etichetta: "Nome contatto", larghezza: 2 },
      { chiave: "telefono", etichetta: "Telefono", tipo: "telefono", larghezza: 1 },
      { chiave: "cellulare", etichetta: "Cellulare", tipo: "telefono", larghezza: 1 },
      { chiave: "piva", etichetta: "P.IVA", larghezza: 2, finisciRiga: true },
      { chiave: "note", etichetta: "Note", tipo: "area", larghezza: 4 },
      { chiave: "codice_fiscale", etichetta: "Codice fiscale", larghezza: 2 },
      { chiave: "tipologia_pagamento", etichetta: "Tipologia Pagamento", tipo: "scelta", opzioniDa: "tipologie_pagamento", titoloOpzioni: "Tipologie Pagamento", larghezza: 2 },
      // Codice destinatario per la fatturazione elettronica (7 caratteri; 0000000 per i privati)
      { chiave: "codice_sdi", etichetta: "Codice SDI", larghezza: 1, segnaposto: "es. M5UXCR1" },
    ],
  },
  fornitori: {
    sezione: "fornitori",
    titolo: "Fornitori",
    titoloNuovo: "Nuovo Fornitore",
    linguette: ["Storico", "Log Cloud"],
    tabella: "fornitori",
    chiaveImport: "nome",
    colonne: [
      { chiave: "nome", titolo: "Nome Fornitore", excel: "Nome Fornitore", larghezza: 151 },
      { chiave: "cap", titolo: "Cap", excel: "Cap", larghezza: 52 },
      { chiave: "comune", titolo: "Comune", excel: "Comune", larghezza: 148 },
      { chiave: "provincia", titolo: "Provincia", excel: "Provincia", larghezza: 51 },
      { chiave: "telefono", titolo: "Telefono", excel: "Telefono", larghezza: 156 },
      { chiave: "fax", titolo: "Fax 1", excel: "Fax 1", larghezza: 156 },
      { chiave: "email", titolo: "E-Mail", excel: "E-Mail", larghezza: 211 },
      { chiave: "indirizzo", titolo: "Indirizzo", excel: "Indirizzo", larghezza: 135 },
      { chiave: "civico", titolo: "Civico", excel: "Civico", larghezza: 83 },
      { chiave: "cellulare", titolo: "Cellulare", excel: "Cellulare", larghezza: 183 },
      { chiave: "piva", titolo: "P.IVA", excel: "P.IVA", larghezza: 278 },
    ],
    campi: [
      { chiave: "_anagrafica", etichetta: "ANAGRAFICA", tipo: "titolo", stile: "blu" },
      { chiave: "nome", etichetta: "Nome Fornitore", obbligatorio: true, larghezza: 2 },
      { chiave: "codice_fiscale", etichetta: "Codice fiscale", larghezza: 1 },
      { chiave: "piva", etichetta: "P.IVA", larghezza: 1 },
      { chiave: "indirizzo", etichetta: "Indirizzo", larghezza: 2, mappa: (d) => [[d.indirizzo, d.civico].filter(Boolean).join(" "), d.cap, d.comune, d.provincia].filter(Boolean).join(", ") },
      { chiave: "civico", etichetta: "Civico", larghezza: 0.5 },
      { chiave: "cap", etichetta: "Cap", larghezza: 1, finisciRiga: true },
      { chiave: "comune", etichetta: "Comune", larghezza: 1 },
      { chiave: "provincia", etichetta: "Provincia", tipo: "scelta", opzioniDa: "province", titoloOpzioni: "Province", larghezza: 1 },
      { chiave: "nazione", etichetta: "Nazione", tipo: "scelta", opzioniDa: "nazioni", titoloOpzioni: "Nazioni", larghezza: 1 },
      { chiave: "cellulare", etichetta: "Cellulare", tipo: "telefono", larghezza: 1 },
      { chiave: "fax", etichetta: "Fax 1", tipo: "telefono", larghezza: 1 },
      { chiave: "telefono", etichetta: "Telefono", tipo: "telefono", larghezza: 1 },
      { chiave: "email", etichetta: "E-Mail", larghezza: 1, finisciRiga: true },
      { chiave: "_pagamenti", etichetta: "PAGAMENTI", tipo: "titolo", stile: "blu" },
      { chiave: "modalita_pagamento", etichetta: "Modalità pagamento", tipo: "scelta", opzioniDa: "modalita_pagamento", titoloOpzioni: "Modalità pagamento", larghezza: 1 },
      { chiave: "tipologia_pagamento", etichetta: "Tipologia Pagamento", tipo: "scelta", opzioniDa: "tipologie_pagamento", titoloOpzioni: "Tipologie Pagamento", larghezza: 1 },
      { chiave: "conto_corrente", etichetta: "Conto corrente", larghezza: 1 },
      { chiave: "iban", etichetta: "Iban", larghezza: 1 },
      { chiave: "banca", etichetta: "Banca", tipo: "scelta", opzioniDa: "banche", titoloOpzioni: "Banche", larghezza: 1 },
      { chiave: "filiale", etichetta: "Filiale", larghezza: 1, finisciRiga: true },
    ],
  },
  tecnici: {
    sezione: "tecnici",
    titolo: "Tecnici",
    titoloNuovo: "Nuovo tecnici",
    linguette: ["Storico", "Log Cloud"],
    tabella: "tecnici",
    chiaveImport: "nome",
    colonne: [
      { chiave: "nome", titolo: "Tecnico", excel: "Tecnico", larghezza: 810, classe: "cella-tecnico" },
      { chiave: "id_tecnico", titolo: "ID Tecnico", excel: "ID Tecnico", larghezza: 812 },
    ],
    campi: [
      { chiave: "nome", etichetta: "tecnici", obbligatorio: true, larghezza: 2 },
      { chiave: "utente_id", etichetta: "Tecnico (utente del gestionale)", tipo: "scelta", opzioniRpc: "elenco_utenti", larghezza: 2 },
      { chiave: "id_tecnico", etichetta: "ID Tecnico", larghezza: 2 },
      // Nomi con cui il tecnico compare sui DDT dei fornitori, separati da virgola (es. "Maicol")
      { chiave: "altri_nomi", etichetta: "Altri nomi sui DDT (es. Maicol)", larghezza: 4 },
    ],
  },
  impianti: {
    sezione: "impianti",
    titolo: "Impianti",
    titoloNuovo: "Nuovo impianto",
    linguette: ["Materiali", "Foto", "Storico", "Log Cloud"],
    tabella: "impianti",
    // Il cliente sempre in cima: nel titolo della scheda e come primo campo
    titoloScheda: (v) => [v.cliente || "Impianto senza cliente",
      [CATEGORIE_IMPIANTI.find((c) => c.nome === v.categoria)?.icona, v.impianto || v.tipo_impianto].filter(Boolean).join(" ")].filter(Boolean).join(" – "),
    figli: [{
      // Materiali montati per l'impianto, presi dai rapportini (solo quelli che contano per la categoria; script 0047)
      linguetta: "Materiali", tabella: "materiali_impianto", campo: "impianto_id", select: "*, rapporto:rapporti(numero, data)",
      ordine: "id", crescente: true, apri: { sezione: "rapporti", id: (r) => r.rapporto_id },
      // Togliere o aggiungere un materiale insegna alle regole e all'IA cosa tenere per la categoria (script 0048)
      modifica: {
        togli: async (r) => (await supabase.rpc("togli_materiale_impianto", { p_id: r.id })).error?.message ?? null,
        aggiungi: async (id, descrizione, quantita, unita) =>
          (await supabase.rpc("aggiungi_materiale_impianto", { p_impianto: id, p_descrizione: descrizione, p_quantita: quantita, p_unita: unita })).error?.message ?? null,
        nota: "Togliendo (✕) o aggiungendo un materiale, la scelta viene ricordata per tutti gli impianti della stessa categoria: le regole e l'IA ne terranno conto.",
      },
      colonne: [
        { chiave: "rapporto.data", titolo: "Data", larghezza: 90, tipo: "data", classe: "cella-data" },
        { chiave: "rapporto.numero", titolo: "Rapportino", larghezza: 80 },
        { chiave: "descrizione", titolo: "Materiale", larghezza: 380 },
        { chiave: "quantita", titolo: "Quantità", larghezza: 80, tipo: "numero" },
        { chiave: "unita_misura", titolo: "U.M.", larghezza: 60 },
      ],
    }, { linguetta: "Storico", tabella: "rapporti", campo: "impianto_id", ordine: "data", select: "*, tecnico:tecnici(nome)", cestino: true, colonne: COLONNE_STORICO, apri: { sezione: "rapporti", id: (r) => r.id } }],
    select: "*, cliente:clienti(nome)",
    // Clima, Caldaie, Allarmi, Automatismi, TVCC: catalogati da soli salvando i rapportini (script 0046)
    pillole: { campo: "categoria", valori: CATEGORIE_IMPIANTI },
    chiaveImport: ["cliente", "impianto", "tipo_impianto", "marca", "modello", "matricola"],
    quandoCambia: prossimoIntervento,
    colonne: [
      { chiave: "cliente", titolo: "Cliente", excel: "Cliente", larghezza: 290, riferimento: { campo: "cliente_id", tabella: "clienti" } },
      { chiave: "categoria", titolo: "Categoria", excel: "Categoria", larghezza: 105,
        valore: (r) => (r.categoria ? `${CATEGORIE_IMPIANTI.find((c) => c.nome === r.categoria)?.icona ?? ""} ${r.categoria}` : "") },
      { chiave: "marca", titolo: "Marca", excel: "Marca", larghezza: 126 },
      { chiave: "anno", titolo: "Anno", excel: "Anno", larghezza: 97 },
      { chiave: "periodo", titolo: "Periodo", excel: "Periodo", larghezza: 129 },
      { chiave: "tipo_impianto", titolo: "Tipo impianto", excel: "Tipo impianto", larghezza: 132 },
      { chiave: "impianto", titolo: "Impianto", excel: "Impianto", larghezza: 108 },
      { chiave: "modello", titolo: "Modello", excel: "Modello", larghezza: 107 },
      { chiave: "matricola", titolo: "Matricola", excel: "Matricola", larghezza: 108 },
      { chiave: "note", titolo: "Note", excel: "Note", larghezza: 97 },
      { chiave: "materiali", titolo: "materiali", excel: "materiali", larghezza: 117 },
      { chiave: "data_prossimo", titolo: "Data prossimo intervento", excel: "Data prossimo intervento", larghezza: 159, tipo: "data" },
      { chiave: "data_ultimo", titolo: "Data Ultimo Intervento", excel: "Data Ultimo Intervento", larghezza: 152, tipo: "data" },
    ],
    campi: [
      { chiave: "cliente_id", etichetta: "Cliente", tipo: "riferimento", riferimentoA: "clienti", larghezza: 2, primoSuTelefono: true },
      { chiave: "categoria", etichetta: "Categoria", tipo: "scelta", opzioniFisse: CATEGORIE_IMPIANTI.map((c) => c.nome), larghezza: 1, finisciRiga: true, primoSuTelefono: true },
      { chiave: "marca", etichetta: "Marca", larghezza: 2 },
      { chiave: "anno", etichetta: "Anno", larghezza: 1, finisciRiga: true },
      { chiave: "periodo", etichetta: "Periodo", tipo: "scelta", opzioniDa: "periodi", titoloOpzioni: "Periodi", larghezza: 1 },
      { chiave: "data_prossimo", etichetta: "Data prossimo intervento", tipo: "data", larghezza: 1 },
      { chiave: "tipo_impianto", etichetta: "Tipo impianto", larghezza: 2 },
      { chiave: "impianto", etichetta: "Impianto", larghezza: 2 },
      { chiave: "modello", etichetta: "Modello", larghezza: 2 },
      { chiave: "matricola", etichetta: "Matricola", larghezza: 1 },
      { chiave: "note", etichetta: "Note", tipo: "area", larghezza: 4 },
      { chiave: "materiali", etichetta: "materiali", larghezza: 2 },
      { chiave: "data_ultimo", etichetta: "Data Ultimo Intervento", tipo: "data", larghezza: 1, finisciRiga: true },
      // Caldaie
      { chiave: "_titolo_caldaia", etichetta: "Componenti caldaia", tipo: "titolo", mostraSe: (d) => d.categoria === "Caldaie" },
      { chiave: "impianto_termico", etichetta: "Tipo di impianto di riscaldamento", tipo: "scelta", opzioniFisse: TIPI_IMPIANTO_TERMICO, larghezza: 2, mostraSe: (d) => d.categoria === "Caldaie" },
      { chiave: "canna_fumaria_m", etichetta: "Canna fumaria (m)", tipo: "numero", larghezza: 1, mostraSe: (d) => d.categoria === "Caldaie" },
      { chiave: "canna_fumaria_sezione", etichetta: "Sezione canna fumaria", larghezza: 1, mostraSe: (d) => d.categoria === "Caldaie" },
      { chiave: "defangatore", etichetta: "Defangatore", tipo: "area", larghezza: 2, mostraSe: (d) => d.categoria === "Caldaie" },
      { chiave: "sdoppiatore", etichetta: "Sdoppiatore", tipo: "area", larghezza: 2, mostraSe: (d) => d.categoria === "Caldaie" },
      { chiave: "dosatore", etichetta: "Dosatore polifosfati", tipo: "area", larghezza: 2, mostraSe: (d) => d.categoria === "Caldaie" },
      { chiave: "pompe_valvole", etichetta: "Pompe, gruppi di miscelazione e valvole (miscelatrici, deviatrici, 3 vie)", tipo: "area", larghezza: 2, mostraSe: (d) => d.categoria === "Caldaie" },
      // Clima
      { chiave: "_titolo_clima", etichetta: "Climatizzatore", tipo: "titolo", mostraSe: (d) => d.categoria === "Clima" },
      { chiave: "unita_interne", etichetta: "Unità interne", tipo: "area", larghezza: 4, mostraSe: (d) => d.categoria === "Clima" },
      { chiave: "tipo_gas", etichetta: "Tipo di gas", tipo: "scelta", opzioniFisse: ["R32", "R410A", "R290", "R454B", "R134A", "R407C", "R22"], larghezza: 1, mostraSe: (d) => d.categoria === "Clima" },
      { chiave: "gas_kg", etichetta: "Gas aggiunto (kg)", tipo: "numero", larghezza: 1, mostraSe: (d) => d.categoria === "Clima" },
      // Allarmi e automatismi
      { chiave: "componenti", etichetta: "Componenti installati", tipo: "area", larghezza: 4, mostraSe: (d) => ["Allarmi", "Automatismi", "TVCC"].includes(String(d.categoria)) },
      // Fotovoltaico (script 0076)
      { chiave: "_titolo_fv", etichetta: "Impianto fotovoltaico", tipo: "titolo", mostraSe: (d) => d.categoria === "Fotovoltaico" },
      { chiave: "fv_pannelli", etichetta: "Pannelli (modello)", tipo: "area", larghezza: 4, mostraSe: (d) => d.categoria === "Fotovoltaico" },
      { chiave: "fv_numero_pannelli", etichetta: "Numero pannelli", tipo: "numero", larghezza: 1, mostraSe: (d) => d.categoria === "Fotovoltaico" },
      { chiave: "fv_potenza_kwp", etichetta: "Potenza (kWp)", tipo: "numero", larghezza: 1, mostraSe: (d) => d.categoria === "Fotovoltaico" },
      { chiave: "fv_numero_batterie", etichetta: "Numero batterie", tipo: "numero", larghezza: 1, mostraSe: (d) => d.categoria === "Fotovoltaico", finisciRiga: true },
      { chiave: "fv_inverter", etichetta: "Inverter (tipo e modello)", tipo: "area", larghezza: 2, mostraSe: (d) => d.categoria === "Fotovoltaico" },
      { chiave: "fv_batterie", etichetta: "Batterie (modello)", tipo: "area", larghezza: 2, mostraSe: (d) => d.categoria === "Fotovoltaico" },
      { chiave: "fv_ottimizzatori", etichetta: "Ottimizzatori", tipo: "area", larghezza: 2, mostraSe: (d) => d.categoria === "Fotovoltaico" },
      { chiave: "fv_matricole", etichetta: "Numeri di serie (pannelli, inverter, batterie)", tipo: "area", larghezza: 2, mostraSe: (d) => d.categoria === "Fotovoltaico" },
      // Pannello 1, 2, 3… con il numero di serie del pannello e del suo ottimizzatore (script 0091)
      { chiave: "fv_moduli", etichetta: "Pannelli e ottimizzatori", tipo: "moduli_fv", larghezza: 4, mostraSe: (d) => d.categoria === "Fotovoltaico" },
    ],
  },
  rapporti: {
    sezione: "rapporti",
    titolo: "Rapporti di intervento",
    visteRapide: [
      { nome: "Foto matricola da fare (unità esterne)", filtro: (r) => !!r.matricola_da_fare && !r.foto_matricola, ordine: { chiave: "data", su: false } },
      // Rapportini divisi: voci lasciate nei "Preventivi non approvati" (script 0060)
      { nome: "Con preventivi non approvati", filtro: (r) => Number(r.totale_non_approvato ?? 0) > 0, ordine: { chiave: "data", su: false } },
    ],
    titoloNuovo: "Nuovo intervento tecnico",
    titoloScheda: (v) => `Intervento tecnico N. ${v.numero ?? ""} - ${v.cliente ?? ""}`,
    linguette: ["Dettaglio", "Tariffe", "Storico", "Log Cloud"],
    // Storico: gli altri interventi fatti per lo stesso cliente
    figli: [{
      linguetta: "Storico",
      titolo: "Interventi per questo cliente",
      tabella: "rapporti",
      campo: "cliente_id",
      valoreDa: "cliente_id",
      apri: { sezione: "rapporti", id: (r) => r.id },
      ordine: "data",
      select: "*, tecnico:tecnici(nome)",
      cestino: true,
      colonne: COLONNE_STORICO,
    }],
    tabella: "rapporti",
    select: "*, cliente:clienti(nome), tecnico:tecnici(nome)",
    chiaveImport: "numero",
    importaExtra: [
      { chiave: "ora_inizio", excel: ["Ora inizio", "Ora Inizio"], tipo: "ora" },
      { chiave: "ora_fine", excel: ["Ora fine", "Ora Fine"], tipo: "ora" },
      { chiave: "ore_pausa", excel: ["Ore Pausa", "Ore pausa"], tipo: "numero" },
      { chiave: "totale_ore", excel: ["Totale ore", "Totale Ore"], tipo: "numero" },
      { chiave: "km_percorsi", excel: ["KM percorsi", "Km percorsi"], tipo: "numero" },
      { chiave: "diritto_chiamata", excel: ["Diritto chiamata", "Diritto di chiamata"], tipo: "euro" },
      { chiave: "tariffa_fissa", excel: ["Tariffa fissa"], tipo: "euro" },
      { chiave: "tariffa_oraria", excel: ["Tariffa oraria"], tipo: "euro" },
      { chiave: "tariffa_km", excel: ["Tariffa KM", "Tariffa Km"], tipo: "euro" },
      { chiave: "tipo_impianto", excel: ["Tipo impianto"] },
      { chiave: "impianto", excel: ["Impianto"] },
      { chiave: "marca", excel: ["Marca"] },
      { chiave: "modello", excel: ["Modello"] },
      { chiave: "matricola", excel: ["Matricola"] },
    ],
    ordineIniziale: { chiave: "data", su: false },
    gruppoRiga: { per: { data: (r) => String(r.data ?? "") }, titolo: titoloGiorno, conteggio: (n) => (n === 1 ? "1 rapportino" : `${n} rapportini`) },
    quandoCambia: oreRapporto,
    calcolaTotali: totaliRapporto,
    stampa: stampaRapporto,
    azioniScheda: [azioneInMagazzino("righe_rapporto", "rapporto_id"), {
      // DDT per Danea Easy Fatt con i materiali da fatturare del rapportino salvato (senza prezzi; si importa in Easy Fatt)
      etichetta: "DDT per Easy Fatt", mostra: (d) => !!d.id && !!d.cliente_id,
      esegui: async (d) => {
        const m = await ddtEasyfattDaRapporti([Number(d.id)]);
        if (!m.startsWith("File")) alert(m);
      },
    }],
    valoriNuovo: async ({ utenteId, admin }) => {
      // Tecnico proposto: quello collegato all'utente, oppure "Amministrazione" per l'admin
      // (script 0080: lo trova anche chi non vede l'anagrafica dei tecnici, e collega l'utente al tecnico con lo stesso nome)
      let tecnico = await mioTecnico();
      if (!tecnico) ({ data: tecnico } = await supabase.from("tecnici").select("id, nome").eq("utente_id", utenteId).is("eliminato_il", null).limit(1).maybeSingle());
      // Utente non collegato a un tecnico: si prova con il nome dell'utente (anche con nome e cognome invertiti)
      if (!tecnico) {
        const { data: prof } = await supabase.from("profili").select("nome, email").eq("id", utenteId).maybeSingle();
        const parole = (t: unknown) => String(t ?? "").toLowerCase().split(/[^a-zà-ú]+/).filter((w) => w.length >= 2).sort().join(" ");
        const mio = parole(prof?.nome);
        if (mio) {
          const { data: tutti } = await supabase.from("tecnici").select("id, nome").is("eliminato_il", null);
          tecnico = (tutti ?? []).find((t) => parole(t.nome) === mio) ?? null;
        }
      }
      if (!tecnico && admin) {
        ({ data: tecnico } = await supabase.from("tecnici").select("id, nome").ilike("nome", "amministrazione").limit(1).maybeSingle());
      }
      const ora = oraAttuale();
      // Tariffa proposta: "Normale" (o "Standard", altrimenti la prima dell'elenco) con i suoi importi; si può cambiare
      const { data: tariffe } = await supabase.from("tariffe").select("nome, diritto_chiamata, tariffa_fissa, tariffa_oraria, tariffa_km").order("ordine");
      const t = (tariffe ?? []).find((x) => /^normal/i.test(String(x.nome))) ?? (tariffe ?? []).find((x) => /standard/i.test(String(x.nome))) ?? tariffe?.[0];
      return {
        data: dataIso(new Date()), ora_inizio: ora, ora_fine: ora, ore_pausa: 0, totale_ore: 0,
        tecnico_id: tecnico?.id ?? null, tecnico: tecnico?.nome ?? "",
        ...(t ? { tariffa: t.nome, diritto_chiamata: t.diritto_chiamata, tariffa_fissa: t.tariffa_fissa, tariffa_oraria: t.tariffa_oraria, tariffa_km: t.tariffa_km } : {}),
      };
    },
    colonne: [
      { chiave: "data", titolo: "Data", excel: "Data", larghezza: 82, tipo: "data", oraIn: ["ora_inizio", "ora_fine"] },
      { chiave: "pagamento_contanti", titolo: "Pagamento in contanti", excel: "Pagamento in contanti", larghezza: 60, tipo: "booleano" },
      { chiave: "considera_totale_preventivo", titolo: "Considera totale preventivo", excel: "Considera totale preventivo", larghezza: 40, tipo: "booleano" },
      { chiave: "numero", titolo: "Numero", excel: "Numero", larghezza: 44 },
      { chiave: "cliente", titolo: "Nome cliente", excel: "Nome cliente", larghezza: 177, riferimento: { campo: "cliente_id", tabella: "clienti" } },
      { chiave: "stato", titolo: "Stato documento", excel: "Stato documento", larghezza: 41 },
      // Rapportini vecchi (ReportOne) senza tecnico collegato: si mostra il nome scritto allora
      { chiave: "tecnico", titolo: "Tecnico", excel: "Tecnico", larghezza: 131, riferimento: { campo: "tecnico_id", tabella: "tecnici" }, classe: "cella-tecnico",
        valore: (r) => r.tecnico || r.tecnico_vecchio || "" },
      { chiave: "tecnico_vecchio", titolo: "Tecnico Vecchio", excel: "Tecnico Vecchio", larghezza: 70, classe: "cella-tecnico" },
      { chiave: "attivita", titolo: "Attività svolte", excel: "Attività svolte", larghezza: 202 },
      { chiave: "imponibile", titolo: "Imponibile", excel: "Imponibile", larghezza: 74, tipo: "euro", somma: true },
      { chiave: "totale_non_approvato", titolo: "Prev. non approvati", excel: "Preventivi non approvati", larghezza: 74, tipo: "euro", somma: true,
        // Solo i rapportini divisi mostrano un importo (lo 0 resta vuoto)
        valore: (r) => (Number(r.totale_non_approvato ?? 0) ? euro(r.totale_non_approvato) : "") },
      { chiave: "azzera_imponibile", titolo: "Azzera Imponibile", excel: "Azzera Imponibile", larghezza: 45, tipo: "booleano" },
      { chiave: "fatto_conto", titolo: "Fatto conto", excel: "Fatto conto", larghezza: 45 },
      { chiave: "pagata", titolo: "Pagata", excel: "Pagata", larghezza: 49, tipo: "booleano" },
      { chiave: "data_pagamento", titolo: "Data Pagamento", excel: "Data Pagamento", larghezza: 77, tipo: "data" },
      { chiave: "rif_preventivo", titolo: "Rif. Preventivo", excel: "Rif. Preventivo", larghezza: 149 },
      { chiave: "totale_preventivo", titolo: "Totale Preventivo", excel: "Totale Preventivo", larghezza: 66, tipo: "euro" },
      { chiave: "note", titolo: "Note", excel: "Note", larghezza: 48, nascostaInElenco: true },
      { chiave: "foto1", titolo: "Foto", excel: "Foto", larghezza: 22, tipo: "immagine" },
      { chiave: "foto2", titolo: "Foto 2", excel: "Foto 2", larghezza: 22, tipo: "immagine" },
      { chiave: "foto3", titolo: "Foto 3", excel: "Foto 3", larghezza: 22, tipo: "immagine" },
      { chiave: "foto4", titolo: "Foto 4", excel: "Foto 4", larghezza: 22, tipo: "immagine" },
      { chiave: "gimpianto", titolo: "gimpianto", excel: "gimpianto", larghezza: 136 },
    ],
    campi: [
      { chiave: "numero", etichetta: "Numero", larghezza: 1, solaLettura: true, segnaposto: "Auto compilato" },
      { chiave: "data", etichetta: "Data", tipo: "data", larghezza: 1, obbligatorio: true },
      { chiave: "tecnico_id", etichetta: "Tecnico", tipo: "riferimento", riferimentoA: "tecnici", larghezza: 2 },
      // Ore e cliente evidenziati finché non si compilano (ore: finché inizio e fine sono uguali)
      { chiave: "ora_inizio", etichetta: "Ora inizio", tipo: "ora", larghezza: 1, evidenzia: (d) => (!d.ora_inizio || d.ora_inizio === d.ora_fine ? "evidenzia-inizio" : null) },
      { chiave: "ora_fine", etichetta: "Ora fine", tipo: "ora", larghezza: 1, evidenzia: (d) => (!d.ora_fine || d.ora_inizio === d.ora_fine ? "evidenzia-fine" : null) },
      { chiave: "ore_pausa", etichetta: "Ore Pausa", tipo: "numero", larghezza: 1 },
      { chiave: "totale_ore", etichetta: "Totale ore", tipo: "numero", larghezza: 1, solaLettura: true, sottoMaterialiSuTelefono: true },
      { chiave: "cliente_id", etichetta: "Nome cliente", tipo: "riferimento", riferimentoA: "clienti", larghezza: 2, primoSuTelefono: true, evidenzia: (d) => (d.cliente_id ? null : "evidenzia-cliente") },
      {
        chiave: "tipo_impianto", etichetta: "Tipo impianto", larghezza: 2, sottoMaterialiSuTelefono: true,
        suggerisciDa: {
          tabella: "impianti",
          filtro: { colonna: "cliente_id", campo: "cliente_id" },
          etichetta: (r) => [r.tipo_impianto, r.impianto, r.marca, r.modello].filter(Boolean).join(" - ") || "Impianto senza nome",
          copia: ["tipo_impianto", "impianto", "marca", "modello", "matricola"],
          salvaId: "impianto_id",
        },
      },
      { chiave: "impianto", etichetta: "Impianto", larghezza: 2, sottoMaterialiSuTelefono: true },
      { chiave: "marca", etichetta: "Marca", larghezza: 2, sottoMaterialiSuTelefono: true },
      { chiave: "modello", etichetta: "Modello", larghezza: 1, sottoMaterialiSuTelefono: true },
      { chiave: "matricola", etichetta: "Matricola", larghezza: 1, sottoMaterialiSuTelefono: true },
      { chiave: "rif_preventivo", etichetta: "Rif. Preventivo", larghezza: 2, scegliPreventivo: true, segnaposto: "Tocca per scegliere tra i preventivi del cliente" },
      { chiave: "fatto_conto", etichetta: "Fatto conto", tipo: "scelta", opzioniFisse: ["Si", "No"], larghezza: 1, sottoMaterialiSuTelefono: true },
      { chiave: "stato", etichetta: "Stato", tipo: "scelta", opzioniDa: "stati_documento", titoloOpzioni: "Stati documento", larghezza: 1, sottoMaterialiSuTelefono: true },
      { chiave: "pagata", etichetta: "Pagata", tipo: "booleano", larghezza: 0.5, sottoMaterialiSuTelefono: true },
      { chiave: "data_pagamento", etichetta: "Data Pagamento", tipo: "data", larghezza: 1, finisciRiga: true, sottoMaterialiSuTelefono: true },
      { chiave: "attivita", etichetta: "Attività svolte", tipo: "area", larghezza: 4 },
      { chiave: "note", etichetta: "Note", tipo: "area", larghezza: 4 },
      { chiave: "firma", etichetta: "Firma", tipo: "firma", larghezza: 2, linguetta: "Dettaglio" },
      { chiave: "foto1", etichetta: "Foto", tipo: "foto", larghezza: 2, linguetta: "Dettaglio" },
      { chiave: "foto2", etichetta: "Foto 2", tipo: "foto", larghezza: 2, linguetta: "Dettaglio" },
      { chiave: "foto3", etichetta: "Foto 3", tipo: "foto", larghezza: 2, linguetta: "Dettaglio" },
      { chiave: "foto4", etichetta: "Foto 4", tipo: "foto", larghezza: 2, linguetta: "Dettaglio" },
      // Video dell'intervento, max 30 secondi l'uno (script 0085)
      { chiave: "video1", etichetta: "Video", tipo: "video", larghezza: 2, linguetta: "Dettaglio" },
      { chiave: "video2", etichetta: "Video 2", tipo: "video", larghezza: 2, linguetta: "Dettaglio" },
      // Unità esterna del climatizzatore montata: foto della targhetta con la matricola (script 0041)
      { chiave: "foto_matricola", etichetta: "Foto matricola unità esterna", tipo: "foto", larghezza: 2, linguetta: "Dettaglio" },
      { chiave: "matricola_da_fare", etichetta: "Foto matricola da fare", tipo: "booleano", larghezza: 1, linguetta: "Dettaglio" },
      // Gas refrigerante aggiunto montando un climatizzatore (chiesto al salvataggio; script 0045)
      { chiave: "gas_aggiunto_kg", etichetta: "Gas aggiunto (kg)", tipo: "numero", larghezza: 1, linguetta: "Dettaglio" },
      { chiave: "tipo_gas", etichetta: "Tipo di gas", tipo: "scelta", opzioniFisse: ["R32", "R410A", "R290", "R454B", "R134A", "R407C", "R22"], larghezza: 1, linguetta: "Dettaglio" },
      {
        chiave: "tariffa", etichetta: "Tariffa", tipo: "scelta", opzioniDa: "tariffe", titoloOpzioni: "Tariffe", larghezza: 1, linguetta: "Tariffe",
        copiaDaOpzione: ["diritto_chiamata", "tariffa_fissa", "tariffa_oraria", "tariffa_km"],
        colonneOpzioni: [
          { chiave: "diritto_chiamata", etichetta: "Diritto chiamata" },
          { chiave: "tariffa_fissa", etichetta: "Tariffa fissa" },
          { chiave: "tariffa_oraria", etichetta: "Tariffa oraria" },
          { chiave: "tariffa_km", etichetta: "Tariffa KM" },
        ],
      },
      { chiave: "diritto_chiamata", etichetta: "Diritto chiamata", tipo: "euro", larghezza: 1, linguetta: "Tariffe" },
      { chiave: "tariffa_fissa", etichetta: "Tariffa fissa", tipo: "euro", larghezza: 1, linguetta: "Tariffe" },
      { chiave: "tariffa_oraria", etichetta: "Tariffa oraria", tipo: "euro", larghezza: 1, linguetta: "Tariffe" },
      { chiave: "tariffa_km", etichetta: "Tariffa KM", tipo: "euro", larghezza: 1, linguetta: "Tariffe" },
      { chiave: "_prezzo_km", etichetta: "Totale prezzo KM", tipo: "euro", solaLettura: true, larghezza: 1, linguetta: "Tariffe" },
      { chiave: "_prezzo_ore", etichetta: "Totale prezzo oraria", tipo: "euro", solaLettura: true, larghezza: 1, linguetta: "Tariffe" },
      { chiave: "_totale_servizi", etichetta: "Totale servizi", tipo: "euro", solaLettura: true, larghezza: 1, linguetta: "Tariffe" },
      { chiave: "km_percorsi", etichetta: "KM percorsi", tipo: "numero", larghezza: 1, linguetta: "Tariffe" },
      // Servizi messi nei "Preventivi non approvati" con "Dividi rapportino" (non si mostra: si cambia dalla finestra)
      { chiave: "servizi_non_approvati", etichetta: "Servizi non approvati", larghezza: 1, linguetta: "Tariffe", mostraSe: () => false },
    ],
    righe: {
      tabella: "righe_rapporto",
      campo: "rapporto_id",
      colonne: [
        { chiave: "codice_barre", titolo: "Codice a barre", larghezza: 70 },
        // Quantità subito dopo il codice a barre, in giallo (si vede e si cambia al volo)
        { chiave: "quantita", titolo: "Quantità", larghezza: 60, tipo: "numero", classe: "cella-quantita" },
        { chiave: "descrizione", titolo: "Descrizione", larghezza: 330 },
        { chiave: "codice_articolo", titolo: "Cod. Art", larghezza: 60 },
        { chiave: "unita_misura", titolo: "U.m.", larghezza: 40 },
        { chiave: "prezzo", titolo: "Prezzo", larghezza: 65, tipo: "numero" },
        { chiave: "ricarico", titolo: "Ricarico %", larghezza: 55, tipo: "numero" },
        { chiave: "prezzo_finale", titolo: "(Prezzo)", larghezza: 65, tipo: "euro" },
        { chiave: "totale", titolo: "Totale", larghezza: 70, tipo: "euro", solaLettura: true },
        { chiave: "nome_articolo", titolo: "Nome Articolo", larghezza: 110 },
      ],
      // Il prezzo finale si ricalcola solo cambiando prezzo o ricarico: i prezzi corretti a mano restano
      ricalcola: (r, chiave) => {
        const prezzoFinale = !chiave || chiave === "prezzo" || chiave === "ricarico" || (r.prezzo_finale == null && chiave !== "prezzo_finale")
          ? Math.round(n(r.prezzo) * (1 + n(r.ricarico) / 100) * 10000) / 10000
          : n(r.prezzo_finale);
        return { ...r, prezzo_finale: prezzoFinale, totale: Math.round(n(r.quantita) * prezzoFinale * 100) / 100 };
      },
    },
    piede: [
      { chiave: "pagamento_contanti", etichetta: "Pagamento in contanti", tipo: "booleano" },
      { chiave: "azzera_imponibile", etichetta: "Azzera Imponibile", tipo: "booleano" },
      // Rapportino di un lavoro a preventivo (solo titolari e amministrazione): si può far valere il totale del
      // preventivo invece di quello calcolato, e si vede quanto si guadagna rispetto al lavoro effettivo
      { chiave: "considera_totale_preventivo", etichetta: "Considera totale preventivo", tipo: "booleano", soloUfficio: true },
      { chiave: "totale_preventivo", etichetta: "Totale Preventivo", tipo: "euro", soloUfficio: true },
      { chiave: "_totale_effettivo", etichetta: "Totale effettivo (lavoro fatto)", tipo: "euro", solaLettura: true, soloUfficio: true, mostraSe: (d) => n(d.totale_preventivo) > 0 },
      { chiave: "_guadagno", etichetta: "Guadagno sul preventivo", tipo: "euro", solaLettura: true, soloUfficio: true, mostraSe: (d) => n(d.totale_preventivo) > 0 },
      { chiave: "_totale", etichetta: "Totale", tipo: "euro", solaLettura: true },
      { chiave: "totale_non_approvato", etichetta: "Preventivi non approvati", tipo: "euro", solaLettura: true },
    ],
  },
  materiali: {
    sezione: "materiali",
    titolo: "Materiali",
    titoloNuovo: "Nuovo Articolo",
    titoloScheda: (v) => String(v.descrizione ?? ""),
    linguette: ["Storico", "Acquisti (DDT)", "Log Cloud"],
    tabella: "materiali",
    chiaveImport: ["codice_interno", "descrizione"],
    ordineIniziale: { chiave: "descrizione", su: true },
    // Nuova descrizione senza categoria: viene proposta subito, si può sempre cambiare
    // Come in ReportOne il codice a barre (contenuto nel QR dell'etichetta) segue il codice interno,
    // finché non viene scritto a mano un codice a barre diverso
    quandoCambia: (dati, chiave) => ({
      ...prezzoRicaricato(dati, chiave),
      ...(chiave === "descrizione" && !dati.categoria ? { categoria: categoriaDa(dati.descrizione) } : {}),
      ...(chiave === "codice_interno" && dati._barre_auto ? { codice_barre: dati.codice_interno } : {}),
      ...(chiave === "codice_barre" ? { _barre_auto: false } : {}),
    }),
    azioniScheda: [
      { etichetta: "Stampa etichetta QR", esegui: (dati) => { stampaEtichette([dati]).catch((e) => alert((e as Error).message)); } },
      // Articolo arrivato da un DDT (nuovo o senza foto): controllato, esce dall'elenco "Da rivedere"
      {
        etichetta: (d) => `✓ Rivisto (${String(d.da_rivedere ?? "")})`, inEvidenza: true, mostra: (d) => !!d.da_rivedere && !!d.id,
        esegui: async (d, { aggiorna }) => {
          const { error } = await supabase.from("materiali").update({ da_rivedere: null, da_rivedere_il: null }).eq("id", d.id);
          if (error) alert(error.message); else aggiorna();
        },
      },
    ],
    valoriNuovo: async () => ({
      ...await (async () => { const c = (await prossimiCodiciInterni().catch(() => [""]))[0] || null; return { codice_interno: c, codice_barre: c, _barre_auto: true }; })(),
      ricarico: 35, prezzo_base: 0, prezzo_ricaricato: 0, giacenza: 0, giacenza_minima: 0,
    }),
    visteRapide: [{
      // Arrivati dai DDT di Drive: articoli nuovi da controllare e articoli senza foto (script 0057)
      nome: "Da rivedere (nuovi dai DDT e senza foto)",
      filtro: (r) => !!r.da_rivedere,
      ordine: { chiave: "da_rivedere_il", su: false },
      fotoVeloce: true,
    }, {
      nome: "Categorie da controllare",
      filtro: (r) => !r.categoria || r.categoria === DA_CONTROLLARE,
    }, {
      // Le giacenze più negative sono gli articoli più usati in ReportOne
      nome: "Senza foto (più usati prima)",
      filtro: (r) => !r.foto && !/^(ore |foro |manutenzione|imprevist|perdit|material[ei] vari|ferramenta)/i.test(String(r.descrizione ?? "")),
      ordine: { chiave: "giacenza", su: true },
      // Incollando una foto il materiale si salva da solo e si apre il successivo
      fotoVeloce: true,
    }],
    galleria: {
      foto: "foto",
      titolo: "descrizione",
      dettagli: (r) => [r.codice_interno, euro(r.prezzo_ricaricato), `Giacenza ${Number(r.giacenza ?? 0).toLocaleString("it-IT")}`].filter(Boolean).join(" · "),
    },
    figli: [{
      // Ogni DDT di acquisto in cui è arrivato questo materiale, con il codice e la descrizione scritti dal fornitore
      // (anche quando la riga del DDT è stata abbinata a mano a questo materiale perché simile; script 0064)
      linguetta: "Acquisti (DDT)",
      titolo: "DDT di acquisto (codice e descrizione originali del fornitore)",
      tabella: "righe_ddt_acquisto",
      campo: "materiale_id",
      apri: { sezione: "ddt_acquisto", id: (r) => r.ddt_id },
      select: "*, ddt:ddt_acquisto(numero_ddt, data, eliminato_il, fornitore:fornitori(nome))",
      recentiPer: "ddt.data",
      escludi: (r) => !!(r.ddt as Record<string, unknown> | null)?.eliminato_il,
      colonne: [
        { chiave: "ddt.data", titolo: "Data", larghezza: 90, tipo: "data" },
        { chiave: "ddt.numero_ddt", titolo: "DDT n.", larghezza: 110 },
        { chiave: "ddt.fornitore.nome", titolo: "Fornitore", larghezza: 150 },
        { chiave: "codice_originale", titolo: "Codice fornitore", larghezza: 110, valore: (r) => r.codice_originale ?? "" },
        { chiave: "descrizione_originale", titolo: "Descrizione sul DDT", larghezza: 300, valore: (r) => r.descrizione_originale ?? "(DDT importato prima: non salvata)" },
        { chiave: "quantita", titolo: "Quantità", larghezza: 70 },
        { chiave: "costo", titolo: "Costo", larghezza: 80, tipo: "euro" },
        // Riga del DDT a cui è stato cambiato il materiale a mano dopo l'importazione (script 0065)
        { chiave: "modifica", titolo: "Modificato", larghezza: 220, valore: (r) => (r.modificata_il ? `✎ ${new Date(String(r.modificata_il)).toLocaleDateString("it-IT")} · ${String(r.modifica ?? "")}` : "") },
      ],
    }, {
      linguetta: "Storico",
      titolo: "Rapporti di intervento (materiale usato)",
      tabella: "righe_rapporto",
      campo: "materiale_id",
      apri: { sezione: "rapporti", id: (r) => r.rapporto_id },
      select: "*, rapporto:rapporti(numero, data, eliminato_il, cliente:clienti(nome))",
      recentiPer: "rapporto.data",
      escludi: (r) => !!(r.rapporto as Record<string, unknown> | null)?.eliminato_il,
      colonne: [
        { chiave: "rapporto.data", titolo: "Data", larghezza: 90, tipo: "data" },
        { chiave: "rapporto.numero", titolo: "Rapporto N.", larghezza: 80 },
        { chiave: "rapporto.cliente.nome", titolo: "Cliente", larghezza: 220 },
        { chiave: "quantita", titolo: "Quantità", larghezza: 70 },
        { chiave: "totale", titolo: "Totale", larghezza: 90, tipo: "euro" },
      ],
    }, {
      linguetta: "Storico",
      titolo: "DDT di acquisto (materiale acquistato)",
      tabella: "righe_ddt_acquisto",
      campo: "materiale_id",
      apri: { sezione: "ddt_acquisto", id: (r) => r.ddt_id },
      select: "*, ddt:ddt_acquisto(numero_ddt, data, eliminato_il, fornitore:fornitori(nome))",
      recentiPer: "ddt.data",
      escludi: (r) => !!(r.ddt as Record<string, unknown> | null)?.eliminato_il,
      colonne: [
        { chiave: "ddt.data", titolo: "Data", larghezza: 90, tipo: "data" },
        { chiave: "ddt.numero_ddt", titolo: "Numero DDT", larghezza: 110 },
        { chiave: "ddt.fornitore.nome", titolo: "Fornitore", larghezza: 220 },
        { chiave: "quantita", titolo: "Quantità", larghezza: 70 },
        { chiave: "costo", titolo: "Costo", larghezza: 80, tipo: "numero" },
        { chiave: "sconto", titolo: "Sconto %", larghezza: 60 },
        { chiave: "totale_scontato", titolo: "Totale", larghezza: 90, tipo: "euro" },
      ],
    }, {
      linguetta: "Storico",
      titolo: "Preventivi (materiale preventivato)",
      tabella: "righe_preventivo",
      campo: "materiale_id",
      apri: { sezione: "preventivi", id: (r) => r.preventivo_id },
      select: "*, preventivo:preventivi(numero, data, stato, eliminato_il, cliente:clienti(nome))",
      recentiPer: "preventivo.data",
      escludi: (r) => !!(r.preventivo as Record<string, unknown> | null)?.eliminato_il,
      colonne: [
        { chiave: "preventivo.data", titolo: "Data", larghezza: 90, tipo: "data" },
        { chiave: "preventivo.numero", titolo: "Oggetto", larghezza: 200 },
        { chiave: "preventivo.cliente.nome", titolo: "Cliente", larghezza: 220 },
        { chiave: "preventivo.stato", titolo: "Stato", larghezza: 90 },
        { chiave: "quantita", titolo: "Quantità", larghezza: 70 },
        { chiave: "prezzo", titolo: "Prezzo", larghezza: 80, tipo: "numero" },
        { chiave: "totale", titolo: "Totale", larghezza: 90, tipo: "euro" },
      ],
    }],
    colonne: [
      { chiave: "foto", titolo: "Fotografia", excel: "Fotografia", larghezza: 40, tipo: "miniatura", archivio: "materiali" },
      { chiave: "codice_interno", titolo: "Codice Interno", excel: "Codice Interno", larghezza: 66 },
      // Ordine naturale: stesso articolo insieme, misure dalla più piccola alla più grande, MF prima di FF
      { chiave: "descrizione", titolo: "Descrizione", excel: "Descrizione", larghezza: 550, tipo: "materiale", ordina: (r) => chiaveOrdineMateriale(r.descrizione) },
      { chiave: "categoria", titolo: "Categoria", excel: "Categoria", larghezza: 170, tipo: "categoria" },
      { chiave: "nome_articolo", titolo: "Nome Articolo", excel: "Nome Articolo", larghezza: 69 },
      { chiave: "fornitore1", titolo: "Fornitore 1", excel: "Fornitore 1", larghezza: 65 },
      { chiave: "codice_fornitore1", titolo: "Codice Fornitore 1", excel: "Codice Fornitore 1", larghezza: 162 },
      { chiave: "codice_fornitore2", titolo: "Codice Fornitore 2", excel: "Codice Fornitore 2", larghezza: 122 },
      { chiave: "fornitore2", titolo: "Fornitore 2", excel: "Fornitore 2", larghezza: 162 },
      { chiave: "unita_misura", titolo: "UM", excel: "UM", larghezza: 30 },
      { chiave: "prezzo_base", titolo: "Prezzo base", excel: "Prezzo base", larghezza: 62, tipo: "euro" },
      { chiave: "prezzo_ricaricato", titolo: "Prezzo Ricaricato", excel: "Prezzo Ricaricato", larghezza: 73, tipo: "euro" },
      { chiave: "codice_barre", titolo: "Codice a barre", excel: "Codice a barre", larghezza: 58 },
      { chiave: "giacenza", titolo: "Giacenza", excel: "Giacenza", larghezza: 49, tipo: "numero" },
      { chiave: "ricarico", titolo: "Ricarico", excel: "Ricarico", larghezza: 46, tipo: "percentuale" },
      { chiave: "giacenza_minima", titolo: "Giacenza Minima", excel: "Giacenza Minima", larghezza: 30, tipo: "numero" },
      { chiave: "dettaglio", titolo: "Dettaglio", excel: "Dettaglio", larghezza: 40 },
    ],
    campi: [
      {
        chiave: "foto", etichetta: "Fotografia", tipo: "foto", larghezza: 4,
        // Google Immagini cerca solo con la descrizione del materiale, senza la sigla del fornitore
        // all'inizio ("STO - ", "BTI - ") e senza i codici articolo del fornitore contenuti nel testo
        cercaFoto: (d) => {
          let t = String(d.descrizione ?? "").replace(/^\s*[A-Za-z0-9.&]{2,8}\s+-\s+/, " ");
          for (const cod of [d.codice_fornitore1, d.codice_fornitore2].map((v) => String(v ?? "").trim()).filter((v) => v.length >= 3 && v !== "/")) {
            t = t.split(cod).join(" ");
          }
          // M e F delle descrizioni idrauliche: maschio e femmina
          return maschioFemmina(t.replace(/(\s+-\s*)+$/, "").replace(/\s+/g, " ").trim() || String(d.descrizione ?? "").trim());
        },
        // Foto cercate prima sul sito del fornitore: materiale idraulico da CLLAT, materiale elettrico da L'Elettrica e MEF
        // (dalla categoria o, se non dice niente, dal fornitore); si cerca sia con la descrizione sia con il nome articolo
        cercaFotoSito: (d) => {
          const IDRAULICO = ["Tubi", "Raccordi", "Scarichi", "Riscaldamento e fumi", "Sanitari e rubinetteria", "Valvole, pompe e filtri"];
          const ELETTRICO = ["Quadri e interruttori", "Serie civili", "Cavi e canaline", "Illuminazione", "Sicurezza, TV e automazioni"];
          const cat = String(d.categoria ?? "");
          const fornitori = `${d.fornitore1 ?? ""} ${d.fornitore2 ?? ""}`.toUpperCase();
          // Elettrico: prima il negozio online di L'Elettrica (lelettrica.it), poi MEF
          const ELETTRICI = ["lelettrica.it", "mefsrl.it"];
          const siti = IDRAULICO.includes(cat) ? ["cllat.it"] : ELETTRICO.includes(cat) ? ELETTRICI
            : /CLLAT/.test(fornitori) ? ["cllat.it"] : /\bMEF\b|ELETTRICA/.test(fornitori) ? ELETTRICI : [];
          const pulita = String(d.descrizione ?? "").replace(/^\s*[A-Za-z0-9.&]{2,8}\s+-\s+/, "").trim();
          const testi = [...new Set([pulita, String(d.nome_articolo ?? "").trim()].filter((x) => x.length >= 3))];
          // Codice del produttore (salvato dai DDT, script 0069, o trovato nel nome articolo e nella descrizione)
          const codici = [...new Set([String(d.codice_produttore ?? "").trim().toUpperCase(), ...codiciProdotto(d.nome_articolo, d.descrizione)].filter((x) => x.length >= 4))].slice(0, 2);
          return testi.length || codici.length ? { siti, testi, codici } : null;
        },
      },
      { chiave: "codice_interno", etichetta: "Codice Interno", larghezza: 2, finisciRiga: true },
      { chiave: "_info", etichetta: "Info Fornitura", tipo: "titolo", stile: "blu-scuro" },
      { chiave: "descrizione", etichetta: "Descrizione", larghezza: 2, obbligatorio: true },
      { chiave: "fornitore1", etichetta: "Fornitore 1", larghezza: 2, suggerimentiDa: "fornitori" },
      { chiave: "codice_fornitore1", etichetta: "Codice Fornitore 1", larghezza: 2 },
      { chiave: "fornitore2", etichetta: "Fornitore 2", larghezza: 2, suggerimentiDa: "fornitori" },
      { chiave: "codice_fornitore2", etichetta: "Codice Fornitore 2", larghezza: 2 },
      { chiave: "categoria", etichetta: "Categoria", tipo: "scelta", opzioniFisse: CATEGORIE, larghezza: 2 },
      { chiave: "unita_misura", etichetta: "UM", tipo: "scelta", opzioniDa: "unita_misura", titoloOpzioni: "Unità di misura", larghezza: 1, finisciRiga: true },
      { chiave: "nome_articolo", etichetta: "Nome Articolo", larghezza: 2 },
      // Codice del produttore (es. MSZ-AY20VGKP): preso dai DDT, serve a trovare la foto giusta (script 0069)
      { chiave: "codice_produttore", etichetta: "Codice produttore", larghezza: 2 },
      { chiave: "codice_barre", etichetta: "Codice a barre", larghezza: 2 },
      { chiave: "_prezzi", etichetta: "PREZZI MATERIALI", tipo: "titolo", stile: "blu" },
      { chiave: "prezzo_base", etichetta: "Prezzo base", tipo: "euro", larghezza: 1 },
      { chiave: "giacenza", etichetta: "Giacenza", tipo: "numero", larghezza: 1 },
      { chiave: "prezzo_ricaricato", etichetta: "Prezzo Ricaricato", tipo: "euro", larghezza: 1 },
      { chiave: "ricarico", etichetta: "Ricarico %", tipo: "numero", larghezza: 1 },
      { chiave: "giacenza_minima", etichetta: "Giacenza Minima", tipo: "numero", larghezza: 1 },
      { chiave: "dettaglio", etichetta: "Dettaglio", larghezza: 2 },
    ],
  },
  preventivi: {
    sezione: "preventivi",
    titolo: "Preventivi",
    titoloNuovo: "Nuovo preventivo",
    titoloScheda: (v) => `Preventivo "${v.numero ?? ""}" del ${String(v.data ?? "").split("-").reverse().join("/")}`,
    linguette: ["Dettaglio", "Storico", "Log Cloud"],
    tabella: "preventivi",
    select: "*, cliente:clienti(nome)",
    chiaveImport: ["data", "numero", "cliente"],
    ordineIniziale: { chiave: "data", su: false },
    restaApertaDopoSalva: true,
    calcolaTotali: totaliPreventivo,
    stampa: stampaPreventivo,
    azioniScheda: [azioneInMagazzino("righe_preventivo", "preventivo_id"), {
      etichetta: "Apri nel foglio guidato", inEvidenza: true,
      mostra: (d) => !!d.id && !!d.configurazione,
      esegui: (d) => { location.hash = `#/preventivo-guidato?id=${d.id}`; },
    }, {
      // Preventivo scritto a testo e impaginato come il modello Word della ditta (script 0058)
      etichetta: (d) => (d.impaginato ? "Apri impaginato" : "Impagina preventivo"), inEvidenza: true, salvaPrima: true,
      mostra: (d) => !!d.id && (!d.configurazione || !!d.impaginato),
      esegui: (d) => { location.hash = `#/preventivo-impaginato?id=${d.id}`; },
    }, {
      // Copia del preventivo (testata, materiali, manodopera, foglio guidato e impaginato) da modificare: cliente, voci…
      etichetta: "Duplica preventivo", inEvidenza: true, salvaPrima: true,
      mostra: (d) => !!d.id,
      esegui: async (d) => { await duplicaPreventivo(Number(d.id)); },
    }],
    valoriNuovo: async () => {
      // Tariffa oraria proposta: quella della prima tariffa (es. "Standard"); si può cambiare
      const { data: t } = await supabase.from("tariffe").select("tariffa_oraria").order("ordine").limit(1).maybeSingle();
      return { data: dataIso(new Date()), stato: "Aperto", sconto: 0, iva: 0, numero_tecnici: 1, tariffa_oraria: t?.tariffa_oraria ?? null };
    },
    colonne: [
      { chiave: "data", titolo: "Data", excel: "Data", larghezza: 88, tipo: "data" },
      { chiave: "numero", titolo: "Oggetto", excel: "Numero", larghezza: 320 },
      { chiave: "cliente", titolo: "Nome cliente", excel: "Nome cliente", larghezza: 212, riferimento: { campo: "cliente_id", tabella: "clienti" } },
      { chiave: "imponibile", titolo: "Imponibile", excel: "Imponibile", larghezza: 95, tipo: "euro" },
      { chiave: "totale", titolo: "Totale", excel: "Totale", larghezza: 105, tipo: "euro" },
      { chiave: "sconto", titolo: "Sconto", excel: "Sconto", larghezza: 55, tipo: "percentuale" },
      { chiave: "iva", titolo: "Iva", excel: "Iva", larghezza: 55, tipo: "percentuale" },
      { chiave: "sconto_totale", titolo: "Sconto Totale", excel: "Sconto Totale", larghezza: 55, tipo: "euro" },
      { chiave: "iva_totale", titolo: "Iva Totale", excel: "Iva Totale", larghezza: 55, tipo: "euro" },
      { chiave: "prezzo_scontato", titolo: "Imponibile scontato", excel: "Imponibile scontato", larghezza: 55, tipo: "euro" },
      { chiave: "tipologia_pagamento", titolo: "Tipologia di pagamento", excel: "Tipologia di pagamento", larghezza: 28 },
      { chiave: "modalita_pagamento", titolo: "Modalità Pagamento", excel: "Modalità Pagamento", larghezza: 28 },
      { chiave: "firma", titolo: "Firma", excel: "Firma", larghezza: 28, tipo: "immagine" },
      { chiave: "note", titolo: "Note", excel: "Note", larghezza: 100 },
      { chiave: "pagata", titolo: "Pagata", excel: "Pagata", larghezza: 60, tipo: "booleano" },
      { chiave: "email", titolo: "E-Mail", excel: "E-Mail", larghezza: 60 },
      { chiave: "stato", titolo: "Stato Documento", excel: "Stato Documento", larghezza: 195, tipo: "stato" },
    ],
    campi: [
      { chiave: "data", etichetta: "Data", tipo: "data", larghezza: 1, obbligatorio: true },
      { chiave: "numero", etichetta: "Oggetto", larghezza: 1, segnaposto: "es. Impianto elettrico", obbligatorio: true },
      { chiave: "cliente_id", etichetta: "Nome cliente", tipo: "riferimento", riferimentoA: "clienti", larghezza: 2 },
      { chiave: "email", etichetta: "E-Mail", tipo: "email", larghezza: 2 },
      { chiave: "stato", etichetta: "Stato Documento", tipo: "scelta", opzioniDa: "stati_documento", titoloOpzioni: "Stati documento", colori: COLORI_STATO, larghezza: 1, finisciRiga: true },
      { chiave: "note", etichetta: "Note", tipo: "area", larghezza: 4, linguetta: "Dettaglio" },
      { chiave: "firma", etichetta: "Firma", tipo: "firma", larghezza: 2, linguetta: "Dettaglio" },
      // Manodopera: si scrive nel riquadro accanto al codice a barre (sotto i materiali), non qui
      { chiave: "ore_lavoro", etichetta: "Ore di lavoro", tipo: "numero", larghezza: 1, mostraSe: () => false },
      { chiave: "numero_tecnici", etichetta: "Numero tecnici", tipo: "numero", larghezza: 1, mostraSe: () => false },
      { chiave: "tariffa_oraria", etichetta: "Tariffa oraria", tipo: "euro", larghezza: 1, mostraSe: () => false },
      // Ricarico sui materiali escluso (script 0070): casella accanto alla manodopera
      { chiave: "senza_ricarico", etichetta: "Senza ricarico", tipo: "booleano", larghezza: 1, mostraSe: () => false },
    ],
    righe: {
      tabella: "righe_preventivo",
      campo: "preventivo_id",
      colonne: [
        { chiave: "codice_barre", titolo: "Codice a barre", larghezza: 80 },
        { chiave: "descrizione", titolo: "Descrizione Articolo", larghezza: 420 },
        { chiave: "unita_misura", titolo: "Unità", larghezza: 45 },
        { chiave: "quantita", titolo: "Quantità", larghezza: 65, tipo: "numero" },
        { chiave: "prezzo_base", titolo: "Prezzo Base", larghezza: 70, tipo: "numero" },
        { chiave: "prezzo", titolo: "Prezzo", larghezza: 75, tipo: "euro" },
        { chiave: "ricarico", titolo: "Ricarico %", larghezza: 55, tipo: "numero" },
        { chiave: "totale", titolo: "Totale", larghezza: 80, tipo: "euro", solaLettura: true },
      ],
      // Il prezzo si ricalcola solo cambiando prezzo base o ricarico: i prezzi corretti a mano restano.
      // "Senza ricarico" (casella sotto i materiali): prezzo = prezzo base; il ricarico di ogni riga resta salvato
      // e torna a valere togliendo la spunta.
      ricalcola: (r, chiave, testata) => {
        const ricarico = testata?.senza_ricarico ? 0 : n(r.ricarico);
        // Casella del prezzo svuotata per riscriverlo: resta vuota (non torna il prezzo calcolato)
        const prezzo = !chiave || chiave === "prezzo_base" || chiave === "ricarico" || (r.prezzo == null && chiave !== "prezzo")
          ? Math.round(n(r.prezzo_base) * (1 + ricarico / 100) * 10000) / 10000
          : n(r.prezzo);
        return { ...r, prezzo, totale: Math.round(n(r.quantita) * prezzo * 100) / 100 };
      },
      dipendeDa: ["senza_ricarico"],
      daMateriale: (m) => ({
        materiale_id: m.id, codice_barre: m.codice_barre ?? null, descrizione: m.descrizione ?? null,
        unita_misura: m.unita_misura ?? null, prezzo_base: m.prezzo_base ?? 0, ricarico: m.ricarico ?? 0,
      }),
    },
    piedeGruppi: [
      {
        titolo: "Sconto e Tasse",
        campi: [
          { chiave: "sconto", etichetta: "Sconto %", tipo: "numero" },
          { chiave: "iva", etichetta: "Iva %", tipo: "numero" },
        ],
      },
      {
        titolo: "Pagamenti",
        campi: [
          { chiave: "tipologia_pagamento", etichetta: "Tipologia di pagamento", tipo: "scelta", opzioniDa: "tipologie_pagamento" },
          { chiave: "modalita_pagamento", etichetta: "Modalità Pagamento", tipo: "scelta", opzioniDa: "modalita_pagamento" },
          { chiave: "pagata", etichetta: "Pagata", tipo: "booleano" },
        ],
      },
      {
        titolo: "Totali",
        campi: [
          { chiave: "imponibile", etichetta: "Imponibile", tipo: "euro", solaLettura: true },
          { chiave: "sconto_totale", etichetta: "Sconto Totale", tipo: "euro", solaLettura: true },
          { chiave: "iva_totale", etichetta: "Iva Totale", tipo: "euro", solaLettura: true },
          { chiave: "totale", etichetta: "Totale", tipo: "euro", solaLettura: true },
        ],
      },
    ],
  },
  ddt_acquisto: {
    sezione: "ddt_acquisto",
    titolo: "DDT di Acquisto",
    titoloNuovo: "Nuovo DDT di Acquisto",
    titoloScheda: (v) => `DDT di Acquisto ${v.numero_ddt ? `n. ${v.numero_ddt} ` : ""}del ${String(v.data ?? "").split("-").reverse().join("/")}`,
    linguette: ["Dettaglio", "Pagamenti", "Storico", "Log Cloud"],
    tabella: "ddt_acquisto",
    // nei_rapportini: quanto dei materiali è già nei rapportini (script 0039)
    select: "*, fornitore:fornitori(nome), tecnico:tecnici(nome), nei_rapportini",
    // Rate generate dalla tipologia di pagamento (vedi Scadenziario)
    figli: [{
      linguetta: "Pagamenti", tabella: "scadenziario", campo: "ddt_id", ordine: "data", crescente: true,
      apri: { sezione: "scadenziario", id: (r) => r.id },
      colonne: [
        { chiave: "data", titolo: "Scadenza", larghezza: 90, tipo: "data" },
        { chiave: "descrizione", titolo: "Descrizione", larghezza: 300 },
        { chiave: "importo", titolo: "Importo", larghezza: 90, tipo: "euro" },
        { chiave: "pagato", titolo: "Pagato", larghezza: 60, tipo: "booleano" },
      ],
    }],
    azioniScheda: [azioneInMagazzino("righe_ddt_acquisto", "ddt_id", (d) => (d.fornitore ? String(d.fornitore) : null)), {
      // DDT importati prima dello script 0064: si riprendono dal PDF codice e descrizione del fornitore di ogni riga
      etichetta: "Recupera dal PDF codici e descrizioni del fornitore", mostra: (d) => !!d.id && !!d.pdf,
      esegui: async (d, { aggiorna }) => {
        try {
          const n = await recuperaOriginali(Number(d.id));
          alert(n ? `Completate ${n} righe con il codice e la descrizione del fornitore.` : "Niente da completare: le righe hanno già i dati del fornitore, o il PDF non si legge.");
          if (n) aggiorna();
        } catch (e) { alert((e as Error).message); }
      },
    }],
    chiaveImport: ["data", "numero_ddt", "fornitore"],
    // Dal più recente in base a quando è arrivato (importato da Drive o inserito a mano)
    ordineIniziale: { chiave: "creato_il", su: false },
    // Un titolo per giorno: del documento (ordinati per Data) o di arrivo (ordinati per Arrivato, l'ordine normale)
    gruppoRiga: { per: { data: (r) => String(r.data ?? ""), creato_il: (r) => (r.creato_il ? dataIso(new Date(String(r.creato_il))) ?? "" : "") },
      titolo: titoloGiorno, conteggio: (n) => `${n} DDT` },
    calcolaTotali: totaliDdt,
    // DDT fatto da un tecnico: è suo (gli amministratori lo scelgono)
    valoriNuovo: async ({ admin }) => {
      const t = admin ? null : await mioTecnico();
      return { data: dataIso(new Date()), stato: "Aperto", ...(t ? { tecnico_id: t.id, tecnico: t.nome } : {}) };
    },
    colonne: [
      { chiave: "fornitore", titolo: "Nominativo", excel: "Nominativo", larghezza: 165, riferimento: { campo: "fornitore_id", tabella: "fornitori" } },
      { chiave: "data", titolo: "Data", excel: "Data", larghezza: 86, tipo: "data" },
      // Giorno e ora in cui il DDT è arrivato nel gestionale (dalla mail/Drive o inserito a mano)
      { chiave: "creato_il", titolo: "Arrivato", excel: "Arrivato il", larghezza: 108,
        // Ordine per data e ora vere (non per il testo "gg/mm/aa", che metterebbe il 01/12 prima del 30/11)
        ordina: (r) => String(r.creato_il ?? ""),
        valore: (r) => (r.creato_il ? new Date(String(r.creato_il)).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" }) : "") },
      { chiave: "tecnico", titolo: "Tecnico", excel: "Tecnico", larghezza: 120, riferimento: { campo: "tecnico_id", tabella: "tecnici" }, classe: "cella-tecnico" },
      // Materiali del DDT già messi nei rapportini: Tutto / Parziale / No
      { chiave: "nei_rapportini", titolo: "Nei rapportini", excel: "Nei rapportini", calcolata: true, larghezza: 105,
        valore: (r) => (r.nei_rapportini ? `${/^Tutto/.test(String(r.nei_rapportini)) ? "🟢" : /^Parziale/.test(String(r.nei_rapportini)) ? "🟡" : "⚪"} ${r.nei_rapportini}` : "") },
      { chiave: "imponibile", titolo: "Imponibile", excel: "Imponibile", larghezza: 67, tipo: "euro" },
      { chiave: "iva_totale", titolo: "Iva", excel: "Iva", larghezza: 67, tipo: "euro" },
      { chiave: "totale", titolo: "Totale Documento", excel: "Totale Documento", larghezza: 67, tipo: "euro" },
      { chiave: "numero_ddt", titolo: "Numero DDT", excel: "Numero DDT", larghezza: 177 },
      { chiave: "email", titolo: "E-Mail", excel: "E-Mail", larghezza: 197 },
      { chiave: "prezzo", titolo: "Prezzo", excel: "Prezzo", larghezza: 197, tipo: "euro" },
      { chiave: "tipologia_pagamento", titolo: "Tipologia Pagamento", excel: "Tipologia Pagamento", larghezza: 197 },
      { chiave: "stato", titolo: "Stato Documento", excel: "Stato Documento", larghezza: 97, tipo: "stato" },
      { chiave: "pagato", titolo: "Pagato", excel: "Pagato", larghezza: 70, tipo: "booleano" },
    ],
    campi: [
      { chiave: "fornitore_id", etichetta: "Nominativo", tipo: "riferimento", riferimentoA: "fornitori", larghezza: 2, obbligatorio: true },
      { chiave: "numero_ddt", etichetta: "Numero DDT", larghezza: 1 },
      { chiave: "data", etichetta: "Data", tipo: "data", larghezza: 1, obbligatorio: true },
      // Chi ha ordinato o ritirato il materiale (dal PDF si riconosce da "Ritira…", "Vostro riferimento…")
      { chiave: "tecnico_id", etichetta: "Tecnico che ha ordinato", tipo: "riferimento", riferimentoA: "tecnici", larghezza: 2 },
      { chiave: "email", etichetta: "E-Mail", tipo: "email", larghezza: 2, linguetta: "Dettaglio", finisciRiga: true },
      { chiave: "note", etichetta: "Note", tipo: "area", larghezza: 4, linguetta: "Dettaglio" },
      { chiave: "pdf", etichetta: "PDF originale del fornitore", tipo: "pdf", larghezza: 2, linguetta: "Dettaglio", solaLettura: true },
      { chiave: "pagato", etichetta: "Pagato (automatico quando tutte le rate sono pagate)", tipo: "booleano", larghezza: 2, linguetta: "Dettaglio" },
      { chiave: "prezzo", etichetta: "Prezzo", tipo: "euro", larghezza: 1, linguetta: "Dettaglio", finisciRiga: true },
    ],
    righe: {
      tabella: "righe_ddt_acquisto",
      campo: "ddt_id",
      // in_rapportini: in quale rapportino (cliente, tecnico) è finito il materiale (script 0039)
      select: "*, in_rapportini",
      colonne: [
        { chiave: "codice_barre", titolo: "Codice a barre", larghezza: 80 },
        { chiave: "descrizione", titolo: "Descrizione", larghezza: 420 },
        { chiave: "unita_misura", titolo: "UM", larghezza: 45 },
        { chiave: "quantita", titolo: "Quantità", larghezza: 75, tipo: "numero" },
        { chiave: "costo", titolo: "Costo", larghezza: 80, tipo: "numero" },
        { chiave: "sconto", titolo: "Sconto %", larghezza: 60, tipo: "numero" },
        { chiave: "iva", titolo: "Iva", larghezza: 55, tipo: "numero" },
        { chiave: "totale_ivato", titolo: "Totale Ivato", larghezza: 90, tipo: "euro", solaLettura: true },
        { chiave: "in_rapportini", titolo: "Inserito nel rapportino", larghezza: 380, solaLettura: true, calcolata: true, conTecnici: true },
      ],
      ricalcola: (r) => {
        const q = n(r.quantita);
        const iva = r.iva == null || r.iva === "" ? 22 : n(r.iva);
        const scontato = n(r.costo) * (1 - n(r.sconto) / 100);
        const r4 = (x: number) => Math.round(x * 10000) / 10000;
        return {
          ...r, iva,
          totale: r4(n(r.costo) * q),
          totale_scontato: r4(scontato * q),
          totale_iva: r4(scontato * q * iva / 100),
          totale_ivato: r4(scontato * q * (1 + iva / 100)),
        };
      },
      daMateriale: (m) => ({
        materiale_id: m.id, codice_barre: m.codice_interno ?? m.codice_barre ?? null, descrizione: m.descrizione ?? null,
        unita_misura: m.unita_misura ?? null, costo: m.prezzo_base ?? 0, sconto: 0, iva: 22,
      }),
    },
    piedeGruppi: [
      {
        titolo: "Info Documento",
        campi: [
          { chiave: "stato", etichetta: "Stato Documento", tipo: "scelta", opzioniDa: "stati_documento", titoloOpzioni: "Stati documento", colori: COLORI_STATO },
          { chiave: "tipologia_pagamento", etichetta: "Tipologia Pagamento", tipo: "scelta", opzioniDa: "tipologie_pagamento", titoloOpzioni: "Tipologie Pagamento" },
        ],
      },
      {
        titolo: "Materiali e Servizi",
        campi: [
          { chiave: "totale_materiali", etichetta: "Totale Materiali", tipo: "euro", solaLettura: true },
          { chiave: "totale_servizi", etichetta: "Totale Servizi", tipo: "euro", solaLettura: true },
          { chiave: "totale_materiali_servizi", etichetta: "Tot Materiali + Servizi", tipo: "euro", solaLettura: true },
        ],
      },
      {
        titolo: "Totali",
        campi: [
          { chiave: "imponibile", etichetta: "Imponibile", tipo: "euro", solaLettura: true },
          { chiave: "sconto_totale", etichetta: "Sconto Totale", tipo: "euro", solaLettura: true },
          { chiave: "iva_totale", etichetta: "Iva", tipo: "euro", solaLettura: true },
          { chiave: "totale", etichetta: "Totale Documento", tipo: "euro", solaLettura: true },
        ],
      },
    ],
  },
  richieste: {
    sezione: "richieste",
    titolo: "Richieste di Intervento",
    titoloNuovo: "Nuova richiesta di intervento",
    titoloScheda: (v) => `Richiesta di ${String(v.cliente || v.nominativo || "intervento")} del ${dataIt(v.data_richiesta)}`,
    linguette: ["Dettaglio", "Log Cloud"],
    tabella: "richieste",
    select: "*, cliente:clienti(nome), tecnico:tecnici(nome)",
    chiaveImport: ["data_richiesta", "nominativo", "descrizione"],
    ordineIniziale: { chiave: "data_richiesta", su: false },
    valoriNuovo: async () => ({ data_richiesta: dataIso(new Date()), stato: "Da assegnare", urgente: false }),
    // Assegnando un tecnico la richiesta diventa "Assegnata" (lo stato vero lo decide anche il database)
    quandoCambia: (dati, chiave) =>
      chiave === "tecnico_id" && dati.tecnico_id && (!dati.stato || dati.stato === "Da assegnare") ? { stato: "Assegnata" }
      : chiave === "tecnico_id" && !dati.tecnico_id && ["Assegnata", "In carico"].includes(String(dati.stato)) ? { stato: "Da assegnare" }
      : null,
    colonne: [
      { chiave: "data_richiesta", titolo: "Data", excel: "Data richiesta", larghezza: 90, tipo: "data" },
      { chiave: "cliente", titolo: "Cliente", excel: "Cliente", larghezza: 200, riferimento: { campo: "cliente_id", tabella: "clienti" },
        valore: (r) => r.cliente || r.nominativo },
      { chiave: "descrizione", titolo: "Descrizione richiesta", excel: "Descrizione richiesta", larghezza: 420 },
      { chiave: "urgente", titolo: "Urgente", excel: "Urgente", larghezza: 70, tipo: "booleano" },
      { chiave: "stato", titolo: "Stato", excel: "Stato", larghezza: 120, tipo: "stato" },
      { chiave: "tecnico", titolo: "Tecnico", excel: "Tecnico", larghezza: 150, riferimento: { campo: "tecnico_id", tabella: "tecnici" }, classe: "cella-tecnico" },
      { chiave: "presa_in_carico_il", titolo: "Presa in carico", excel: "Presa in carico", larghezza: 100, tipo: "data" },
      { chiave: "telefono", titolo: "Telefono", excel: "Telefono", larghezza: 120 },
    ],
    campi: [
      { chiave: "data_richiesta", etichetta: "Data richiesta", tipo: "data", larghezza: 1, obbligatorio: true },
      { chiave: "cliente_id", etichetta: "Cliente (in anagrafica)", tipo: "riferimento", riferimentoA: "clienti", larghezza: 2 },
      { chiave: "urgente", etichetta: "Urgente", tipo: "booleano", larghezza: 1, finisciRiga: true },
      { chiave: "nominativo", etichetta: "Nominativo (se non è in anagrafica)", larghezza: 2, segnaposto: "es. Giorgio, cliente nuovo" },
      { chiave: "telefono", etichetta: "Telefono", tipo: "telefono", larghezza: 1 },
      { chiave: "indirizzo", etichetta: "Indirizzo", larghezza: 1, finisciRiga: true, mappa: (d) => String(d.indirizzo ?? "") },
      { chiave: "descrizione", etichetta: "Descrizione richiesta", tipo: "area", larghezza: 4, obbligatorio: true, dettatura: true },
      { chiave: "tecnico_id", etichetta: "Tecnico assegnato", tipo: "riferimento", riferimentoA: "tecnici", larghezza: 2 },
      { chiave: "stato", etichetta: "Stato", tipo: "scelta", opzioniFisse: ["Da assegnare", "Assegnata", "In carico", "Completata", "Annullata"], colori: COLORI_STATO, larghezza: 1, finisciRiga: true },
      { chiave: "note", etichetta: "Note", tipo: "area", larghezza: 4, linguetta: "Dettaglio" },
    ],
    azioniScheda: [
      {
        etichetta: "Prendi in carico",
        inEvidenza: true,
        mostra: (d) => !!d.id && !["Completata", "Annullata", "In carico"].includes(String(d.stato)),
        esegui: (d, { aggiorna }) => { prendiInCarico(d).then((ok) => ok && aggiorna()); },
      },
      {
        etichetta: "Rilascia (togli la presa in carico)",
        mostra: (d) => !!d.id && d.stato === "In carico",
        esegui: (d, { aggiorna }) => {
          if (!confirm("Rilasciare la richiesta? Torna \"Assegnata\" allo stesso tecnico.")) return;
          supabase.rpc("rilascia_richiesta", { p_richiesta: d.id }).then(({ error }) => (error ? alert(error.message) : aggiorna()));
        },
      },
      {
        etichetta: "Crea rapportino da questa richiesta",
        mostra: (d) => !!d.id && !["Completata", "Annullata"].includes(String(d.stato)),
        esegui: (d) => creaRapportinoDa(d),
      },
      {
        etichetta: "Apri il rapportino collegato",
        mostra: (d) => !!d.rapporto_id,
        esegui: (d) => {
          sessionStorage.setItem("apri-rapporto", String(d.rapporto_id));
          location.hash = "#/s/rapporti";
        },
      },
    ],
    visteRapide: [
      { nome: "Da assegnare", filtro: (r) => r.stato === "Da assegnare" },
      { nome: "Aperte (non completate)", filtro: (r) => !["Completata", "Annullata"].includes(String(r.stato)) },
      { nome: "Urgenti aperte", filtro: (r) => !!r.urgente && !["Completata", "Annullata"].includes(String(r.stato)) },
      { nome: "In carico", filtro: (r) => r.stato === "In carico" },
      { nome: "Completate", filtro: (r) => r.stato === "Completata" },
    ],
  },
  scadenziario: {
    sezione: "scadenziario",
    titolo: "Scadenziario",
    titoloNuovo: "Nuova scadenza",
    titoloScheda: (v) => `Scadenza del ${String(v.data ?? "").split("-").reverse().join("/")}`,
    linguette: ["Log Cloud"],
    tabella: "scadenziario",
    chiaveImport: ["data", "nominativo", "descrizione", "importo"],
    ordineIniziale: { chiave: "data", su: true },
    valoriNuovo: async () => ({ data: dataIso(new Date()), importo: 0, pagato: false }),
    colonne: [
      { chiave: "data", titolo: "Data", excel: "Data", larghezza: 110, tipo: "data" },
      { chiave: "nominativo", titolo: "Nominativo", excel: "Nominativo", larghezza: 300 },
      { chiave: "descrizione", titolo: "Descrizione", excel: "Descrizione", larghezza: 420 },
      { chiave: "importo", titolo: "Importo", excel: "Importo", larghezza: 140, tipo: "euro", somma: true },
      { chiave: "pagato", titolo: "Pagato", excel: "Pagato", larghezza: 90, tipo: "booleano", spuntabile: true },
    ],
    campi: [
      { chiave: "data", etichetta: "Data", tipo: "data", larghezza: 1, obbligatorio: true },
      { chiave: "nominativo", etichetta: "Nominativo", larghezza: 2, suggerimentiDa: "fornitori", obbligatorio: true },
      { chiave: "importo", etichetta: "Importo", tipo: "euro", larghezza: 1, finisciRiga: true },
      { chiave: "descrizione", etichetta: "Descrizione", larghezza: 4 },
      { chiave: "pagato", etichetta: "Pagato", tipo: "booleano", larghezza: 1 },
    ],
    visteRapide: [
      { nome: "Da pagare", filtro: (r) => !r.pagato, ordine: { chiave: "data", su: true } },
      { nome: "Scadute e non pagate", filtro: (r) => !r.pagato && String(r.data ?? "") < (dataIso(new Date()) ?? ""), ordine: { chiave: "data", su: true } },
      { nome: "In scadenza nei prossimi 30 giorni", filtro: (r) => {
        const oggi = new Date();
        const tra30 = new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() + 30);
        const d = String(r.data ?? "");
        return !r.pagato && d >= (dataIso(oggi) ?? "") && d <= (dataIso(tra30) ?? "");
      }, ordine: { chiave: "data", su: true } },
      { nome: "Pagate", filtro: (r) => !!r.pagato, ordine: { chiave: "data", su: false } },
    ],
  },
  // Salari, spese fisse ed extra: a mano o da Excel; entrano nel grafico "Ricavi e spese" della Home (script 0049)
  spese_aziendali: {
    sezione: "spese_aziendali",
    titolo: "Spese aziendali",
    titoloNuovo: "Nuova spesa",
    titoloScheda: (v) => `${v.tipo ?? "Spesa"} del ${String(v.data ?? "").split("-").reverse().join("/")}`,
    linguette: ["Log Cloud"],
    tabella: "spese_aziendali",
    chiaveImport: ["data", "tipo", "descrizione", "importo"],
    ordineIniziale: { chiave: "data", su: false },
    pillole: { campo: "tipo", valori: TIPI_SPESA },
    valoriNuovo: async () => ({ data: dataIso(new Date()), tipo: "Spese fisse", importo: 0 }),
    colonne: [
      { chiave: "data", titolo: "Data", excel: "Data", larghezza: 110, tipo: "data" },
      { chiave: "data_pagamento", titolo: "Pagamento", excel: "Data pagamento", larghezza: 120, tipo: "data" },
      { chiave: "tipo", titolo: "Tipo", excel: "Tipo", larghezza: 170,
        valore: (r) => (r.tipo ? `${TIPI_SPESA.find((t) => t.nome === r.tipo)?.icona ?? ""} ${r.tipo}` : "") },
      { chiave: "descrizione", titolo: "Descrizione", excel: "Descrizione", larghezza: 340 },
      { chiave: "importo", titolo: "Importo", excel: "Importo", larghezza: 140, tipo: "euro", somma: true },
      { chiave: "note", titolo: "Note", excel: "Note", larghezza: 240, nascostaInElenco: true },
    ],
    campi: [
      { chiave: "data", etichetta: "Data (mese di competenza)", tipo: "data", larghezza: 1, obbligatorio: true },
      { chiave: "tipo", etichetta: "Tipo", tipo: "scelta", opzioniFisse: TIPI_SPESA.map((t) => t.nome), larghezza: 1, obbligatorio: true },
      { chiave: "importo", etichetta: "Importo", tipo: "euro", larghezza: 1 },
      { chiave: "data_pagamento", etichetta: "Data di pagamento (pagata o da pagare)", tipo: "data", larghezza: 1, finisciRiga: true },
      { chiave: "descrizione", etichetta: "Descrizione (es. stipendio Rossi, affitto, assicurazione furgone)", larghezza: 4 },
      { chiave: "note", etichetta: "Note", tipo: "area", larghezza: 4 },
    ],
    visteRapide: [
      { nome: "Da pagare", filtro: (r) => !!r.data_pagamento && String(r.data_pagamento) >= (dataIso(new Date()) ?? ""), ordine: { chiave: "data_pagamento", su: true } },
      { nome: "Da pagare nei prossimi 30 giorni", filtro: (r) => {
        const oggi = new Date();
        const d = String(r.data_pagamento ?? "");
        return !!d && d >= (dataIso(oggi) ?? "") && d <= (dataIso(new Date(oggi.getFullYear(), oggi.getMonth(), oggi.getDate() + 30)) ?? "");
      }, ordine: { chiave: "data_pagamento", su: true } },
      { nome: "Già pagate", filtro: (r) => !!r.data_pagamento && String(r.data_pagamento) < (dataIso(new Date()) ?? ""), ordine: { chiave: "data_pagamento", su: false } },
      { nome: "Senza data di pagamento", filtro: (r) => !r.data_pagamento, ordine: { chiave: "data", su: false } },
    ],
  },
};
