import { useEffect, useMemo, useRef, useState } from "react";
import DescrizioneMateriale from "./DescrizioneMateriale";
import { materialiAggiornati, materialiSalvati, usiMateriali, usiMiei } from "../cacheElenchi";
import { usePreferenza } from "../preferenze";
import { euro } from "./Griglia";
import { Miniatura } from "./CampoImmagine";
import { useIndietroChiude, useTelefono } from "../telefono";
import { categoriaDa, coloreCategoria, marcaDi } from "../categorie";
import FiltriCategoria from "./FiltriCategoria";
import { pulisciRicerca } from "../testo";
import { useAuth } from "../auth";
import GestioneElenco from "./GestioneElenco";
import { Sparkles, X } from "lucide-react";
import { chiediAssistente, type Proposta } from "../assistente";
import { cercaLaMarca, chiaveOrdineMateriale } from "../ordineMateriali";
import { correggi, creaRicerca, livelloCorrispondenza, normalizza, radice, useSinonimi, vocabolario } from "../ricercaFurba";
import MicDettatura from "./MicDettatura";

type Materiale = Record<string, unknown> & { id: number };

// Elenco dei materiali tenuto in memoria tra un'apertura e l'altra (si aggiorna a ogni apertura)
let inMemoria: Materiale[] | null = null;
// Quante volte ogni materiale è stato usato nei rapportini: i più usati vanno in cima
let usiInMemoria: Map<number, number> | null = null;
// Materiali usati da questo utente nei suoi rapportini (ognuno impara dai suoi): per utente
const mieiInMemoria = new Map<string, Map<number, number>>();
// Scelte fatte nella ricerca: materiale → [quante volte, ultima volta (ms)]. Salvate per utente (script 0054), max 600
type Scelte = Record<string, [number, number]>;
const MAX_SCELTE = 600;
// Quanto un materiale è "tuo": scelte nella ricerca (contano di più, le recenti ancora di più) + uso nei tuoi rapportini
function quantoMio(id: number, scelte: Scelte, miei: Map<number, number> | null) {
  const s = scelte[String(id)];
  const recente = s && Date.now() - s[1] < 120 * 86400000 ? 2 : 1;
  return (s ? s[0] * 3 * recente : 0) + (miei?.get(id) ?? 0);
}
// Fasce: 0 = mai usato; 1-4 = sempre più usato (dentro la stessa fascia resta l'ordine naturale delle misure)
const fasciaMia = (q: number) => (q <= 0 ? 0 : Math.min(4, 1 + Math.floor(Math.log2(q))));
// Categoria di ogni materiale: quella salvata o, se manca, quella proposta dalla descrizione
const categorieCalcolate = new Map<string, string>();
const categoriaDi = (m: Materiale) => {
  if (m.categoria) return String(m.categoria);
  const d = String(m.descrizione ?? "");
  let c = categorieCalcolate.get(d);
  if (c === undefined) categorieCalcolate.set(d, (c = categoriaDa(d)));
  return c;
};

const testoDi = (m: Materiale) => normalizza(`${m.descrizione ?? ""} ${m.nome_articolo ?? ""} ${m.codice_interno ?? ""} ${m.codice_barre ?? ""} ${m.fornitore1 ?? ""} ${m.fornitore2 ?? ""} ${m.codice_fornitore1 ?? ""} ${m.codice_fornitore2 ?? ""}`);

// Filtri per singola colonna: ogni filtro guarda solo i suoi campi
type Filtri = { codice: string; descrizione: string; fornitore: string; um: string; prezzo: string; giacenza: string };
const FILTRI_VUOTI: Filtri = { codice: "", descrizione: "", fornitore: "", um: "", prezzo: "", giacenza: "" };
const campiFiltro: Record<Exclude<keyof Filtri, "prezzo" | "giacenza">, (m: Materiale) => string> = {
  codice: (m) => `${m.codice_interno ?? ""} ${m.codice_barre ?? ""}`,
  descrizione: (m) => `${m.descrizione ?? ""} ${m.nome_articolo ?? ""} ${m.dettaglio ?? ""}`,
  fornitore: (m) => `${m.fornitore1 ?? ""} ${m.fornitore2 ?? ""} ${m.codice_fornitore1 ?? ""} ${m.codice_fornitore2 ?? ""}`,
  um: (m) => String(m.unita_misura ?? ""),
};

