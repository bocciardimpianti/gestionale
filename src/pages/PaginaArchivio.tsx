import TrovaFotoMancanti from "../components/TrovaFotoMancanti";
import ImportaPreventivoFornitore from "../components/ImportaPreventivoFornitore";
import { ddtEasyfattDaRapporti } from "../ddtEasyfatt";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ICONE } from "../Layout";
import { useTelefono } from "../telefono";
import { elencoAggiornato, elencoSalvato } from "../cacheElenchi";
import readXlsxFile from "read-excel-file";
import writeXlsxFile from "write-excel-file";
import {
  ChevronRight, Columns3, Database, Filter, FileDown, FileUp, Folder, FolderOpen, FolderPlus, Printer, QrCode, RefreshCw, UserCheck,
  RotateCcw, Search, Sheet, Trash2, Undo2, PackageSearch,
  FileOutput, Image as ImageIcon,
} from "lucide-react";
import { dataIso, leggiTutto, registra, supabase, vuoto } from "../supabase";
import { senzaPrezzi } from "../prezzi";
import { useAuth } from "../auth";
import Griglia, { mostra as mostraValore } from "../components/Griglia";
import Scheda from "../components/Scheda";
import ImportaReportOne from "../components/ImportaReportOne";
import ConfrontaReportOne from "../components/ConfrontaReportOne";
import RiordinaDescrizioni from "../components/RiordinaDescrizioni";
import UnisciDoppioni from "../components/UnisciDoppioni";
import ImpiantiDaStorico from "../components/ImpiantiDaStorico";
import DocumentiSpese from "../components/DocumentiSpese";
import ImportaDdtPdf from "../components/ImportaDdtPdf";
import DdtInArrivo from "../components/DdtInArrivo";
import ProgettiDaSmistare from "../components/ProgettiDaSmistare";
import { categoriaDa } from "../categorie";
import { stampaEtichette } from "../etichette";
import { prendiInCarico } from "../archivi";
import BannerNotifiche from "../components/BannerNotifiche";
import { avvisaRichiesta, controllaConti } from "../notifiche";
import FiltriCategoria from "../components/FiltriCategoria";
import { linkWhatsapp } from "../whatsapp";
import { Miniatura } from "../components/CampoImmagine";
import type { Archivio } from "../archivi";
import MicDettatura from "../components/MicDettatura";
import RichiesteSchede from "../components/RichiesteSchede";
import { collegaCompito } from "../bacheca";
import { intestazioneRiservata, stileRiservato } from "../stampe";

type Riga = Record<string, unknown> & { id: number; archivio_id?: number | null; eliminato_il?: string | null };
type Vista = { tipo: "tutti" } | { tipo: "archivio"; id: number; nome: string } | { tipo: "cestino" } | { tipo: "rapida"; indice: number };
export interface Cartella { id: number; nome: string }

const normalizza = (s: unknown) => String(s ?? "").trim().toLowerCase();
const due = (n: number) => String(n).padStart(2, "0");

// Le date lette dall'Excel arrivano come "ora del foglio" in UTC: vanno lette in UTC,
// altrimenti il fuso orario italiano sposta le ore (+1/+2) e, dopo le 22, anche il giorno
function dataExcel(v: unknown) {
  if (v instanceof Date && !isNaN(v.getTime())) return `${v.getUTCFullYear()}-${due(v.getUTCMonth() + 1)}-${due(v.getUTCDate())}`;
  return dataIso(v);
}
function oraExcel(v: unknown): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return `${due(v.getUTCHours())}:${due(v.getUTCMinutes())}`;
  if (typeof v === "number" && v >= 0 && v < 1) {
    const m = Math.round(v * 24 * 60);
    return `${due(Math.floor(m / 60))}:${due(m % 60)}`;
  }
  const t = String(v ?? "").match(/(\d{1,2})[:.](\d{2})/);
  return t ? `${due(Number(t[1]))}:${t[2]}` : null;
}
const testo = (v: unknown) => (vuoto(v) ? "" : String(v));

// Colonne nascoste, ricordate per utente su questo dispositivo
const chiaveLayout = (sezione: string) => `colonne-nascoste:${sezione}`;
function leggiNascoste(sezione: string): string[] {
  try {
    return JSON.parse(localStorage.getItem(chiaveLayout(sezione)) ?? "[]");
  } catch {
    return [];
  }
}

