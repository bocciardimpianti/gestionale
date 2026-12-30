import { useEffect, useMemo, useRef, useState } from "react";
import { inizialiParole } from "./Autocompleta";
import DescrizioneMateriale from "./DescrizioneMateriale";
import { Camera, Filter } from "lucide-react";
import { dataIt } from "../supabase";
import { Miniatura } from "./CampoImmagine";
import { useTelefono } from "../telefono";
import { coloreCategoria } from "../categorie";
import { pulisciRicerca } from "../testo";
import { useAuth } from "../auth";
import { senzaPrezzi } from "../prezzi";
import { correggi, creaRicerca, livelloCorrispondenza, normalizza, useSinonimi, vocabolario } from "../ricercaFurba";
import { cercaLaMarca } from "../ordineMateriali";
import { usePreferenza } from "../preferenze";

// Colori degli stati dei documenti (Aperto arancione, Eseguito verde…)
export const COLORI_STATO: Record<string, string> = {
  "Da assegnare": "#ef8c1a", Assegnata: "#3a7dc0", "In carico": "#8e44ad", Completata: "#22b33a",
  Aperto: "#ef8c1a", Eseguito: "#3fae4b", Accettato: "#3fae4b", Chiuso: "#22b33a", Rifiutato: "#d9342b", Annullato: "#d9342b", Annullata: "#d9342b",
};

export interface Colonna {
  // Data preceduta dal giorno della settimana (es. "Lun 23/11/2026")
  conGiorno?: boolean;
  chiave: string;
  titolo: string;
  larghezza: number;
  tipo?: "data" | "booleano" | "euro" | "immagine" | "miniatura" | "numero" | "percentuale" | "stato" | "categoria" | "materiale";
  // Per le miniature: archivio file in cui si trova l'immagine
  archivio?: string;
  // Caselle che si possono spuntare direttamente nella griglia (es. Pagato)
  spuntabile?: boolean;
  // Somma della colonna (righe visibili) nel piede della griglia
  somma?: boolean;
  // Valore mostrato calcolato dalla riga (es. cliente in anagrafica oppure nominativo scritto a mano)
  valore?: (r: Record<string, unknown>) => unknown;
  // Classe della cella negli elenchi collegati (es. tecnico in blu accanto alla data)
  classe?: string;
  // Colonna che non si vede nell'elenco (resta nella scheda, nell'importazione e nell'esportazione Excel)
  nascostaInElenco?: boolean;
  // Chiave per ordinare la colonna in modo "naturale" (es. materiali: stesso articolo, misure in ordine, MF prima di FF)
  ordina?: (r: Record<string, unknown>) => string;
}

type Riga = Record<string, unknown> & { id: number };
// Titolo di un gruppo di righe (es. un giorno) inserito nell'elenco
type Titolo = { gruppo: true; chiave: string; titolo: string; n: number };
type Voce = Riga | Titolo;
const eTitolo = (v: Voce): v is Titolo => (v as Titolo).gruppo === true;

interface Props {
  colonne: Colonna[];
  righe: Riga[];
  selezionata: number | null;
  onSeleziona: (id: number) => void;
  onApri: (riga: Riga) => void;
  // Riceve le righe visibili (filtrate e ordinate), per esportazione e stampa
  onVisibili?: (righe: Riga[]) => void;
  ordineIniziale?: { chiave: string; su: boolean };
  // Ricerca libera su tutte le colonne, o solo su "colonnaRicerca"
  ricerca?: string;
  colonnaRicerca?: string;
  // Caselle "spuntabili" (es. Pagato): clic sulla casella senza aprire la scheda
  onSpunta?: (riga: Riga, chiave: string, valore: boolean) => void;
  // Telefono: azioni mostrate tenendo premuto il dito su una riga
  azioniRiga?: (riga: Riga) => { testo: string; pericolo?: boolean; esegui: () => void }[];
  // Caselle per selezionare più righe anche senza colonne da sommare (es. materiali per le etichette)
  selezionabile?: boolean;
  // Riceve le righe spuntate (visibili), es. per stampare le etichette dei materiali scelti
  onSelezionate?: (righe: Riga[]) => void;
  // Ricerca libera con sinonimi, singolare/plurale ed errori di battitura (es. elenco Materiali)
  ricercaFurba?: boolean;
  // Classe in più per ogni riga (es. colore del giorno della settimana)
  classeRiga?: (riga: Riga) => string | null;
  // Righe divise per gruppi con un titolo (es. un titolo per ogni giorno), quando l'elenco è ordinato per "chiave"
  gruppoRiga?: { per: Record<string, (riga: Riga) => string>; titolo: (g: string) => string; conteggio?: (n: number) => string };
  // Dal PC le colonne si allargano e si spostano con il mouse; si ricordano con questo nome (es. la sezione)
  chiaveColonne?: string;
}
type Disposizione = { larghezze: Record<string, number>; ordine: string[] };

