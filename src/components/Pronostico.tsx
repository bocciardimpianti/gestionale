import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { supabase } from "../supabase";
import type { Mese } from "./Andamenti";

// Pronostico passo passo: una domanda per volta (le ore, i materiali, i dipendenti, l'affitto, i furgoni…),
// "Avanti" e si passa alla successiva; alla fine il prospetto completo di entrate, uscite e quanto resta.
// Le voci si salvano in budget_voci con anno = 0 (valori[0] = importo al mese; note "all'anno" se scritto all'anno).

type Gruppo = "ricavi" | "personale" | "costi_fissi" | "materiali" | "altri_costi";
type Riga = {
  id?: number; gruppo: Gruppo; tipo: "importi" | "dipendente" | "ore"; nome: string; valori: number[];
  costo_mese: number | null; mensilita: number | null; ore_mese: number | null; tariffa: number | null; ordine: number; note: string | null; _k: string;
};
type Passo =
  | { id: string; tipo: "singola"; gruppo: Gruppo; nome: string; titolo: string; domanda: string; aiuto?: string; icona: string; dalGestionale?: "acquisti" | "spese" }
  | { id: string; tipo: "ore"; titolo: string; domanda: string; aiuto?: string; icona: string }
  | { id: string; tipo: "elenco"; gruppo: Gruppo; titolo: string; domanda: string; aiuto?: string; icona: string; suggerite: string[] }
  | { id: string; tipo: "dipendenti"; titolo: string; domanda: string; aiuto?: string; icona: string };

const PASSI: Passo[] = [
  { id: "ore", tipo: "ore", icona: "⏱️", titolo: "Le tue ore di lavoro", domanda: "Quante ore di lavoro fatturate in un mese tu e gli altri titolari, e a che tariffa?", aiuto: "Le ore dei dipendenti le metti più avanti." },
  { id: "mat-v", tipo: "singola", gruppo: "ricavi", nome: "Materiali venduti", icona: "📦", titolo: "Materiali venduti", domanda: "Quanto fatturi di materiali ai clienti in un mese?", aiuto: "Quello che metti nei rapportini e nei preventivi come materiale." },
  { id: "entrate", tipo: "elenco", gruppo: "ricavi", icona: "💰", titolo: "Altre entrate", domanda: "Hai altre entrate? Aggiungile una per volta.", aiuto: "Se non ne hai, premi Avanti.", suggerite: ["Contratti di manutenzione", "Impianti e lavori grossi", "Incentivi e pratiche"] },
  { id: "dip", tipo: "dipendenti", icona: "👷", titolo: "I dipendenti", domanda: "Aggiungi i dipendenti uno per volta.", aiuto: "Il costo azienda è quello che ti costa davvero al mese: stipendio, contributi, TFR (chiedilo al consulente del lavoro)." },
  { id: "affitto", tipo: "singola", gruppo: "costi_fissi", nome: "Affitto", icona: "🏢", titolo: "Affitto", domanda: "Quanto paghi di affitto (capannone, ufficio, magazzino)?" },
  { id: "furgoni", tipo: "singola", gruppo: "costi_fissi", nome: "Furgoni (rate, bollo, manutenzione)", icona: "🚐", titolo: "Furgoni", domanda: "Quanto ti costano i furgoni tra rate o noleggio, bollo, tagliandi e gomme?" },
  { id: "carburante", tipo: "singola", gruppo: "costi_fissi", nome: "Carburante", icona: "⛽", titolo: "Carburante", domanda: "Quanto spendi di carburante?" },
  { id: "assicurazioni", tipo: "singola", gruppo: "costi_fissi", nome: "Assicurazioni", icona: "🛡️", titolo: "Assicurazioni", domanda: "Quanto paghi di assicurazioni (mezzi, responsabilità civile, infortuni)?", aiuto: "Di solito si pagano all'anno: scegli \"all'anno\"." },
  { id: "bollette", tipo: "singola", gruppo: "costi_fissi", nome: "Bollette (luce, gas, acqua)", icona: "💡", titolo: "Bollette", domanda: "Quanto paghi di bollette per la sede?" },
  { id: "commercialista", tipo: "singola", gruppo: "costi_fissi", nome: "Commercialista e consulenti", icona: "📑", titolo: "Commercialista", domanda: "Quanto paghi di commercialista, consulente del lavoro e altri consulenti?" },
  { id: "telefoni", tipo: "singola", gruppo: "costi_fissi", nome: "Telefoni, internet e software", icona: "📱", titolo: "Telefoni e software", domanda: "Quanto spendi di telefoni, internet e programmi?" },
  { id: "fissi", tipo: "elenco", gruppo: "costi_fissi", icona: "🧾", titolo: "Altri costi fissi", domanda: "Ci sono altri costi fissi? Aggiungili uno per volta.", aiuto: "Se non ne hai, premi Avanti.", suggerite: ["Attrezzature e utensili", "Vestiario e sicurezza", "Pubblicità", "Banca e POS", "Pulizie"] },
  { id: "mat-a", tipo: "singola", gruppo: "materiali", nome: "Materiali acquistati", icona: "🏭", titolo: "Materiali acquistati", domanda: "Quanto compri di materiali dai fornitori in un mese?", dalGestionale: "acquisti" },
  { id: "tasse", tipo: "singola", gruppo: "altri_costi", nome: "Tasse e contributi dei titolari", icona: "🏛️", titolo: "Tasse e contributi", domanda: "Quanto paghi di tasse e contributi (IRPEF, IRES, IRAP, INPS dei titolari)?", aiuto: "Di solito si scrive all'anno." },
  { id: "altro", tipo: "elenco", gruppo: "altri_costi", icona: "📎", titolo: "Rate e altre spese", domanda: "Rate di finanziamenti, mutui o altre spese? Aggiungile una per volta.", aiuto: "Se non ne hai, premi Avanti.", suggerite: ["Rate finanziamento", "Leasing", "Stipendio dei titolari"] },
];