export default function PaginaArchivio({ cfg }: { cfg: Archivio }) {
  const { puo, profilo, puoWhatsapp, vedePrezzi } = useAuth();
  const telefono = useTelefono();
  // Casella spuntata direttamente nella griglia (es. Pagato nello scadenziario): salvataggio immediato
  const spunta = async (r: Riga, chiave: string, valore: boolean) => {
    setRighe((rr) => rr.map((x) => (x.id === r.id ? { ...x, [chiave]: valore } : x)));
    const { error } = await supabase.from(cfg.tabella).update({ [chiave]: valore }).eq("id", r.id);
    if (error) {
      alert("Errore: " + error.message);
      setRighe((rr) => rr.map((x) => (x.id === r.id ? { ...x, [chiave]: !valore } : x)));
      return;
    }
    await registra(`${cfg.sezione}_modificato`, { id: r.id, [chiave]: valore });
  };
  // Preventivi: offerta di un fornitore da convertire in preventivo
  const [daFornitore, setDaFornitore] = useState(false);
  // Aperto da un compito della bacheca ("Fai il preventivo"): cliente proposto e compito da collegare al preventivo
  const [daCompito, setDaCompito] = useState<{ compito: number | null; cliente: number | null }>({ compito: null, cliente: null });
  // Materiali: ricerca delle foto mancanti in serie
  const [trovaFoto, setTrovaFoto] = useState(false);
  const apriNuovo = async (extra: Record<string, unknown> = {}) => {
    const base = vista.tipo === "archivio" ? { archivio_id: vista.id } : {};
    const proposti = (await cfg.valoriNuovo?.({ utenteId: profilo?.id ?? "", admin: profilo?.ruolo === "admin" })) ?? {};
    setScheda({ ...proposti, ...base, ...extra });
  };
  const [righe, setRighe] = useState<Riga[]>([]);
  const righeRef = useRef<Riga[]>([]);
  righeRef.current = righe;
  const [visibili, setVisibili] = useState<Riga[]>([]);
  const [cartelle, setCartelle] = useState<Cartella[]>([]);
  const [vista, setVista] = useState<Vista>({ tipo: "tutti" });
  const [selezionata, setSelezionata] = useState<number | null>(null);
  const [scheda, setScheda] = useState<Record<string, unknown> | null>(null);
  // Righe spuntate nella griglia (es. materiali di cui stampare le etichette)
  const [selezionate, setSelezionate] = useState<Riga[]>([]);
  const [menu, setMenu] = useState<"" | "azioni" | "tabella" | "archivi">("");
  const [sceltaColonne, setSceltaColonne] = useState(false);
  const [importaReportOne, setImportaReportOne] = useState(false);
  const [confronta, setConfronta] = useState(false);
  const [riordina, setRiordina] = useState(false);
  const [unisciDoppi, setUnisciDoppi] = useState(false);
  const [impiantiStorico, setImpiantiStorico] = useState(false);
  const [documentiSpese, setDocumentiSpese] = useState(false);
  const [importaPdf, setImportaPdf] = useState(false);
  const [nascoste, setNascoste] = useState<string[]>(() => leggiNascoste(cfg.sezione));
  const [messaggio, setMessaggio] = useState("");
  const [ricerca, setRicerca] = useState("");
  // Colonna in cui cercare ("" = tutte)
  const [colonnaRicerca, setColonnaRicerca] = useState("");
  // Ricerca dentro i materiali dei documenti (es. quale DDT contiene un raccordo): id del documento → righe trovate
  // Seconda barra di ricerca (metà destra), si combina con quella normale
  const [ricercaMateriale, setRicercaMateriale] = useState("");
  const neiMateriali = !!cfg.righe && ricercaMateriale.trim().length >= 2;
  const [trovatiNeiMateriali, setTrovatiNeiMateriali] = useState<Map<number, string[]> | null>(null);
  const [cercaMateriali, setCercaMateriali] = useState("");
  useEffect(() => {
    const testo = ricercaMateriale.trim();
    if (!neiMateriali || testo.length < 2) { setTrovatiNeiMateriali(null); setCercaMateriali(""); return; }
    let attivo = true;
    setCercaMateriali("Cerco nei materiali…");
    const t = window.setTimeout(async () => {
      const { tabella, campo } = cfg.righe!;
      const parole = testo.replace(/[%_,()]/g, " ").split(/\s+/).filter(Boolean);
      const ddt = cfg.sezione === "ddt_acquisto";
      const cerca = async (conOriginali: boolean) => {
        const campi = ["descrizione", ...(conOriginali ? ["descrizione_originale"] : [])];
        const codici = ["codice_barre", ...(conOriginali ? ["codice_originale"] : [])];
        const sel = `${campo}, descrizione, codice_barre${conOriginali ? ", codice_originale" : ""}`;
        // Tutte le parole nella descrizione (anche quella scritta dal fornitore), oppure il testo nel codice
        const perDescrizione = campi.map((c) => parole.reduce((q, w) => q.ilike(c, `%${w}%`), supabase.from(tabella).select(sel).limit(3000)));
        const perCodice = codici.map((c) => supabase.from(tabella).select(sel).ilike(c, `%${testo.replace(/[%_]/g, "")}%`).limit(3000));
        return Promise.all([...perDescrizione, ...perCodice]);
      };
      let risposte = await cerca(ddt);
      if (ddt && risposte.some((r) => r.error)) risposte = await cerca(false);
      if (!attivo) return;
      const errore = risposte.find((r) => r.error)?.error;
      if (errore) { setCercaMateriali("Errore: " + errore.message); return; }
      const mappa = new Map<number, string[]>();
      for (const r of risposte) for (const x of (r.data ?? []) as unknown as Record<string, unknown>[]) {
        const id = Number(x[campo]);
        const voce = [x.codice_originale ?? x.codice_barre, x.descrizione].filter(Boolean).join(" ");
        const lista = mappa.get(id) ?? [];
        if (!lista.includes(voce)) lista.push(voce);
        mappa.set(id, lista);
      }
      setTrovatiNeiMateriali(mappa);
      setCercaMateriali("");
    }, 400);
    return () => { attivo = false; window.clearTimeout(t); };
  }, [ricercaMateriale, neiMateriali, cfg.righe, cfg.sezione]);
  const [galleria, setGalleria] = useState(false);
  // Richieste di intervento: a schede (come la bacheca compiti) oppure in tabella; si ricorda la scelta
  const [schedeRichieste, setSchedeRichieste] = useState(() => localStorage.getItem("richieste-vista") !== "tabella");
  const cambiaVistaRichieste = (schede: boolean) => { localStorage.setItem("richieste-vista", schede ? "schede" : "tabella"); setSchedeRichieste(schede); };
  const [categoriaRapida, setCategoriaRapida] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // Elenco: subito la copia salvata sul dispositivo, poi in sottofondo solo le righe cambiate
  // ("completo" riscarica tutto, es. dopo un'eliminazione definitiva)
  const carica = useCallback(async (completo = false) => {
    try {
      const salvate = completo ? null : await elencoSalvato(cfg.tabella, cfg.select);
      if (salvate) setRighe(salvate as Riga[]);
      const [tutte, { data: arch }] = await Promise.all([
        elencoAggiornato(cfg.tabella, cfg.select, completo) as Promise<Riga[]>,
        supabase.from("archivi").select("id, nome").eq("sezione", cfg.sezione).order("nome"),
      ]);
      setRighe(tutte);
      setCartelle(arch ?? []);
    } catch (e) {
      setMessaggio("Errore: " + (e as Error).message);
    }
  }, [cfg.tabella, cfg.sezione, cfg.select]);

  useEffect(() => {
    carica();
  }, [carica]);

  // Elenco sempre aggiornato su tutti i dispositivi: appena un record cambia (tempo reale di Supabase, script 0071),
  // quando l'app torna in primo piano e comunque ogni minuto (se il tempo reale non è attivo)
  useEffect(() => {
    let timer = 0;
    const aggiorna = (tutto = false) => { window.clearTimeout(timer); timer = window.setTimeout(() => carica(tutto), 700); };
    const canale = supabase.channel(`elenco-${cfg.tabella}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: cfg.tabella }, (p) => aggiorna(p.eventType === "DELETE"))
      .subscribe();
    const visibile = () => { if (document.visibilityState === "visible") aggiorna(); };
    document.addEventListener("visibilitychange", visibile);
    window.addEventListener("online", visibile);
    const ogni = window.setInterval(visibile, 60_000);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(ogni);
      document.removeEventListener("visibilitychange", visibile);
      window.removeEventListener("online", visibile);
      supabase.removeChannel(canale);
    };
  }, [carica, cfg.tabella]);

  // Indirizzo con "?apri=ID" (es. toccando una notifica): si apre la scheda di quel record
  useEffect(() => {
    const apriDaIndirizzo = () => {
      const [percorso, query] = location.hash.split("?");
      const parametri = new URLSearchParams(query ?? "");
      // "?nuovo=1" (es. "Nuovo rapportino" nel menu o in "Vai a…"): si apre subito la scheda vuota
      if (parametri.has("nuovo")) {
        history.replaceState(null, "", location.pathname + location.search + percorso);
        // Nuovo già compilato (es. "Duplica preventivo"): i valori arrivano da sessionStorage
        let extra: Record<string, unknown> = {};
        try {
          extra = JSON.parse(sessionStorage.getItem(`nuovo:${cfg.tabella}`) ?? "{}") ?? {};
          sessionStorage.removeItem(`nuovo:${cfg.tabella}`);
        } catch { /* niente */ }
        if (puo(cfg.sezione, "creare")) { setScheda(null); window.setTimeout(() => apriNuovo(extra), 0); }
        return;
      }
      // "?dafornitore=1" (dalla bacheca compiti): si apre subito la scelta delle offerte dei fornitori
      if (parametri.has("dafornitore") && cfg.sezione === "preventivi") {
        history.replaceState(null, "", location.pathname + location.search + percorso);
        setDaCompito({ compito: Number(parametri.get("compito")) || null, cliente: Number(parametri.get("cliente")) || null });
        if (puo(cfg.sezione, "creare")) setDaFornitore(true);
        return;
      }
      const id = parametri.get("apri");
      if (!id) return;
      history.replaceState(null, "", location.pathname + location.search + percorso);
      supabase.from(cfg.tabella).select(cfg.select ?? "*").eq("id", Number(id)).maybeSingle().then(({ data }) => {
        if (!data) return setMessaggio("Il documento non è più disponibile");
        const r = { ...(data as unknown as Record<string, unknown>) };
        for (const [k, v] of Object.entries(r)) if (v && typeof v === "object" && "nome" in v) r[k] = (v as { nome: unknown }).nome;
        setScheda(r);
        // Record appena creato (es. preventivo duplicato): si aggiorna anche l'elenco
        if (!righeRef.current.some((x) => Number(x.id) === Number(id))) carica(true);
      });
    };
    apriDaIndirizzo();
    window.addEventListener("hashchange", apriDaIndirizzo);
    return () => window.removeEventListener("hashchange", apriDaIndirizzo);
  }, [cfg.tabella, cfg.select, carica]);

  // Arrivo dalle richieste di intervento: nuovo rapportino già compilato, oppure il rapportino collegato
  useEffect(() => {
    if (cfg.sezione !== "rapporti") return;
    const nuovo = sessionStorage.getItem("nuovo-rapporto");
    const daAprire = sessionStorage.getItem("apri-rapporto");
    sessionStorage.removeItem("nuovo-rapporto");
    sessionStorage.removeItem("apri-rapporto");
    if (nuovo) {
      try { apriNuovo(JSON.parse(nuovo)); } catch { /* dati non validi */ }
    } else if (daAprire) {
      supabase.from(cfg.tabella).select(cfg.select ?? "*").eq("id", Number(daAprire)).single().then(({ data }) => {
        if (!data) return;
        const r = { ...(data as unknown as Record<string, unknown>) };
        for (const [k, v] of Object.entries(r)) if (v && typeof v === "object" && "nome" in v) r[k] = (v as { nome: unknown }).nome;
        setScheda(r);
      });
    }
  }, [cfg.sezione]); // eslint-disable-line react-hooks/exhaustive-deps

  const salvaNascoste = (n: string[]) => {
    setNascoste(n);
    try {
      localStorage.setItem(chiaveLayout(cfg.sezione), JSON.stringify(n));
    } catch {
      /* archiviazione locale non disponibile */
    }
  };

  const nelCestino = vista.tipo === "cestino";
  const aSchede = cfg.sezione === "richieste" && schedeRichieste && !nelCestino;
  // Memorizzati: la griglia ricalcola filtri e ordinamento solo quando cambiano davvero
  const idArchivio = vista.tipo === "archivio" ? vista.id : null;
  const rapida = vista.tipo === "rapida" ? cfg.visteRapide?.[vista.indice] : undefined;
  const righeVista = useMemo(
    () => righe.filter((r) =>
      nelCestino ? !!r.eliminato_il
        : !r.eliminato_il && (idArchivio === null || r.archivio_id === idArchivio) && (!rapida || rapida.filtro(r)),
    ),
    [righe, nelCestino, idArchivio, rapida],
  );
  // Materiali: pulsanti rapidi per categoria (se manca quella salvata vale quella proposta dalla descrizione)
  const categoriaDiRiga = (r: Riga) => String(r.categoria || categoriaDa(r.descrizione));
  const conteggiCategorie = useMemo(() => {
    const conta = new Map<string, number>();
    if (cfg.sezione === "materiali") for (const r of righeVista) {
      const c = categoriaDiRiga(r);
      conta.set(c, (conta.get(c) ?? 0) + 1);
    }
    return conta;
  }, [cfg.sezione, righeVista]);
  // Pillole (es. categoria degli impianti): il valore scelto filtra il campo indicato
  const [pillola, setPillola] = useState("");
  const conteggiPillole = useMemo(() => {
    const conta = new Map<string, number>();
    if (cfg.pillole) for (const r of righeVista) { const v = String(r[cfg.pillole.campo] ?? ""); conta.set(v, (conta.get(v) ?? 0) + 1); }
    return conta;
  }, [cfg.pillole, righeVista]);
  const righeFiltrate = useMemo(
    () => {
      let r = categoriaRapida ? righeVista.filter((x) => categoriaDiRiga(x) === categoriaRapida) : righeVista;
      if (cfg.pillole && pillola) r = r.filter((x) => String(x[cfg.pillole!.campo] ?? "") === pillola);
      if (neiMateriali && trovatiNeiMateriali) r = r.filter((x) => trovatiNeiMateriali.has(x.id));
      return r;
    },
    [righeVista, categoriaRapida, pillola, cfg.pillole, neiMateriali, trovatiNeiMateriali], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Senza il permesso "Totali" le colonne con totali e importi non compaiono (né nella griglia né nell'esportazione Excel)
  const colonne = useMemo(() => {
    const base = senzaPrezzi(cfg.colonne, vedePrezzi).filter((c) => !nascoste.includes(c.chiave));
    if (!neiMateriali || !trovatiNeiMateriali) return base;
    // Colonna in più con i materiali trovati nel documento
    const trovato = { chiave: "_materiale_trovato", titolo: "Materiale trovato", larghezza: 320, classe: "cella-trovato",
      valore: (r: Record<string, unknown>) => (trovatiNeiMateriali.get(Number(r.id)) ?? []).join(" · ") };
    return [base[0], trovato, ...base.slice(1)] as typeof base;
  }, [cfg.colonne, nascoste, vedePrezzi, neiMateriali, trovatiNeiMateriali]);
  const rigaSel = righeVista.find((r) => r.id === selezionata);
  // Nome leggibile nelle conferme: il cliente o la descrizione invece, per esempio, della data
  const colonnaNome = cfg.colonne.find((c) => /nome|fornitore|cliente|descrizione|impianto/i.test(c.chiave)) ?? cfg.colonne[0];
  const nomeDi = (r: Riga) => String(r[colonnaNome.chiave] ?? r[cfg.colonne[0].chiave] ?? "");

  const aggiorna = async (id: number, campi: Record<string, unknown>, azione: string, nome: string) => {
    const { error } = await supabase.from(cfg.tabella).update(campi).eq("id", id);
    if (error) {
      setMessaggio("Errore: " + error.message);
      return false;
    }
    await registra(`${cfg.sezione}_${azione}`, { id, nome });
    await carica();
    return true;
  };

  // Propone la categoria a tutti i materiali che non ne hanno una: quelle già scelte non cambiano
  const assegnaCategorie = async () => {
    const senza = righe.filter((r) => !r.categoria);
    if (!senza.length) return setMessaggio("Tutti i materiali hanno già una categoria.");
    if (!confirm(`Assegnare la categoria a ${senza.length} materiali in base alla descrizione?\n\nQuelli incerti finiscono in "Da controllare". Le categorie si possono cambiare in ogni scheda.`)) return;
    const gruppi = new Map<string, number[]>();
    for (const r of senza) {
      const c = categoriaDa(r.descrizione);
      gruppi.set(c, [...(gruppi.get(c) ?? []), r.id]);
    }
    let fatti = 0;
    for (const [categoria, ids] of gruppi) {
      for (let i = 0; i < ids.length; i += 200) {
        const parte = ids.slice(i, i + 200);
        const { error } = await supabase.from(cfg.tabella).update({ categoria }).in("id", parte);
        if (error) return setMessaggio(`Errore: ${error.message} (assegnati ${fatti} su ${senza.length})`);
        fatti += parte.length;
        setMessaggio(`Assegnazione categorie… ${fatti} di ${senza.length}`);
      }
    }
    await registra("materiali_categorie_assegnate", { quanti: fatti });
    setMessaggio(`Categorie assegnate a ${fatti} materiali. I dubbi sono in Filtri → Categorie da controllare.`);
    carica();
  };

  const spostaNelCestino = async (r: Riga) => {
    if (!confirm(`Eliminare "${nomeDi(r)}"?\n\nVerrà spostato nel Cestino (Azioni → Cestino), da dove si può ripristinare. ` +
      "I documenti già fatti (es. rapporti di intervento) restano invariati e non verrà più proposto nelle nuove schede.")) return;
    if (await aggiorna(r.id, { eliminato_il: new Date().toISOString() }, "eliminato", nomeDi(r))) {
      setSelezionata(null);
      setScheda(null);
      return true;
    }
    return false;
  };

  const ripristina = async (r: Riga) => {
    if (await aggiorna(r.id, { eliminato_il: null }, "ripristinato", nomeDi(r))) setSelezionata(null);
  };

  const eliminaDefinitivo = async (r: Riga) => {
    if (!confirm(`Eliminare definitivamente "${nomeDi(r)}"? L'operazione non si può annullare.\n\n` +
      "I documenti collegati (es. rapporti di intervento) perderanno il riferimento. Se vuoi solo toglierlo dagli elenchi, lascialo nel Cestino.")) return;
    const { error } = await supabase.from(cfg.tabella).delete().eq("id", r.id);
    if (error) return setMessaggio("Errore: " + error.message);
    await registra(`${cfg.sezione}_eliminato_definitivamente`, { id: r.id, nome: nomeDi(r) });
    setSelezionata(null);
    carica(true);
  };

  // Più righe spuntate insieme: nel Cestino, ripristino, eliminazione definitiva
  const suSpuntate = async (azione: "cestino" | "ripristina" | "definitivo") => {
    const elenco = selezionate;
    if (!elenco.length) return;
    const n = elenco.length === 1 ? `"${nomeDi(elenco[0])}"` : `${elenco.length} elementi`;
    const domanda = {
      cestino: `Eliminare ${n}?\n\nVerranno spostati nel Cestino (Azioni → Cestino), da dove si possono ripristinare.`,
      ripristina: `Ripristinare ${n} dal Cestino?`,
      definitivo: `Eliminare DEFINITIVAMENTE ${n}? L'operazione non si può annullare.\n\nI documenti collegati perderanno il riferimento.`,
    }[azione];
    if (!confirm(domanda)) return;
    const ids = elenco.map((r) => r.id);
    for (let i = 0; i < ids.length; i += 200) {
      const parte = ids.slice(i, i + 200);
      const { error } = azione === "definitivo"
        ? await supabase.from(cfg.tabella).delete().in("id", parte)
        : await supabase.from(cfg.tabella).update({ eliminato_il: azione === "cestino" ? new Date().toISOString() : null }).in("id", parte);
      if (error) { setMessaggio("Errore: " + error.message); carica(); return; }
    }
    const fatto = { cestino: "eliminato", ripristina: "ripristinato", definitivo: "eliminato_definitivamente" }[azione];
    await registra(`${cfg.sezione}_${fatto}`, { id: ids, nomi: elenco.slice(0, 50).map(nomeDi) });
    setMessaggio(`${elenco.length === 1 ? "1 elemento" : `${elenco.length} elementi`} ${{ cestino: "spostati nel Cestino", ripristina: "ripristinati", definitivo: "eliminati definitivamente" }[azione]}`);
    setSelezionata(null);
    carica(azione === "definitivo");
  };

  const spostaInArchivio = async (r: Riga, archivio: Cartella | null) => {
    if (await aggiorna(r.id, { archivio_id: archivio?.id ?? null }, "spostato", nomeDi(r))) {
      setScheda(null);
      setMessaggio(archivio ? `"${nomeDi(r)}" spostato in ${archivio.nome}` : `"${nomeDi(r)}" tolto dall'archivio`);
    }
  };

  const nuovoArchivio = async () => {
    const nome = prompt("Nome del nuovo archivio:")?.trim();
    if (!nome) return;
    const { data, error } = await supabase.from("archivi").insert({ sezione: cfg.sezione, nome }).select("id, nome").single();
    if (error) return setMessaggio("Errore: " + error.message);
    await carica();
    setVista({ tipo: "archivio", ...data });
  };

  const eliminaArchivio = async (a: Cartella) => {
    if (!confirm(`Eliminare l'archivio "${a.nome}"? I record contenuti restano nell'elenco completo.`)) return;
    const { error } = await supabase.from("archivi").delete().eq("id", a.id);
    if (error) return setMessaggio("Errore: " + error.message);
    setVista({ tipo: "tutti" });
    carica();
  };

  const esporta = async () => {
    const intestazione = colonne.map((c) => ({ value: c.excel, fontWeight: "bold" as const }));
    const dati = visibili.map((r) => colonne.map((c) => ({ type: String, value: testo(r[c.chiave]) })));
    await writeXlsxFile([intestazione, ...dati], { fileName: `${cfg.titolo}.xlsx` });
    await registra(`${cfg.sezione}_esportato`, { righe: visibili.length });
  };

  const stampa = () => {
    const finestra = window.open("", "_blank");
    if (!finestra) return setMessaggio("Errore: il browser ha bloccato la finestra di stampa");
    const esc = (v: unknown) => testo(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    finestra.document.write(`<!doctype html><html lang="it"><head><meta charset="utf-8"><title>${esc(cfg.titolo)}</title>
      <style>body{font:11px Arial,sans-serif;margin:16px}h1{font-size:16px;margin:0 0 8px}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #bbb;padding:3px 5px;text-align:left;vertical-align:top}
      th{background:#eee}@page{size:landscape;margin:10mm}${stileRiservato}</style></head><body>
      ${intestazioneRiservata(esc(titoloVista))}<table><thead><tr>${colonne.filter((c) => c.tipo !== "immagine" && c.tipo !== "miniatura").map((c) => `<th>${esc(c.titolo)}</th>`).join("")}</tr></thead>
      <tbody>${visibili.map((r) => `<tr>${colonne.filter((c) => c.tipo !== "immagine" && c.tipo !== "miniatura").map((c) => `<td${["euro", "numero", "percentuale"].includes(c.tipo ?? "") ? ' style="text-align:right;white-space:nowrap"' : ""}>${esc(mostraValore(c, r))}</td>`).join("")}</tr>`).join("")}</tbody></table>
      <script>window.onload=()=>{const i=document.querySelector("img");if(i&&!i.complete){i.onload=i.onerror=()=>window.print()}else window.print()}</script></body></html>`);
    finestra.document.close();
  };

  // Importazione dall'export Excel del programma originale: aggiorna i record esistenti (stesso nome), aggiunge i nuovi
  const importa = async (file: File) => {
    setMessaggio("Lettura del file…");
    try {
      const celle = await readXlsxFile(file);
      const indiceIntestazione = celle.findIndex((r) => r.some((v) => cfg.colonne.some((c) => normalizza(c.excel) === normalizza(v))));
      if (indiceIntestazione < 0) throw new Error("Il file non contiene le colonne attese");
      const intestazione = celle[indiceIntestazione].map(normalizza);
      // Colonne della griglia + colonne aggiuntive che possono esserci nell'export (es. Ora inizio)
      const colonneImport = [
        ...cfg.colonne.filter((c) => c.tipo !== "immagine" && c.tipo !== "miniatura" && !c.calcolata)
          .map((c) => ({ chiave: c.chiave, excel: [c.excel], tipo: c.tipo as string | undefined, extra: false })),
        ...(cfg.importaExtra ?? []).map((e) => ({ chiave: e.chiave, excel: e.excel, tipo: e.tipo as string | undefined, extra: true })),
      ];
      const mappa = colonneImport
        .map((c) => ({ ...c, i: intestazione.findIndex((h) => c.excel.some((x) => normalizza(x) === h)) }))
        .filter((m) => m.i >= 0);

      // Valori ammessi per i campi a scelta (valori sconosciuti vengono lasciati vuoti)
      const ammessi: Record<string, Set<string>> = {};
      for (const c of cfg.campi.filter((c) => c.opzioniDa)) {
        const { data } = await supabase.from(c.opzioniDa!).select("nome");
        ammessi[c.chiave] = new Set((data ?? []).map((o) => o.nome));
      }

      const chiavi = Array.isArray(cfg.chiaveImport) ? cfg.chiaveImport : [cfg.chiaveImport];
      const chiaveDi = (o: Record<string, unknown>) => chiavi.map((k) => normalizza(o[k])).join("|");
      const colonnaDi = (k: string) => cfg.colonne.find((c) => c.chiave === k);

      const record = celle
        .slice(indiceIntestazione + 1)
        .map((r) => {
          const o: Record<string, string | null> = {};
          for (const m of mappa) {
            const v = r[m.i];
            // Le colonne aggiuntive vuote non cancellano valori ricavati da altre colonne
            if (m.extra && vuoto(v)) continue;
            // Ora contenuta nella data (es. 19/10/2026 18:30) → ora inizio/fine, come nell'agenda originale
            const oraIn = colonnaDi(m.chiave)?.oraIn;
            const ora = v instanceof Date ? oraExcel(v) : null;
            if (oraIn && ora && ora !== "00:00") for (const k of oraIn) (o as Record<string, unknown>)[k] = ora;
            const tipo = m.tipo;
            (o as Record<string, unknown>)[m.chiave] =
              tipo === "data" ? dataExcel(v)
              : tipo === "ora" ? oraExcel(v)
              : tipo === "booleano" ? v === 1 || v === true || ["1", "si", "sì", "true", "vero"].includes(normalizza(v))
              : tipo === "euro" ? (vuoto(v) || isNaN(Number(v)) ? 0 : Math.round(Number(v) * 10000) / 10000)
              : tipo === "numero" || tipo === "percentuale" ? (vuoto(v) || isNaN(Number(String(v).replace(",", "."))) ? 0 : Number(String(v).replace(",", ".")))
              : vuoto(v) ? null : String(v).trim();
            if (ammessi[m.chiave] && o[m.chiave] && !ammessi[m.chiave].has(o[m.chiave]!)) o[m.chiave] = null;
          }
          return o;
        })
        .filter((o) => chiavi.some((k) => !vuoto(o[k])));

      const esistenti = new Map(righe.map((r) => [chiaveDi(r), r]));
      const idEsistente = new Map(record.map((o) => [o, esistenti.get(chiaveDi(o))?.id]));

      // Colonne collegate (es. Cliente): il nome viene trasformato nell'id del record collegato
      let nonTrovati = 0;
      for (const c of cfg.colonne.filter((c) => c.riferimento && mappa.some((m) => m.chiave === c.chiave))) {
        const collegati = await leggiTutto(c.riferimento!.tabella, "id, nome");
        const perNome = new Map(collegati.map((r) => [normalizza(r.nome), r.id]));
        // Nomi non presenti: si propone di crearli, per non perdere il collegamento
        const mancanti = [...new Map(record
          .map((o) => o[c.chiave])
          .filter((nome): nome is string => !!nome && !perNome.has(normalizza(nome)))
          .map((nome) => [normalizza(nome), nome.trim()])).values()];
        if (mancanti.length && confirm(
          `${mancanti.length} nomi della colonna "${c.titolo}" non sono presenti in ${c.riferimento!.tabella}:\n` +
          mancanti.slice(0, 15).join("\n") + (mancanti.length > 15 ? "\n…" : "") +
          `\n\nVuoi crearli automaticamente?`,
        )) {
          const { data, error } = await supabase.from(c.riferimento!.tabella).insert(mancanti.map((nome) => ({ nome }))).select("id, nome");
          if (error) throw error;
          for (const r of data ?? []) perNome.set(normalizza(r.nome), r.id);
        }
        for (const o of record) {
          const nome = o[c.chiave];
          const id = nome ? perNome.get(normalizza(nome)) : undefined;
          if (nome && id === undefined) nonTrovati++;
          (o as Record<string, unknown>)[c.riferimento!.campo] = id ?? null;
          delete o[c.chiave];
        }
      }

      const nuovi = record.filter((o) => idEsistente.get(o) === undefined);
      const daAggiornare = record.filter((o) => idEsistente.get(o) !== undefined);
      const avviso = nonTrovati ? `\n\nAttenzione: ${nonTrovati} righe fanno riferimento a nomi non presenti in anagrafica e resteranno senza collegamento.` : "";

      if (!confirm(`Trovate ${record.length} righe nel file:\n• ${nuovi.length} nuove da aggiungere\n• ${daAggiornare.length} già presenti da aggiornare${avviso}\n\nProcedere?`)) {
        setMessaggio("");
        return;
      }

      for (let i = 0; i < nuovi.length; i += 500) {
        setMessaggio(`Importazione… ${i} / ${nuovi.length}`);
        const { error } = await supabase.from(cfg.tabella).insert(nuovi.slice(i, i + 500));
        if (error) throw error;
      }
      for (const [n, o] of daAggiornare.entries()) {
        if (n % 50 === 0) setMessaggio(`Aggiornamento… ${n} / ${daAggiornare.length}`);
        const { error } = await supabase.from(cfg.tabella).update(o).eq("id", idEsistente.get(o)!);
        if (error) throw error;
      }
      await registra(`${cfg.sezione}_importato`, { file: file.name, nuovi: nuovi.length, aggiornati: daAggiornare.length });
      setMessaggio(`Importazione completata: ${nuovi.length} aggiunti, ${daAggiornare.length} aggiornati`);
      carica();
    } catch (e) {
      setMessaggio("Errore: " + (e as Error).message);
    }
  };

  const voce = (Icona: typeof RefreshCw, colore: string, etichetta: string, azione: () => void, abilitata = true, freccia = false) =>
    abilitata && (
      <button
        key={etichetta}
        onClick={(e) => {
          if (freccia) {
            e.stopPropagation();
            setMenu(menu === "tabella" ? "azioni" : "tabella");
            return;
          }
          setMenu("");
          azione();
        }}
      >
        <Icona size={22} strokeWidth={1.6} color={colore} />
        <span>{etichetta}</span>
        {freccia && <ChevronRight size={14} className="freccia-sotto" />}
      </button>
    );

  const titoloVista =
    vista.tipo === "cestino" ? `${cfg.titolo} - Cestino`
    : vista.tipo === "archivio" ? `${cfg.titolo} - ${vista.nome}`
    : rapida ? `${cfg.titolo} - ${rapida.nome}` : cfg.titolo;

  const IconaSezione = ICONE[cfg.sezione];
  return (
    <div className="pagina-archivio" onClick={() => menu && setMenu("")}>
      <div className="testata">
        <h1>{IconaSezione && <span className="icona-titolo"><IconaSezione size={20} strokeWidth={2} /></span>}{titoloVista}</h1>
        <div className="ricerca">
          <select value={colonnaRicerca} onChange={(e) => setColonnaRicerca(e.target.value)} title="Colonna in cui cercare">
            <option value="">Tutte le colonne</option>
            {colonne.filter((c) => c.tipo !== "immagine" && c.tipo !== "miniatura" && c.tipo !== "booleano").map((c) => (
              <option key={c.chiave} value={c.chiave}>{c.titolo}</option>
            ))}
          </select>
          <label>
            <Search size={16} />
            <input
              type="search"
              placeholder={colonnaRicerca ? `Cerca in "${colonne.find((c) => c.chiave === colonnaRicerca)?.titolo ?? ""}"…` : "Cerca in tutte le colonne…"}
              value={ricerca}
              onChange={(e) => setRicerca(e.target.value)}
            />
          </label>
          <MicDettatura onTesto={setRicerca} />
          {cfg.righe && (
            <label className="ricerca-materiale" title="Cerca un materiale dentro i documenti (descrizione, descrizione del fornitore, codice). Si combina con la ricerca a sinistra.">
              <PackageSearch size={16} />
              <input type="search" value={ricercaMateriale} onChange={(e) => setRicercaMateriale(e.target.value)}
                placeholder={`Materiale dentro ${cfg.sezione === "ddt_acquisto" ? "i DDT" : cfg.sezione === "rapporti" ? "i rapportini" : cfg.sezione === "preventivi" ? "i preventivi" : "i documenti"}…`} />
            </label>
          )}
        </div>
        <div className="pulsanti" onClick={(e) => e.stopPropagation()}>
          {cfg.sezione === "richieste" && !nelCestino && (
            <>
              <button className={`btn giallo${schedeRichieste ? " attivo" : ""}`} onClick={() => cambiaVistaRichieste(true)}>Schede</button>
              <button className={`btn giallo${schedeRichieste ? "" : " attivo"}`} onClick={() => cambiaVistaRichieste(false)}>Tabella</button>
            </>
          )}
          {cfg.galleria && (
            telefono ? (
              // Telefono: un solo pulsante che passa da Galleria a Tabella (meno spazio)
              <button className="btn giallo attivo" onClick={() => setGalleria(!galleria)} title={galleria ? "Passa all'elenco" : "Passa alla galleria di foto"}>
                {galleria ? "Elenco" : "Galleria"}
              </button>
            ) : (
              <>
                <button className={`btn giallo${galleria ? " attivo" : ""}`} onClick={() => setGalleria(true)}>Galleria</button>
                <button className={`btn giallo${galleria ? "" : " attivo"}`} onClick={() => setGalleria(false)}>Tabella</button>
              </>
            )
          )}
          {cfg.sezione === "spese_aziendali" && !nelCestino && (
            <button className="btn blu" onClick={() => setDocumentiSpese(true)} title="PDF, Excel o foto da cui ricavare le spese">📎 Carica file</button>
          )}
          {cfg.sezione === "ddt_acquisto" && !nelCestino && vedePrezzi && puo(cfg.sezione, "creare") && (
            <button className="btn blu" onClick={() => setImportaPdf(true)} title="Legge il DDT dal PDF del fornitore">Da PDF</button>
          )}
          {cfg.sezione === "preventivi" && !nelCestino && puo(cfg.sezione, "creare") && (
            <><button className="btn arancio" onClick={() => { location.hash = "#/preventivo-guidato"; }} title="Preventivo a ambienti: elettrico o idraulico">⚡ Guidato</button>
            <button className="btn blu" onClick={() => { location.hash = "#/preventivo-impaginato"; }} title="Preventivo scritto a testo, impaginato con logo e piè di pagina">📄 Impaginato</button>
            <button className="btn blu" onClick={() => setDaFornitore(true)} title="Converte un'offerta di un fornitore (mail o PDF) in un nuovo preventivo con i suoi materiali">📥 Da fornitore</button></>
          )}
          {puo(cfg.sezione, "creare") && !nelCestino && (
            <button className="btn blu" onClick={() => apriNuovo()}>Nuovo</button>
          )}
          <div className="tendina">
            <button className="btn verde" onClick={() => setMenu(menu ? "" : "azioni")}>Azioni <span className="punta">⌵</span></button>
            {(menu === "azioni" || menu === "tabella") && (
              <div className="voci con-icone">
                {voce(RefreshCw, "#b59b1b", "Aggiorna", () => carica(true))}
                {cfg.sezione === "materiali" && voce(Filter, "#3a7dc0", "Assegna categorie automatiche", assegnaCategorie, profilo?.ruolo === "admin")}
                {cfg.sezione === "materiali" && voce(Database, "#8e44ad", "Riordina descrizioni", () => setRiordina(true), !nelCestino && profilo?.ruolo === "admin")}
                {cfg.sezione === "materiali" && voce(Database, "#c0392b", "Unisci articoli doppi", () => setUnisciDoppi(true), !nelCestino && profilo?.ruolo === "admin")}
                {voce(Sheet, "#4a8a3a", "Tabella", () => {}, true, true)}
                {["rapporti", "preventivi", "ddt_acquisto", "scadenziario", "richieste"].includes(cfg.sezione) && voce(Database, "#d9822b", "Importa da ReportOne (file .json)", () => setImportaReportOne(true),
                  !nelCestino && profilo?.ruolo === "admin")}
                {cfg.sezione === "rapporti" && voce(Database, "#3a7dc0", "ReportOne: confronta e importa (.csv)", () => setConfronta(true), !nelCestino && profilo?.ruolo === "admin")}
                {cfg.sezione === "impianti" && voce(Database, "#8e44ad", "Cataloga dai vecchi rapportini", () => setImpiantiStorico(true), !nelCestino && profilo?.ruolo === "admin")}
                {voce(FileDown, "#3a8a3a", "Esporta", esporta, puo(cfg.sezione, "esportare"))}
                {voce(Printer, "#444", "Stampa", stampa, puo(cfg.sezione, "esportare"))}
                {cfg.sezione === "richieste" && rigaSel && !["Completata", "Annullata"].includes(String(rigaSel.stato)) && voce(UserCheck, "#8e44ad", `Prendi in carico "${nomeDi(rigaSel)}"`,
                  () => { prendiInCarico(rigaSel).then((ok) => { if (ok) carica(); }); })}
                {cfg.sezione === "rapporti" && !nelCestino && (selezionate.length > 0 || rigaSel) && voce(FileOutput, "#e6511a",
                  selezionate.length > 0 ? `DDT per Easy Fatt dei ${selezionate.length === 1 ? "rapportino spuntato" : `${selezionate.length} rapportini spuntati`}` : `DDT per Easy Fatt del rapportino ${rigaSel?.numero ?? ""}`,
                  () => ddtEasyfattDaRapporti((selezionate.length ? selezionate : [rigaSel!]).map((r) => Number(r.id)))
                    // Se il file non parte, il motivo si vede subito (non solo nella riga dei messaggi)
                    .then((m) => { setMessaggio(m); if (!m.startsWith("File")) alert(m); })
                    .catch((e) => { const m = "Errore nel DDT per Easy Fatt: " + (e as Error).message; setMessaggio(m); alert(m); }))}
                {cfg.sezione === "materiali" && !nelCestino && voce(ImageIcon, "#0e7c86", "Trova foto mancanti (in serie)", () => setTrovaFoto(true), puo("materiali", "modificare"))}
                {cfg.sezione === "materiali" && selezionate.length > 0 && voce(QrCode, "#123b45", `Etichette QR dei materiali spuntati (${selezionate.length})`,
                  () => stampaEtichette(selezionate).catch((e) => setMessaggio("Errore: " + (e as Error).message)))}
                {cfg.sezione === "materiali" && !selezionate.length && rigaSel && voce(QrCode, "#123b45", `Etichetta QR di "${nomeDi(rigaSel)}"`,
                  () => stampaEtichette([rigaSel]).catch((e) => setMessaggio("Errore: " + (e as Error).message)))}
                {cfg.sezione === "materiali" && voce(QrCode, "#123b45", `Etichette QR dei materiali in elenco (${visibili.length})`, () => {
                  if (visibili.length > 48 && !confirm(`Stampare le etichette di ${visibili.length} materiali (${Math.ceil(visibili.length / 24)} fogli)?\nPer stamparne solo alcuni, filtra prima l'elenco (es. con la ricerca).`)) return;
                  stampaEtichette(visibili).catch((e) => setMessaggio("Errore: " + (e as Error).message));
                }, visibili.length > 0)}
                {selezionate.length > 0 ? (
                  <>
                    {!nelCestino && voce(Trash2, "#d9342b", `Elimina ${selezionate.length === 1 ? "lo spuntato" : `i ${selezionate.length} spuntati`}`, () => suSpuntate("cestino"), puo(cfg.sezione, "eliminare"))}
                    {nelCestino && voce(Undo2, "#3a7dc0", `Ripristina ${selezionate.length === 1 ? "lo spuntato" : `i ${selezionate.length} spuntati`}`, () => suSpuntate("ripristina"), puo(cfg.sezione, "eliminare"))}
                    {nelCestino && voce(Trash2, "#d9342b", `Elimina definitivamente ${selezionate.length === 1 ? "lo spuntato" : `i ${selezionate.length} spuntati`}`, () => suSpuntate("definitivo"), puo(cfg.sezione, "eliminare"))}
                  </>
                ) : (
                  <>
                    {!nelCestino && rigaSel && voce(Trash2, "#d9342b", `Elimina "${nomeDi(rigaSel)}"`, () => spostaNelCestino(rigaSel), puo(cfg.sezione, "eliminare"))}
                    {nelCestino && rigaSel && voce(Undo2, "#3a7dc0", "Ripristina", () => ripristina(rigaSel), puo(cfg.sezione, "eliminare"))}
                    {nelCestino && rigaSel && voce(Trash2, "#d9342b", "Elimina definitivamente", () => eliminaDefinitivo(rigaSel), puo(cfg.sezione, "eliminare"))}
                  </>
                )}
                {nelCestino
                  ? voce(Undo2, "#666", "Esci dal Cestino", () => setVista({ tipo: "tutti" }))
                  : voce(Trash2, "#666", "Cestino", () => setVista({ tipo: "cestino" }), puo(cfg.sezione, "eliminare"))}
                {menu === "tabella" && (
                  <div className="voci con-icone sottomenu" onClick={(e) => e.stopPropagation()}>
                    {voce(Columns3, "#3a7dc0", "Scegli colonne", () => setSceltaColonne(true))}
                    {voce(RotateCcw, "#666", "Ripristina colonne", () => salvaNascoste([]))}
                    {voce(FileUp, "#3a8a3a", "Importa da Excel", () => fileRef.current?.click(),
                      !nelCestino && puo(cfg.sezione, "creare") && puo(cfg.sezione, "modificare"))}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="tendina">
            <button className="btn verde" onClick={() => setMenu(menu === "archivi" ? "" : "archivi")}>Filtri <span className="punta">⌵</span></button>
            {menu === "archivi" && (
              <div className="voci con-icone">
                {voce(Folder, "#f5a623", "Elenco completo", () => setVista({ tipo: "tutti" }))}
                {cartelle.map((a) => voce(FolderOpen, "#f5a623", a.nome, () => setVista({ tipo: "archivio", ...a })))}
                {cfg.visteRapide?.map((v, i) => voce(Filter, "#3a7dc0", v.nome, () => setVista({ tipo: "rapida", indice: i })))}
                {voce(FolderPlus, "#3a7dc0", "Nuovo Archivio", nuovoArchivio, puo(cfg.sezione, "modificare"))}
                {vista.tipo === "archivio" &&
                  voce(Trash2, "#d9342b", `Elimina archivio "${vista.nome}"`, () => eliminaArchivio(vista), puo(cfg.sezione, "eliminare"))}
              </div>
            )}
          </div>
        </div>
      </div>

      <input ref={fileRef} type="file" accept=".xlsx" hidden onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) importa(f);
      }} />
      {messaggio && <p className={messaggio.startsWith("Errore") ? "errore" : "ok"}>{messaggio}</p>}

      {cfg.sezione === "richieste" && <BannerNotifiche />}
      {cfg.sezione === "materiali" && !nelCestino && (() => {
        // Articoli arrivati dai DDT di Drive da controllare (nuovi o senza foto)
        const n = righe.filter((r) => r.da_rivedere && !r.eliminato_il).length;
        const i = cfg.visteRapide?.findIndex((v) => v.nome.startsWith("Da rivedere")) ?? -1;
        if (!n || i < 0) return null;
        const attiva = vista.tipo === "rapida" && vista.indice === i;
        return (
          <div className="avviso-da-rivedere">
            <b>{n} {n === 1 ? "articolo da rivedere" : "articoli da rivedere"}</b> <span className="piccolo">nuovi arrivati dai DDT o senza foto: aggiungi la foto o correggili, poi premi "✓ Rivisto"</span>
            <button type="button" className="btn grigio piccolo-btn" onClick={() => setVista(attiva ? { tipo: "tutti" } : { tipo: "rapida", indice: i })}>{attiva ? "Mostra tutti" : "Mostra"}</button>
          </div>
        );
      })()}
      {cfg.sezione === "materiali" && <FiltriCategoria valore={categoriaRapida} onCambia={setCategoriaRapida} conteggi={conteggiCategorie} />}
      {cfg.pillole && (
        <div className="filtri-categoria pillole-sezione" role="group" aria-label="Categoria">
          <button type="button" className={pillola ? "" : "attiva"} aria-pressed={!pillola} onClick={() => setPillola("")}>
            Tutti <span className="conteggio-categoria">{righeVista.length.toLocaleString("it-IT")}</span>
          </button>
          {cfg.pillole.valori.map((v) => {
            const attiva = pillola === v.nome;
            const colore = v.colore ?? "var(--ottanio)";
            return (
              <button type="button" key={v.nome} className={attiva ? "attiva" : ""} aria-pressed={attiva} onClick={() => setPillola(attiva ? "" : v.nome)}
                style={attiva ? { background: colore, borderColor: colore, color: "#1b2b30" } : { borderColor: colore }}>
                {v.icona && <span aria-hidden>{v.icona}</span>} {v.nome}
                <span className="conteggio-categoria">{(conteggiPillole.get(v.nome) ?? 0).toLocaleString("it-IT")}</span>
              </button>
            );
          })}
        </div>
      )}

      {cfg.sezione === "clienti" && !nelCestino && <ProgettiDaSmistare puoModificare={puo("clienti", "modificare")} />}
      {cfg.sezione === "ddt_acquisto" && !nelCestino && (
        <DdtInArrivo onFinito={() => carica(true)} puoImportare={puo("ddt_acquisto", "creare") && puo("materiali", "creare")} onCorreggi={(v) => setScheda(v)} />
      )}
      {galleria && cfg.galleria && (
        <Galleria cfg={cfg} righe={visibili} archivio={cfg.sezione} onApri={(r) => setScheda(r)} />
      )}
      {neiMateriali && (
        <p className={cercaMateriali.startsWith("Errore") ? "errore" : "piccolo trovati-materiali"}>
          {cercaMateriali || `"${ricercaMateriale.trim()}" trovato in ${righeFiltrate.length} ${cfg.sezione === "ddt_acquisto" ? "DDT" : "documenti"}: i materiali trovati sono nella colonna "Materiale trovato".`}
        </p>
      )}
      {aSchede && <RichiesteSchede righe={visibili as never} onApri={(r) => setScheda(r as Riga)} onAggiorna={() => carica(true)} messaggio={setMessaggio} />}
      <div style={{ display: galleria || aSchede ? "none" : "contents" }}>
      <Griglia
        key={vista.tipo + (vista.tipo === "archivio" ? vista.id : vista.tipo === "rapida" ? vista.indice : "")}
        colonne={colonne}
        righe={righeFiltrate}
        selezionata={selezionata}
        onSeleziona={setSelezionata}
        onApri={(r) => setScheda(r)}
        onVisibili={setVisibili}
        ordineIniziale={rapida?.ordine ?? cfg.ordineIniziale}
        ricerca={ricerca}
        ricercaFurba={cfg.sezione === "materiali"}
        classeRiga={cfg.classeRiga}
        gruppoRiga={cfg.gruppoRiga}
        chiaveColonne={cfg.sezione}
        colonnaRicerca={colonnaRicerca}
        onSpunta={!nelCestino && puo(cfg.sezione, "modificare") ? spunta : undefined}
        selezionabile={!cfg.colonne.some((c) => c.somma)}
        onSelezionate={setSelezionate}
        azioniRiga={(r) => [
          { testo: "Apri", esegui: () => setScheda(r) },
          ...(cfg.sezione === "richieste" && !["Completata", "Annullata"].includes(String(r.stato))
            ? [{ testo: "Prendi in carico", esegui: () => { prendiInCarico(r).then((ok) => { if (ok) carica(); }); } }]
            : []),
          ...(puoWhatsapp && ["clienti", "fornitori"].includes(cfg.sezione) && (linkWhatsapp(r.cellulare) ?? linkWhatsapp(r.telefono))
            ? [{ testo: "Scrivi su WhatsApp", esegui: () => window.open((linkWhatsapp(r.cellulare) ?? linkWhatsapp(r.telefono))!, "_blank", "noopener") }]
            : []),
          ...(puo(cfg.sezione, "eliminare")
            ? nelCestino
              ? [
                  { testo: "Ripristina", esegui: () => ripristina(r) },
                  { testo: "Elimina definitivamente", pericolo: true, esegui: () => eliminaDefinitivo(r) },
                ]
              : [{ testo: "Elimina", pericolo: true, esegui: () => spostaNelCestino(r) }]
            : []),
        ]}
      />
      </div>

      {scheda && (
        <Scheda
          key={String(scheda.id ?? "nuovo")}
          cfg={cfg}
          valori={scheda}
          fotoVeloce={!!rapida?.fotoVeloce}
          cartelle={cartelle}
          nelCestino={nelCestino}
          onChiudi={() => setScheda(null)}
          onSalvato={(id) => {
            // Richiesta salvata: avviso sul telefono al tecnico scelto, o a tutti i tecnici se non è assegnata
            if (cfg.sezione === "richieste") avvisaRichiesta(id).then((m) => { if (m) setMessaggio(m); });
            // Rapportino salvato: controllo dei conti clienti oltre la soglia (avviso agli amministratori)
            if (cfg.sezione === "rapporti") controllaConti();
            // Preventivo nuovo nato da un compito della bacheca: il compito si collega al preventivo
            if (scheda?._compito_id && scheda.id === undefined) collegaCompito(Number(scheda._compito_id), id);
            // Rapportino creato da una richiesta di intervento: la richiesta diventa "Completata"
            if (scheda?._richiesta_id && scheda.id === undefined) {
              supabase.rpc("completa_richiesta", { p_richiesta: scheda._richiesta_id, p_rapporto: id })
                .then(({ error }) => setMessaggio(error ? "Rapportino salvato, ma la richiesta non è stata chiusa: " + error.message : "Rapportino salvato: la richiesta di intervento è stata completata"));
            }
            // Preventivi: la scheda resta aperta dopo "Salva" (uno nuovo si riapre come salvato, per i salvataggi successivi)
            if (cfg.restaApertaDopoSalva) {
              setSelezionata(id);
              carica();
              if (scheda?.id === undefined) {
                supabase.from(cfg.tabella).select(cfg.select ?? "*").eq("id", id).single().then(({ data }) => {
                  if (!data) return setScheda(null);
                  const r = { ...(data as unknown as Record<string, unknown>) };
                  for (const [k, v] of Object.entries(r)) if (v && typeof v === "object" && !Array.isArray(v) && "nome" in v) r[k] = (v as { nome: unknown }).nome;
                  setScheda(r as Riga);
                });
              }
              return;
            }
            // Nelle viste rapide (es. materiali senza foto) si passa subito all'articolo successivo
            const i = visibili.findIndex((r) => r.id === id);
            const successivo = rapida && i >= 0 ? visibili[i + 1] : undefined;
            setScheda(successivo ?? null);
            setSelezionata(successivo?.id ?? id);
            carica();
          }}
          onElimina={async () => {
            // Viste rapide (es. materiali senza foto): dopo l'eliminazione si passa al materiale successivo
            const i = visibili.findIndex((r) => r.id === scheda.id);
            const successivo = rapida && i >= 0 ? visibili[i + 1] : undefined;
            if (await spostaNelCestino(scheda as Riga) && successivo) { setScheda(successivo); setSelezionata(successivo.id); }
          }}
          onSposta={(a) => spostaInArchivio(scheda as Riga, a)}
          onRipristina={async () => { await ripristina(scheda as Riga); setScheda(null); }}
        />
      )}

      {documentiSpese && <DocumentiSpese onChiudi={() => setDocumentiSpese(false)} onSpeseCreate={() => carica(true)} />}
      {impiantiStorico && <ImpiantiDaStorico onChiudi={() => setImpiantiStorico(false)} onFinito={() => carica(true)} />}
      {riordina && <RiordinaDescrizioni onChiudi={() => setRiordina(false)} onFinito={() => carica(true)} />}
      {unisciDoppi && <UnisciDoppioni onChiudi={() => setUnisciDoppi(false)} onFinito={() => carica(true)} />}
      {confronta && <ConfrontaReportOne onChiudi={() => setConfronta(false)} onFinito={() => carica(true)} />}
      {importaReportOne && <ImportaReportOne onChiudi={() => setImportaReportOne(false)} onFinito={() => carica(true)} />}
      {trovaFoto && <TrovaFotoMancanti onChiudi={() => setTrovaFoto(false)} onFinito={() => carica(true)} />}
      {daFornitore && <ImportaPreventivoFornitore clienteId={daCompito.cliente} onChiudi={() => { setDaFornitore(false); setDaCompito({ compito: null, cliente: null }); }} onPronto={async (id) => {
        setDaFornitore(false);
        if (daCompito.compito) collegaCompito(daCompito.compito, id);
        setDaCompito({ compito: null, cliente: null });
        carica();
        // Si apre il preventivo appena creato (già salvato: c'è anche "Impagina preventivo")
        const { data } = await supabase.from(cfg.tabella).select(cfg.select ?? "*").eq("id", id).single();
        if (!data) return;
        const r = { ...(data as unknown as Record<string, unknown>) };
        for (const [k, v] of Object.entries(r)) if (v && typeof v === "object" && "nome" in v) r[k] = (v as { nome: unknown }).nome;
        setScheda(r);
      }} />}
      {importaPdf && <ImportaDdtPdf onChiudi={() => setImportaPdf(false)} onFinito={() => carica()} onCorreggi={(v) => { setImportaPdf(false); setScheda(v); }} />}
      {sceltaColonne && (
        <div className="velo" onMouseDown={() => setSceltaColonne(false)}>
          <div className="finestra stretta" onMouseDown={(e) => e.stopPropagation()}>
            <div className="finestra-titolo">Colonne visibili<button className="chiudi" onClick={() => setSceltaColonne(false)}>×</button></div>
            <div className="finestra-corpo elenco-colonne">
              {senzaPrezzi(cfg.colonne, vedePrezzi).filter((c) => !c.nascostaInElenco).map((c) => (
                <label key={c.chiave} className="interruttore">
                  <input
                    type="checkbox"
                    checked={!nascoste.includes(c.chiave)}
                    onChange={(e) => salvaNascoste(e.target.checked ? nascoste.filter((n) => n !== c.chiave) : [...nascoste, c.chiave])}
                  />
                  {c.titolo}
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Vista a schede con fotografia (es. Materiali → Galleria)
function Galleria({ cfg, righe, archivio, onApri }: {
  cfg: Archivio;
  righe: Riga[];
  archivio: string;
  onApri: (r: Riga) => void;
}) {
  const g = cfg.galleria!;
  const [quante, setQuante] = useState(120);
  const mostrate = righe.slice(0, quante);
  return (
    <div className="galleria" onScroll={(e) => {
      const el = e.currentTarget;
      if (el.scrollTop + el.clientHeight > el.scrollHeight - 300 && quante < righe.length) setQuante((q) => q + 120);
    }}>
      {mostrate.map((r) => (
        <button key={r.id} className="carta" onDoubleClick={() => onApri(r)} onClick={() => onApri(r)}>
          <div className="carta-foto">
            {typeof r[g.foto] === "string" && r[g.foto] ? <Miniatura percorso={r[g.foto] as string} archivio={archivio} /> : <span>Nessuna foto</span>}
          </div>
          <div className="carta-titolo">{String(r[g.titolo] ?? "")}</div>
          <div className="carta-dettagli">{g.dettagli(r)}</div>
        </button>
      ))}
    </div>
  );
}
