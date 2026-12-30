import { useCallback, useRef, useEffect, useLayoutEffect, useState, type FormEvent, type TextareaHTMLAttributes, type InputHTMLAttributes } from "react";
import { Camera, Image as ImageIcon, MapPin, PackagePlus, Truck, MessageCircle, Sparkles, ArrowDown, ArrowUp, Barcode, Mail, PencilLine, CircleMinus, CirclePlus, CreditCard, Maximize2, Minimize2, Minus, Phone, X, Split, FileClock, Receipt } from "lucide-react";
import { euro } from "./Griglia";
import { dataIso, dataIt, leggiTutto, registra, supabase, vuoto } from "../supabase";
import { useAuth } from "../auth";
import { ARCHIVI, type Archivio, type Campo } from "../archivi";
import type { Cartella } from "../pages/PaginaArchivio";
import GestioneElenco from "./GestioneElenco";
import { TestoConTecnici } from "./NomeTecnico";
import CampoDocumento from "./CampoDocumento";
import AggiungiDaDdt, { type MaterialeDaDdt } from "./AggiungiDaDdt";
import ImportaPreventivoFornitore from "./ImportaPreventivoFornitore";
import SceltaPreventivo, { SEPARATORE_RIF, testoRiferimento } from "./SceltaPreventivo";
import CampoVideo from "./CampoVideo";
import CampoImmagine, { immagineDa, Miniatura, riduci, urlFirmato } from "./CampoImmagine";
import { eUnitaEsterna, gasDaDescrizione, GAS_REFRIGERANTI, testoUnitaInterne } from "../clima";
import { applicaCorrezioni, impiantiDaRapportino } from "../impiantiAuto";
import { leggiCorrezioni } from "../impiantiIA";
import { dimenticaFoto, useFotoMateriali } from "../fotoMateriali";
import { dirittoPerCliente } from "../distanze";
import CercaMateriale from "./CercaMateriale";
import LettoreCodice from "./LettoreCodice";
import ModuliFotovoltaico, { pannelliDaSeriali, type Modulo } from "./ModuliFotovoltaico";
import FotoImpianto from "./FotoImpianto";
import MicDettatura from "./MicDettatura";
import MaterialiConsigliati from "./MaterialiConsigliati";
import { useIndietroChiude, useTelefono } from "../telefono";
import { senzaPrezzi } from "../prezzi";
import { linkWhatsapp } from "../whatsapp";
import Autocompleta from "./Autocompleta";
import ProgettiCliente from "./ProgettiCliente";
import DividiRapportino from "./DividiRapportino";
import { totaliDivisi } from "../dividiRapportino";
import InviaPreventivo, { type DatiInvio } from "./InviaPreventivo";
import { htmlImpaginato } from "../inviaPreventivo";
import type { PreventivoImpaginato as Impaginato, SoluzionePreventivo } from "../stampe";
import { aggiornaSoluzione, materialiDelPreventivo } from "../impaginatoRighe";

interface Props {
  cfg: Archivio;
  valori: Record<string, unknown>;
  onChiudi: () => void;
  onSalvato: (id: number) => void;
  onElimina: () => void;
  cartelle: Cartella[];
  nelCestino: boolean;
  onSposta: (archivio: Cartella | null) => void;
  // Ripristino dal Cestino (scheda aperta dal Cestino)
  onRipristina?: () => void;
  // Vista "Senza foto": incollando un'immagine la scheda si salva da sola (e si passa al materiale successivo)
  fotoVeloce?: boolean;
}

// Finestra di dettaglio come nel programma originale: linguette, campi incorniciati, piede con Salva/Azioni/Chiudi
const WHATSAPP_IN = ["clienti", "fornitori"];

const NUMERI_OBBLIGATORI = new Set([
  "giacenza", "giacenza_minima", "imponibile", "importo", "iva", "iva_totale", "prezzo", "prezzo_base", "prezzo_ricaricato", "prezzo_scontato",
  "ricarico", "sconto", "sconto_totale", "totale", "totale_materiali", "totale_materiali_servizi", "totale_preventivo", "totale_servizi",
]);