const n = (v: unknown) => Number(v ?? 0) || 0;
const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const chiave = () => Math.random().toString(36).slice(2);
const annuale = (r: Riga) => r.note === "all'anno";
const valore = (r: Riga) => r.tipo === "dipendente"
  ? { entra: n(r.ore_mese) * n(r.tariffa), esce: n(r.costo_mese) * (n(r.mensilita) || 12) / 12 }
  : r.tipo === "ore" ? { entra: n(r.ore_mese) * n(r.tariffa), esce: 0 }
  : r.gruppo === "ricavi" ? { entra: n(r.valori[0]), esce: 0 } : { entra: 0, esce: n(r.valori[0]) };
const NOMI_GRUPPO: Record<Gruppo, string> = { ricavi: "Entrate", personale: "Dipendenti", costi_fissi: "Costi fissi", materiali: "Materiali", altri_costi: "Tasse, rate e altro" };
const COLORI: Record<string, string> = { personale: "#8e6cbf", costi_fissi: "#e07b39", materiali: "#3a7dc0", altri_costi: "#9aa5b1", resta: "#1e8e3e" };

// Importo con la scelta "al mese / all'anno"
function Importo({ riga, onCambia, autoFocus }: { riga: Riga; onCambia: (m: Partial<Riga>) => void; autoFocus?: boolean }) {
  const anno = annuale(riga);
  const mostra = riga.valori[0] ? Math.round(riga.valori[0] * (anno ? 12 : 1) * 100) / 100 : null;
  return (
    <div className="pp-importo">
      <span className="pp-euro"><input type="number" inputMode="decimal" autoFocus={autoFocus} value={mostra ?? ""} placeholder="0"
        onChange={(e) => onCambia({ valori: [e.target.value === "" ? 0 : Number(e.target.value) / (anno ? 12 : 1)] })} /> €</span>
      <div className="pp-freq">
        <button type="button" className={anno ? "" : "attivo"} onClick={() => onCambia({ note: null, valori: [mostra ?? 0] })}>al mese</button>
        <button type="button" className={anno ? "attivo" : ""} onClick={() => onCambia({ note: "all'anno", valori: [(mostra ?? 0) / 12] })}>all'anno</button>
      </div>
    </div>
  );
}