// Filtro numerico: "10" (uguale), ">10", "<10", ">=10", "<=10", "5-10" (da 5 a 10); la virgola vale come punto
function numeroOk(valore: unknown, filtro: string): boolean {
  const f = filtro.trim().replace(/\s+/g, "").replace(/,/g, ".");
  if (!f) return true;
  const v = Number(valore ?? 0);
  const intervallo = f.match(/^(-?[\d.]+)-(-?[\d.]+)$/);
  if (intervallo) return v >= Number(intervallo[1]) && v <= Number(intervallo[2]);
  const confronto = f.match(/^(>=|<=|>|<|=)?(-?[\d.]+)$/);
  if (!confronto) return true;
  const n = Number(confronto[2]);
  switch (confronto[1]) {
    case ">": return v > n;
    case "<": return v < n;
    case ">=": return v >= n;
    case "<=": return v <= n;
    default: return Math.abs(v - n) < 0.005;
  }
}

// Finestra per scegliere i materiali da aggiungere alle righe: elenco completo da sfogliare,
// che si filtra mentre si scrive (prima i materiali la cui descrizione o codice INIZIA con il testo)
// Schermo touch senza mouse (telefono o tablet, anche in orizzontale)
const schermoTouch = () => window.matchMedia("(pointer: coarse)").matches && !window.matchMedia("(pointer: fine)").matches;