export default function Scheda({ cfg, valori, onChiudi, onSalvato, onElimina, cartelle, nelCestino, onSposta, onRipristina, fotoVeloce = false }: Props) {
  const { puo, profilo, puoWhatsapp, vedePrezzi } = useAuth();
  // Senza il permesso "Totali" totali, imponibili e importi non compaiono (restano salvati com'erano)
  const campiVisibili = senzaPrezzi(cfg.campi, vedePrezzi);
  const nuovo = valori.id === undefined;
  const modificabile = !nelCestino && (nuovo ? puo(cfg.sezione, "creare") : puo(cfg.sezione, "modificare"));
  const [gestione, setGestione] = useState<Campo | null>(null);
  const [versioneOpzioni, setVersioneOpzioni] = useState(0);
  const [dati, setDati] = useState<Record<string, unknown>>(valori);
  const [opzioni, setOpzioni] = useState<Record<string, { valore: string; etichetta: string; riga?: Record<string, unknown> }[]>>({});
  const [linguetta, setLinguetta] = useState("Principale");
  const [stato, setStato] = useState(fotoVeloce ? "Foto veloce: Cerca foto → clic destro sull'immagine → Copia immagine → torna qui e premi Ctrl+V (salva e passa al successivo)" : "Pronto");
  const [ingrandita, setIngrandita] = useState(false);
  const [ridotta, setRidotta] = useState(false);
  const [menuAzioni, setMenuAzioni] = useState(false);
  // Campi collegati (es. Cliente): testo digitato ed elenco dei nomi disponibili
  const [testoRif, setTestoRif] = useState<Record<string, string>>(() => {
    const t: Record<string, string> = {};
    for (const col of cfg.colonne) if (col.riferimento) t[col.riferimento.campo] = String(valori[col.chiave] ?? "");
    return t;
  });
  const [elenchiRif, setElenchiRif] = useState<Record<string, { id: number; nome: string }[]>>({});
  // Un nuovo record può arrivare con righe già compilate (es. DDT letto da PDF da correggere a mano)
  const [righe, setRighe] = useState<Record<string, unknown>[]>(() => (Array.isArray(valori._righe) ? valori._righe as Record<string, unknown>[] : []));
  // Tabella dei materiali: si allunga fino a riempire lo spazio libero della scheda (si vedono più righe insieme)
  const tabellaRighe = useRef<HTMLDivElement>(null);
  const adattaTabella = useCallback(() => {
    const el = tabellaRighe.current;
    const pannello = el?.closest(".pannello-linguetta") as HTMLElement | null;
    const ultimo = pannello?.lastElementChild as HTMLElement | null;
    if (!el || !pannello || !ultimo) return;
    el.style.maxHeight = "";
    const st = getComputedStyle(pannello);
    const massimo = parseFloat(st.maxHeight);
    const disponibile = Math.max(pannello.clientHeight, Number.isFinite(massimo) ? massimo : 0);
    const occupato = ultimo.getBoundingClientRect().bottom - pannello.getBoundingClientRect().top + pannello.scrollTop + parseFloat(st.paddingBottom || "0");
    const libero = disponibile - occupato - 4;
    if (libero > 20 && el.scrollHeight > el.clientHeight) el.style.maxHeight = `${Math.min(el.scrollHeight + 2, el.offsetHeight + libero)}px`;
  }, []);
  useLayoutEffect(() => { adattaTabella(); }, [adattaTabella, righe.length, linguetta]);
  useEffect(() => {
    window.addEventListener("resize", adattaTabella);
    const t = window.setTimeout(adattaTabella, 300);
    return () => { window.removeEventListener("resize", adattaTabella); window.clearTimeout(t); };
  }, [adattaTabella]);
  const [rigaSel, setRigaSel] = useState<number | null>(null);
  // Campo con l'elenco dei preventivi del cliente aperto (es. "rif_preventivo")
  const [sceltaPrev, setSceltaPrev] = useState<string | null>(null);
  // Righe spuntate per eliminarne più insieme (si azzerano quando le righe cambiano numero o ordine)
  const [spuntate, setSpuntate] = useState<Set<number>>(() => new Set());
  useEffect(() => { setSpuntate(new Set()); }, [righe.length]);
  const eliminaRighe = () => {
    const via = spuntate.size ? spuntate : rigaSel !== null ? new Set([rigaSel]) : null;
    if (!via?.size) return;
    if (via.size > 1 && !confirm(`Eliminare i ${via.size} materiali selezionati?`)) return;
    segna();
    setRighe((rr) => rr.filter((_, j) => !via.has(j)));
    setRigaSel(null);
    setSpuntate(new Set());
  };
  const [codice, setCodice] = useState("");
  const [cercaMateriale, setCercaMateriale] = useState(false);
  const [consigliati, setConsigliati] = useState(false);
  // Rapportino: materiali presi da un DDT di acquisto
  const [daDdt, setDaDdt] = useState(false);
  // Preventivi: materiali presi da una o più offerte dei fornitori
  const [daOfferte, setDaOfferte] = useState(false);
  const telefono = useTelefono();
  // Foto dei materiali nelle righe (telefono)
  const fotoDi = useFotoMateriali(cfg.righe ? righe.map((r) => r.materiale_id as number | null) : []);
  // Modifiche fatte dall'utente e non ancora salvate: alla chiusura si chiede se salvarle
  const modificata = useRef(false);
  const segna = () => { modificata.current = true; };
  // Rapportino: finestra "Dividi rapportino" (da fatturare / preventivi non approvati)
  const [dividi, setDividi] = useState(false);
  // DDT di acquisto: riga a cui si cambia il materiale (abbinamento sbagliato all'importazione)
  const [sostituisci, setSostituisci] = useState<number | null>(null);
  // Codici del fornitore riabbinati in questa scheda: al salvataggio si aggiorna l'abbinamento ricordato
  const riabbinati = useRef(new Map<string, number>());
  // Materiali rinominati cambiando la descrizione nelle righe del DDT: al salvataggio cambia la descrizione del materiale
  const rinominati = useRef(new Map<number, string>());
  const cambiaMaterialeRiga = (i: number, m: Record<string, unknown>) => {
    segna();
    setRighe((rr) => rr.map((r, j) => {
      if (j !== i) return r;
      const codice = String(r.codice_originale ?? "").trim();
      if (codice) riabbinati.current.set(codice, Number(m.id));
      if (r.materiale_id) rinominati.current.delete(Number(r.materiale_id));
      return cfg.righe!.ricalcola({
        ...r,
        materiale_id: m.id, codice_barre: m.codice_interno ?? m.codice_barre ?? null, descrizione: m.descrizione ?? null, unita_misura: m.unita_misura ?? r.unita_misura ?? null,
        // Cosa c'era prima (resta la prima versione se la riga era già stata cambiata)
        descrizione_originale: r.descrizione_originale ?? r.descrizione ?? null,
        modifica: r.modifica ?? `Prima: ${String(r.descrizione ?? "senza materiale")}`,
        modificata_il: new Date().toISOString(),
      }, "materiale_id");
    }));
    setSostituisci(null);
  };
  // Dividere il rapportino (preventivi non approvati) è riservato agli amministratori
  const admin = profilo?.ruolo === "admin";
  // "Fattura tutto": nessuna voce nei preventivi non approvati
  const fatturaTutto = () => {
    const gia = !righe.some((r) => r.non_approvato) && !String(dati.servizi_non_approvati ?? "").trim();
    if (!gia) {
      segna();
      setRighe((rr) => rr.map((r) => ({ ...r, non_approvato: false })));
      setDati((d) => ({ ...d, servizi_non_approvati: null }));
    }
    setStato(gia ? "Tutto il rapportino è già da fatturare" : "Tutto da fatturare: salva il rapportino per confermare");
  };
  const [chiediSalva, setChiediSalva] = useState(false);
  const chiudi = () => {
    if (modificabile && modificata.current) { setChiediSalva(true); return false; }
    onChiudi();
  };
  // Chiudendo la pagina del browser con modifiche in sospeso il browser chiede conferma
  useEffect(() => {
    const avvisa = (e: BeforeUnloadEvent) => { if (modificabile && modificata.current) e.preventDefault(); };
    window.addEventListener("beforeunload", avvisa);
    return () => window.removeEventListener("beforeunload", avvisa);
  }, [modificabile]);
  // Indietro del telefono: chiude la scheda e resta nell'elenco (chiedendo prima se salvare)
  useIndietroChiude(true, chiudi);
  // Dettatura nei campi: testo già scritto prima di iniziare a parlare (il dettato si aggiunge in fondo)
  const baseDettatura = useRef<Record<string, string>>({});
  // Telefono: descrizione del materiale mostrata per intero toccandola
  const [descrizioneAperta, setDescrizioneAperta] = useState<number | null>(null);
  // Doppio clic (o "Vedi scheda" sul telefono) su una riga: apre la scheda del materiale di magazzino
  const [materialeAperto, setMaterialeAperto] = useState<Record<string, unknown> | null>(null);
  const apriMateriale = async (id: unknown) => {
    if (!id || cfg.tabella === "materiali") return;
    if (!puo("materiali", "vedere")) return alert("Non hai il permesso di vedere il magazzino.");
    const cm = ARCHIVI.materiali;
    const { data, error } = await supabase.from(cm.tabella).select(cm.select ?? "*").eq("id", Number(id)).single();
    if (error || !data) return alert("Materiale non trovato" + (error ? ": " + error.message : ""));
    const v = { ...(data as unknown as Record<string, unknown>) };
    for (const [k, x] of Object.entries(v)) if (x && typeof x === "object" && !Array.isArray(x) && "nome" in x) v[k] = (x as { nome: unknown }).nome;
    setMaterialeAperto(v);
  };
  const [suggerimenti, setSuggerimenti] = useState<Record<string, Record<string, unknown>[]>>({});
  const tuttiCampi = [...cfg.campi, ...(cfg.piede ?? []), ...(cfg.piedeGruppi ?? []).flatMap((g) => g.campi)];

  useEffect(() => {
    if (!cfg.righe || nuovo) return;
    const { tabella, campo, select = "*" } = cfg.righe;
    const leggi = (sel: string) => supabase.from(tabella).select(sel).eq(campo, valori.id).order("ordine");
    // Se un campo calcolato non c'è ancora (script SQL non eseguito) si leggono le righe senza
    leggi(select).then(async ({ data, error }) => setRighe(((error && select !== "*" ? (await leggi("*")).data : data) ?? []) as unknown as Record<string, unknown>[]));
  }, [cfg.righe, nuovo, valori.id]);

  // Suggerimenti da record collegati (es. impianti del cliente scelto)
  const filtriSuggerimenti = cfg.campi.filter((c) => c.suggerisciDa).map((c) => dati[c.suggerisciDa!.filtro.campo]).join("|");
  useEffect(() => {
    for (const c of cfg.campi.filter((c) => c.suggerisciDa)) {
      const { tabella, filtro } = c.suggerisciDa!;
      const valoreFiltro = dati[filtro.campo];
      if (vuoto(valoreFiltro)) {
        setSuggerimenti((s) => ({ ...s, [c.chiave]: [] }));
        continue;
      }
      supabase.from(tabella).select("*").eq(filtro.colonna, valoreFiltro).is("eliminato_il", null)
        .then(({ data }) => setSuggerimenti((s) => ({ ...s, [c.chiave]: data ?? [] })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.campi, filtriSuggerimenti]);

  const totali = cfg.calcolaTotali?.(dati, righe) ?? {};

  const cambiaRiga = (i: number, chiave: string, valore: unknown) => {
    segna();
    setRighe((rr) => rr.map((r, j) => {
      if (j !== i) return r;
      // DDT di acquisto: la descrizione cambiata nella riga rinomina il materiale abbinato (un solo articolo in Materiali)
      if (cfg.sezione === "ddt_acquisto" && chiave === "descrizione" && r.materiale_id) {
        rinominati.current.set(Number(r.materiale_id), String(valore ?? "").trim());
        return cfg.righe!.ricalcola({ ...r, descrizione: valore, descrizione_originale: r.descrizione_originale ?? r.descrizione ?? null,
          modifica: r.modifica ?? `Descrizione cambiata (prima: ${String(r.descrizione ?? "")})`, modificata_il: new Date().toISOString() }, chiave);
      }
      return cfg.righe!.ricalcola({ ...r, [chiave]: valore }, chiave, dati);
    }));
  };
  // Sul telefono la riga appena aggiunta viene portata in vista
  const righePrecedenti = useRef(righe.length);
  useEffect(() => {
    const aumentate = righe.length > righePrecedenti.current;
    righePrecedenti.current = righe.length;
    if (!telefono || !aumentate) return;
    setTimeout(() => {
      const elenco = document.querySelectorAll(".riga-materiale-telefono");
      elenco[elenco.length - 1]?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, 350);
  }, [righe.length, telefono]);

  const aggiungiRiga = (extra: Record<string, unknown> = {}) => {
    segna();
    // Rapportino: lo stesso materiale aggiunto di nuovo non fa una seconda riga, si somma la quantità
    // Le righe prese da un DDT restano a sé (si somma solo con la stessa riga dello stesso DDT): così il conto del DDT è giusto
    const stesso = (r: Record<string, unknown>) => cfg.sezione === "rapporti" && !!extra.materiale_id && r.materiale_id === extra.materiale_id
      && (r.riga_ddt_id ?? null) === (extra.riga_ddt_id ?? null);
    const gia = righe.findIndex(stesso);
    setRighe((rr) => {
      const i = rr.findIndex(stesso);
      if (i < 0) return [...rr, cfg.righe!.ricalcola({ quantita: 1, ...extra }, undefined, dati)];
      const somma = Math.round((Number(rr[i].quantita ?? 0) + Number(extra.quantita ?? 1)) * 1000) / 1000;
      return rr.map((r, j) => (j === i ? cfg.righe!.ricalcola({ ...r, quantita: somma }, "quantita", dati) : r));
    });
    if (gia >= 0) {
      setStato(`${String(extra.descrizione ?? "Materiale")} era già presente: quantità aggiornata`);
      setRigaSel(gia);
    } else setRigaSel(righe.length);
  };
  // Riga compilata da un materiale di magazzino
  const rigaDaMateriale = (m: Record<string, unknown>) => cfg.righe?.daMateriale?.(m) ?? ({
    materiale_id: m.id,
    codice_barre: m.codice_barre ?? null,
    descrizione: m.descrizione ?? null,
    codice_articolo: m.codice_interno ?? null,
    unita_misura: m.unita_misura ?? null,
    prezzo: m.prezzo_base ?? 0,
    ricarico: m.ricarico ?? 0,
    nome_articolo: m.nome_articolo ?? null,
  });

  // Rapportino: diritto di chiamata dalla distanza del cliente dalla sede (fasce in Amministrazione → Diritto di chiamata).
  // Si ricalcola quando si sceglie/cambia il cliente o la tariffa (la tariffa altrimenti metterebbe il suo); resta correggibile a mano.
  // Diritto di chiamata messo in automatico: al salvataggio si chiede conferma (es. solo un materiale portato, senza uscita)
  const dirittoAuto = useRef<{ importo: number; km: number | null; accordo?: string } | null>(null);
  const dirittoDeciso = useRef(false);
  const [chiediDiritto, setChiediDiritto] = useState(false);
  // Esito del calcolo, mostrato in un riquadro nella scheda (sul telefono la barra di stato è nascosta)
  const [infoDiritto, setInfoDiritto] = useState<{ testo: string; errore: boolean } | null>(null);
  const salvaDopoDiritto = useRef(false);
  // Unità esterna del climatizzatore tra i materiali: al salvataggio (come per il diritto di chiamata) si chiede la foto della matricola
  const [chiediMatricola, setChiediMatricola] = useState<{ descrizione: string; salvando: boolean } | null>(null);
  const unitaEsterna = cfg.sezione === "rapporti" ? righe.find((r) => eUnitaEsterna(r.descrizione)) : undefined;
  const manca = !!unitaEsterna && !dati.foto_matricola;
  const fotoMatricolaRef = useRef<HTMLInputElement>(null);
  const galleriaMatricolaRef = useRef<HTMLInputElement>(null);
  const sceltaMatricola = (azione: "foto" | "galleria" | "dopo") => {
    const salvando = chiediMatricola?.salvando;
    setChiediMatricola(null);
    if (azione !== "dopo") { (azione === "foto" ? fotoMatricolaRef : galleriaMatricolaRef).current?.click(); salvaDopoMatricola.current = !!salvando; return; }
    segna();
    if (salvando) salvaDopoDiritto.current = true; // si salva appena il dato è aggiornato
    setDati((d) => ({ ...d, matricola_da_fare: true }));
  };
  const salvaDopoMatricola = useRef(false);
  // Climatizzatore montato: al salvataggio si chiede se è stato aggiunto gas refrigerante (kg e tipo)
  const [chiediGas, setChiediGas] = useState<{ kg: string; tipo: string; si: boolean } | null>(null);
  const rispostaGas = (kg: number) => {
    const tipo = chiediGas?.tipo || null;
    setChiediGas(null);
    segna();
    salvaDopoDiritto.current = true; // si salva appena il dato è aggiornato
    setDati((d) => ({ ...d, gas_aggiunto_kg: kg, ...(kg > 0 && tipo ? { tipo_gas: tipo } : {}) }));
  };
  // Foto della matricola scattata o scelta dalla galleria; se la richiesta era arrivata salvando, si salva subito
  const caricaMatricola = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) { salvaDopoMatricola.current = false; return; }
    const foto = await riduci(f);
    segna();
    if (salvaDopoMatricola.current) { salvaDopoMatricola.current = false; salvaDopoDiritto.current = true; }
    setDati((d) => ({ ...d, foto_matricola: foto, matricola_da_fare: false }));
    setStato("Foto della matricola aggiunta" + (salvaDopoDiritto.current ? ": salvataggio…" : " (premi Salva)"));
  };
  const clientePrima = useRef<unknown>(nuovo ? undefined : valori.cliente_id);
  const tariffaPrima = useRef<unknown>(valori.tariffa);
  useEffect(() => {
    if (cfg.sezione !== "rapporti" || !modificabile) return;
    const cambiato = dati.cliente_id !== clientePrima.current || dati.tariffa !== tariffaPrima.current;
    clientePrima.current = dati.cliente_id;
    tariffaPrima.current = dati.tariffa;
    if (!cambiato || !dati.cliente_id) return;
    let attivo = true;
    setInfoDiritto({ testo: "Calcolo del diritto di chiamata…", errore: false });
    dirittoPerCliente(Number(dati.cliente_id)).then((r) => {
      if (!attivo) return;
      if ("errore" in r) {
        setInfoDiritto(r.errore ? { testo: `Diritto di chiamata non calcolato: ${r.errore}`, errore: true } : null);
        if (r.errore) setStato(`Diritto di chiamata non calcolato: ${r.errore}`);
        return;
      }
      const dove = r.km == null ? "" : `cliente a circa ${Math.round(r.km)} km dalla sede${r.precisione === "comune" ? " (posizione del solo comune)" : ""}`;
      const perche = r.accordo ? `accordo con il cliente: ${r.accordo}${dove ? ` · ${dove}` : ""}` : dove;
      setInfoDiritto({ testo: `Diritto di chiamata ${euro(r.importo)} — ${perche}`, errore: false });
      setDati((d) => ({ ...d, diritto_chiamata: r.importo }));
      dirittoAuto.current = { importo: r.importo, km: r.km, accordo: r.accordo };
      dirittoDeciso.current = false;
      setStato(`Diritto di chiamata ${euro(r.importo)}: ${perche}`);
    }).catch((e) => { if (attivo) setInfoDiritto({ testo: `Diritto di chiamata non calcolato: ${(e as Error).message}`, errore: true }); });
    return () => { attivo = false; };
  }, [dati.cliente_id, dati.tariffa]); // eslint-disable-line react-hooks/exhaustive-deps

  // Materiali presi dai DDT: al salvataggio del rapportino si registra da quale riga di DDT arrivano
  // (così negli altri rapportini compaiono come "Già inserito")
  const prelieviDdt = useRef<{ riga_ddt_id: number; quantita: number; in_magazzino?: number }[]>([]);
  // Righe del rapportino prese da un DDT (script 0096): quanto è arrivato col DDT e quanto è usato altrove, per il conto istantaneo
  type InfoDdt = { quantita: number; altrove: number; unita_misura: string | null; ddt: string };
  const [infoDdt, setInfoDdt] = useState<Record<number, InfoDdt>>({});
  const [versioneDdt, setVersioneDdt] = useState(0);
  // Resto da spostare in magazzino al salvataggio (id riga del DDT → scelta)
  const [restoDdt, setRestoDdt] = useState<Record<number, "magazzino" | "ddt">>({});
  const idsDdt = cfg.sezione === "rapporti" ? [...new Set(righe.map((r) => Number(r.riga_ddt_id)).filter(Boolean))].sort((a, b) => a - b) : [];
  const chiaveDdt = idsDdt.join(",");
  useEffect(() => {
    if (!chiaveDdt) return;
    const mancanti = chiaveDdt.split(",").map(Number).filter((id) => !infoDdt[id]);
    if (!mancanti.length) return;
    let attivo = true;
    supabase.rpc("stato_righe_ddt", { p_ids: mancanti, p_rapporto: nuovo ? null : Number(valori.id) }).then(({ data }) => {
      if (!attivo || !data) return;
      setInfoDdt((x) => ({ ...x, ...Object.fromEntries((data as ({ id: number } & InfoDdt)[]).map((d) => [Number(d.id), { quantita: Number(d.quantita ?? 0), altrove: Number(d.altrove ?? 0), unita_misura: d.unita_misura, ddt: d.ddt }])) }));
    });
    return () => { attivo = false; };
  }, [chiaveDdt, versioneDdt]); // eslint-disable-line react-hooks/exhaustive-deps
  const quiDdt = (id: number) => righe.filter((r) => Number(r.riga_ddt_id) === id).reduce((t, r) => t + Number(r.quantita ?? 0), 0);
  const restoDi = (id: number) => { const inf = infoDdt[id]; return inf ? Math.round((inf.quantita - inf.altrove - quiDdt(id)) * 1000) / 1000 : 0; };
  const qDdt = (n: number) => String(Math.round(n * 1000) / 1000).replace(".", ",");
  const contoDdt = (r: Record<string, unknown>) => {
    const id = Number(r.riga_ddt_id);
    if (!id || cfg.sezione !== "rapporti") return null;
    const inf = infoDdt[id];
    if (!inf) return <span className="conto-ddt">📄 Preso da un DDT</span>;
    const resto = restoDi(id), um = inf.unita_misura ?? "";
    return (
      <span className={`conto-ddt${resto < -0.0005 ? " supera" : resto > 0.0005 ? " resta" : " finito"}`} onClick={(e) => e.stopPropagation()}>
        <span>📄 {inf.ddt}: arrivati {qDdt(inf.quantita)} {um}{inf.altrove > 0.0005 ? ` · già usati altrove ${qDdt(inf.altrove)}` : ""} · qui {qDdt(quiDdt(id))}</span>
        {resto < -0.0005 ? <b>⚠ Supera il DDT di {qDdt(-resto)} {um}</b>
          : resto > 0.0005 ? (
            <span className="resto-righe">Rimangono <b>{qDdt(resto)} {um}</b>
              {modificabile ? <>
                <button type="button" className={restoDdt[id] !== "magazzino" ? "attiva" : ""} onClick={() => { segna(); setRestoDdt((x) => ({ ...x, [id]: "ddt" })); }}>📌 sul DDT</button>
                {!!r.materiale_id && <button type="button" className={restoDdt[id] === "magazzino" ? "attiva" : ""} onClick={() => { segna(); setRestoDdt((x) => ({ ...x, [id]: "magazzino" })); }}>📦 in magazzino</button>}
              </> : " sul DDT"}
            </span>
          ) : <b>✓ DDT finito per questo materiale</b>}
      </span>
    );
  };
  // Materiali scelti da un DDT di acquisto: con il materiale di magazzino (prezzi attuali) o come riga libera
  const RICARICO_STANDARD = 35;
  const aggiungiDaDdt = async (scelti: MaterialeDaDdt[]) => {
    const ids = [...new Set(scelti.map((x) => x.riga.materiale_id).filter((v): v is number => !!v))];
    const { data, error } = ids.length ? await supabase.from("materiali").select("*").in("id", ids) : { data: [], error: null };
    if (error) throw new Error("Materiali non leggibili: " + error.message);
    const perId = new Map((data ?? []).map((m) => [Number(m.id), m as Record<string, unknown>]));
    // Righe del DDT senza materiale di magazzino: il prezzo è il costo scritto nel DDT (meno lo sconto) + ricarico standard
    const libere = scelti.filter((x) => !x.riga.materiale_id || !perId.has(x.riga.materiale_id)).map((x) => x.riga.id);
    const costi = new Map<number, number>();
    if (libere.length) {
      const { data: rc } = await supabase.from("righe_ddt_acquisto").select("id, costo, sconto").in("id", libere);
      for (const x of rc ?? []) costi.set(Number(x.id), Math.round(Number(x.costo ?? 0) * (1 - Number(x.sconto ?? 0) / 100) * 10000) / 10000);
    }
    const note: string[] = [];
    for (const { riga, quantita, inMagazzino } of scelti) {
      const resto = Math.max(0, Number(riga.quantita ?? 0) - Number(riga.quantita_presa ?? 0) - quantita);
      if (resto > 0.0005) note.push(`${String(resto).replace(".", ",")} ${riga.unita_misura ?? ""} di ${riga.descrizione ?? ""} ${inMagazzino ? "spostati in magazzino" : "rimasti sul DDT"}`);
      const m = riga.materiale_id ? perId.get(riga.materiale_id) : undefined;
      aggiungiRiga(m ? { ...rigaDaMateriale(m), quantita, riga_ddt_id: riga.id }
        : { descrizione: riga.descrizione, unita_misura: riga.unita_misura, codice_barre: riga.codice_barre, quantita,
            prezzo: costi.get(riga.id) ?? 0, ricarico: RICARICO_STANDARD, riga_ddt_id: riga.id });
      prelieviDdt.current.push({ riga_ddt_id: riga.id, quantita });
      setRestoDdt((x) => ({ ...x, [riga.id]: inMagazzino ? "magazzino" : "ddt" }));
    }
    setStato(`Aggiunti ${scelti.length} ${scelti.length === 1 ? "materiale" : "materiali"} dal DDT${note.length ? ` · ${note.join("; ")}` : ""}. Ricorda di salvare.`);
  };

  // Telefono: codice a barre letto con la fotocamera
  const [lettore, setLettore] = useState(false);
  const leggiCodiceRif = useRef<(c: string) => void>(() => {});
  const codiceLetto = useCallback((c: string) => { setLettore(false); leggiCodiceRif.current(c); }, []);
  const leggiCodice = async (c: string) => {
    let { data } = await supabase.from("materiali").select("*").eq("codice_barre", c).is("eliminato_il", null).limit(1);
    if (!data?.length) ({ data } = await supabase.from("materiali").select("*").eq("codice_interno", c).is("eliminato_il", null).limit(1));
    if (!data?.length) {
      // articolo unito a un altro (Unisci articoli doppi): si usa quello tenuto
      const { data: unito } = await supabase.from("materiali").select("unito_a").or(`codice_barre.eq."${c.replace(/"/g, "")}",codice_interno.eq."${c.replace(/"/g, "")}"`).not("unito_a", "is", null).limit(1);
      const id = unito?.[0]?.unito_a;
      if (id) ({ data } = await supabase.from("materiali").select("*").eq("id", id).is("eliminato_il", null).limit(1));
    }
    if (data?.length) {
      aggiungiRiga(rigaDaMateriale(data[0]));
      setStato(`Aggiunto: ${data[0].descrizione}`);
    } else {
      aggiungiRiga({ codice_barre: c });
      setStato(`Codice ${c} non trovato tra i materiali: compila la riga a mano`);
    }
  };
  leggiCodiceRif.current = leggiCodice;

  const spostaRiga = (verso: number) => {
    if (rigaSel === null) return;
    setSpuntate(new Set());
    const j = rigaSel + verso;
    if (j < 0 || j >= righe.length) return;
    segna();
    setRighe((rr) => {
      const n = [...rr];
      [n[rigaSel], n[j]] = [n[j], n[rigaSel]];
      return n;
    });
    setRigaSel(j);
  };

  useEffect(() => {
    for (const c of cfg.campi.filter((c) => c.tipo === "riferimento" || c.suggerimentiDa)) {
      // Nei menu di scelta solo i record attivi (es. non i tecnici eliminati)
      leggiTutto(c.riferimentoA ?? c.suggerimentiDa!, "id, nome", true).then((r) =>
        setElenchiRif((e) => ({ ...e, [c.chiave]: r as unknown as { id: number; nome: string }[] })),
      );
    }
  }, [cfg.campi]);

  const cambia = (chiave: string, valore: unknown) => {
    segna();
    // Diritto di chiamata scritto a mano: non serve più chiedere conferma
    if (chiave === "diritto_chiamata") dirittoAuto.current = null;
    setDati((d) => {
      const nuovi = { ...d, [chiave]: valore };
      return { ...nuovi, ...(cfg.quandoCambia?.(nuovi, chiave) ?? {}) };
    });
    // Campo che cambia il calcolo delle righe (es. "Senza ricarico"): si ricalcolano tutte
    if (cfg.righe?.dipendeDa?.includes(chiave)) {
      const testata = { ...dati, [chiave]: valore };
      setRighe((rr) => rr.map((r) => cfg.righe!.ricalcola(r, undefined, testata)));
    }
  };

  const cambiaRiferimento = (c: Campo, testo: string) => {
    setTestoRif((t) => ({ ...t, [c.chiave]: testo }));
    const elenco = elenchiRif[c.chiave] ?? [];
    // Elenco non leggibile (es. tecnico senza permesso sull'anagrafica): il valore già scelto non si cancella
    if (!elenco.length) return;
    const trovato = elenco.find((r) => r.nome.trim().toLowerCase() === testo.trim().toLowerCase());
    cambia(c.chiave, trovato?.id ?? null);
  };

  useEffect(() => {
    for (const c of tuttiCampi.filter((c) => c.opzioniFisse)) {
      setOpzioni((o) => ({ ...o, [c.chiave]: c.opzioniFisse!.map((v) => ({ valore: v, etichetta: v })) }));
    }
    for (const c of tuttiCampi.filter((c) => c.opzioniDa)) {
      supabase.from(c.opzioniDa!).select("*").order("ordine").then(({ data }) =>
        setOpzioni((o) => ({ ...o, [c.chiave]: (data ?? []).map((r) => ({ valore: r.nome, etichetta: r.nome, riga: r })) })),
      );
    }
    for (const c of cfg.campi.filter((c) => c.opzioniRpc)) {
      supabase.rpc(c.opzioniRpc!).then(({ data }) =>
        setOpzioni((o) => ({ ...o, [c.chiave]: ((data ?? []) as { id: string; nome: string }[]).map((r) => ({ valore: r.id, etichetta: r.nome })) })),
      );
    }
  }, [cfg.campi, versioneOpzioni]);

  // Un solo salvataggio alla volta: un doppio tocco su Salva (con la rete lenta) non deve creare due documenti
  const salvataggioInCorso = useRef(false);
  // Documento nuovo già creato da questa scheda: i salvataggi dopo lo aggiornano, non ne creano un altro
  const idCreato = useRef<number | null>(null);
  const salva = async (e?: FormEvent) => {
    e?.preventDefault();
    if (salvataggioInCorso.current) return;
    salvataggioInCorso.current = true;
    try { await salvaDavvero(); } finally { salvataggioInCorso.current = false; }
  };
  const salvaDavvero = async () => {
    if (!modificabile) return;
    if (manca && !dati.matricola_da_fare) {
      setChiediMatricola({ descrizione: String(unitaEsterna!.descrizione ?? ""), salvando: true });
      return;
    }
    if (unitaEsterna && vuoto(dati.gas_aggiunto_kg) && tuttiCampi.some((c) => c.chiave === "gas_aggiunto_kg")) {
      setChiediGas({ kg: "", tipo: String(dati.tipo_gas ?? "") || gasDaDescrizione(unitaEsterna.descrizione) || "R32", si: false });
      return;
    }
    if (dirittoAuto.current && !dirittoDeciso.current && dirittoAuto.current.importo > 0
      && Number(dati.diritto_chiamata) === dirittoAuto.current.importo) {
      setChiediDiritto(true);
      return;
    }
    // Materiali presi da un DDT oltre quanto c'è: si chiede conferma (si può voler salvare comunque)
    if (cfg.sezione === "rapporti") {
      const oltre = idsDdt.filter((id) => restoDi(id) < -0.0005);
      if (oltre.length && !confirm(`Nel rapportino c'è più materiale di quello rimasto sul DDT:\n\n${oltre.map((id) => {
        const r = righe.find((x) => Number(x.riga_ddt_id) === id);
        return `• ${String(r?.descrizione ?? "")}: ${qDdt(-restoDi(id))} ${infoDdt[id]?.unita_misura ?? ""} in più (${infoDdt[id]?.ddt ?? ""})`;
      }).join("\n")}\n\nSalvare comunque?`)) return;
      // Altri controlli prima di salvare: si avvisa, ma si può salvare comunque
      const avvisi: string[] = [];
      const ora = (v: unknown) => String(v ?? "").slice(0, 5);
      const inizio = ora(dati.ora_inizio), fine = ora(dati.ora_fine);
      if (dati.tecnico_id && dati.data && inizio && fine && fine > inizio) {
        let q = supabase.from("rapporti").select("id, numero, ora_inizio, ora_fine").eq("tecnico_id", Number(dati.tecnico_id)).eq("data", dataIso(String(dati.data)) ?? String(dati.data))
          .is("eliminato_il", null).not("ora_inizio", "is", null).not("ora_fine", "is", null);
        if (!nuovo) q = q.neq("id", Number(valori.id));
        const { data: stessoGiorno } = await q;
        for (const x of stessoGiorno ?? []) {
          const a2 = ora(x.ora_inizio), b2 = ora(x.ora_fine);
          if (b2 > a2 && a2 < fine && inizio < b2) avvisi.push(`Il tecnico ha già il rapportino n. ${x.numero ?? "?"} dalle ${a2} alle ${b2}: gli orari si sovrappongono.`);
        }
      }
      const imponibile = Number(totali.imponibile ?? dati.imponibile ?? 0);
      if (Number(dati.totale_ore ?? 0) > 0 && !imponibile && !dati.azzera_imponibile && !dati.considera_totale_preventivo)
        avvisi.push(`Ci sono ${String(dati.totale_ore)} ore di lavoro ma l'imponibile è 0 €.`);
      if (dati.pagata && vuoto(dati.data_pagamento)) avvisi.push("È segnato pagato ma manca la data di pagamento.");
      if (!dati.pagata && !vuoto(dati.data_pagamento)) avvisi.push("C'è la data di pagamento ma non è segnato pagato.");
      if (avvisi.length && !confirm(`Prima di salvare controlla:\n\n${avvisi.map((x) => "• " + x).join("\n")}\n\nSalvare comunque?`)) return;
    }
    const record: Record<string, unknown> = {};
    for (const c of tuttiCampi.filter((c) => c.tipo !== "titolo" && !(c.solaLettura && c.chiave in totali))) {
      const v = dati[c.chiave];
      if (c.solaLettura && nuovo && vuoto(v)) continue;
      // Numero lasciato vuoto su un nuovo documento: vale il valore predefinito del database
      if (nuovo && vuoto(v) && (c.tipo === "numero" || c.tipo === "euro")) continue;
      // Su un documento esistente questi numeri non possono restare senza valore nel database
      if (vuoto(v) && (c.tipo === "numero" || c.tipo === "euro") && NUMERI_OBBLIGATORI.has(c.chiave)) {
        record[c.chiave] = 0;
        continue;
      }
      if ((c.tipo === "foto" || c.tipo === "firma" || c.tipo === "pdf" || c.tipo === "video") && v instanceof Blob) continue;
      // Video mai messi: non si scrivono, così il rapportino si salva anche senza lo script 0085
      if (c.tipo === "video" && vuoto(v) && vuoto(valori[c.chiave])) continue;
      // Pannelli e ottimizzatori: si scrivono solo se cambiati (così si salva anche senza lo script 0091)
      if (c.tipo === "moduli_fv") {
        const pieni = Array.isArray(v) ? (v as Modulo[]).filter((m) => m.pannello.trim() || m.ottimizzatore.trim()).map((m) => ({ pannello: m.pannello.trim(), ottimizzatore: m.ottimizzatore.trim() })) : [];
        const prima = Array.isArray(valori[c.chiave]) ? valori[c.chiave] : [];
        if (JSON.stringify(pieni) !== JSON.stringify(prima)) record[c.chiave] = pieni.length ? pieni : null;
        continue;
      }
      record[c.chiave] =
        c.tipo === "booleano" ? !!v
        : c.tipo === "numero" || c.tipo === "euro" ? (vuoto(v) ? null : Number(v))
        : c.tipo === "data" ? dataIso(v)
        : vuoto(v) ? null : String(v).trim();
    }
    for (const c of cfg.campi.filter((c) => c.suggerisciDa)) record[c.suggerisciDa!.salvaId] = dati[c.suggerisciDa!.salvaId] ?? null;
    if (cfg.sezione === "rapporti" && dati.foto_matricola && "matricola_da_fare" in record) record.matricola_da_fare = false;
    for (const [k, v] of Object.entries(totali)) if (!k.startsWith("_")) record[k] = v;
    if (nuovo && valori.archivio_id) record.archivio_id = valori.archivio_id;
    // Dati che non sono campi della scheda ma vanno nel nuovo record (es. foglio guidato e impaginato di un preventivo duplicato)
    if (nuovo && !idCreato.current && valori._extraNuovo && typeof valori._extraNuovo === "object") Object.assign(record, valori._extraNuovo);
    const rifNonValido = cfg.campi.find((c) => c.tipo === "riferimento" && !vuoto(testoRif[c.chiave]) && vuoto(dati[c.chiave]));
    if (rifNonValido) return setStato(`"${testoRif[rifNonValido.chiave]}" non è presente in ${rifNonValido.riferimentoA}: sceglilo dall'elenco`);
    const obbligatorio = cfg.campi.find((c) => c.obbligatorio && vuoto(record[c.chiave]));
    if (obbligatorio) return setStato(`Compilare il campo "${obbligatorio.etichetta}"`);
    setStato("Salvataggio…");
    // Colonna nuova non ancora creata su Supabase (script non eseguito): si salva lo stesso senza quel campo
    // e si avvisa, invece di bloccare il salvataggio
    const saltati: string[] = [];
    const salvaTestata = () => nuovo && !idCreato.current
      ? supabase.from(cfg.tabella).insert(record).select("id").single()
      : supabase.from(cfg.tabella).update(record).eq("id", idCreato.current ?? valori.id).select("id").single();
    let risposta = await salvaTestata();
    for (let giro = 0; risposta.error && giro < 5; giro++) {
      const manca = /Could not find the '([^']+)' column/.exec(risposta.error.message)?.[1];
      if (!manca || !(manca in record)) break;
      saltati.push(manca);
      delete record[manca];
      risposta = await salvaTestata();
    }
    if (risposta.error) return setStato("Errore: " + risposta.error.message);
    if (saltati.length) window.setTimeout(() => alert(`Salvato, ma senza: ${saltati.join(", ")}.\nSu Supabase manca la colonna: esegui l'ultimo script SQL che ti ho mandato.`), 50);
    if (cfg.righe) {
      const { tabella, campo, colonne } = cfg.righe;
      const calcolate = colonne.filter((c) => c.calcolata).map((c) => c.chiave);
      // Prima si scrivono le righe nuove e solo dopo si tolgono le vecchie: se qualcosa va storto non si perde nulla
      const vecchie = await supabase.from(tabella).select("id").eq(campo, risposta.data.id);
      if (vecchie.error) return setStato("Errore: " + vecchie.error.message);
      const daSalvare = righe
        .filter((r) => colonne.some((c) => !vuoto(r[c.chiave])))
        .map((r, i) => {
          const o: Record<string, unknown> = { [campo]: risposta.data.id, ordine: i };
          for (const k of Object.keys(r)) if (!["id", campo, "ordine", ...calcolate].includes(k)) o[k] = vuoto(r[k]) ? null : r[k];
          return o;
        });
      if (daSalvare.length) {
        // defaultToNull: false → i campi che una riga non ha (es. "importata" nelle righe nuove) prendono il valore predefinito
        let ins = await supabase.from(tabella).insert(daSalvare, { defaultToNull: false });
        // Colonna nuova delle righe non ancora creata su Supabase: si salva senza quel campo
        for (let giro = 0; ins.error && giro < 5; giro++) {
          const manca = /Could not find the '([^']+)' column/.exec(ins.error.message)?.[1];
          if (!manca) break;
          for (const r of daSalvare) delete r[manca];
          ins = await supabase.from(tabella).insert(daSalvare, { defaultToNull: false });
        }
        if (ins.error) return setStato("Errore: " + ins.error.message);
      }
      const idVecchie = (vecchie.data ?? []).map((r) => r.id as number);
      if (idVecchie.length) {
        const del = await supabase.from(tabella).delete().in("id", idVecchie);
        if (del.error) return setStato("Errore: " + del.error.message);
      }
      // DDT: descrizioni cambiate nelle righe → nuova descrizione del materiale abbinato
      if (cfg.sezione === "ddt_acquisto" && rinominati.current.size) {
        const errori: string[] = [];
        for (const [id, descrizione] of rinominati.current) {
          if (!descrizione) continue;
          const { error } = await supabase.from("materiali").update({ descrizione }).eq("id", id);
          if (error) errori.push(error.message);
        }
        rinominati.current.clear();
        if (errori.length) setStato("DDT salvato, ma la descrizione del materiale non è cambiata: " + errori[0]);
      }
      // DDT: i codici del fornitore riabbinati a mano valgono anche per i prossimi DDT
      if (cfg.sezione === "ddt_acquisto" && riabbinati.current.size && dati.fornitore_id) {
        await supabase.from("abbinamenti_fornitore").upsert([...riabbinati.current].map(([codice, materiale_id]) => ({ fornitore_id: Number(dati.fornitore_id), codice, materiale_id })), { onConflict: "fornitore_id,codice" });
        riabbinati.current.clear();
      }
    }
    // Foto e firma: caricamento dei nuovi file e rimozione di quelli sostituiti o eliminati
    const id = risposta.data.id;
    // Impianti del cliente catalogati dai materiali (Clima, Caldaie, Allarmi, Automatismi, TVCC; script 0046-0047)
    if (cfg.sezione === "rapporti") {
      // Codice del fornitore/produttore dei materiali (es. codice dei pannelli fotovoltaici negli impianti)
      const ids = [...new Set(righe.map((r) => Number(r.materiale_id)).filter(Boolean))];
      const codici = new Map<number, string>();
      if (ids.length) {
        const { data: mc } = await supabase.from("materiali").select("*").in("id", ids);
        for (const m of mc ?? []) codici.set(Number(m.id), String(m.codice_produttore || m.codice_fornitore1 || ""));
      }
      const conCodici = righe.map((r) => ({ ...r, codice_fornitore: codici.get(Number(r.materiale_id)) || null }));
      const trovati = impiantiDaRapportino(conCodici, { ...dati, ...record });
      // Correzioni fatte a mano nella linguetta Materiali degli impianti (script 0048)
      const correzioni = trovati.length ? await leggiCorrezioni() : [];
      for (const imp of trovati) {
        const corretto = applicaCorrezioni(imp, righe, correzioni);
        await supabase.rpc("registra_impianto", { p_rapporto: id, p_categoria: corretto.categoria, p_dati: corretto.dati });
      }
    }
    // Unità esterna installata: il rapportino entra (o si aggiorna) nella sezione F-gas (script 0042)
    if (cfg.sezione === "rapporti" && unitaEsterna) {
      const macchina = String(unitaEsterna.descrizione ?? "");
      const { error } = await supabase.rpc("registra_fgas", { p_rapporto: id, p_macchina: macchina, p_interne: testoUnitaInterne(righe) });
      // Senza lo script 0043 (unità interne) si registra come prima
      if (error) await supabase.rpc("registra_fgas", { p_rapporto: id, p_macchina: macchina });
    }
    // Preventivo già impaginato dai suoi materiali (non dal foglio guidato): elenco e totale dell'impaginato
    // seguono i prezzi e i materiali appena salvati (il totale scritto a mano nell'impaginato resta)
    if (cfg.sezione === "preventivi" && !nuovo) {
      const { data: pi } = await supabase.from("preventivi").select("impaginato, configurazione").eq("id", id).maybeSingle();
      const imp = pi?.impaginato as { soluzioni?: SoluzionePreventivo[] } | null;
      if (imp?.soluzioni?.length && !pi?.configurazione) {
        const ore = Number(dati.ore_lavoro ?? 0), tecnici = Number(dati.numero_tecnici ?? 1) || 1;
        const agg = aggiornaSoluzione(imp.soluzioni[0], { materiali: materialiDelPreventivo(righe, ore, tecnici), totale: Number(totali.prezzo_scontato ?? 0) || 0 });
        if (agg) await supabase.from("preventivi").update({ impaginato: { ...imp, soluzioni: imp.soluzioni.map((s, j) => (j === 0 ? agg.soluzione : s)) } }).eq("id", id);
      }
    }
    // Resto scelto "in magazzino": si calcola adesso sulla quantità vera del rapportino
    const versoMagazzino = cfg.sezione === "rapporti" ? idsDdt.filter((id) => restoDdt[id] === "magazzino" && restoDi(id) > 0.0005)
      .map((id) => ({ riga_ddt_id: id, quantita: 0, in_magazzino: restoDi(id) })) : [];
    if (cfg.sezione === "rapporti" && (prelieviDdt.current.length || versoMagazzino.length)) {
      const { error } = await supabase.rpc("registra_prelievi_ddt", { p_rapporto: id, p_righe: [...prelieviDdt.current, ...versoMagazzino] });
      // Senza lo script 0038 il rapportino si salva lo stesso: manca solo il segno "Già inserito"
      if (!error) { prelieviDdt.current = []; setRestoDdt({}); }
    }
    if (cfg.sezione === "rapporti" && idsDdt.length) { setInfoDdt({}); setVersioneDdt((v) => v + 1); }
    const immagini = tuttiCampi.filter((c) => c.tipo === "foto" || c.tipo === "firma" || c.tipo === "pdf" || c.tipo === "video");
    const daAggiornare: Record<string, string> = {};
    for (const c of immagini) {
      const v = dati[c.chiave];
      if (!(v instanceof Blob)) continue;
      setStato(`Caricamento ${c.etichetta.toLowerCase()}…`);
      const estensione = c.tipo === "video"
        ? (/quicktime/.test(v.type) ? "mov" : /webm/.test(v.type) ? "webm" : /3gpp/.test(v.type) ? "3gp" : "mp4")
        : v.type === "application/pdf" ? "pdf" : v.type === "image/png" ? "png" : "jpg";
      const percorso = `${id}/${c.chiave}-${Date.now()}.${estensione}`;
      const up = await supabase.storage.from(cfg.sezione).upload(percorso, v, { contentType: v.type || (c.tipo === "video" ? "video/mp4" : "image/jpeg") });
      if (up.error) return setStato("Errore nel caricamento: " + (c.tipo === "video" && /size|large|exceed|413/i.test(up.error.message) ? "il video è troppo grande (max 50 MB): registralo in Full HD o più corto" : up.error.message));
      daAggiornare[c.chiave] = percorso;
    }
    if (Object.keys(daAggiornare).length) {
      const agg = await supabase.from(cfg.tabella).update(daAggiornare).eq("id", id);
      if (agg.error) return setStato("Errore: " + (/video/.test(agg.error.message) ? "per i video esegui su Supabase lo script 0085_video_rapportini.sql" : agg.error.message));
    }
    const vecchi = immagini
      .map((c) => valori[c.chiave])
      .filter((p): p is string => typeof p === "string" && !!p && !immagini.some((c) => dati[c.chiave] === p));
    if (vecchi.length) await supabase.storage.from(cfg.sezione).remove(vecchi);

    if (nuovo) idCreato.current = Number(risposta.data.id);
    await registra(`${cfg.sezione}_${nuovo ? "creato" : "modificato"}`, { id: risposta.data.id, nome: dati[cfg.colonne[0].chiave] ?? testoRif[cfg.campi.find((c) => c.tipo === "riferimento")?.chiave ?? ""] ?? null });
    modificata.current = false;
    // Se la scheda resta aperta (es. preventivi) si vede che il salvataggio è andato a buon fine
    setStato(`Salvato alle ${new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" })} ✓`);
    onSalvato(risposta.data.id);
    // Azione chiesta prima del salvataggio (es. "Impagina preventivo" con modifiche non salvate)
    const dopo = dopoSalva.current;
    dopoSalva.current = null;
    dopo?.();
  };
  const dopoSalva = useRef<(() => void) | null>(null);
  // Azioni della scheda: quelle con "salvaPrima" salvano prima le modifiche, così l'azione le vede
  // Con modifiche non salvate si chiede prima: salvare, continuare senza salvare, o annullare
  const [chiediPrima, setChiediPrima] = useState<{ a: NonNullable<Archivio["azioniScheda"]>[number]; d: Record<string, unknown> } | null>(null);
  const eseguiAzione = (a: NonNullable<Archivio["azioniScheda"]>[number], d: Record<string, unknown>) => {
    const ctx = { aggiorna: () => onSalvato(valori.id as number) };
    if (!a.salvaPrima || !modificabile || !modificata.current) return a.esegui(d, ctx);
    setChiediPrima({ a, d });
  };
  const salvaEPoi = async () => {
    if (!chiediPrima) return;
    const { a, d } = chiediPrima;
    setChiediPrima(null);
    dopoSalva.current = () => a.esegui(d, { aggiorna: () => onSalvato(valori.id as number) });
    await salva();
    // salvataggio non riuscito: l'azione non parte (il messaggio d'errore resta in basso)
    if (modificata.current) dopoSalva.current = null;
  };
  const senzaSalvare = () => {
    if (!chiediPrima) return;
    const { a, d } = chiediPrima;
    setChiediPrima(null);
    // Le modifiche non salvate passano all'azione (es. l'impaginato usa questi materiali e queste ore); la scheda non si salva
    try { sessionStorage.setItem(`scheda-non-salvata:${cfg.tabella}:${valori.id}`, JSON.stringify({ dati, righe })); } catch { /* niente */ }
    modificata.current = false;
    a.esegui(d, { aggiorna: () => onSalvato(valori.id as number) });
  };

  // Foto veloce: Ctrl+V ovunque nella scheda mette l'immagine nel primo campo foto vuoto e salva
  const salvaDopoFoto = useRef(false);
  const salvaRif = useRef(salva);
  salvaRif.current = salva;
  // "Senza diritto di chiamata": prima si azzera il campo, poi (con i dati aggiornati) si salva
  useEffect(() => {
    if (!salvaDopoDiritto.current) return;
    salvaDopoDiritto.current = false;
    salvaRif.current();
  }, [dati]);
  useEffect(() => {
    if (!fotoVeloce || !modificabile) return;
    const incolla = async (e: ClipboardEvent) => {
      const bersaglio = e.target instanceof HTMLElement ? e.target : null;
      if (bersaglio?.closest(".cornice-immagine")) return; // il riquadro foto gestisce da sé l'incolla
      const ha = e.clipboardData && ([...e.clipboardData.items].some((i) => i.type.startsWith("image/")) || /^https?:/.test(e.clipboardData.getData("text/plain")));
      if (!ha || (bersaglio && /^(INPUT|TEXTAREA)$/.test(bersaglio.tagName) && ![...e.clipboardData!.items].some((i) => i.type.startsWith("image/")))) return;
      e.preventDefault();
      const campoFoto = cfg.campi.find((c) => c.tipo === "foto" && !dati[c.chiave]) ?? cfg.campi.find((c) => c.tipo === "foto");
      if (!campoFoto) return;
      const b = await immagineDa(e.clipboardData!);
      if (!b) return setStato("Errore: immagine non leggibile. Su Google fai clic destro sull'immagine → \"Copia immagine\", poi torna qui e premi Ctrl+V");
      salvaDopoFoto.current = true;
      cambia(campoFoto.chiave, b);
      setStato("Foto incollata: salvataggio…");
    };
    window.addEventListener("paste", incolla);
    return () => window.removeEventListener("paste", incolla);
  });
  useEffect(() => {
    if (!fotoVeloce || !salvaDopoFoto.current) return;
    if (!cfg.campi.some((c) => c.tipo === "foto" && dati[c.chiave] instanceof Blob)) return;
    salvaDopoFoto.current = false;
    salvaRif.current();
  }, [dati, fotoVeloce, cfg.campi]);

  const campo = (c: Campo, aCapo: boolean) => {
    if (c.tipo === "titolo") return <div key={c.chiave} className={`sezione-scheda ${c.stile ?? "grigio"}`}>{c.etichetta}</div>;
    if (c.tipo === "pdf" && !c.solaLettura)
      return (
        <div key={c.chiave} style={{ gridColumn: `${aCapo ? "1 / " : ""}span ${(c.larghezza ?? 2) * 2}` }}>
          <CampoDocumento etichetta={c.etichetta} valore={dati[c.chiave]} archivio={cfg.sezione} modificabile={modificabile}
            onCambia={(v) => {
              cambia(c.chiave, v);
              // F-gas: con il documento caricato risulta depositato oggi (se non c'è già una data)
              if (v && cfg.sezione === "fgas" && !dati.depositato_il) cambia("depositato_il", dataIso(new Date()));
            }} />
        </div>
      );
    if (c.tipo === "pdf")
      return (
        <div key={c.chiave} className="campo-pdf" style={{ gridColumn: `${aCapo ? "1 / " : ""}span ${(c.larghezza ?? 2) * 2}` }}>
          <span className="etichetta">{c.etichetta}</span>
          {dati[c.chiave] instanceof Blob
            ? <span className="piccolo">Il PDF letto verrà archiviato al salvataggio</span>
            : typeof dati[c.chiave] === "string" && dati[c.chiave]
            ? <button type="button" className="btn grigio" onClick={async () => {
                const finestra = window.open("", "_blank");
                const url = await urlFirmato(cfg.sezione, String(dati[c.chiave]));
                if (finestra) finestra.location.href = url;
              }}>Apri {String(dati[c.chiave]).split("/").pop()}</button>
            : <span className="piccolo">Nessun PDF (il DDT non è stato caricato da PDF)</span>}
        </div>
      );
    if (c.tipo === "moduli_fv")
      return (
        <div key={c.chiave} style={{ gridColumn: "1 / -1" }}>
          <ModuliFotovoltaico valore={Array.isArray(dati[c.chiave]) ? dati[c.chiave] as Modulo[] : null}
            proposti={pannelliDaSeriali(dati.fv_matricole, dati.fv_pannelli)} numero={Number(dati.fv_numero_pannelli ?? 0)}
            modificabile={modificabile} onCambia={(v) => cambia(c.chiave, v)} />
        </div>
      );
    if (c.tipo === "video")
      return (
        <div key={c.chiave} style={{ gridColumn: `${aCapo ? "1 / " : ""}span ${(c.larghezza ?? 2) * 2}` }}>
          <CampoVideo archivio={cfg.sezione} etichetta={c.etichetta} valore={dati[c.chiave]} modificabile={modificabile} onCambia={(v) => cambia(c.chiave, v)} />
        </div>
      );
    if (c.tipo === "foto" || c.tipo === "firma")
      return (
        <div key={c.chiave} style={{ gridColumn: `${aCapo ? "1 / " : ""}span ${(c.larghezza ?? 2) * 2}` }}>
          <CampoImmagine archivio={cfg.sezione} cerca={c.cercaFoto?.(dati)} cercaSito={c.cercaFotoSito?.(dati) ?? undefined} etichetta={c.etichetta} valore={dati[c.chiave]} firma={c.tipo === "firma"} modificabile={modificabile} fotoVeloce={fotoVeloce}
            onElimina={cfg.sezione === "materiali" && !!valori.id && !nelCestino && puo(cfg.sezione, "eliminare") ? onElimina : undefined}
            onCambia={(v) => { if (fotoVeloce && v instanceof Blob) salvaDopoFoto.current = true; cambia(c.chiave, v); }} />
        </div>
      );
    const valore = String((c.chiave in totali ? totali[c.chiave] : dati[c.chiave]) ?? "");
    const props = {
      id: `campo-${c.chiave}`,
      value: valore,
      readOnly: !modificabile || c.solaLettura,
      placeholder: c.segnaposto,
      onChange: (e: { target: { value: string } }) => cambia(c.chiave, e.target.value),
    };
    let controllo;
    // Le caselle di testo lungo si allungano da sole: si legge tutto senza scorrere
    if (c.tipo === "area") controllo = <AreaAuto {...props} />;
    else if (c.tipo === "data") controllo = <input type="date" {...props} value={dataIso(valore) ?? ""} />;
    else if (c.tipo === "ora") controllo = <input type="time" {...props} value={valore.slice(0, 5)} />;
    else if (c.tipo === "numero" || c.tipo === "euro")
      controllo = c.solaLettura
        ? <input {...props} className="destra" value={c.tipo === "euro" ? euro(valore) : vuoto(valore) ? "" : Number(valore).toLocaleString("it-IT", { minimumFractionDigits: 2 })} />
        : <input type="number" step="0.01" {...props} className="destra"
            value={c.tipo === "euro" && !vuoto(valore) ? String(Math.round(Number(valore) * 100) / 100) : valore} />;
    else if (c.tipo === "booleano")
      controllo = (
        <input type="checkbox" id={props.id} className="casella" checked={!!dati[c.chiave]} disabled={!modificabile}
          onChange={(e) => cambia(c.chiave, e.target.checked)} />
      );
    else if (c.suggerimentiDa)
      controllo = (
        <>
          <Autocompleta id={props.id} valore={valore} readOnly={props.readOnly}
            opzioni={(elenchiRif[c.chiave] ?? []).map((r) => r.nome)} onCambia={(t) => cambia(c.chiave, t)} />
        </>
      );
    else if (c.suggerisciDa)
      controllo = (
        <span className="scelta">
          <input {...props} />
          {modificabile && (
            <select value="" title="Scegli tra gli impianti del cliente" className="solo-freccia" onChange={(e) => {
              const r = (suggerimenti[c.chiave] ?? [])[Number(e.target.value)];
              if (!r) return;
              segna();
              setDati((d) => {
                const n = { ...d, [c.suggerisciDa!.salvaId]: r.id };
                for (const k of c.suggerisciDa!.copia) n[k] = r[k] ?? null;
                return n;
              });
            }}>
              <option value="" />
              {(suggerimenti[c.chiave] ?? []).map((r, i) => <option key={i} value={i}>{c.suggerisciDa!.etichetta(r)}</option>)}
            </select>
          )}
        </span>
      );
    else if (c.tipo === "riferimento")
      controllo = (
        <>
          <Autocompleta
            id={props.id}
            valore={testoRif[c.chiave] ?? ""}
            readOnly={props.readOnly}
            nonTrovato={!vuoto(testoRif[c.chiave]) && vuoto(dati[c.chiave])}
            placeholder={modificabile ? "Scrivi le prime lettere…" : ""}
            opzioni={(elenchiRif[c.chiave] ?? []).map((r) => r.nome)}
            onCambia={(t) => cambiaRiferimento(c, t)}
          />
        </>
      );
    else if (c.tipo === "scelta")
      controllo = (
        <span className="scelta">
          <select {...props} disabled={!modificabile} onChange={(e) => {
            const scelta = (opzioni[c.chiave] ?? []).find((o) => o.valore === e.target.value);
            if (c.copiaDaOpzione && scelta?.riga) {
              segna();
              setDati((d) => {
                const n: Record<string, unknown> = { ...d, [c.chiave]: e.target.value };
                for (const k of c.copiaDaOpzione!) n[k] = scelta.riga![k] ?? null;
                return n;
              });
            } else cambia(c.chiave, e.target.value);
          }}>
            <option value="" />
            {(opzioni[c.chiave] ?? []).map((o) => <option key={o.valore} value={o.valore}>{o.etichetta}</option>)}
          </select>
          {profilo?.ruolo === "admin" && c.titoloOpzioni && (
            <button type="button" title={`Gestisci ${c.titoloOpzioni}`} onClick={() => setGestione(c)}>…</button>
          )}
        </span>
      );
    else if (c.scegliPreventivo)
      controllo = (
        <span className="scelta">
          <input {...props} onClick={() => { if (modificabile) setSceltaPrev(c.chiave); }} />
          {modificabile && <button type="button" className="apri-scelta-prev" title="Scegli tra i preventivi del cliente" onClick={() => setSceltaPrev(c.chiave)}><FileClock size={16} /></button>}
        </span>
      );
    else controllo = <input {...props} />;

    return (
      <div key={c.chiave} className={`cornice${c.tipo === "area" ? " con-area" : ""}${c.finisciRiga ? " fine-riga" : ""}${c.riferimentoA === "tecnici" || c.chiave === "tecnico_vecchio" ? " campo-tecnico" : ""}${modificabile && c.evidenzia?.(dati) ? ` ${c.evidenzia(dati)}` : ""}`} data-chiave={c.chiave} data-larghezza={c.larghezza ?? 2}
        style={{ gridColumn: c.larghezza === 4 ? "1 / -1" : `${aCapo ? "1 / " : ""}span ${(c.larghezza ?? 2) * 2}` }}>
        <label htmlFor={props.id}>{c.etichetta}</label>
        {controllo}
        {c.dettatura && modificabile && !c.solaLettura && (
          <MicDettatura className="mic-campo" testoLibero
            onInizio={() => { baseDettatura.current[c.chiave] = String(dati[c.chiave] ?? "").trimEnd(); }}
            onTesto={(t) => { const b = baseDettatura.current[c.chiave] ?? ""; cambia(c.chiave, b ? `${b} ${t}` : t.charAt(0).toUpperCase() + t.slice(1)); }} />
        )}
        {c.tipo === "email" && (
          <a className="chiama" href={valore ? `mailto:${valore}` : undefined} title="Scrivi e-mail"><Mail size={14} strokeWidth={2} /></a>
        )}
        {c.mappa && (() => {
          // Apre Google Maps (sul telefono l'app) sull'indirizzo, da lì si avvia il navigatore
          const dove = c.mappa({ ...dati, ...testoRifNomi() }).replace(/\s+/g, " ").trim();
          return dove.replace(/[\s,]/g, "") ? (
            <a className="mappa" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(dove)}`} target="_blank" rel="noopener noreferrer"
              title={`Apri in Maps: ${dove}`} aria-label={`Apri in Maps: ${dove}`}>
              <MapPin size={15} strokeWidth={2.2} /> Maps
            </a>
          ) : null;
        })()}
        {c.colori && valore && <span className="quadratino" style={{ background: c.colori[valore] ?? "#999" }} />}
        {c.tipo === "telefono" && (
          <a className="chiama" href={valore ? `tel:${valore.replace(/\s/g, "")}` : undefined} title="Chiama">
            <Phone size={13} strokeWidth={2} />
          </a>
        )}
        {c.tipo === "telefono" && c.chiave !== "fax" && WHATSAPP_IN.includes(cfg.sezione) && puoWhatsapp && linkWhatsapp(valore) && (
          <a className="whatsapp" href={linkWhatsapp(valore)!} target="_blank" rel="noopener noreferrer" title="Scrivi su WhatsApp" aria-label={`Scrivi su WhatsApp a ${valore}`}>
            <MessageCircle size={14} strokeWidth={2} />
          </a>
        )}
      </div>
    );
  };

  // Sul telefono alcuni campi (es. il cliente del rapportino) vanno in cima alla scheda
  const principaliTutti = campiVisibili.filter((c) => !c.linguetta && (!c.mostraSe || c.mostraSe(dati)));
  const principali = telefono
    ? [...principaliTutti.filter((c) => c.primoSuTelefono), ...principaliTutti.filter((c) => !c.primoSuTelefono && !(cfg.righe && c.sottoMaterialiSuTelefono))]
    : principaliTutti;
  // ...e altri sotto i materiali
  const sottoMateriali = telefono && cfg.righe ? principaliTutti.filter((c) => c.sottoMaterialiSuTelefono && !c.primoSuTelefono) : [];

  // Totali in fondo alla scheda (Pagamento in contanti … Totale)
  const piedeTotali = () => {
    const ufficio = profilo?.ruolo === "admin" || (profilo?.guadagno ?? ["Titolare", "Amministrativo"].includes(String(profilo?.mansione ?? "")));
    const piede = cfg.piede && senzaPrezzi(cfg.piede, vedePrezzi).filter((c) => (!c.soloUfficio || ufficio) && (!c.mostraSe || c.mostraSe(dati)));
    return !!piede?.length && (
          <div className="piede-totali">
            {piede.map((c) => (
              <label key={c.chiave} className={`voce-piede${c.tipo === "booleano" ? "" : " valore"}${c.chiave === "_guadagno" ? (Number(totali._guadagno ?? 0) >= 0 ? " guadagno-si" : " guadagno-no") : ""}`}>
                <span>{c.etichetta}</span>
                {c.tipo === "booleano" ? (
                  <input type="checkbox" checked={!!dati[c.chiave]} disabled={!modificabile} onChange={(e) => cambia(c.chiave, e.target.checked)} />
                ) : c.solaLettura ? (
                  <b>{euro(c.chiave in totali ? totali[c.chiave] : dati[c.chiave] ?? 0)}</b>
                ) : (
                  <input type="number" step="0.01" className="destra" value={String(dati[c.chiave] ?? "")} readOnly={!modificabile}
                    onChange={(e) => cambia(c.chiave, e.target.value)} />
                )}
              </label>
            ))}
          </div>
        );
  };

  const righeMateriali = () => {
    // Le righe dei materiali mostrano sempre i prezzi; i totali del documento solo a chi ha il permesso
    const rc = cfg.righe!;
    const divisibile = cfg.sezione === "rapporti";
    const divisione = divisibile ? totaliDivisi(dati, righe) : null;
    const piedeGruppi = cfg.piedeGruppi?.map((g) => ({ ...g, campi: senzaPrezzi(g.campi, vedePrezzi) })).filter((g) => g.campi.length);
    return (
      <div className="area-righe">
        {modificabile && telefono && (
          <div className="barra-righe-telefono">
            <button type="button" className="btn blu" onClick={() => setCercaMateriale(true)}><PackagePlus size={18} /> Aggiungi materiale</button>
            {cfg.sezione === "rapporti" && <button type="button" className="btn blu da-ddt" onClick={() => setDaDdt(true)}><Truck size={18} /> Aggiungi da DDT</button>}
            {cfg.sezione === "preventivi" && <button type="button" className="btn blu da-ddt" onClick={() => setDaOfferte(true)}>📥 Da preventivi fornitori</button>}
            <button type="button" className="btn grigio" onClick={() => aggiungiRiga()}><PencilLine size={17} /> Riga libera</button>
            {cfg.sezione === "rapporti" && <button type="button" className="btn verde consigliati" onClick={() => setConsigliati(true)}><Sparkles size={17} /> Materiali consigliati</button>}
            {cfg.sezione === "rapporti" && <button type="button" className="btn fattura-tutto" onClick={fatturaTutto}><Receipt size={17} /> Fattura tutto</button>}
            {cfg.sezione === "rapporti" && admin && <button type="button" className="btn arancio dividi" onClick={() => setDividi(true)}><Split size={17} /> Dividi rapportino</button>}
          </div>
        )}
        {telefono && (
          <div className="righe-telefono">
            {(() => {
              // Sul telefono una riga per materiale: descrizione, quantità e i due importi principali (gli altri dati restano salvati)
              const quantita = rc.colonne.find((c) => c.chiave === "quantita");
              const descrizione = rc.colonne.find((c) => c.chiave === "descrizione");
              const altre = rc.colonne.filter((c) => ["prezzo", "ricarico", "costo", "sconto", "iva"].includes(c.chiave)).slice(0, 2);
              const campo = (r: Record<string, unknown>, i: number, c: typeof rc.colonne[number]) =>
                c.solaLettura || !modificabile ? (
                  <span className="valore-riga">{c.tipo === "euro" ? euro(r[c.chiave]) : c.conTecnici ? <TestoConTecnici testo={String(r[c.chiave] ?? "")} /> : String(r[c.chiave] ?? "")}</span>
                ) : (
                  c.tipo && c.tipo !== "testo"
                    ? <CampoNumero aria-label={c.titolo} valore={r[c.chiave]} euro={c.tipo === "euro"} onCambia={(v) => cambiaRiga(i, c.chiave, v)} />
                    : <input type="text" aria-label={c.titolo} value={String(r[c.chiave] ?? "")} onChange={(e) => cambiaRiga(i, c.chiave, e.target.value)} />
                );
              return (
                <>
                  {righe.length > 0 && (
                    <div className="riga-materiale-telefono intestazione">
                      <span>{descrizione?.titolo ?? "Materiale"}</span>
                      <span>{quantita?.titolo === "Quantità" ? "Q.tà" : quantita?.titolo}</span>
                      {altre.map((c) => <span key={c.chiave}>{c.titolo.replace("Ricarico %", "Ric. %")}</span>)}
                      {modificabile && <span />}
                    </div>
                  )}
                  {righe.map((r, i) => (
                    <div key={i} className={`riga-materiale-telefono${altre.length < 2 ? " " + ["senza-altre", "una-altra"][altre.length] : ""}${r.non_approvato ? " non-approvata" : ""}`}>
                      <span className="descrizione-con-foto">
                      <span className={`foto-riga${r.materiale_id && cfg.tabella !== "materiali" ? " foto-apribile" : ""}`} title={r.materiale_id ? "Apri la scheda del materiale" : undefined}
                        onClick={(e) => { if (!r.materiale_id || cfg.tabella === "materiali") return; e.stopPropagation(); apriMateriale(r.materiale_id); }}>
                        {fotoDi(r.materiale_id as number) ? <Miniatura percorso={fotoDi(r.materiale_id as number)!} archivio="materiali" /> : r.materiale_id && cfg.sezione === "ddt_acquisto" ? <Camera size={14} className="senza-foto" /> : null}</span>
                      {descrizione && modificabile && !descrizione.solaLettura && !r.materiale_id ? (
                        <input className="descrizione-riga" aria-label={descrizione.titolo} placeholder={descrizione.titolo} value={String(r.descrizione ?? "")}
                          onChange={(e) => cambiaRiga(i, "descrizione", e.target.value)} />
                      ) : (
                        <button type="button" className={`descrizione-riga${descrizioneAperta === i ? " aperta" : ""}`} title={String(r.descrizione ?? "")}
                          onClick={() => setDescrizioneAperta(descrizioneAperta === i ? null : i)}
                          onDoubleClick={() => r.materiale_id && apriMateriale(r.materiale_id)}>{String(r.descrizione ?? "")}</button>
                      )}
                      {descrizioneAperta === i && !!r.materiale_id && cfg.tabella !== "materiali" &&
                        <button type="button" className="link vedi-materiale" onClick={() => apriMateriale(r.materiale_id)}>Vedi scheda materiale</button>}
                      {!!r.non_approvato && <span className="tag-non-approvato" title="Preventivo non approvato: non viene fatturato">Prev. non approvato</span>}
                      </span>
                      {quantita ? <span className="quantita-riga">{campo(r, i, quantita)}</span> : <span />}
                      {altre.map((c) => <span key={c.chiave}>{campo(r, i, c)}</span>)}
                      {modificabile && (
                        <button type="button" className="togli-riga" aria-label="Togli questa riga" onClick={() => { segna(); setRighe((rr) => rr.filter((_, j) => j !== i)); }}><CircleMinus size={19} /></button>
                      )}
                      {!!r.riga_ddt_id && <span className="conto-ddt-telefono">{contoDdt(r)}</span>}
                    </div>
                  ))}
                </>
              );
            })()}
            {!righe.length && <p className="vuoto-linguetta">Nessun materiale aggiunto.</p>}
          </div>
        )}
        {modificabile && !telefono && (
          <div className="barra-righe">
            <button type="button" title="Aggiungi materiali (o riga libera)" onClick={() => setCercaMateriale(true)}><CirclePlus size={30} strokeWidth={1.4} /></button>
            <button type="button" title={spuntate.size ? `Elimina i ${spuntate.size} materiali selezionati` : "Elimina riga (per eliminarne più insieme spunta le caselle a sinistra)"}
              disabled={rigaSel === null && !spuntate.size} onClick={eliminaRighe}><CircleMinus size={30} strokeWidth={1.4} /></button>
            {spuntate.size > 0 && <button type="button" className="btn rosso elimina-spuntate" onClick={eliminaRighe}>Elimina {spuntate.size === 1 ? "1 selezionato" : `${spuntate.size} selezionati`}</button>}
            <button type="button" title="Sposta giù" onClick={() => spostaRiga(1)}><ArrowDown size={22} strokeWidth={2} className="cerchiata" /></button>
            <button type="button" title="Sposta su" onClick={() => spostaRiga(-1)}><ArrowUp size={22} strokeWidth={2} className="cerchiata" /></button>
            <button type="button" title="Aggiungi una riga libera da compilare a mano" onClick={() => aggiungiRiga()}><PencilLine size={22} strokeWidth={2} className="cerchiata" /></button>
            {cfg.sezione === "rapporti" && <button type="button" className="btn blu da-ddt" title="Aggiungi i materiali di un DDT di acquisto" onClick={() => setDaDdt(true)}>Aggiungi da DDT</button>}
            {cfg.sezione === "preventivi" && <button type="button" className="btn blu da-ddt" title="Aggiungi i materiali di una o più offerte dei fornitori" onClick={() => setDaOfferte(true)}>📥 Da preventivi fornitori</button>}
            {cfg.sezione === "rapporti" && <button type="button" className="btn verde consigliati" title="Materiali usati di solito insieme a quelli inseriti" onClick={() => setConsigliati(true)}><Sparkles size={16} /> Materiali consigliati</button>}
            {cfg.sezione === "rapporti" && <button type="button" className="btn fattura-tutto" title="Tutte le voci del rapportino da fatturare" onClick={fatturaTutto}><Receipt size={16} /> Fattura tutto</button>}
            {cfg.sezione === "rapporti" && admin && <button type="button" className="btn arancio dividi" title="Scegli cosa fatturare e cosa resta nei preventivi non approvati" onClick={() => setDividi(true)}><Split size={16} /> Dividi rapportino</button>}
          </div>
        )}
        {!telefono && <div className="tabella-righe" ref={tabellaRighe}>
          <table>
            <thead>
              <tr><th style={{ width: modificabile ? 26 : 16 }} className="spunta-righe">{modificabile && righe.length > 0 && <input type="checkbox" title="Seleziona tutti i materiali" aria-label="Seleziona tutti"
                checked={spuntate.size === righe.length} onChange={(e) => setSpuntate(e.target.checked ? new Set(righe.map((_, j) => j)) : new Set())} />}</th>{divisione?.diviso && <th className="cella-fattura" title="Fatturare o preventivo non approvato">Fatt.</th>}<th className="foto-cella" aria-label="Foto" />{rc.colonne.map((c) => <th key={c.chiave} className={c.classe} style={{ width: c.larghezza }}>{c.titolo}</th>)}{cfg.sezione === "ddt_acquisto" && <th className="cella-cambia">Materiale</th>}</tr>
            </thead>
            <tbody>
              {righe.map((r, i) => (
                <tr key={i} className={`${i === rigaSel ? "attiva" : ""}${spuntate.has(i) ? " spuntata" : ""}${r.non_approvato ? " non-approvata" : ""}${r.modificata_il ? " riga-modificata" : ""}${r.solo_preventivo ? " solo-preventivo" : ""}`} onClick={() => setRigaSel(i)}
                  onDoubleClick={(e) => {
                    const t = e.target as HTMLElement;
                    // Nei campi da modificare il doppio clic serve a selezionare il testo
                    if (!r.materiale_id || t.closest("button, input[type=checkbox], input.numero-riga, select, textarea")) return;
                    window.getSelection()?.removeAllRanges();
                    apriMateriale(r.materiale_id);
                  }}
                  title={r.modificata_il ? `Materiale cambiato a mano il ${new Date(String(r.modificata_il)).toLocaleDateString("it-IT")}. ${String(r.modifica ?? "")}${r.codice_originale ? ` · codice fornitore ${String(r.codice_originale)}` : ""}` : r.materiale_id ? "Doppio clic per vedere la scheda del materiale" : undefined}>
                  <td className="indicatore-riga spunta-righe">{modificabile
                    ? <input type="checkbox" aria-label="Seleziona questo materiale" checked={spuntate.has(i)} onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setSpuntate((s0) => { const n = new Set(s0); if (e.target.checked) n.add(i); else n.delete(i); return n; })} />
                    : i === rigaSel ? "▸" : ""}</td>
                  {divisione?.diviso && <td className="cella-fattura">
                    <button type="button" disabled={!modificabile || !admin} className={r.non_approvato ? "prev" : "fattura"}
                      title={r.non_approvato ? "Preventivo non approvato (tocca per fatturarlo)" : "Da fatturare (tocca per metterlo nei preventivi non approvati)"}
                      onClick={(e) => { e.stopPropagation(); segna(); setRighe((rr) => rr.map((x, j) => (j === i ? { ...x, non_approvato: !x.non_approvato } : x))); }}>
                      {r.non_approvato ? <FileClock size={16} /> : <Receipt size={16} />}
                    </button>
                  </td>}
                  <td className="foto-cella"><span className={`foto-riga${r.materiale_id && cfg.tabella !== "materiali" ? " foto-apribile" : ""}`} title={r.materiale_id ? "Apri la scheda del materiale" : undefined}
                        onClick={(e) => { if (!r.materiale_id || cfg.tabella === "materiali") return; e.stopPropagation(); apriMateriale(r.materiale_id); }}>
                        {fotoDi(r.materiale_id as number) ? <Miniatura percorso={fotoDi(r.materiale_id as number)!} archivio="materiali" /> : r.materiale_id && cfg.sezione === "ddt_acquisto" ? <Camera size={14} className="senza-foto" /> : null}</span></td>
                  {rc.colonne.map((c) => (
                    <td key={c.chiave} className={[c.tipo && c.tipo !== "testo" ? "destra" : "", c.classe ?? ""].join(" ").trim() || undefined}>
                      {c.solaLettura || !modificabile ? (
                        c.tipo === "euro" ? euro(r[c.chiave]) : c.conTecnici ? <TestoConTecnici testo={String(r[c.chiave] ?? "")} /> : String(r[c.chiave] ?? "")
                      ) : (
                        c.tipo && c.tipo !== "testo"
                          ? <CampoNumero aria-label={c.titolo} valore={r[c.chiave]} euro={c.tipo === "euro"} onCambia={(v) => cambiaRiga(i, c.chiave, v)} />
                          : <input type="text" value={String(r[c.chiave] ?? "")} onChange={(e) => cambiaRiga(i, c.chiave, e.target.value)} />
                      )}
                      {c.chiave === "descrizione" && contoDdt(r)}
                    </td>
                  ))}
                  {cfg.sezione === "ddt_acquisto" && <td className="cella-cambia">
                    {/* Come l'ha scritto il fornitore, se diverso dal materiale abbinato: così si vede subito un abbinamento sbagliato */}
                    {!!r.descrizione_originale && String(r.descrizione_originale).trim().toUpperCase() !== String(r.descrizione ?? "").trim().toUpperCase() &&
                      <span className="sul-ddt" title="Come è scritto sul DDT del fornitore">Sul DDT: {r.codice_originale ? `${String(r.codice_originale)} · ` : ""}{String(r.descrizione_originale)}</span>}
                    {!!r.modificata_il && <span className="tag-modificata">modificato</span>}
                    {!!r.materiale_id && <button type="button" className="link" title="Apri la scheda del materiale: nome, foto, prezzi"
                      onClick={(e) => { e.stopPropagation(); apriMateriale(r.materiale_id); }}>Scheda</button>}
                    {modificabile && <button type="button" className="link" title="Questa riga è abbinata al materiale sbagliato: scegline un altro"
                      onClick={(e) => { e.stopPropagation(); setSostituisci(i); }}>Cambia</button>}
                  </td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
        {divisione?.diviso && (
          <div className="riepilogo-diviso">
            <span className="fattura"><Receipt size={15} /> Da fatturare <b>{euro(divisione.daFatturare) || "0,00 €"}</b></span>
            <span className="prev"><FileClock size={15} /> Preventivi non approvati <b>{euro(divisione.nonApprovato) || "0,00 €"}</b></span>
            {modificabile && admin && <button type="button" className="link" onClick={() => setDividi(true)}>Cambia</button>}
          </div>
        )}
        {modificabile && telefono && (
          <button type="button" className="riga-codice riga-codice-telefono" onClick={() => setLettore(true)}>
            <span>Codice a barre: tocca per inquadrarlo</span>
            <Barcode size={22} />
          </button>
        )}
        {/* Sotto i materiali: manodopera del preventivo (a sinistra) e codice a barre (a destra) */}
        <div className="sotto-righe">
        {cfg.sezione === "preventivi" && (() => {
          // Preventivo: manodopera = ore × numero di tecnici × tariffa oraria (entra nell'imponibile)
          const num = (k: string) => (dati[k] == null || dati[k] === "" ? "" : String(dati[k]));
          const campoNum = (k: string, etichetta: string, passo = "0.5") => (
            <label className="mp-campo">{etichetta}
              <input type="number" inputMode="decimal" step={passo} min="0" value={num(k)} disabled={!modificabile}
                onChange={(e) => cambia(k, e.target.value === "" ? null : Number(e.target.value))} />
            </label>
          );
          return (
            <div className="manodopera-preventivo">
              <b>Manodopera</b>
              {campoNum("ore_lavoro", "Ore di lavoro")}
              <span className="mp-per">×</span>
              {campoNum("numero_tecnici", "N. tecnici", "1")}
              <span className="mp-per">×</span>
              {campoNum("tariffa_oraria", "Tariffa oraria €", "0.01")}
              <span className="mp-per">=</span>
              <span className="mp-totale">{euro(totali.manodopera ?? 0) || "0,00 €"}</span>
              <label className={`mp-ricarico${dati.senza_ricarico ? " escluso" : ""}`} title="Togli la spunta per mettere i materiali a prezzo base (senza ricarico). Rimettendola il ricarico di ogni materiale torna come prima.">
                <input type="checkbox" checked={!dati.senza_ricarico} disabled={!modificabile} onChange={(e) => cambia("senza_ricarico", !e.target.checked)} />
                {dati.senza_ricarico ? "Ricarico escluso" : "Ricarico sui materiali"}
              </label>
            </div>
          );
        })()}
        {modificabile && !telefono && (
          <div className="riga-codice">
            <input
              value={codice}
              placeholder="Codice a barre"
              onChange={(e) => setCodice(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (codice.trim()) leggiCodice(codice.trim());
                  setCodice("");
                }
              }}
            />
            <Barcode size={22} />
          </div>
        )}
        </div>
        {!!piedeGruppi?.length && (
          <div className="piede-gruppi">
            {piedeGruppi.map((g) => (
              <div key={g.titolo} className="gruppo-piede">
                <div className="titolo-gruppo">{g.titolo}</div>
                {g.campi.map((c) => (
                  <label key={c.chiave} className="voce-piede valore">
                    <span>{c.etichetta}</span>
                    {c.tipo === "booleano" ? (
                      <input type="checkbox" checked={!!dati[c.chiave]} disabled={!modificabile} onChange={(e) => cambia(c.chiave, e.target.checked)} />
                    ) : c.solaLettura ? (
                      <b>{euro(c.chiave in totali ? totali[c.chiave] : dati[c.chiave] ?? 0)}</b>
                    ) : c.tipo === "scelta" ? (
                      <select value={String(dati[c.chiave] ?? "")} disabled={!modificabile} onChange={(e) => cambia(c.chiave, e.target.value)}>
                        <option value="" />
                        {(opzioni[c.chiave] ?? []).map((o) => <option key={o.valore} value={o.valore}>{o.etichetta}</option>)}
                      </select>
                    ) : (
                      <input type="number" step="0.01" className="destra" value={String(dati[c.chiave] ?? "")} readOnly={!modificabile}
                        placeholder={c.segnaposto} onChange={(e) => cambia(c.chiave, e.target.value)} />
                    )}
                  </label>
                ))}
              </div>
            ))}
          </div>
        )}
        {/* Sul telefono i totali vanno in fondo, dopo i campi sotto i materiali */}
        {!(telefono && sottoMateriali.length) && piedeTotali()}
      </div>
    );
  };

  const stampa = async () => {
    const finestra = window.open("", "_blank");
    if (!finestra) return setStato("Errore: il browser ha bloccato la finestra di stampa");
    // Dalla finestra di stampa (anche modificata) si può scaricare il PDF: lo fa il gestionale
    (window as unknown as { salvaPdfStampa?: (html: string, titolo: string) => Promise<File> }).salvaPdfStampa =
      async (html, titolo) => { const { filePdf } = await import("../inviaPreventivo"); return filePdf(html, titolo); };
    finestra.document.write(await htmlStampa());
    finestra.document.close();
  };
  // Pagina di stampa del documento (HTML)
  const htmlStampa = async () => {
    // Dati dei record collegati (es. P.IVA ed e-mail del cliente) come "cliente_piva", "cliente_email"
    const collegati: Record<string, unknown> = {};
    for (const col of cfg.colonne.filter((c) => c.riferimento)) {
      const id = dati[col.riferimento!.campo];
      if (vuoto(id)) continue;
      const { data } = await supabase.from(col.riferimento!.tabella).select("*").eq("id", id).single();
      for (const [k, v] of Object.entries(data ?? {})) collegati[`${col.chiave}_${k}`] = v;
    }
    const firma = dati.firma;
    if (firma instanceof Blob) collegati._firma_url = URL.createObjectURL(firma);
    else if (typeof firma === "string" && firma) {
      collegati._firma_url = await urlFirmato(cfg.sezione, firma);
    }
    return cfg.stampa!({ ...dati, ...totali, ...testoRifNomi(), ...collegati }, righe, !vedePrezzi);
  };
  // Preventivo da mandare al cliente (e-mail / WhatsApp): prima si salvano le modifiche; se è impaginato si manda quello
  const preparaInvio = async (): Promise<DatiInvio | null> => {
    if (modificabile && modificata.current) {
      await salva();
      if (modificata.current) { setStato("Errore: il preventivo non è stato salvato, non si può mandare"); return null; }
    }
    const id = Number(valori.id);
    const { data: r } = await supabase.from("preventivi").select("numero, data, cliente_id, impaginato").eq("id", id).maybeSingle();
    const cliente = testoRifNomi().cliente ?? String(dati.cliente ?? "");
    const giorno = r?.data ? String(r.data).split("-").reverse().join("/") : "";
    const titolo = `Preventivo${r?.numero ? ` n. ${r.numero}` : ""}${giorno ? ` del ${giorno}` : ""}`;
    const imp = r?.impaginato as Impaginato | null;
    const html = imp?.soluzioni?.length
      ? await htmlImpaginato({ cliente, data: r?.data, titolo: `${titolo} ${cliente}`.trim() }, imp)
      : await htmlStampa();
    return { id, titolo, html, clienteId: r?.cliente_id ?? dati.cliente_id, cliente };
  };

  // Nomi dei record collegati (es. cliente, tecnico) per la stampa
  const testoRifNomi = () => {
    const o: Record<string, string> = {};
    for (const col of cfg.colonne) if (col.riferimento) o[col.chiave] = testoRif[col.riferimento.campo] ?? "";
    return o;
  };

  return (
    <div className="velo" onMouseDown={() => chiudi()}>
      <form
        className={`finestra-scheda${ingrandita ? " ingrandita" : ""}`}
        onSubmit={salva}
        onChangeCapture={(e) => { if ((e.target as HTMLElement).closest(".finestra-scheda") === e.currentTarget) segna(); }}
        onMouseDown={(e) => { e.stopPropagation(); setMenuAzioni(false); }}
      >
        <div className="scheda-titolo">
          <span><CreditCard size={14} /> {nuovo ? cfg.titoloNuovo : cfg.titoloScheda?.(valori) ?? String(valori[cfg.colonne[0].chiave] ?? "")}</span>
          <span className="comandi">
            <button type="button" title="Riduci" onClick={() => setRidotta(!ridotta)}><Minus size={16} strokeWidth={3} /></button>
            <button type="button" title="Ingrandisci" onClick={() => setIngrandita(!ingrandita)}>
              {ingrandita ? <Minimize2 size={13} strokeWidth={3} /> : <Maximize2 size={13} strokeWidth={3} />}
            </button>
            <button type="button" title="Chiudi" onClick={() => chiudi()}><X size={17} strokeWidth={3} /></button>
          </span>
        </div>

        {!ridotta && (
          <>
            <div className="scheda-corpo">
              <div className="linguette">
                {["Principale", ...(cfg.linguette ?? [])]
                  // Linguette fatte solo di totali nascoste a chi non li vede
                  .filter((l) => !cfg.campi.some((c) => c.linguetta === l) || campiVisibili.some((c) => c.linguetta === l) || cfg.figli?.some((f) => f.linguetta === l))
                  // Su un record nuovo non c'è ancora niente di collegato né di registrato (es. Storico, Impianti, Log Cloud)
                  .filter((l) => !nuovo || l === "Principale" || cfg.campi.some((c) => c.linguetta === l) || !!cfg.figli?.some((f) => f.linguetta === l && f.valoreDa))
                  .map((l) => (
                  <button type="button" key={l} className={l === linguetta ? "attiva" : ""} onClick={() => setLinguetta(l)}>{l}</button>
                ))}
              </div>
              <div className="pannello-linguetta">
                {infoDiritto && (linguetta === "Principale" || linguetta === "Tariffe") && (
                  <div className={`info-diritto${infoDiritto.errore ? " errore-diritto" : ""}`}>
                    <MapPin size={16} /> <span>{infoDiritto.testo}</span>
                    <button type="button" aria-label="Nascondi" onClick={() => setInfoDiritto(null)}><X size={15} /></button>
                  </div>
                )}
                {/* Barra arancione: c'è un'unità esterna e manca la foto della matricola (resta finché non si aggiunge) */}
                {manca && modificabile && (
                  <div className="info-diritto avviso-matricola">
                    <Camera size={16} /> <span>Manca la <b>foto della matricola</b> dell'unità esterna ({String(unitaEsterna!.descrizione ?? "")})</span>
                    <button type="button" className="btn blu piccolo-btn" onClick={() => fotoMatricolaRef.current?.click()}><Camera size={14} /> Scatta</button>
                    <button type="button" className="btn blu piccolo-btn" onClick={() => galleriaMatricolaRef.current?.click()}><ImageIcon size={14} /> Galleria</button>
                  </div>
                )}
                {linguetta === "Principale" ? (
                  <>
                    <div className="griglia-campi">{principali.map((c, i) => campo(c, !!principali[i - 1]?.finisciRiga))}</div>
                    {cfg.righe && righeMateriali()}
                    {sottoMateriali.length > 0 && (
                      <div className="griglia-campi sotto-materiali">{sottoMateriali.map((c, i) => campo(c, !!sottoMateriali[i - 1]?.finisciRiga))}</div>
                    )}
                    {sottoMateriali.length > 0 && piedeTotali()}
                  </>
                ) : cfg.campi.some((c) => c.linguetta === linguetta) ? (
                  <div className="griglia-campi">
                    {campiVisibili.filter((c) => c.linguetta === linguetta && (!c.mostraSe || c.mostraSe(dati))).map((c, i, a) => campo(c, !!a[i - 1]?.finisciRiga))}
                  </div>
                ) : cfg.figli?.some((f) => f.linguetta === linguetta) ? (
                  <>
                    {cfg.figli.filter((f) => f.linguetta === linguetta).map((f) => (
                      <div key={f.tabella} className="blocco-collegati">
                        {f.titolo && <div className="sezione-scheda grigio">{f.titolo}</div>}
                        {f.valoreDa && vuoto(dati[f.valoreDa])
                          ? <p className="vuoto-linguetta">Scegli prima il cliente nella linguetta Principale.</p>
                          : <RecordCollegati figlio={f} id={(f.valoreDa ? Number(dati[f.valoreDa]) : valori.id) as number | undefined}
                              escludiId={f.valoreDa && f.tabella === cfg.tabella ? valori.id as number | undefined : undefined} />}
                      </div>
                    ))}
                  </>
                ) : linguetta === "Foto" && cfg.sezione === "impianti" ? (
                  <FotoImpianto impiantoId={valori.id as number | undefined} />
                ) : linguetta === "Preventivi da fornitori" ? (
                  <ProgettiCliente clienteId={valori.id as number | undefined} modificabile={modificabile} soloPreventivi />
                ) : linguetta === "Progetti e schede" ? (
                  <ProgettiCliente clienteId={valori.id as number | undefined} modificabile={modificabile} />
                ) : linguetta === "Log Cloud" ? (
                  <LogRecord sezione={cfg.sezione} id={valori.id as number | undefined} />
                ) : (
                  <p className="vuoto-linguetta">Questa linguetta verrà completata quando ricreiamo la sezione collegata.</p>
                )}
              </div>
            </div>

            <div className="scheda-piede">
              <span className={stato.startsWith("Errore") || stato.startsWith("Compilare") ? "errore" : ""}>{stato}</span>
              <span className="utente-scheda" title="Utente collegato: le modifiche vengono registrate a suo nome">
                {profilo?.ruolo === "admin" ? "Amministrazione" : profilo?.nome || profilo?.email}
              </span>
              <span className="comandi-piede">
                {/* Preventivo al cliente: e-mail e WhatsApp */}
                {cfg.sezione === "preventivi" && !nuovo && !nelCestino && !!valori.id && <InviaPreventivo prepara={preparaInvio} />}
                                {/* Azioni principali come pulsanti ben visibili (es. "Prendi in carico") */}
                {!nelCestino && cfg.azioniScheda?.filter((a) => a.inEvidenza && (!a.mostra || a.mostra({ ...valori, ...dati, ...testoRifNomi() }))).map((a, i) => {
                  const d = { ...valori, ...dati, ...testoRifNomi() };
                  return (
                    <button type="button" key={`e${i}`} className="btn azione-evidenza" onClick={() => eseguiAzione(a, d)}>
                      {typeof a.etichetta === "function" ? a.etichetta(d) : a.etichetta}
                    </button>
                  );
                })}
                {modificabile && <button type="submit" className="link blu">Salva</button>}
                {!nuovo && (
                  <span className="tendina-piede">
                    <button type="button" className="link verde" onMouseDown={(e) => e.stopPropagation()} onClick={() => setMenuAzioni(!menuAzioni)}>Azioni</button>
                    {menuAzioni && (
                      <div className="voci" onMouseDown={(e) => e.stopPropagation()}>
                        {!nelCestino && puo(cfg.sezione, "modificare") && (
                          <>
                            {cartelle.filter((a) => a.id !== valori.archivio_id).map((a) => (
                              <button type="button" key={a.id} onClick={() => onSposta(a)}>Sposta in "{a.nome}"</button>
                            ))}
                            {!!valori.archivio_id && <button type="button" onClick={() => onSposta(null)}>Togli dall'archivio</button>}
                          </>
                        )}
                        {!nelCestino && puo(cfg.sezione, "eliminare") && <button type="button" onClick={onElimina}>Elimina</button>}
                        {nelCestino && onRipristina && puo(cfg.sezione, "eliminare") && <button type="button" onClick={onRipristina}>Ripristina</button>}
                        {cfg.stampa && <button type="button" onClick={stampa}>Stampa</button>}
                        {!nelCestino && cfg.azioniScheda?.filter((a) => !a.mostra || a.mostra({ ...valori, ...dati, ...testoRifNomi() })).map((a, i) => {
                          const d = { ...valori, ...dati, ...testoRifNomi() };
                          const testo = typeof a.etichetta === "function" ? a.etichetta(d) : a.etichetta;
                          return (
                            <button type="button" key={i} onClick={() => { setMenuAzioni(false); eseguiAzione(a, d); }}>{testo}</button>
                          );
                        })}
                        {dati.email ? <a href={`mailto:${dati.email}`}>Invia e-mail</a> : null}
                      </div>
                    )}
                  </span>
                )}
                <button type="button" className="link rosso" onClick={() => chiudi()}>Chiudi</button>
              </span>
            </div>
          </>
        )}
      </form>
      {chiediGas && (
        <div className="velo chiedi-salva-velo" onMouseDown={(e) => { e.stopPropagation(); setChiediGas(null); }}>
          <div className="finestra chiedi-salva finestra-matricola finestra-gas" onMouseDown={(e) => e.stopPropagation()}>
            <div className="finestra-titolo">❄️ Gas refrigerante</div>
            <div className="finestra-corpo">
              <p>È stato montato un climatizzatore ({String(unitaEsterna?.descrizione ?? "")}).</p>
              <p><b>È stato aggiunto del gas refrigerante?</b></p>
              {chiediGas.si && (
                <div className="campi-gas">
                  <label>Kg aggiunti
                    <input inputMode="decimal" autoFocus value={chiediGas.kg} placeholder="es. 0,35"
                      onChange={(e) => setChiediGas({ ...chiediGas, kg: e.target.value })}
                      onKeyDown={(e) => { if (e.key === "Enter") { const n = Number(chiediGas.kg.replace(",", ".")); if (n > 0) rispostaGas(n); } }} />
                  </label>
                  <label>Tipo di gas
                    <select value={chiediGas.tipo} onChange={(e) => setChiediGas({ ...chiediGas, tipo: e.target.value })}>
                      {GAS_REFRIGERANTI.map((g) => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </label>
                </div>
              )}
            </div>
            <div className="finestra-piede piede-diritto">
              {!chiediGas.si ? (
                <>
                  <button type="button" className="btn grigio" onClick={() => rispostaGas(0)}>No, nessun gas aggiunto</button>
                  <span style={{ flex: 1 }} />
                  <button type="button" className="btn blu" autoFocus onClick={() => setChiediGas({ ...chiediGas, si: true })}>Sì, è stato aggiunto</button>
                </>
              ) : (
                <>
                  <button type="button" className="btn grigio" onClick={() => setChiediGas({ ...chiediGas, si: false })}>Indietro</button>
                  <span style={{ flex: 1 }} />
                  <button type="button" className="btn blu" disabled={!(Number(chiediGas.kg.replace(",", ".")) > 0)}
                    onClick={() => rispostaGas(Number(chiediGas.kg.replace(",", ".")))}>Conferma e salva</button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {chiediMatricola && (
        <div className="velo chiedi-salva-velo" onMouseDown={(e) => { e.stopPropagation(); setChiediMatricola(null); }}>
          <div className="finestra chiedi-salva finestra-matricola" onMouseDown={(e) => e.stopPropagation()}>
            <div className="finestra-titolo"><Camera size={18} /> Foto della matricola</div>
            <div className="finestra-corpo">
              <p>È stata montata un'unità esterna:<br /><b>{chiediMatricola.descrizione}</b></p>
              <p>Aggiungi al rapportino la <b>foto della targhetta con la matricola</b> dell'unità esterna.</p>
            </div>
            <div className="finestra-piede piede-diritto">
              <button type="button" className="btn grigio" onClick={() => sceltaMatricola("dopo")}>Aggiungila in un secondo momento</button>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn grigio" onClick={() => sceltaMatricola("galleria")}><ImageIcon size={16} /> Galleria</button>
              <button type="button" className="btn blu" autoFocus onClick={() => sceltaMatricola("foto")}><Camera size={16} /> Scatta la foto</button>
            </div>
          </div>
        </div>
      )}
      <input ref={galleriaMatricolaRef} type="file" accept="image/*" hidden onChange={(e) => caricaMatricola(e)} />
      <input ref={fotoMatricolaRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => caricaMatricola(e)} />
      {chiediDiritto && dirittoAuto.current && (
        <div className="velo chiedi-salva-velo" onMouseDown={(e) => { e.stopPropagation(); setChiediDiritto(false); }}>
          <div className="finestra chiedi-salva finestra-diritto" onMouseDown={(e) => e.stopPropagation()}>
            <div className="finestra-titolo">Applicare il diritto di chiamata?</div>
            <div className="finestra-corpo">
              <p>Il diritto di chiamata di <b>{euro(dirittoAuto.current.importo)}</b> è stato messo in automatico: {dirittoAuto.current.accordo
                ? <>c'è un <b>accordo con il cliente</b> ({dirittoAuto.current.accordo}).</>
                : <>il cliente è a circa <b>{Math.round(dirittoAuto.current.km ?? 0)} km</b> dalla sede.</>}</p>
              <p className="piccolo">Se non c'è stata un'uscita (per esempio hai solo consegnato del materiale), salva senza diritto di chiamata.</p>
            </div>
            <div className="finestra-piede piede-diritto">
              <button type="button" className="btn grigio" onClick={() => setChiediDiritto(false)}>Annulla</button>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn rosso" onClick={() => {
                setChiediDiritto(false);
                dirittoDeciso.current = true;
                dirittoAuto.current = null;
                salvaDopoDiritto.current = true;
                setDati((d) => ({ ...d, diritto_chiamata: 0 }));
              }}>Senza diritto di chiamata</button>
              <button type="button" className="btn blu" autoFocus onClick={() => { setChiediDiritto(false); dirittoDeciso.current = true; salva(); }}>
                Sì, applica {euro(dirittoAuto.current.importo)}
              </button>
            </div>
          </div>
        </div>
      )}
      {chiediPrima && (
        <div className="velo" onMouseDown={() => setChiediPrima(null)}>
          <div className="finestra finestra-chiedi" onMouseDown={(e) => e.stopPropagation()}>
            <div className="finestra-titolo">Ci sono modifiche non salvate</div>
            <div className="finestra-corpo">
              <p>Vuoi salvare le modifiche del preventivo prima di continuare?</p>
              <p className="piccolo">Con <b>"Continua senza salvare"</b> l'impaginato usa lo stesso le modifiche (materiali, ore…), ma il preventivo resta com'era.</p>
            </div>
            <div className="finestra-piede">
              <button type="button" className="btn grigio" onClick={() => setChiediPrima(null)}>Annulla</button>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn grigio" onClick={senzaSalvare}>Continua senza salvare</button>
              <button type="button" className="btn blu" onClick={salvaEPoi}>Salva e continua</button>
            </div>
          </div>
        </div>
      )}
      {chiediSalva && (
        <div className="velo chiedi-salva-velo" onMouseDown={(e) => { e.stopPropagation(); setChiediSalva(false); }}>
          <div className="finestra chiedi-salva" onMouseDown={(e) => e.stopPropagation()}>
            <div className="finestra-titolo">Salvare le modifiche?</div>
            <div className="finestra-corpo">
              <p>Hai fatto delle modifiche che non sono ancora state salvate.</p>
            </div>
            <div className="finestra-piede">
              <button type="button" className="btn grigio" onClick={() => setChiediSalva(false)}>Annulla</button>
              <span style={{ flex: 1 }} />
              <button type="button" className="btn rosso" onClick={() => { setChiediSalva(false); onChiudi(); }}>Esci senza salvare</button>
              <button type="button" className="btn blu" autoFocus onClick={() => { setChiediSalva(false); salva(); }}>Salva</button>
            </div>
          </div>
        </div>
      )}
      {lettore && <LettoreCodice onLetto={codiceLetto} onChiudi={() => setLettore(false)} />}
      {materialeAperto && (
        <div onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Scheda cfg={ARCHIVI.materiali} valori={materialeAperto} cartelle={[]} nelCestino={!!materialeAperto.eliminato_il}
            onChiudi={() => setMaterialeAperto(null)}
            onSalvato={async (id) => {
              setMaterialeAperto(null);
              dimenticaFoto(id);
              const { data: m } = await supabase.from("materiali").select("id, descrizione, foto").eq("id", id).single();
              // Nel DDT la descrizione della riga segue il nome nuovo del materiale
              if (m && cfg.sezione === "ddt_acquisto" && modificabile) {
                const nuova = String(m.descrizione ?? "");
                if (righe.some((r) => Number(r.materiale_id) === id && String(r.descrizione ?? "") !== nuova)) {
                  segna();
                  setRighe((rr) => rr.map((r) => (Number(r.materiale_id) === id ? { ...r, descrizione: nuova } : r)));
                }
              }
              setRighe((rr) => [...rr]);
            }}
            onElimina={() => alert("Per eliminare il materiale aprilo dalla sezione Magazzino")}
            onSposta={() => alert("Per spostarlo aprilo dalla sezione Magazzino")} />
        </div>
      )}
      {sostituisci !== null && (
        <div onMouseDown={(e) => e.stopPropagation()}>
          <CercaMateriale titolo={`Cambia il materiale della riga: ${String(righe[sostituisci]?.descrizione ?? "")}`}
            testoIniziale="" onChiudi={() => setSostituisci(null)} onScegli={(m) => cambiaMaterialeRiga(sostituisci, m as Record<string, unknown>)} />
        </div>
      )}
      {cercaMateriale && (
        <div onMouseDown={(e) => e.stopPropagation()}>
          <CercaMateriale chiediQuantita onChiudi={() => setCercaMateriale(false)}
            onScegli={(m, q) => aggiungiRiga({ ...rigaDaMateriale(m), ...(q !== undefined ? { quantita: q } : {}) })} onRigaVuota={() => aggiungiRiga()}
            // Preventivi: voce descrittiva che vale solo per questo preventivo (non va in magazzino; script 0079)
            onVoceDescrittiva={cfg.sezione === "preventivi" ? (v) => aggiungiRiga({ materiale_id: null, codice_barre: null, descrizione: v.descrizione, unita_misura: v.unita,
              quantita: v.quantita, prezzo_base: v.prezzo, ricarico: 0, solo_preventivo: true }) : undefined} />
        </div>
      )}
      {sceltaPrev && (
        <SceltaPreventivo clienteId={dati.cliente_id ? Number(dati.cliente_id) : null} nomeCliente={String(testoRif.cliente_id ?? dati.cliente ?? "")}
          attuale={String(dati[sceltaPrev] ?? "")} onChiudi={() => setSceltaPrev(null)}
          onScelta={(scelti) => {
            const testo = scelti.map(testoRiferimento).join(SEPARATORE_RIF);
            cambia(sceltaPrev, testo || null);
            // Il totale dei preventivi scelti (senza IVA, come l'imponibile del rapportino) si copia nel rapportino:
            // vale come totale solo con "Considera totale preventivo", e serve a vedere il guadagno
            if (cfg.sezione === "rapporti" && scelti.length) cambia("totale_preventivo", Math.round(scelti.reduce((t, p) => t + Number(p.prezzo_scontato ?? p.imponibile ?? p.totale ?? 0), 0) * 100) / 100);
            setStato(testo ? `Riferimento: ${testo}` : "Riferimento al preventivo tolto");
            setSceltaPrev(null);
          }} />
      )}
      {daOfferte && (
        <div onMouseDown={(e) => e.stopPropagation()}>
          <ImportaPreventivoFornitore clienteId={dati.cliente_id ? Number(dati.cliente_id) : null} onChiudi={() => setDaOfferte(false)}
            onRighe={(nuove, riassunto) => {
              segna();
              setRighe((rr) => [...rr, ...nuove.map((r, i) => cfg.righe!.ricalcola({ ...r, ordine: rr.length + i }, undefined, dati))]);
              setDaOfferte(false);
              setStato(`Aggiunte ${riassunto}. Ricorda di salvare.`);
            }} />
        </div>
      )}
      {daDdt && (
        <div onMouseDown={(e) => e.stopPropagation()}>
          <AggiungiDaDdt tecnicoId={dati.tecnico_id ? Number(dati.tecnico_id) : null} data={String(dati.data ?? "")}
            onChiudi={() => setDaDdt(false)} onAggiungi={aggiungiDaDdt} />
        </div>
      )}
      {dividi && (
        <div onMouseDown={(e) => e.stopPropagation()}>
          <DividiRapportino dati={dati} righe={righe} onChiudi={() => setDividi(false)}
            onApplica={(no, servizi) => {
              segna();
              setRighe((rr) => rr.map((r, i) => ({ ...r, non_approvato: !!no[i] })));
              cambia("servizi_non_approvati", servizi.join(",") || null);
              setDividi(false);
            }} />
        </div>
      )}
      {consigliati && (
        <div onMouseDown={(e) => e.stopPropagation()}>
          <MaterialiConsigliati righe={righe} onChiudi={() => setConsigliati(false)}
            onAggiungi={(scelti) => scelti.forEach((materiale) => aggiungiRiga({ ...rigaDaMateriale(materiale), quantita: 1 }))} />
        </div>
      )}
      {gestione && (
        <div onMouseDown={(e) => e.stopPropagation()}>
          <GestioneElenco
          titolo={gestione.titoloOpzioni!}
          tabella={gestione.opzioniDa!}
          colonne={gestione.colonneOpzioni}
            onChiudi={() => { setGestione(null); setVersioneOpzioni((v) => v + 1); }}
          />
        </div>
      )}
    </div>
  );
}

// Storico delle modifiche del record (dal registro attività, visibile all'admin)
function LogRecord({ sezione, id }: { sezione: string; id?: number }) {
  const [voci, setVoci] = useState<{ id: number; azione: string; il: string; profili: { email: string } | null }[] | null>(null);

  useEffect(() => {
    if (id === undefined) return setVoci([]);
    supabase
      .from("registro")
      .select("id, azione, il, profili(email)")
      .like("azione", `${sezione}_%`)
      .eq("dettagli->>id", String(id))
      .order("il", { ascending: false })
      .then(({ data }) => setVoci((data as never) ?? []));
  }, [sezione, id]);

  if (!voci) return <p className="vuoto-linguetta">Caricamento…</p>;
  if (!voci.length) return <p className="vuoto-linguetta">Nessuna modifica registrata.</p>;
  return (
    <table className="griglia">
      <thead><tr><th>Data e ora</th><th>Utente</th><th>Operazione</th></tr></thead>
      <tbody>
        {voci.map((v) => (
          <tr key={v.id}>
            <td>{new Date(v.il).toLocaleString("it-IT")}</td>
            <td>{v.profili?.email ?? "—"}</td>
            <td>{v.azione.replace(`${sezione}_`, "")}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Record collegati mostrati in una linguetta (es. gli impianti del cliente)
function RecordCollegati({ figlio, id, escludiId }: { figlio: NonNullable<Archivio["figli"]>[number]; id?: number; escludiId?: number }) {
  const { vedePrezzi } = useAuth();
  const colonne = senzaPrezzi(figlio.colonne, vedePrezzi);
  const { puo } = useAuth();
  const [righe, setRighe] = useState<Record<string, unknown>[] | null>(null);
  const [aperto, setAperto] = useState<{ cfg: Archivio; valori: Record<string, unknown> } | null>(null);
  const [versione, setVersione] = useState(0);
  const apribile = !!figlio.apri && !!ARCHIVI[figlio.apri.sezione] && puo(figlio.apri.sezione, "vedere");

  // Apre la scheda del documento collegato (stessa lettura della sua sezione, nomi collegati appiattiti)
  const apri = async (r: Record<string, unknown>) => {
    if (!apribile) return;
    const cfgDoc = ARCHIVI[figlio.apri!.sezione];
    const id = figlio.apri!.id(r);
    if (id === null || id === undefined) return;
    const { data, error } = await supabase.from(cfgDoc.tabella).select(cfgDoc.select ?? "*").eq("id", id).single();
    if (error || !data) return alert("Documento non trovato" + (error ? ": " + error.message : ""));
    const valori = { ...(data as unknown as Record<string, unknown>) };
    for (const [k, v] of Object.entries(valori)) if (v && typeof v === "object" && "nome" in v) valori[k] = (v as { nome: unknown }).nome;
    setAperto({ cfg: cfgDoc, valori });
  };

  useEffect(() => {
    if (id === undefined) return setRighe([]);
    let q = supabase.from(figlio.tabella).select(figlio.select ?? "*").eq(figlio.campo, id);
    // Le righe di dettaglio (es. righe dei rapporti) non hanno il cestino
    if (!figlio.select || figlio.cestino) q = q.is("eliminato_il", null);
    q.order(figlio.ordine ?? "id", { ascending: !figlio.ordine || !!figlio.crescente })
      .then(({ data }) => {
        // La scheda aperta non compare nel suo stesso storico
        let r = ((data as unknown as Record<string, unknown>[]) ?? []).filter((x) => !figlio.escludi?.(x) && (escludiId === undefined || x.id !== escludiId));
        if (figlio.recentiPer) {
          const v = (x: Record<string, unknown>) => String(figlio.recentiPer!.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], x) ?? "");
          r = [...r].sort((a, b) => v(b).localeCompare(v(a)));
        }
        setRighe(r);
      });
  }, [figlio, id, versione, escludiId]);

  if (!righe) return <p className="vuoto-linguetta">Caricamento…</p>;
  if (!righe.length && !figlio.modifica) return <p className="vuoto-linguetta">Nessun elemento collegato.</p>;
  const togli = async (r: Record<string, unknown>) => {
    if (!figlio.modifica || !confirm(`Togliere "${String(r.descrizione ?? "")}"?`)) return;
    const errore = await figlio.modifica.togli(r);
    if (errore) return alert(/function|does not exist|schema cache/i.test(errore) ? "Esegui su Supabase lo script 0048_correzioni_impianti.sql" : errore);
    setVersione((v) => v + 1);
  };
  return (
    <>
    {figlio.modifica && id !== undefined && <AggiungiRiga onAggiungi={async (t, q, u) => {
      const errore = await figlio.modifica!.aggiungi(id, t, q, u);
      if (errore) { alert(/function|does not exist|schema cache/i.test(errore) ? "Esegui su Supabase lo script 0048_correzioni_impianti.sql" : errore); return false; }
      setVersione((v) => v + 1); return true;
    }} />}
    {!righe.length && <p className="vuoto-linguetta">Nessun materiale.</p>}
    {aperto && (
      <Scheda
        cfg={aperto.cfg}
        valori={aperto.valori}
        cartelle={[]}
        nelCestino={!!aperto.valori.eliminato_il}
        onChiudi={() => setAperto(null)}
        onSalvato={() => { setAperto(null); setVersione((v) => v + 1); }}
        onElimina={() => alert(`Per eliminare questo documento aprilo dalla sezione ${aperto.cfg.titolo}`)}
        onSposta={() => alert(`Per spostarlo in un archivio aprilo dalla sezione ${aperto.cfg.titolo}`)}
      />
    )}
    <table className={`griglia${apribile ? " righe-apribili" : ""}`}>
      <thead><tr>{colonne.map((c) => <th key={c.chiave}>{c.titolo}</th>)}{figlio.modifica && <th />}</tr></thead>
      <tbody>
        {righe.map((r, i) => (
          <tr key={i} onClick={() => apri(r)} title={apribile ? `Clicca per aprire (${ARCHIVI[figlio.apri!.sezione].titolo})` : undefined}>
            {colonne.map((c) => (
              <td key={c.chiave} data-titolo={c.titolo} className={c.classe}>{(() => {
                // Chiavi annidate, es. "rapporto.numero"
                const v = c.valore ? c.valore(r) : c.chiave.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | null)?.[k], r);
                return c.tipo === "data" ? dataIt(v) : c.tipo === "euro" ? euro(v) : c.tipo === "booleano" ? (v ? "Sì" : "No")
                  : c.tipo === "numero" && v !== null && v !== undefined && v !== "" ? Number(v).toLocaleString("it-IT", { maximumFractionDigits: 4 }) : String(v ?? "");
              })()}</td>
            ))}
            {figlio.modifica && <td className="cella-togli"><button type="button" className="togli-riga" title="Togli questo materiale"
              onClick={(e) => { e.stopPropagation(); togli(r); }}>✕</button></td>}
          </tr>
        ))}
      </tbody>
    </table>
    {figlio.modifica?.nota && <p className="piccolo nota-modifica">{figlio.modifica.nota}</p>}
    </>
  );
}

// Riga per aggiungere a mano un elemento (descrizione, quantità, unità di misura)
function AggiungiRiga({ onAggiungi }: { onAggiungi: (descrizione: string, quantita: number, unita: string) => Promise<boolean> }) {
  const [testo, setTesto] = useState("");
  const [quantita, setQuantita] = useState("1");
  const [unita, setUnita] = useState("Pz");
  const [invio, setInvio] = useState(false);
  const aggiungi = async () => {
    if (!testo.trim() || invio) return;
    setInvio(true);
    const ok = await onAggiungi(testo.trim(), Number(quantita.replace(",", ".")) || 1, unita);
    setInvio(false);
    if (ok) { setTesto(""); setQuantita("1"); }
  };
  return (
    <div className="aggiungi-riga">
      <input placeholder="Aggiungi materiale (descrizione)…" value={testo} onChange={(e) => setTesto(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); aggiungi(); } }} />
      <input className="q" inputMode="decimal" value={quantita} onChange={(e) => setQuantita(e.target.value)} aria-label="Quantità" />
      <input className="u" value={unita} onChange={(e) => setUnita(e.target.value)} aria-label="Unità di misura" />
      <button type="button" className="btn blu" disabled={!testo.trim() || invio} onClick={aggiungi}>Aggiungi</button>
    </div>
  );
}

// Casella di testo lungo che si allunga col contenuto (anche quando cambia la larghezza della scheda)
function AreaAuto(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const rif = useRef<HTMLTextAreaElement>(null);
  const adatta = () => {
    const t = rif.current;
    if (!t || !t.offsetParent) return;
    t.style.height = "auto";
    t.style.height = `${t.scrollHeight + 2}px`;
  };
  useLayoutEffect(adatta, [props.value]);
  useEffect(() => {
    const t = rif.current;
    if (!t || typeof ResizeObserver === "undefined") return;
    let larghezza = t.clientWidth;
    const ro = new ResizeObserver(() => { if (t.clientWidth !== larghezza) { larghezza = t.clientWidth; adatta(); } });
    ro.observe(t);
    return () => ro.disconnect();
  }, []);
  return <textarea ref={rif} rows={2} {...props} />;
}

// Numero nelle righe (quantità, prezzi, ricarico…): si scrive con la virgola o con il punto, come viene dalla tastiera.
// Mentre si scrive resta il testo battuto (anche "12," o la casella vuota): il valore passa alla riga appena è un numero.
export function CampoNumero({ valore, euro, onCambia, ...resto }: { valore: unknown; euro?: boolean; onCambia: (v: number | null) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const [bozza, setBozza] = useState<string | null>(null);
  const numeroVal = valore == null || valore === "" || !Number.isFinite(Number(valore)) ? null : Number(valore);
  // Si mostra il valore vero (fino a 4 decimali): arrotondato (es. 0,9977 → "1") sembrerebbe già giusto e riscrivendolo
  // la casella non noterebbe il cambio, lasciando il totale com'era. Gli importi in euro hanno almeno 2 decimali.
  const quattro = numeroVal == null ? 0 : Math.round(numeroVal * 10000) / 10000;
  const mostra = numeroVal == null ? "" : (euro && !Number.isInteger(quattro) && Math.round(quattro * 100) === quattro * 100 ? quattro.toFixed(2) : String(quattro)).replace(".", ",");
  return (
    <input {...resto} type="text" inputMode="decimal" autoComplete="off" className={["numero-riga", resto.className].filter(Boolean).join(" ")}
      value={bozza ?? mostra}
      onFocus={(e) => { setBozza(mostra); resto.onFocus?.(e); }}
      onBlur={(e) => { setBozza(null); resto.onBlur?.(e); }}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d.,-]/g, "");
        setBozza(t);
        const s = t.replace(",", ".");
        if (s === "") return onCambia(null);
        if (/^-?\d*\.?\d*$/.test(s) && /\d/.test(s)) onCambia(Number(s));
      }} />
  );
}