const GIORNI_BREVI = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];
const giornoBreve = (v: unknown) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  return m ? GIORNI_BREVI[new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()] + " " : "";
};
const testo = (v: unknown) => (v === null || v === undefined ? "" : String(v));
export const euro = (v: unknown) =>
  v === null || v === undefined || v === "" ? "" : Number(v).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
export const mostra = (c: Colonna, r: Riga): string =>
  c.valore ? testo(c.valore(r))
  : c.tipo === "data" ? (c.conGiorno && r[c.chiave] ? giornoBreve(r[c.chiave]) : "") + dataIt(r[c.chiave]) : c.tipo === "euro" ? euro(r[c.chiave])
  : c.tipo === "percentuale" ? (r[c.chiave] === null || r[c.chiave] === undefined ? "" : `${Number(r[c.chiave]).toLocaleString("it-IT")}%`)
  : c.tipo === "numero" ? (r[c.chiave] === null || r[c.chiave] === undefined ? "" : Number(r[c.chiave]).toLocaleString("it-IT")) : c.tipo === "booleano" ? (r[c.chiave] ? "sì" : "no") : testo(r[c.chiave]);

// Griglia come nel programma originale: intestazioni ordinabili, riga filtri, riga selezionata arancione
export default function Griglia({ colonne: tutteColonne, righe, selezionata, onSeleziona, onApri, onVisibili, ordineIniziale, ricerca = "", colonnaRicerca = "", onSpunta, azioniRiga, selezionabile = false, onSelezionate, ricercaFurba = false, classeRiga, gruppoRiga, chiaveColonne }: Props) {
  // Senza il permesso "Totali" le colonne con totali e importi non compaiono
  const { vedePrezzi } = useAuth();
  // Colonne spostate e allargate dall'utente (dal PC), ricordate per ogni elenco
  const [disposizione, setDisposizione] = usePreferenza<Disposizione>(`colonne_${chiaveColonne ?? "_"}`, { larghezze: {}, ordine: [] });
  const [trascinata, setTrascinata] = useState<string | null>(null);
  const [sopra, setSopra] = useState<string | null>(null);
  // Finito di allargare: il clic che segue non deve riordinare l'elenco
  const appenaAllargata = useRef(0);
  const colonne = useMemo(() => {
    const base = senzaPrezzi(tutteColonne, vedePrezzi).filter((c) => !c.nascostaInElenco);
    if (!chiaveColonne || !disposizione.ordine?.length) return base;
    const pos = (k: string) => { const i = disposizione.ordine.indexOf(k); return i < 0 ? 1000 + base.findIndex((c) => c.chiave === k) : i; };
    return [...base].sort((a, b) => pos(a.chiave) - pos(b.chiave));
  }, [tutteColonne, vedePrezzi, chiaveColonne, disposizione.ordine]);
  const personalizzata = !!chiaveColonne && (Object.keys(disposizione.larghezze ?? {}).length > 0 || (disposizione.ordine?.length ?? 0) > 0);
  const allargata = (c: Colonna) => (chiaveColonne ? disposizione.larghezze?.[c.chiave] : undefined);
  // Trascinando il bordo destro dell'intestazione la colonna si allarga o si stringe
  const iniziaLarghezza = (e: React.PointerEvent, c: Colonna, attuale: number) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX;
    const muovi = (ev: PointerEvent) => {
      const w = Math.max(40, Math.round(attuale + ev.clientX - x0));
      setDisposizione((d) => ({ ...d, larghezze: { ...(d.larghezze ?? {}), [c.chiave]: w } }));
    };
    const fine = () => { appenaAllargata.current = Date.now(); window.removeEventListener("pointermove", muovi); window.removeEventListener("pointerup", fine); document.body.classList.remove("allarga-colonna"); };
    window.addEventListener("pointermove", muovi);
    window.addEventListener("pointerup", fine);
    document.body.classList.add("allarga-colonna");
  };
  const larghezzaOriginale = (c: Colonna) => setDisposizione((d) => { const l = { ...(d.larghezze ?? {}) }; delete l[c.chiave]; return { ...d, larghezze: l }; });
  // Trascinando un'intestazione sopra un'altra la colonna si sposta lì
  const sposta = (da: string, a: string) => {
    if (da === a) return;
    const chiavi = colonne.map((c) => c.chiave).filter((k) => k !== da);
    chiavi.splice(chiavi.indexOf(a) + (colonne.findIndex((c) => c.chiave === da) < colonne.findIndex((c) => c.chiave === a) ? 1 : 0), 0, da);
    setDisposizione((d) => ({ ...d, ordine: chiavi }));
  };
  const [ordine, setOrdine] = useState<{ chiave: string; su: boolean }>(ordineIniziale ?? { chiave: colonne[0]?.chiave ?? "id", su: true });
  const [filtri, setFiltri] = useState<Record<string, string>>({});
  // Disegna solo le righe visibili (più un margine), per restare veloce con migliaia di record
  const scorri = useRef<HTMLDivElement>(null);
  // Larghezza visibile dell'elenco: se le colonne non ci stanno, si stringe la colonna di testo più larga
  const [disponibile, setDisponibile] = useState(0);
  useEffect(() => {
    const el = scorri.current;
    if (!el) return;
    const misura = () => setDisponibile(el.clientWidth);
    misura();
    const ro = new ResizeObserver(misura);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [finestra, setFinestra] = useState({ alto: 0, altezza: 900 });
  const telefono = useTelefono();
  const [quanti, setQuanti] = useState(60);
  // Righe spuntate per sommare solo quelle (solo negli elenchi con un totale). Maiusc+clic seleziona un intervallo.
  const [spuntate, setSpuntate] = useState<Set<number>>(new Set());
  const ultimaSpunta = useRef<number | null>(null);
  // Tocco prolungato sul telefono
  const [menuRiga, setMenuRiga] = useState<Riga | null>(null);
  const pressione = useRef<{ timer: number; x: number; y: number } | null>(null);
  const premutoALungo = useRef(false);
  const fermaPressione = () => {
    if (pressione.current) clearTimeout(pressione.current.timer);
    pressione.current = null;
  };
  const apriMenuRiga = (r: Riga) => {
    fermaPressione();
    premutoALungo.current = true;
    // Quando il dito si alza il browser può generare un tocco sul menu appena comparso: viene ignorato
    const fine = () => {
      window.removeEventListener("pointerup", fine);
      window.removeEventListener("pointercancel", fine);
      setTimeout(() => { premutoALungo.current = false; }, 400);
    };
    window.addEventListener("pointerup", fine);
    window.addEventListener("pointercancel", fine);
    onSeleziona(r.id);
    setMenuRiga(r);
    navigator.vibrate?.(30);
  };
  useEffect(() => {
    const el = scorri.current;
    if (!el) return;
    const aggiorna = () => setFinestra({ alto: el.scrollTop, altezza: el.clientHeight });
    aggiorna();
    el.addEventListener("scroll", aggiorna, { passive: true });
    window.addEventListener("resize", aggiorna);
    return () => {
      el.removeEventListener("scroll", aggiorna);
      window.removeEventListener("resize", aggiorna);
    };
  }, [telefono]);

  const sinonimi = useSinonimi();
  const doveTutte = useMemo(() => colonne.filter((c) => c.tipo !== "booleano" && c.tipo !== "immagine" && c.tipo !== "miniatura"), [colonne]);
  // Testo di ogni riga per la ricerca furba (calcolato una volta per elenco)
  // (preparato solo quando si scrive qualcosa nella ricerca: aprire l'elenco resta immediato)
  const cercaQualcosa = !!pulisciRicerca(ricerca);
  const testiFurbi = useMemo(() => ricercaFurba && cercaQualcosa ? new Map(righe.map((r) => [r, normalizza(doveTutte.map((c) => mostra(c, r)).join(" "))])) : null, [ricercaFurba, cercaQualcosa, righe, doveTutte]);
  const paroleFurbe = useMemo(() => (testiFurbi ? vocabolario([...testiFurbi.values()]) : new Map<string, number>()), [testiFurbi]);
  const correzioni = useRef<string[]>([]);

  const visibili = useMemo(() => {
    const attivi = Object.entries(filtri).filter(([, f]) => f.trim());
    const parole = pulisciRicerca(ricerca).split(/\s+/).filter(Boolean);
    const dove = colonne.filter((c) =>
      c.tipo !== "booleano" && c.tipo !== "immagine" && c.tipo !== "miniatura" && (!colonnaRicerca || c.chiave === colonnaRicerca));
    const filtriOk = (r: Riga) => attivi.every(([k, f]) => {
      const c = colonne.find((c) => c.chiave === k);
      if (c?.tipo === "booleano") return f === "sì" ? !!r[k] : !r[k];
      return (c ? mostra(c, r) : testo(r[k])).toLowerCase().includes(f.trim().toLowerCase());
    });
    let corrette: string[] = [];
    if (testiFurbi && parole.length && !colonnaRicerca) {
      let rf = creaRicerca(ricerca, sinonimi);
      let trovate = righe.filter((r) => rf.corrisponde(testiFurbi.get(r) ?? "") && filtriOk(r));
      if (!trovate.length) {
        const sostituti = correggi(rf.parole, paroleFurbe);
        if (sostituti.size) {
          rf = creaRicerca(ricerca, sinonimi, sostituti);
          trovate = righe.filter((r) => rf.corrisponde(testiFurbi.get(r) ?? "") && filtriOk(r));
          corrette = [...sostituti.entries()].map(([p, v]) => `${p} → ${v.slice(0, 3).join(", ")}`);
        }
      }
      correzioni.current = corrette;
      // Prima chi ha tutte le parole così come sono state scritte, poi singolare/plurale, poi sinonimi e correzioni
      const paroleNorm = parole.map((p) => normalizza(p));
      const livello = new Map(trovate.map((r) => [r, livelloCorrispondenza(testiFurbi.get(r) ?? "", paroleNorm)]));
      const colOrd = colonne.find((c) => c.chiave === ordine.chiave);
      const chiaveOrd = colOrd?.ordina ? new Map(trovate.map((r) => [r, colOrd.ordina!(r)])) : null;
      // A parità di corrispondenza, prima gli articoli della marca cercata ("fu tee" → prima FUSIO)
      const colMarca = colonne.find((c) => c.ordina);
      const marca = colMarca ? new Map(trovate.map((r) => [r, cercaLaMarca(r[colMarca.chiave], parole) ? 0 : 1])) : null;
      return trovate.sort((a, b) => livello.get(a)! - livello.get(b)! || (marca ? marca.get(a)! - marca.get(b)! : 0)
        || (chiaveOrd ? (chiaveOrd.get(a)! < chiaveOrd.get(b)! ? -1 : chiaveOrd.get(a)! > chiaveOrd.get(b)! ? 1 : 0)
          : testo(a[ordine.chiave]).localeCompare(testo(b[ordine.chiave]), "it", { sensitivity: "base", numeric: true })) * (ordine.su ? 1 : -1));
    }
    correzioni.current = [];
    // Su una colonna precisa si cercano le parole che INIZIANO col testo (es. "F" → Ferdinando, Rossi Franco)
    const iniziaCon = (v: string, p: string) => v.startsWith(p) || v.split(/[\s.,'()/-]+/).some((w) => w.startsWith(p));
    const filtrate = righe.filter((r) =>
      parole.every((p) => dove.some((c) => colonnaRicerca ? iniziaCon(mostra(c, r).toLowerCase(), p) : mostra(c, r).toLowerCase().includes(p))) &&
      attivi.every(([k, f]) => {
        const c = colonne.find((c) => c.chiave === k);
        if (c?.tipo === "booleano") return f === "sì" ? !!r[k] : !r[k];
        return (c ? mostra(c, r) : testo(r[k])).toLowerCase().includes(f.trim().toLowerCase());
      }),
    );
    // Ricerca su una colonna: prima chi inizia esattamente col testo, poi gli altri, in ordine alfabetico
    if (colonnaRicerca && parole.length) {
      const c = colonne.find((x) => x.chiave === colonnaRicerca)!;
      const t = pulisciRicerca(ricerca);
      return filtrate.sort((a, b) => {
        const va = mostra(c, a).toLowerCase(), vb = mostra(c, b).toLowerCase();
        return Number(!va.startsWith(t)) - Number(!vb.startsWith(t)) || va.localeCompare(vb, "it", { sensitivity: "base", numeric: true });
      });
    }
    const segno = ordine.su ? 1 : -1;
    // Più parole cercate: prima le righe in cui sono le iniziali di parole (es. "ma me" → MATTEO MENICHINI), poi le altre
    if (parole.length > 1) {
      const iniziali = new Map(filtrate.map((r) => [r, dove.some((c) => inizialiParole(mostra(c, r), parole)) ? 0 : 1]));
      const resto = (a: Riga, b: Riga) => iniziali.get(a)! - iniziali.get(b)!;
      const ordinate = ordinaRighe(filtrate);
      return ordinate.sort(resto);
    }
    return ordinaRighe(filtrate);
    function ordinaRighe(filtrate: Riga[]) {
    const colonnaOrdine = colonne.find((c) => c.chiave === ordine.chiave);
    const tipo = colonnaOrdine?.tipo;
    if (colonnaOrdine?.ordina) {
      const k = new Map(filtrate.map((r) => [r, colonnaOrdine.ordina!(r)]));
      return filtrate.sort((a, b) => { const x = k.get(a)!, y = k.get(b)!; return segno * (x < y ? -1 : x > y ? 1 : 0); });
    }
    return filtrate.sort((a, b) =>
      tipo === "euro" || tipo === "booleano" || tipo === "numero" || tipo === "percentuale"
        ? segno * (Number(a[ordine.chiave] ?? 0) - Number(b[ordine.chiave] ?? 0))
        : colonnaOrdine?.valore
          ? segno * mostra(colonnaOrdine, a).localeCompare(mostra(colonnaOrdine, b), "it", { sensitivity: "base", numeric: true })
          : segno * testo(a[ordine.chiave]).localeCompare(testo(b[ordine.chiave]), "it", { sensitivity: "base", numeric: true }),
    );
    }
  }, [righe, filtri, ordine, colonne, ricerca, colonnaRicerca, testiFurbi, paroleFurbe, sinonimi]);

  useEffect(() => {
    onVisibili?.(visibili);
    setQuanti(60);
  }, [visibili, onVisibili]);

  // Elenchi con la colonna foto: righe più alte per foto più grandi (più ancora su tablet; stesse altezze in styles.css)
  const tabletFoto = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse) and (min-width: 700px)").matches;
  const fotoGrandi = colonne.some((c) => c.tipo === "miniatura");
  const ALTEZZA_RIGA = fotoGrandi ? (tabletFoto ? 35 : 27) : 21;
  // Righe e titoli dei gruppi (es. "Lunedì 23 novembre 2026"), solo con l'elenco ordinato per la colonna del gruppo
  const voci = useMemo<Voce[]>(() => {
    const valoreGruppo = gruppoRiga?.per[ordine.chiave];
    if (!gruppoRiga || !valoreGruppo) return visibili;
    const out: Voce[] = [];
    let prec: string | null = null, cur: Titolo | null = null;
    for (const r of visibili) {
      const g = valoreGruppo(r);
      if (g !== prec || !cur) { cur = { gruppo: true, chiave: `g-${g}-${out.length}`, titolo: gruppoRiga.titolo(g), n: 0 }; out.push(cur); prec = g; }
      cur.n++;
      out.push(r);
    }
    return out;
  }, [visibili, gruppoRiga, ordine.chiave]);
  const primo = Math.max(0, Math.floor(finestra.alto / ALTEZZA_RIGA) - 20);
  const ultimo = Math.min(voci.length, primo + Math.ceil(finestra.altezza / ALTEZZA_RIGA) + 40);

  const ordina = (chiave: string) =>
    setOrdine((o) => ({ chiave, su: o.chiave === chiave ? !o.su : true }));

  // Righe spuntate comunicate alla pagina (prima delle uscite anticipate: gli hook restano sempre nello stesso ordine)
  // Con "selezionabile" le spunte restano anche cambiando ricerca o filtri (si scelgono i materiali uno dopo l'altro)
  const spuntateTutte = (selezionabile ? righe : visibili).filter((r) => spuntate.has(r.id));
  const chiaveSelezione = spuntateTutte.map((r) => r.id).join(",");
  useEffect(() => {
    onSelezionate?.(spuntateTutte);
  }, [chiaveSelezione]); // eslint-disable-line react-hooks/exhaustive-deps

  if (telefono) {
    const nascondi = (c: Colonna) => ["immagine", "miniatura", "booleano", "stato", "euro"].includes(c.tipo ?? "");
    const testuali = colonne.filter((c) => !nascondi(c));
    // Titolo della riga: il nome o la descrizione, altrimenti la colonna più larga tra le prime tre
    const colTitolo = testuali.find((c) => /nome|fornitore|cliente|descrizione|impianto/i.test(c.chiave))
      ?? [...testuali.slice(0, 3)].sort((a, b) => b.larghezza - a.larghezza)[0];
    const altre = testuali.filter((c) => c !== colTitolo && !/mail/i.test(c.chiave));
    const colFoto = colonne.find((c) => c.tipo === "miniatura");
    const colStato = colonne.find((c) => c.tipo === "stato");
    const colImporto = colonne.find((c) => c.chiave === "totale") ?? colonne.find((c) => c.chiave === "prezzo_ricaricato") ?? colonne.find((c) => c.tipo === "euro");
    const spunte = onSpunta ? colonne.filter((c) => c.tipo === "booleano" && c.spuntabile) : [];
    return (
      <div className="elenco-telefono">
        {correzioni.current.length > 0 && visibili.length > 0 && <p className="forse-cercavi">Nessun risultato esatto: <b>forse cercavi</b> {correzioni.current.join(" · ")}</p>}
        <div className="elenco-telefono-barra">
          <span>{visibili.length} di {righe.length}</span>
          <label>
            Ordina per
            <select value={ordine.chiave} onChange={(e) => setOrdine({ chiave: e.target.value, su: true })}>
              {colonne.filter((c) => c.tipo !== "immagine" && c.tipo !== "miniatura").map((c) => <option key={c.chiave} value={c.chiave}>{c.titolo}</option>)}
            </select>
          </label>
          <button type="button" className="verso" aria-label={ordine.su ? "Ordine crescente: inverti" : "Ordine decrescente: inverti"} onClick={() => setOrdine((o) => ({ ...o, su: !o.su }))}>{ordine.su ? "▲" : "▼"}</button>
        </div>
        <div className="elenco-telefono-righe" onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight > el.scrollHeight - 400 && quanti < voci.length) setQuanti((q) => q + 60);
        }}>
          {voci.slice(0, quanti).map((v) => {
            if (eTitolo(v)) return <div key={v.chiave} className="titolo-gruppo-telefono">{v.titolo}<span>{gruppoRiga?.conteggio?.(v.n) ?? v.n}</span></div>;
            const r = v;
            const dettagli = altre
              .map((c) => ({ c, v: mostra(c, r).trim() }))
              .filter((x) => x.v && x.v !== "/")
              .slice(0, 3);
            return (
              <div key={r.id} className={`riga-telefono${r.id === selezionata ? " attiva" : ""}${classeRiga?.(r) ? " " + classeRiga(r) : ""}`}>
                <button type="button" className="riga-telefono-apri"
                  onPointerDown={(e) => {
                    premutoALungo.current = false;
                    fermaPressione();
                    if (azioniRiga) pressione.current = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => apriMenuRiga(r), 550) };
                  }}
                  onPointerMove={(e) => {
                    // Il dito si sta muovendo: si sta scorrendo l'elenco
                    const p = pressione.current;
                    if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) fermaPressione();
                  }}
                  onPointerUp={fermaPressione}
                  onPointerCancel={fermaPressione}
                  onContextMenu={(e) => {
                    // Android segnala il tocco prolungato anche così: niente menu del browser
                    e.preventDefault();
                    if (azioniRiga && !menuRiga) apriMenuRiga(r);
                  }}
                  onClick={() => {
                    if (premutoALungo.current) { premutoALungo.current = false; return; }
                    onSeleziona(r.id);
                    onApri(r);
                  }}>
                  {colFoto && (
                    <span className="riga-telefono-foto">
                      {typeof r[colFoto.chiave] === "string" && r[colFoto.chiave] ? <Miniatura percorso={r[colFoto.chiave] as string} archivio={colFoto.archivio!} /> : <Camera size={22} />}
                    </span>
                  )}
                  <span className="riga-telefono-testi">
                    <span className="riga-telefono-alta">
                      <b>{colTitolo?.tipo === "materiale" && r[colTitolo.chiave] ? <DescrizioneMateriale testo={r[colTitolo.chiave]} /> : colTitolo ? mostra(colTitolo, r) || "(senza nome)" : ""}</b>
                      {colImporto && <b className="importo">{mostra(colImporto, r)}</b>}
                    </span>
                    {dettagli.map(({ c, v }) => (
                      <span key={c.chiave} className={`riga-telefono-dettaglio${c.classe ? " " + c.classe : ""}`}>{c.tipo === "categoria" && <span className="pallino-categoria" style={{ background: coloreCategoria(v) }} />}{c.tipo === "numero" || c.tipo === "percentuale" ? `${c.titolo} ${v}` : v}</span>
                    ))}
                    {colStato && r[colStato.chiave] ? (
                      <span className="riga-telefono-dettaglio"><span className="quadratino" style={{ background: COLORI_STATO[testo(r[colStato.chiave])] ?? "#999" }} />{testo(r[colStato.chiave])}</span>
                    ) : null}
                  </span>
                </button>
                {spunte.map((c) => (
                  <label key={c.chiave} className="riga-telefono-spunta">
                    <input type="checkbox" checked={!!r[c.chiave]} onChange={(e) => onSpunta!(r, c.chiave, e.target.checked)} />
                    {c.titolo}
                  </label>
                ))}
              </div>
            );
          })}
          {!visibili.length && <p className="vuoto-linguetta">Nessun elemento trovato.</p>}
        </div>
        {menuRiga && azioniRiga && (
          <div className="velo menu-riga-velo"
            onClickCapture={(e) => { if (premutoALungo.current) { premutoALungo.current = false; e.stopPropagation(); } }}
            onClick={() => setMenuRiga(null)}>
            <div className="menu-riga" role="menu" aria-label={colTitolo ? mostra(colTitolo, menuRiga) : "Azioni"} onClick={(e) => e.stopPropagation()}>
              <div className="menu-riga-titolo">{colTitolo ? mostra(colTitolo, menuRiga) : ""}</div>
              {azioniRiga(menuRiga).map((a) => (
                <button type="button" role="menuitem" key={a.testo} className={a.pericolo ? "pericolo" : ""} onClick={() => { setMenuRiga(null); a.esegui(); }}>{a.testo}</button>
              ))}
              <button type="button" role="menuitem" onClick={() => setMenuRiga(null)}>Annulla</button>
            </div>
          </div>
        )}
        {colonne.some((c) => c.somma) && (
          <div className="griglia-piede">
            {colonne.filter((c) => c.somma).map((c) => (
              <span key={c.chiave} className="somma-colonna">{c.titolo}: <b>{euro(visibili.reduce((t, r) => t + (Number(r[c.chiave]) || 0), 0))}</b></span>
            ))}
          </div>
        )}
      </div>
    );
  }

  const conSomma = colonne.some((c) => c.somma) || selezionabile;
  const larghezzaPrima = conSomma ? 26 : 18;
  const selezionate = !conSomma ? [] : selezionabile ? spuntateTutte : visibili.filter((r) => spuntate.has(r.id));
  const tutteSpuntate = visibili.length > 0 && visibili.every((r) => spuntate.has(r.id));
  const spunta = (r: Riga, valore: boolean, intervallo: boolean) => {
    const qui = visibili.findIndex((x) => x.id === r.id);
    const da = intervallo && ultimaSpunta.current !== null ? visibili.findIndex((x) => x.id === ultimaSpunta.current) : -1;
    const interessate = da >= 0 ? visibili.slice(Math.min(da, qui), Math.max(da, qui) + 1) : [r];
    setSpuntate((s) => {
      const n = new Set(s);
      for (const x of interessate) {
        if (valore) n.add(x.id);
        else n.delete(x.id);
      }
      return n;
    });
    ultimaSpunta.current = r.id;
  };
  const spuntaTutte = (valore: boolean) => setSpuntate((s) => {
    const n = new Set(s);
    for (const x of visibili) {
      if (valore) n.add(x.id);
      else n.delete(x.id);
    }
    return n;
  });

  // Tablet: la colonna delle foto è più larga del 30% (foto più grandi, vedi styles.css)
  const larghezzaBase = (c: Colonna) => allargata(c) ?? (c.tipo === "miniatura" ? Math.round(c.larghezza * (tabletFoto ? 1.7 : 1.3)) : c.larghezza);
  // Colonne che non stanno nello schermo (es. tablet con lo zoom): la colonna di testo più larga (es. Descrizione)
  // si stringe quanto serve, fino a un minimo, così Importo e le altre si vedono senza scorrere di lato
  const totaleBase = larghezzaPrima + colonne.reduce((t, c) => t + larghezzaBase(c), 0);
  const elastica = disponibile && totaleBase > disponibile
    ? [...colonne].filter((c) => (!c.tipo || c.tipo === "materiale") && !allargata(c)).sort((a, b) => b.larghezza - a.larghezza)[0]
    : undefined;
  const stretta = elastica ? Math.max(Math.min(160, elastica.larghezza), elastica.larghezza - (totaleBase - disponibile) - 2) : 0;
  const larghezza = (c: Colonna) => (elastica && c.chiave === elastica.chiave ? stretta : larghezzaBase(c));
  const larghezze = (
    <colgroup>
      <col style={{ width: larghezzaPrima }} />
      {colonne.map((c) => <col key={c.chiave} style={{ width: larghezza(c) }} />)}
    </colgroup>
  );

  return (
    <div className="griglia-dati">
      {correzioni.current.length > 0 && visibili.length > 0 && <p className="forse-cercavi">Nessun risultato esatto: <b>forse cercavi</b> {correzioni.current.join(" · ")}</p>}
      <div className="griglia-scorri" ref={scorri}>
        <table className={fotoGrandi ? "foto-grandi" : undefined} style={{ width: larghezzaPrima + colonne.reduce((t, c) => t + larghezza(c), 0) }}>
          {larghezze}
          <thead>
            <tr className="intestazioni">
              <th onClick={(e) => e.stopPropagation()}>
                {conSomma && <input type="checkbox" className="spunta" aria-label="Seleziona tutte le righe visibili" title="Seleziona tutte le righe visibili"
                  checked={tutteSpuntate} onChange={(e) => spuntaTutte(e.target.checked)} />}
              </th>
              {colonne.map((c) => (
                <th key={c.chiave} onClick={() => { if (Date.now() - appenaAllargata.current > 300) ordina(c.chiave); }}
                  className={[chiaveColonne ? "spostabile" : "", trascinata && sopra === c.chiave && trascinata !== c.chiave ? "qui-colonna" : "", trascinata === c.chiave ? "colonna-presa" : ""].join(" ").trim() || undefined}
                  draggable={!!chiaveColonne}
                  title={chiaveColonne ? "Clic: ordina · trascina il titolo per spostare la colonna · trascina il bordo destro per allargarla" : undefined}
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", c.chiave); setTrascinata(c.chiave); }}
                  onDragOver={(e) => { if (trascinata) { e.preventDefault(); setSopra(c.chiave); } }}
                  onDrop={(e) => { e.preventDefault(); if (trascinata) sposta(trascinata, c.chiave); setTrascinata(null); setSopra(null); }}
                  onDragEnd={() => { setTrascinata(null); setSopra(null); }}>
                  <span>{c.titolo}</span>
                  {ordine.chiave === c.chiave && <span className="ordine">{ordine.su ? "▲" : "▼"}</span>}
                  {chiaveColonne && <span className="maniglia-colonna" title="Trascina per allargare · doppio clic: larghezza di prima"
                    onPointerDown={(e) => iniziaLarghezza(e, c, larghezza(c))} onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => { e.stopPropagation(); larghezzaOriginale(c); }} draggable={false} onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }} />}
                </th>
              ))}
            </tr>
            <tr className="filtri">
              <th>{personalizzata
                ? <button type="button" className="rimetti-colonne" title="Rimetti le colonne come erano (posizione e larghezza)" onClick={() => setDisposizione({ larghezze: {}, ordine: [] })}>↺</button>
                : <Filter size={9} />}</th>
              {colonne.map((c) => (
                <th key={c.chiave}>
                  {c.tipo === "booleano" ? (
                    <select value={filtri[c.chiave] ?? ""} onChange={(e) => setFiltri({ ...filtri, [c.chiave]: e.target.value })}>
                      <option value="" /><option value="sì">sì</option><option value="no">no</option>
                    </select>
                  ) : (
                    <input value={filtri[c.chiave] ?? ""} onChange={(e) => setFiltri({ ...filtri, [c.chiave]: e.target.value })} />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {primo > 0 && <tr style={{ height: primo * ALTEZZA_RIGA }} />}
            {voci.slice(primo, ultimo).map((v) => eTitolo(v) ? (
              <tr key={v.chiave} className="titolo-gruppo"><td colSpan={colonne.length + 1}>{v.titolo}<span>{gruppoRiga?.conteggio?.(v.n) ?? v.n}</span></td></tr>
            ) : ((r: Riga) => (
              <tr
                key={r.id}
                className={[r.id === selezionata ? "attiva" : "", classeRiga?.(r) ?? ""].join(" ").trim() || undefined}
                onClick={() => onSeleziona(r.id)}
                onDoubleClick={() => onApri(r)}
              >
                <td className="indicatore-riga">
                  {conSomma ? (
                    <input type="checkbox" className="spunta" aria-label="Seleziona questa riga" checked={spuntate.has(r.id)}
                      onClick={(e) => { e.stopPropagation(); spunta(r, e.currentTarget.checked, e.shiftKey); }}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onChange={() => {}} />
                  ) : r.id === selezionata ? "▸" : ""}
                </td>
                {colonne.map((c) => (
                  c.tipo === "miniatura" ? (
                    <td key={c.chiave} className="centrata cella-miniatura">
                      {typeof r[c.chiave] === "string" && r[c.chiave] ? <Miniatura percorso={r[c.chiave] as string} archivio={c.archivio!} /> : null}
                    </td>
                  ) : c.tipo === "immagine" ? (
                    <td key={c.chiave} className="centrata">{r[c.chiave] ? <Camera size={13} color="#8a6d3b" /> : null}</td>
                  ) : c.tipo === "categoria" ? (
                    <td key={c.chiave} title={testo(r[c.chiave])}>
                      {r[c.chiave] ? <><span className="pallino-categoria" style={{ background: coloreCategoria(r[c.chiave]) }} />{testo(r[c.chiave])}</> : null}
                    </td>
                  ) : c.tipo === "materiale" ? (
                    <td key={c.chiave} title={testo(r[c.chiave])}><DescrizioneMateriale testo={r[c.chiave]} /></td>
                  ) : c.tipo === "stato" ? (
                    <td key={c.chiave} title={testo(r[c.chiave])}>
                      {r[c.chiave] ? <><span className="quadratino" style={{ background: COLORI_STATO[testo(r[c.chiave])] ?? "#999" }} />{testo(r[c.chiave])}</> : null}
                    </td>
                  ) : c.tipo === "booleano" ? (
                    <td key={c.chiave} className="centrata">
                      {c.spuntabile && onSpunta
                        ? <input type="checkbox" className="spunta" checked={!!r[c.chiave]} title="Clicca per cambiare" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                            onChange={(e) => onSpunta(r, c.chiave, e.target.checked)} />
                        : <input type="checkbox" checked={!!r[c.chiave]} readOnly tabIndex={-1} />}
                    </td>
                  ) : (
                    <td key={c.chiave} title={mostra(c, r)} className={[c.tipo === "euro" || c.tipo === "numero" || c.tipo === "percentuale" ? "destra" : "", c.classe ?? ""].join(" ").trim() || undefined}>{mostra(c, r)}</td>
                  )
                ))}
              </tr>
            ))(v))}
            {ultimo < voci.length && <tr style={{ height: (voci.length - ultimo) * ALTEZZA_RIGA }} />}
          </tbody>
        </table>
      </div>
      <div className="griglia-piede">
        {visibili.length} di {righe.length} righe
        {colonne.filter((c) => c.somma).map((c) => (
          <span key={c.chiave} className="somma-colonna">{c.titolo}: <b>{euro(visibili.reduce((t, r) => t + (Number(r[c.chiave]) || 0), 0))}</b></span>
        ))}
        {selezionate.length > 0 && (
          <span className="somma-selezione">
            {selezionate.length === 1 ? "1 riga selezionata" : `${selezionate.length} righe selezionate`}
            {colonne.filter((c) => c.somma).map((c) => (
              <span key={c.chiave}>{c.titolo}: <b>{euro(selezionate.reduce((t, r) => t + (Number(r[c.chiave]) || 0), 0))}</b></span>
            ))}
            <button type="button" onClick={() => setSpuntate(new Set())}>Togli selezione</button>
          </span>
        )}
      </div>
    </div>
  );
}