export default function Pronostico({ storico, onRiassunto, onChiedi }: {
  storico?: Record<string, Mese>; onRiassunto?: (r: Record<string, unknown> | null) => void; onChiedi?: () => void;
}) {
  const [righe, setRighe] = useState<Riga[]>([]);
  const [caricato, setCaricato] = useState(false);
  const [passo, setPasso] = useState<number>(-1); // -1 = inizio, PASSI.length = prospetto
  const [stato, setStato] = useState("");
  const [manca, setManca] = useState(false);
  const [nuovoNome, setNuovoNome] = useState("");
  const timer = useRef<Record<string, number>>({});

  useEffect(() => {
    supabase.from("budget_voci").select("*").eq("anno", 0).order("ordine").order("id").then(({ data, error }) => {
      if (error) { setManca(/budget_voci|schema cache|does not exist/i.test(error.message)); setStato(error.message); return; }
      const l = ((data ?? []) as Riga[]).map((r) => ({ ...r, valori: (r.valori ?? [0]).map(Number), _k: String(r.id) }));
      setRighe(l); setCaricato(true);
      if (l.length) setPasso(PASSI.length);
    });
  }, []);

  const salva = async (r: Riga) => {
    const { _k, id, ...c } = r; void _k;
    if (!c.nome.trim()) return;
    const campi = { ...c, anno: 0, dal_mese: 1, al_mese: 12 };
    if (id) { const { error } = await supabase.from("budget_voci").update(campi).eq("id", id); setStato(error ? error.message : "Salvato ✓"); return; }
    const { data, error } = await supabase.from("budget_voci").insert(campi).select("id").single();
    if (error) return setStato(error.message);
    setRighe((l) => l.map((x) => (x._k === r._k ? { ...x, id: data.id } : x)));
    setStato("Salvato ✓");
  };
  const cambia = (k: string, m: Partial<Riga>) => setRighe((l) => l.map((x) => {
    if (x._k !== k) return x;
    const nuova = { ...x, ...m };
    clearTimeout(timer.current[k]);
    timer.current[k] = window.setTimeout(() => salva(nuova), 600);
    return nuova;
  }));
  const crea = (gruppo: Gruppo, tipo: Riga["tipo"], nome: string): Riga => {
    const r: Riga = { gruppo, tipo, nome, valori: [0], ordine: righe.length, note: null, _k: chiave(),
      costo_mese: tipo === "dipendente" ? null : null, mensilita: tipo === "dipendente" ? 14 : null,
      ore_mese: tipo === "importi" ? null : tipo === "dipendente" ? 120 : null, tariffa: tipo === "importi" ? null : 40 };
    setRighe((l) => [...l, r]);
    if (nome) salva(r);
    return r;
  };
  const togli = async (r: Riga) => {
    clearTimeout(timer.current[r._k]);
    setRighe((l) => l.filter((x) => x._k !== r._k));
    if (r.id) await supabase.from("budget_voci").delete().eq("id", r.id);
  };
  // La voce del passo "singola" (o "ore"): si crea la prima volta che si apre il passo
  const p = passo >= 0 && passo < PASSI.length ? PASSI[passo] : null;
  useEffect(() => {
    if (!p || !caricato) return;
    if (p.tipo === "singola" && !righe.some((r) => r.nome === p.nome)) crea(p.gruppo, "importi", p.nome);
    if (p.tipo === "ore" && !righe.some((r) => r.tipo === "ore")) crea("ricavi", "ore", "Ore di lavoro dei titolari");
    setNuovoNome("");
  }, [passo, caricato]); // eslint-disable-line react-hooks/exhaustive-deps

  // Media reale dal gestionale (per suggerire)
  const reale = useMemo(() => {
    if (!storico) return null;
    const o = new Date();
    const v = Array.from({ length: 12 }, (_, i) => { const d = new Date(o.getFullYear(), o.getMonth() - 12 + i, 1); return storico[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`]; }).filter(Boolean) as Mese[];
    if (!v.length) return null;
    const media = (k: keyof Mese) => v.reduce((t, x) => t + x[k], 0) / 12;
    return { fatturato: media("fatturato"), acquisti: media("acquisti"), spese: media("spese"), ore: media("ore") };
  }, [storico]);

  const entra = righe.reduce((t, r) => t + valore(r).entra, 0);
  const esce = righe.reduce((t, r) => t + valore(r).esce, 0);
  const resta = entra - esce;
  const perGruppo = (["personale", "costi_fissi", "materiali", "altri_costi"] as Gruppo[]).map((g) => ({
    g, mese: righe.filter((r) => (g === "personale" ? r.tipo === "dipendente" : r.gruppo === g && r.tipo !== "dipendente")).reduce((t, r) => t + valore(r).esce, 0),
  }));

  useEffect(() => {
    onRiassunto?.(righe.length ? {
      entrate_al_mese: Math.round(entra), uscite_al_mese: Math.round(esce), restano_al_mese: Math.round(resta), restano_all_anno: Math.round(resta * 12),
      voci: righe.filter((r) => valore(r).entra || valore(r).esce).map((r) => ({ nome: r.nome, gruppo: NOMI_GRUPPO[r.tipo === "dipendente" ? "personale" : r.gruppo],
        entra_al_mese: Math.round(valore(r).entra), esce_al_mese: Math.round(valore(r).esce),
        ...(r.tipo !== "importi" ? { ore_al_mese: r.ore_mese, tariffa: r.tariffa } : {}), ...(r.tipo === "dipendente" ? { costo_azienda_mese: r.costo_mese, mensilita: r.mensilita } : {}) })),
      media_reale_ultimi_12_mesi_dal_gestionale: reale ? { fatturato: Math.round(reale.fatturato), acquisti: Math.round(reale.acquisti), spese_registrate: Math.round(reale.spese), ore: Math.round(reale.ore) } : null,
    } : null);
  }, [righe, reale]); // eslint-disable-line react-hooks/exhaustive-deps

  if (manca) return <div className="cns-invito">Per il pronostico va creata la tabella: su Supabase → SQL Editor esegui lo script <b>0094_budget.sql</b>, poi ricarica.</div>;
  if (!caricato) return <p className="piccolo">{stato || "Carico…"}</p>;

  const avanti = () => setPasso((x) => Math.min(PASSI.length, x + 1));
  const indietro = () => setPasso((x) => Math.max(0, x - 1));
  const Piede = ({ salta }: { salta?: () => void }) => (
    <div className="pp-piede">
      <button type="button" className="btn grigio" onClick={indietro} disabled={passo === 0}><ArrowLeft size={16} /> Indietro</button>
      {salta && <button type="button" className="link" onClick={() => { salta(); avanti(); }}>Non ce l'ho</button>}
      <button type="button" className="btn blu pp-avanti" onClick={avanti}>{passo === PASSI.length - 1 ? <>Vedi il prospetto <Check size={16} /></> : <>Avanti <ArrowRight size={16} /></>}</button>
    </div>
  );
  const Barra = () => (
    <div className="pp-progresso">
      <div className="pp-progresso-testo"><span>Passo {passo + 1} di {PASSI.length}</span><span>Finora: entrano {euro(entra)} · escono {euro(esce)} al mese</span></div>
      <div className="pp-progresso-barra"><i style={{ width: `${((passo + 1) / PASSI.length) * 100}%` }} /></div>
    </div>
  );

  // ---------- Inizio ----------
  if (passo === -1) return (
    <div className="pp-card pp-inizio">
      <h2>📊 Facciamo il pronostico, un passo per volta</h2>
      <p>Ti faccio <b>{PASSI.length} domande semplici</b>: le ore che vendi, i materiali, i dipendenti, l'affitto, i furgoni, le tasse…
        Scrivi la cifra e premi <b>Avanti</b>. Se una cosa non ce l'hai, premi <b>Non ce l'ho</b>.</p>
      <p>Alla fine trovi il <b>prospetto completo</b>: quanto entra, quanto esce e quanto ti resta al mese e all'anno.</p>
      <button type="button" className="btn blu pp-avanti" onClick={() => setPasso(0)}>Cominciamo <ArrowRight size={16} /></button>
    </div>
  );

  // ---------- Prospetto ----------
  if (!p) {
    const passoDi = (r: Riga) => {
      const i = PASSI.findIndex((x) => (x.tipo === "singola" && x.nome === r.nome) || (x.tipo === "ore" && r.tipo === "ore") || (x.tipo === "dipendenti" && r.tipo === "dipendente"));
      return i >= 0 ? i : PASSI.findIndex((x) => x.tipo === "elenco" && x.gruppo === r.gruppo);
    };
    const vociCon = (f: (r: Riga) => boolean, k: "entra" | "esce") => righe.filter(f).filter((r) => valore(r)[k] > 0);
    const sezione = (titolo: string, voci: Riga[], k: "entra" | "esce") => voci.length > 0 && (
      <>
        <tr className="pp-sez"><td colSpan={4}>{titolo}</td></tr>
        {voci.map((r) => (
          <tr key={r._k}>
            <td>{r.tipo === "dipendente" && k === "entra" ? `Ore vendute di ${r.nome || "dipendente"}` : r.nome}{r.tipo !== "importi" && (k === "entra" || r.tipo !== "dipendente") && <small> · {n(r.ore_mese)} ore × {n(r.tariffa)} €</small>}{r.tipo === "dipendente" && k === "esce" && <small> · {n(r.mensilita)} mensilità</small>}</td>
            <td>{euro(valore(r)[k])}</td><td>{euro(valore(r)[k] * 12)}</td>
            <td><button type="button" className="pp-modifica" onClick={() => setPasso(passoDi(r))} aria-label="Modifica"><Pencil size={14} /></button></td>
          </tr>
        ))}
      </>
    );
    const dip = righe.filter((r) => r.tipo === "dipendente");
    return (
      <div className="pp-prospetto">
        <div className={`mt-risultato ${resta < 0 ? "rosso" : ""}`}>
          <div><span>Entrano al mese</span><b>{euro(entra)}</b></div>
          <div className="mt-per12">−</div>
          <div><span>Escono al mese</span><b>{euro(esce)}</b></div>
          <div className="mt-per12">=</div>
          <div><span>Restano al mese</span><b>{euro(resta)}</b></div>
          <p className="pp-anno">In un anno restano <b>{euro(resta * 12)}</b>{entra > 0 && <> · il {Math.round((resta / entra) * 100)}% di quello che entra</>}</p>
        </div>

        {entra > 0 && (
          <div className="pp-card">
            <h3>Dove vanno i soldi: su 100 € che entrano</h3>
            <div className="pp-cento">
              {[...perGruppo.filter((x) => x.mese > 0).map((x) => ({ k: x.g, et: NOMI_GRUPPO[x.g], v: x.mese })), ...(resta > 0 ? [{ k: "resta", et: "Restano a te", v: resta }] : [])].map((x) => {
                const su100 = Math.round((x.v / Math.max(entra, esce)) * 100);
                return <div key={x.k} style={{ flexGrow: x.v, background: COLORI[x.k] }} title={`${x.et}: ${euro(x.v)} al mese`}>{su100 >= 7 ? `${su100} €` : ""}</div>;
              })}
            </div>
            <div className="pp-cento-legenda">
              {perGruppo.filter((x) => x.mese > 0).map((x) => <span key={x.g}><i style={{ background: COLORI[x.g] }} /> {NOMI_GRUPPO[x.g]}: <b>{Math.round((x.mese / entra) * 100)} €</b></span>)}
              <span><i style={{ background: COLORI.resta }} /> Restano a te: <b>{Math.round((resta / entra) * 100)} €</b></span>
            </div>
            {resta < 0 && <p className="errore">Escono più soldi di quelli che entrano: mancano {euro(-resta)} al mese.</p>}
          </div>
        )}

        <div className="pp-card">
          <h3>Il prospetto completo</h3>
          <div className="cns-scorri">
            <table className="cns-tabella pp-tabella">
              <thead><tr><th></th><th>Al mese</th><th>All'anno</th><th></th></tr></thead>
              <tbody>
                {sezione("💰 Entrate", vociCon(() => true, "entra"), "entra")}
                <tr className="tot"><td>Totale entrate</td><td>{euro(entra)}</td><td>{euro(entra * 12)}</td><td></td></tr>
                {sezione("👷 Dipendenti", vociCon((r) => r.tipo === "dipendente", "esce"), "esce")}
                {sezione("🏢 Costi fissi", vociCon((r) => r.gruppo === "costi_fissi" && r.tipo !== "dipendente", "esce"), "esce")}
                {sezione("🏭 Materiali", vociCon((r) => r.gruppo === "materiali", "esce"), "esce")}
                {sezione("🏛️ Tasse, rate e altro", vociCon((r) => r.gruppo === "altri_costi", "esce"), "esce")}
                <tr className="tot"><td>Totale uscite</td><td>{euro(esce)}</td><td>{euro(esce * 12)}</td><td></td></tr>
                <tr className={`tot pp-resta ${resta < 0 ? "rosso" : ""}`}><td>Restano</td><td>{euro(resta)}</td><td>{euro(resta * 12)}</td><td></td></tr>
              </tbody>
            </table>
          </div>
        </div>

        {dip.length > 0 && (
          <div className="pp-card">
            <h3>⏱️ Quanto ti costa e quanto ti rende un'ora</h3>
            {dip.map((r) => {
              const v = valore(r), costoOra = n(r.ore_mese) ? v.esce / n(r.ore_mese) : 0, m = n(r.tariffa) - costoOra;
              return <p key={r._k} className="pp-ora"><b>{r.nome || "Dipendente"}</b>: un'ora ti costa <b>{costoOra.toFixed(2).replace(".", ",")} €</b>, la vendi a <b>{n(r.tariffa)} €</b> →
                <span className={m >= 0 ? "verde" : "rosso"}> {m >= 0 ? "ci guadagni" : "ci perdi"} {Math.abs(m).toFixed(2).replace(".", ",")} € l'ora</span></p>;
            })}
          </div>
        )}

        {reale && (
          <p className="piccolo">Per confronto, dal gestionale negli ultimi 12 mesi in media al mese: fatturato {euro(reale.fatturato)}, acquisti dai fornitori {euro(reale.acquisti)}, spese registrate {euro(reale.spese)}.</p>
        )}
        <div className="pp-piede">
          <button type="button" className="btn grigio" onClick={() => setPasso(0)}><RotateCcw size={16} /> Rivedi passo passo</button>
          {onChiedi && <button type="button" className="btn blu" onClick={onChiedi}>Chiedi al consulente se sta in piedi</button>}
        </div>
      </div>
    );
  }

  // ---------- Un passo ----------
  const elencoVoci = p.tipo === "elenco" ? righe.filter((r) => r.gruppo === p.gruppo && r.tipo === "importi" && !PASSI.some((x) => x.tipo === "singola" && x.nome === r.nome)) : [];
  const voceSingola = p.tipo === "singola" ? righe.find((r) => r.nome === p.nome) : p.tipo === "ore" ? righe.find((r) => r.tipo === "ore") : undefined;
  const aggiungiNome = (nome: string) => { if (!nome.trim() || p.tipo !== "elenco") return; crea(p.gruppo, "importi", nome.trim()); setNuovoNome(""); };

  return (
    <div className="pp-passo">
      <Barra />
      <div className="pp-card" onKeyDown={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT" && p.tipo !== "elenco") { e.preventDefault(); avanti(); } }}>
        <div className="pp-icona">{p.icona}</div>
        <h2>{p.titolo}</h2>
        <p className="pp-domanda">{p.domanda}</p>
        {p.aiuto && <p className="piccolo">{p.aiuto}</p>}

        {p.tipo === "singola" && voceSingola && (
          <>
            <Importo key={voceSingola._k} riga={voceSingola} autoFocus onCambia={(m) => cambia(voceSingola._k, m)} />
            {p.dalGestionale && reale && reale[p.dalGestionale] > 0 && (
              <button type="button" className="pp-suggerito" onClick={() => cambia(voceSingola._k, { note: null, valori: [Math.round(reale[p.dalGestionale!])] })}>
                Dal gestionale: in media <b>{euro(reale[p.dalGestionale])}</b> al mese — usa questo
              </button>
            )}
          </>
        )}

        {p.tipo === "ore" && voceSingola && (
          <div className="pp-ore">
            <label>Ore al mese<input type="number" inputMode="decimal" autoFocus value={voceSingola.ore_mese ?? ""} placeholder="es. 120" onChange={(e) => cambia(voceSingola._k, { ore_mese: e.target.value === "" ? null : Number(e.target.value) })} /></label>
            <span>×</span>
            <label>Tariffa € all'ora<input type="number" inputMode="decimal" value={voceSingola.tariffa ?? ""} onChange={(e) => cambia(voceSingola._k, { tariffa: e.target.value === "" ? null : Number(e.target.value) })} /></label>
            <span>=</span>
            <b>{euro(valore(voceSingola).entra)} al mese</b>
            {reale && reale.ore > 0 && <p className="piccolo pp-pieno">Dal gestionale: in media {Math.round(reale.ore)} ore al mese lavorate da tutti i tecnici (dipendenti compresi).</p>}
          </div>
        )}

        {p.tipo === "elenco" && (
          <div className="pp-elenco">
            {elencoVoci.map((r) => (
              <div key={r._k} className="pp-voce">
                <input className="pp-voce-nome" value={r.nome} onChange={(e) => cambia(r._k, { nome: e.target.value })} />
                <Importo riga={r} onCambia={(m) => cambia(r._k, m)} />
                <button type="button" className="mt-togli" onClick={() => togli(r)} aria-label="Togli"><Trash2 size={16} /></button>
              </div>
            ))}
            <div className="pp-aggiungi">
              <input placeholder="Scrivi cosa (es. Leasing escavatore)" value={nuovoNome} onChange={(e) => setNuovoNome(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); aggiungiNome(nuovoNome); } }} />
              <button type="button" className="btn grigio" onClick={() => aggiungiNome(nuovoNome)} disabled={!nuovoNome.trim()}><Plus size={15} /> Aggiungi</button>
            </div>
            <div className="mt-chips">
              {p.suggerite.filter((s) => !righe.some((r) => r.nome === s)).map((s) => <button key={s} type="button" onClick={() => aggiungiNome(s)}><Plus size={13} /> {s}</button>)}
            </div>
          </div>
        )}

        {p.tipo === "dipendenti" && (
          <div className="pp-elenco">
            {righe.filter((r) => r.tipo === "dipendente").map((r) => {
              const v = valore(r), costoOra = n(r.ore_mese) ? v.esce / n(r.ore_mese) : 0;
              return (
                <div key={r._k} className="mt-dip">
                  <div className="mt-riga">
                    <input className="mt-nome" placeholder="Nome del dipendente" value={r.nome} onChange={(e) => cambia(r._k, { nome: e.target.value })} />
                    <button type="button" className="mt-togli" onClick={() => togli(r)} aria-label="Togli"><Trash2 size={16} /></button>
                  </div>
                  <div className="mt-dip-campi">
                    <label>Costo azienda al mese (€)<input type="number" inputMode="decimal" style={{ width: 110 }} value={r.costo_mese ?? ""} placeholder="es. 2800" onChange={(e) => cambia(r._k, { costo_mese: e.target.value === "" ? null : Number(e.target.value) })} /></label>
                    <label>Mensilità<input type="number" style={{ width: 60 }} value={r.mensilita ?? ""} onChange={(e) => cambia(r._k, { mensilita: e.target.value === "" ? null : Number(e.target.value) })} /></label>
                    <label>Ore fatturate al mese<input type="number" style={{ width: 80 }} value={r.ore_mese ?? ""} onChange={(e) => cambia(r._k, { ore_mese: e.target.value === "" ? null : Number(e.target.value) })} /></label>
                    <label>Tariffa €/ora<input type="number" style={{ width: 70 }} value={r.tariffa ?? ""} onChange={(e) => cambia(r._k, { tariffa: e.target.value === "" ? null : Number(e.target.value) })} /></label>
                  </div>
                  {n(r.costo_mese) > 0 && <p className="mt-dip-conto">Ti costa <b>{euro(v.esce)}</b> al mese e porta <b>{euro(v.entra)}</b> di ore vendute · un'ora ti costa <b>{costoOra.toFixed(2).replace(".", ",")} €</b></p>}
                </div>
              );
            })}
            <button type="button" className="btn grigio pp-piu" onClick={() => crea("personale", "dipendente", "")}><Plus size={15} /> {righe.some((r) => r.tipo === "dipendente") ? "Aggiungi un altro dipendente" : "Aggiungi un dipendente"}</button>
          </div>
        )}

        <Piede salta={p.tipo === "singola" && voceSingola ? () => cambia(voceSingola._k, { valori: [0], note: null }) : undefined} />
      </div>
      <div className="pp-salti">
        {PASSI.map((x, i) => <button key={x.id} type="button" className={i === passo ? "attivo" : ""} onClick={() => setPasso(i)} title={x.titolo}>{x.icona}</button>)}
        <button type="button" onClick={() => setPasso(PASSI.length)} title="Prospetto">📋</button>
        {stato && <span className="piccolo">{stato}</span>}
      </div>
    </div>
  );
}