export type VoceDescrittiva = { descrizione: string; quantita: number; unita: string; prezzo: number };
export default function CercaMateriale({ onChiudi, onScegli, onRigaVuota, onVoceDescrittiva, testoIniziale = "", titolo = "Aggiungi materiali", chiediQuantita = false }: {
  onChiudi: () => void;
  onScegli: (m: Materiale, quantita?: number) => void;
  // Scegliendo un materiale chiede subito la quantità, poi lo aggiunge e lascia aperta la ricerca per aggiungerne altri
  chiediQuantita?: boolean;
  onRigaVuota?: () => void;
  // Voce scritta a mano che vale solo per il documento (es. preventivo): non è un materiale di magazzino
  onVoceDescrittiva?: (v: VoceDescrittiva) => void;
  testoIniziale?: string;
  titolo?: string;
}) {
  const [materiali, setMateriali] = useState<Materiale[] | null>(inMemoria);
  const [voce, setVoce] = useState<{ descrizione: string; quantita: string; unita: string; prezzo: string } | null>(null);
  const [voceAggiunta, setVoceAggiunta] = useState("");
  const [testo, setTesto] = useState(testoIniziale);
  const [filtri, setFiltri] = useState<Filtri>(FILTRI_VUOTI);
  const [soloConFoto, setSoloConFoto] = useState(false);
  const [soloDisponibili, setSoloDisponibili] = useState(false);
  const [categoria, setCategoria] = useState("");
  const [marca, setMarca] = useState("");
  const [usi, setUsi] = useState<Map<number, number> | null>(usiInMemoria);
  const { profilo: io } = useAuth();
  const [miei, setMiei] = useState<Map<number, number> | null>(io?.id ? mieiInMemoria.get(io.id) ?? null : null);
  const [scelte, setScelte] = usePreferenza<Scelte>("materiali_scelti", {});
  // Stellina accanto ai materiali che usi spesso
  const spesso = (m: Materiale) => fasciaMia(quantoMio(m.id, scelte, miei)) >= 2;
  const filtriAttivi = Object.values(filtri).some((v) => v.trim()) || soloConFoto || soloDisponibili || !!categoria || !!marca;
  const [quanti, setQuanti] = useState(150);
  const [evidenziato, setEvidenziato] = useState(0);
  const [aggiunti, setAggiunti] = useState<string[]>([]);
  const [errore, setErrore] = useState("");
  const elenco = useRef<HTMLDivElement>(null);
  // Elenco scorso verso il basso: sugli schermi bassi (telefono in orizzontale) si nascondono titolo e filtri
  const [scorso, setScorso] = useState(false);
  const telefono = useTelefono();
  useIndietroChiude(true, onChiudi);
  const { profilo } = useAuth();
  const [gestioneSinonimi, setGestioneSinonimi] = useState(false);
  const [versioneSinonimi, setVersioneSinonimi] = useState(0);
  // Assistente (Claude): proposte per la richiesta scritta a parole
  const [proposte, setProposte] = useState<Proposta[] | null>(null);
  const [assistenteAttivo, setAssistenteAttivo] = useState(false);
  const [erroreAssistente, setErroreAssistente] = useState("");
  const sinonimi = useSinonimi(versioneSinonimi);
  // Parole del magazzino, per correggere gli errori di battitura (calcolate una volta sola)
  const parolePresenti = useMemo(() => (materiali ? vocabolario(materiali.map(testoDi)) : new Map<string, number>()), [materiali]);

  useEffect(() => {
    let attivo = true;
    (async () => {
      // Subito la copia salvata sul dispositivo, poi in sottofondo solo i materiali cambiati
      const salvati = await materialiSalvati();
      if (attivo && salvati && !inMemoria) { inMemoria = salvati as Materiale[]; setMateriali(inMemoria); }
      try {
        const m = await materialiAggiornati();
        inMemoria = m as Materiale[];
        if (attivo) setMateriali(inMemoria);
      } catch (e) {
        if (attivo && !inMemoria) setErrore("Errore nel caricamento dei materiali: " + (e as Error).message);
      }
    })();
    // Quanto è usato ogni materiale (per mettere in cima i più usati): se non riesce restano in ordine alfabetico
    usiMateriali().then(async ({ subito, aggiorna }) => {
      if (subito && attivo && !usiInMemoria) { usiInMemoria = subito; setUsi(subito); }
      const conta = await aggiorna();
      usiInMemoria = conta;
      if (attivo) setUsi(conta);
    }).catch(() => {});
    // I tuoi più usati (rapportini tuoi): se non riesce si usano solo le scelte fatte nella ricerca
    if (io?.id) usiMiei(io.id).then(async ({ subito, aggiorna }) => {
      if (subito && attivo && !mieiInMemoria.has(io.id)) { mieiInMemoria.set(io.id, subito); setMiei(subito); }
      const conta = await aggiorna();
      mieiInMemoria.set(io.id, conta);
      if (attivo) setMiei(conta);
    }).catch(() => {});
    return () => { attivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Marche presenti nella categoria scelta, dalle più numerose
  const marche = useMemo(() => {
    const conta = new Map<string, number>();
    for (const m of materiali ?? []) {
      if (categoria && categoriaDi(m) !== categoria) continue;
      const x = marcaDi(m.descrizione);
      if (x) conta.set(x, (conta.get(x) ?? 0) + 1);
    }
    return [...conta.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([nome]) => nome);
  }, [materiali, categoria]);

  const { filtrati, correzioni } = useMemo(() => {
    if (!materiali) return { filtrati: [] as Materiale[], correzioni: [] as string[] };
    const parole = pulisciRicerca(testo).split(/\s+/).filter(Boolean);
    // Ordine naturale: stesso articolo insieme, misure dalla più piccola alla più grande, MF prima di FF
    const chiavi = new Map<Materiale, string>();
    const chiave = (m: Materiale) => { let k = chiavi.get(m); if (k === undefined) { k = chiaveOrdineMateriale(m.descrizione); chiavi.set(m, k); } return k; };
    const alfabetico = (a: Materiale, b: Materiale) => { const x = chiave(a), y = chiave(b); return x < y ? -1 : x > y ? 1 : (usi?.get(b.id) ?? 0) - (usi?.get(a.id) ?? 0); };
    // Prima quello che usi di più tu (fasce, così le misure dello stesso articolo restano in ordine)
    const fasce = new Map<number, number>();
    const fascia = (m: Materiale) => { let f = fasce.get(m.id); if (f === undefined) { f = fasciaMia(quantoMio(m.id, scelte, miei)); fasce.set(m.id, f); } return f; };
    const paroleColonna = (Object.keys(campiFiltro) as (keyof typeof campiFiltro)[])
      .map((k) => [k, pulisciRicerca(filtri[k]).split(/\s+/).filter(Boolean)] as const)
      .filter(([, p]) => p.length);
    // Ricerca furba: radici (singolare/plurale) e sinonimi; se non trova niente, corregge gli errori di battitura
    let ricerca = creaRicerca(testo, sinonimi);
    const filtra = () => materiali.filter((m) => {
      if (soloConFoto && !m.foto) return false;
      if (soloDisponibili && !(Number(m.giacenza ?? 0) > 0)) return false;
      if (categoria && categoriaDi(m) !== categoria) return false;
      if (marca && marcaDi(m.descrizione) !== marca) return false;
      if (!numeroOk(m.prezzo_ricaricato, filtri.prezzo) || !numeroOk(m.giacenza, filtri.giacenza)) return false;
      for (const [k, p] of paroleColonna) {
        const t = campiFiltro[k](m).toLowerCase();
        if (!p.every((x) => t.includes(x))) return false;
      }
      if (!parole.length) return true;
      return ricerca.corrisponde(testoDi(m));
    });
    let trovati = filtra();
    let correzioni: string[] = [];
    if (!trovati.length && parole.length) {
      const sostituti = correggi(ricerca.parole, parolePresenti);
      if (sostituti.size) {
        ricerca = creaRicerca(testo, sinonimi, sostituti);
        trovati = filtra();
        correzioni = [...sostituti.entries()].map(([p, v]) => `${p} → ${v.slice(0, 3).join(", ")}`);
      }
    }
    // Senza testo generale: ordine alfabetico, ma chi INIZIA con il filtro della descrizione va in cima
    const primo = parole[0] ?? pulisciRicerca(filtri.descrizione).split(/\s+/)[0] ?? "";
    if (!primo) return { filtrati: trovati.sort((a, b) => fascia(b) - fascia(a) || alfabetico(a, b)), correzioni };
    // Prima gli articoli che hanno TUTTE le parole così come sono state scritte, poi dentro parole più lunghe,
    // poi al singolare/plurale, per ultimi quelli trovati con sinonimi o correzioni.
    // A parità: prima chi inizia con il testo (descrizione o codice), poi chi ha una parola che inizia così.
    const r = radice(normalizza(primo));
    const paroleNorm = parole.map((p) => normalizza(p));
    const punteggio = (m: Materiale) => {
      if (String(m.codice_interno ?? "").toLowerCase() === primo || String(m.codice_barre ?? "").toLowerCase() === primo) return -1;
      const d = normalizza(String(m.descrizione ?? ""));
      const inizio = d.startsWith(r) || String(m.codice_interno ?? "").toLowerCase().startsWith(primo) ? 0
        : d.split(/[\s.,'()/-]+/).some((w) => w.startsWith(r)) ? 1 : 2;
      // a parità di corrispondenza, prima la marca cercata ("fu tee" → prima FUSIO)
      // Ordine: quanto corrisponde alla ricerca, la marca cercata, quanto lo usi tu, poi chi inizia con il testo
      return livelloCorrispondenza(testoDi(m), paroleNorm) * 60 + (cercaLaMarca(m.descrizione, parole) ? 0 : 30) + (4 - fascia(m)) * 5 + inizio;
    };
    return { filtrati: trovati.sort((a, b) => punteggio(a) - punteggio(b) || alfabetico(a, b)), correzioni };
  }, [materiali, testo, filtri, soloConFoto, soloDisponibili, categoria, marca, usi, sinonimi, parolePresenti, scelte, miei]);

  useEffect(() => { setProposte(null); setErroreAssistente(""); }, [testo]);
  useEffect(() => {
    setQuanti(150);
    setEvidenziato(0);
    elenco.current?.scrollTo(0, 0);
  }, [testo, filtri, soloConFoto, soloDisponibili, categoria, marca]);

  const [perQuantita, setPerQuantita] = useState<Materiale | null>(null);
  useIndietroChiude(!!perQuantita, () => setPerQuantita(null));
  const [quantita, setQuantita] = useState("1");
  const aggiungi = (m: Materiale, q?: number) => {
    onScegli(m, q);
    // Si impara cosa sceglie ogni utente: la prossima volta lo trova più in alto
    setScelte((x) => {
      const n: Scelte = { ...x, [String(m.id)]: [(x[String(m.id)]?.[0] ?? 0) + 1, Date.now()] };
      const voci = Object.entries(n);
      return voci.length > MAX_SCELTE ? Object.fromEntries(voci.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_SCELTE)) : n;
    });
    setAggiunti((a) => [...a, `${q !== undefined ? `${q.toLocaleString("it-IT")} × ` : ""}${String(m.descrizione ?? "")}`]);
  };
  const scegli = (m: Materiale) => {
    if (chiediQuantita) {
      setQuantita("1");
      setPerQuantita(m);
      return;
    }
    aggiungi(m);
    // Sul telefono il tocco inserisce il materiale e torna subito alla scheda
    if (telefono) onChiudi();
  };
  const confermaQuantita = () => {
    const q = Number(quantita.replace(",", "."));
    if (!perQuantita || !(q > 0)) return;
    aggiungi(perQuantita, q);
    setPerQuantita(null);
  };

  return (
    <div className="velo" onMouseDown={onChiudi}>
      <div className={`finestra finestra-materiali${scorso ? " scorso" : ""}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">{titolo}<button type="button" className="chiudi" onClick={onChiudi}>×</button></div>
        <div className="finestra-corpo cerca-materiale">
          <div className="riga-cerca">
            <input
              autoFocus
              type={telefono ? "search" : undefined}
              enterKeyHint={telefono ? "search" : undefined}
              placeholder={telefono ? "Cerca descrizione o codice" : "Cerca in tutto: descrizione, codice, codice a barre, fornitore…"}
              value={testo}
              onChange={(e) => setTesto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setEvidenziato((i) => Math.min(i + 1, filtrati.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setEvidenziato((i) => Math.max(i - 1, 0)); }
                // Su telefono/tablet (schermo touch, a qualsiasi larghezza) il tasto di ricerca della tastiera chiude solo la tastiera:
                // il materiale si aggiunge toccandolo
                else if (e.key === "Enter" && (telefono || schermoTouch() || e.nativeEvent.isComposing)) { e.preventDefault(); e.currentTarget.blur(); }
                else if (e.key === "Enter" && filtrati[evidenziato]) { e.preventDefault(); scegli(filtrati[evidenziato]); }
              }}
            />
            <MicDettatura onTesto={setTesto} />
          </div>
          <FiltriCategoria valore={categoria} onCambia={(c) => { setCategoria(c); setMarca(""); }} />
          <div className="opzioni-materiali">
            <label className="filtro-marca">Marca
              <select value={marca} onChange={(e) => setMarca(e.target.value)}>
                <option value="">Tutte</option>
                {marche.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
            <label><input type="checkbox" checked={soloDisponibili} onChange={(e) => setSoloDisponibili(e.target.checked)} /> Solo con giacenza</label>
            <label><input type="checkbox" checked={soloConFoto} onChange={(e) => setSoloConFoto(e.target.checked)} /> Solo con foto</label>
            {(filtriAttivi || testo) && (
              <button type="button" className="btn grigio" onClick={() => { setFiltri(FILTRI_VUOTI); setSoloConFoto(false); setSoloDisponibili(false); setTesto(""); setCategoria(""); setMarca(""); }}>
                Azzera filtri
              </button>
            )}
            {profilo?.ruolo === "admin" && !telefono && (
              <button type="button" className="link" onClick={() => setGestioneSinonimi(true)} title="Parole equivalenti per la ricerca (es. gomito = curva)">Sinonimi…</button>
            )}
          </div>
          <div className="piccolo">
            {materiali ? `${filtrati.length} materiali${testo || filtriAttivi ? " trovati" : ""} — clicca (o Invio) per aggiungere; puoi aggiungerne più di uno` : "Caricamento dei materiali…"}
          </div>
          {errore && <p className="errore">{errore}</p>}
          {telefono && !materiali && !errore && <p className="caricamento-materiali">Caricamento dei materiali…</p>}
          {testo.trim().length >= 3 && materiali && (
            <div className="riga-assistente">
              <button type="button" className="btn-assistente" disabled={assistenteAttivo} onClick={async () => {
                setAssistenteAttivo(true); setErroreAssistente(""); setProposte(null);
                try { setProposte(await chiediAssistente(testo.trim(), materiali, testoDi, sinonimi)); }
                catch (e) { setErroreAssistente((e as Error).message); }
                finally { setAssistenteAttivo(false); }
              }}>
                <Sparkles size={15} /> {assistenteAttivo ? "L'assistente sta cercando…" : "Chiedi all'assistente"}
              </button>
              {erroreAssistente && <span className="errore">{erroreAssistente}</span>}
            </div>
          )}
          {proposte && (
            <div className="proposte-assistente">
              <div className="titolo-proposte"><Sparkles size={14} /> Proposti dall'assistente per "{testo.trim()}"
                <button type="button" aria-label="Chiudi le proposte" onClick={() => setProposte(null)}><X size={16} /></button>
              </div>
              {proposte.length ? proposte.map((p) => (
                <button type="button" key={p.materiale.id} onClick={() => scegli(p.materiale)}>
                  <span className="riga-telefono-foto">{typeof p.materiale.foto === "string" && p.materiale.foto ? <Miniatura percorso={p.materiale.foto} archivio="materiali" /> : null}</span>
                  <span className="testi-proposta">
                    <b><DescrizioneMateriale testo={p.materiale.descrizione} /></b>
                    <span>{p.motivo} · cod. {String(p.materiale.codice_interno ?? "")}</span>
                  </span>
                </button>
              )) : <p className="piccolo">Nessun materiale adatto trovato nel magazzino.</p>}
            </div>
          )}
          {correzioni.length > 0 && filtrati.length > 0 && (
            <p className="forse-cercavi">Nessun risultato esatto: <b>forse cercavi</b> {correzioni.join(" · ")}</p>
          )}
          <div className="risultati" ref={elenco}
            onTouchMove={() => {
              // Solo mentre si scorre: chiudere la tastiera al primo tocco sposterebbe la riga sotto il dito e il tocco andrebbe perso
              const attivo = document.activeElement as HTMLElement | null;
              if (telefono && attivo?.tagName === "INPUT") attivo.blur();
            }}
            onScroll={(e) => {
            const el = e.currentTarget;
            if ((el.scrollTop > 30) !== scorso) setScorso(el.scrollTop > 30);
            if (el.scrollTop + el.clientHeight > el.scrollHeight - 200 && quanti < filtrati.length) setQuanti((q) => q + 150);
          }}>
            {telefono ? (
              <div className="materiali-telefono">
                {filtrati.slice(0, quanti).map((m) => (
                  <button type="button" key={m.id} onClick={() => scegli(m)}>
                    <span className="riga-telefono-foto">{typeof m.foto === "string" && m.foto ? <Miniatura percorso={m.foto} archivio="materiali" /> : null}</span>
                    <span className="riga-telefono-testi">
                      <b>{spesso(m) && <span className="mio-spesso" title="Lo usi spesso">★</span>}<DescrizioneMateriale testo={m.descrizione} /></b>
                      <span className="riga-telefono-dettaglio">Cod. {String(m.codice_interno ?? "")}</span>
                      <span className="riga-telefono-dettaglio"><span className="pallino-categoria" style={{ background: coloreCategoria(categoriaDi(m)) }} />{categoriaDi(m)}</span>
                      <span className="riga-telefono-alta">
                        <span className="riga-telefono-dettaglio">Giacenza {Number(m.giacenza ?? 0).toLocaleString("it-IT")} {String(m.unita_misura ?? "")}</span>
                        <b className="importo">{euro(m.prezzo_ricaricato)}</b>
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
            <table className="griglia">
              <thead>
                <tr><th style={{ width: 44 }} /><th>Codice</th><th>Descrizione</th><th>Fornitore</th><th>UM</th><th className="destra">Prezzo</th><th className="destra">Giacenza</th></tr>
                <tr className="riga-filtri">
                  <th />
                  {(["codice", "descrizione", "fornitore", "um", "prezzo", "giacenza"] as (keyof Filtri)[]).map((k) => (
                    <th key={k}>
                      <input
                        value={filtri[k]}
                        onChange={(e) => setFiltri((f) => ({ ...f, [k]: e.target.value }))}
                        placeholder={k === "prezzo" || k === "giacenza" ? "es. >10 o 5-20" : "Filtra…"}
                        title={k === "prezzo" || k === "giacenza" ? "Numero esatto, oppure >10, <10, >=10, <=10, o un intervallo come 5-20" : "Mostra solo i materiali che contengono queste parole in questa colonna"}
                      />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtrati.slice(0, quanti).map((m, i) => (
                  <tr key={m.id} className={i === evidenziato ? "evidenziata" : ""} onClick={() => scegli(m)} onMouseEnter={() => setEvidenziato(i)}
                    title="Clicca per aggiungere">
                    <td className="cella-miniatura">{typeof m.foto === "string" && m.foto ? <Miniatura percorso={m.foto} archivio="materiali" /> : null}</td>
                    <td>{String(m.codice_interno ?? "")}</td>
                    <td>{spesso(m) && <span className="mio-spesso" title="Lo usi spesso">★</span>}<DescrizioneMateriale testo={m.descrizione} /></td>
                    <td>{[m.fornitore1, m.fornitore2].map((x) => String(x ?? "").trim()).filter((x) => x.replace(/[/\s]/g, "")).join(" / ")}</td>
                    <td>{String(m.unita_misura ?? "")}</td>
                    <td className="destra">{euro(m.prezzo_ricaricato)}</td>
                    <td className="destra">{Number(m.giacenza ?? 0).toLocaleString("it-IT")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
            {materiali && !filtrati.length && <p className="vuoto-linguetta">Nessun materiale trovato.</p>}
          </div>
        </div>
        <div className="finestra-piede">
          {onRigaVuota && (
            <button type="button" className="btn grigio" onClick={() => { onRigaVuota(); onChiudi(); }} title="Aggiunge una riga da compilare a mano">
              Riga libera
            </button>
          )}
          {onVoceDescrittiva && (
            <button type="button" className="btn verde" title="Voce scritta da te che vale solo per questo preventivo: non va in magazzino"
              onClick={() => { setVoceAggiunta(""); setVoce({ descrizione: testo.trim(), quantita: "1", unita: "Pz", prezzo: "" }); }}>✎ Voce solo per questo preventivo</button>
          )}
          {voceAggiunta && <span className="piccolo ok">Aggiunta: {voceAggiunta}</span>}
          <span className="ok" style={{ flex: 1, padding: "0 10px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {aggiunti.length ? `Aggiunti ${aggiunti.length}: ${aggiunti.slice(-3).join(", ")}` : ""}
          </span>
          <button type="button" className="btn blu" onClick={onChiudi}>{telefono ? "Chiudi" : "Fine"}</button>
        </div>
      </div>
      {perQuantita && (
        <div className="velo chiedi-quantita-velo" onMouseDown={(e) => { e.stopPropagation(); setPerQuantita(null); }}>
          <form className="finestra chiedi-quantita" onMouseDown={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); confermaQuantita(); }}>
            <div className="finestra-titolo">Quantità<button type="button" className="chiudi" onClick={() => setPerQuantita(null)}>×</button></div>
            <div className="finestra-corpo">
              <b className="chiedi-quantita-nome"><DescrizioneMateriale testo={perQuantita.descrizione} /></b>
              <div className="piccolo">Cod. {String(perQuantita.codice_interno ?? "")}{perQuantita.unita_misura ? ` · ${String(perQuantita.unita_misura)}` : ""}</div>
              <div className="chiedi-quantita-campo">
                <button type="button" aria-label="Diminuisci" onClick={() => setQuantita((v) => String(Math.max(1, (Number(v.replace(",", ".")) || 1) - 1)))}>−</button>
                <input autoFocus type="text" inputMode="decimal" autoComplete="off" aria-label="Quantità" value={quantita}
                  onFocus={(e) => e.currentTarget.select()} onChange={(e) => setQuantita(e.target.value.replace(/[^0-9.,]/g, ""))} enterKeyHint="done" />
                <button type="button" aria-label="Aumenta" onClick={() => setQuantita((v) => String((Number(v.replace(",", ".")) || 0) + 1))}>+</button>
                <span className="um">{String(perQuantita.unita_misura ?? "")}</span>
              </div>
            </div>
            <div className="finestra-piede">
              <button type="button" className="btn grigio" onClick={() => setPerQuantita(null)}>Annulla</button>
              <span style={{ flex: 1 }} />
              <button type="submit" className="btn blu" disabled={!(Number(quantita.replace(",", ".")) > 0)}>Aggiungi</button>
            </div>
          </form>
        </div>
      )}
      {voce && onVoceDescrittiva && (
        <div className="velo chiedi-quantita-velo" onMouseDown={(e) => { e.stopPropagation(); setVoce(null); }}>
          <form className="finestra chiedi-quantita voce-descrittiva" onMouseDown={(e) => e.stopPropagation()} onSubmit={(e) => {
            e.preventDefault();
            const num = (t: string) => Number(t.replace(/\./g, "").replace(",", ".")) || 0;
            if (!voce.descrizione.trim()) return;
            onVoceDescrittiva({ descrizione: voce.descrizione.trim(), quantita: num(voce.quantita) || 1, unita: voce.unita.trim() || "Pz", prezzo: num(voce.prezzo) });
            setVoceAggiunta(voce.descrizione.trim());
            setVoce(null);
          }}>
            <div className="finestra-titolo">Voce solo per questo preventivo<button type="button" className="chiudi" onClick={() => setVoce(null)}>×</button></div>
            <div className="finestra-corpo">
              <p className="piccolo">Una voce scritta da te (es. "Smontaggio vecchio impianto", "Opere murarie"): compare solo in questo preventivo, non va nel magazzino né negli altri documenti.</p>
              <label>Descrizione<textarea autoFocus rows={3} value={voce.descrizione} onChange={(e) => setVoce({ ...voce, descrizione: e.target.value })} /></label>
              <div className="voce-riga">
                <label>Quantità<input type="text" inputMode="decimal" value={voce.quantita} onFocus={(e) => e.currentTarget.select()} onChange={(e) => setVoce({ ...voce, quantita: e.target.value.replace(/[^0-9.,]/g, "") })} /></label>
                <label>U.M.<input type="text" value={voce.unita} onChange={(e) => setVoce({ ...voce, unita: e.target.value })} /></label>
                <label>Prezzo € (al cliente)<input type="text" inputMode="decimal" placeholder="0,00" value={voce.prezzo} onChange={(e) => setVoce({ ...voce, prezzo: e.target.value.replace(/[^0-9.,]/g, "") })} /></label>
              </div>
            </div>
            <div className="finestra-piede">
              <button type="button" className="btn grigio" onClick={() => setVoce(null)}>Annulla</button>
              <span style={{ flex: 1 }} />
              <button type="submit" className="btn blu" disabled={!voce.descrizione.trim()}>Aggiungi al preventivo</button>
            </div>
          </form>
        </div>
      )}
      {gestioneSinonimi && (
        <div className="sopra-materiali" onMouseDown={(e) => e.stopPropagation()}>
          <div>
            <GestioneElenco titolo="Sinonimi ricerca (parole equivalenti separate da virgola, es. gomito, curva)" tabella="sinonimi_ricerca"
              onChiudi={() => { setGestioneSinonimi(false); setVersioneSinonimi((v) => v + 1); }} />
          </div>
        </div>
      )}
    </div>
  );
}
