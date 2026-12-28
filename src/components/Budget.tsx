import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Plus, Trash2 } from "lucide-react";
import { supabase } from "../supabase";
import { calcolaPrevisione, type Mese, type Parametri } from "./Andamenti";

// Budget dell'anno: voci di ricavi e costi (spese, costi fissi, dipendenti, ore e tariffe) mese per mese,
// con il grafico dell'andamento e quanto resta. Salvato nella tabella budget_voci (condiviso tra chi vede il Consulente).

type Gruppo = "ricavi" | "personale" | "costi_fissi" | "materiali" | "altri_costi";
type Tipo = "importi" | "dipendente" | "ore";
export type Voce = {
  id?: number; anno: number; gruppo: Gruppo; tipo: Tipo; nome: string; valori: number[];
  costo_mese: number | null; mensilita: number | null; ore_mese: number | null; tariffa: number | null;
  dal_mese: number; al_mese: number; ordine: number; note: string | null; _chiave?: string;
};

const GRUPPI: { g: Gruppo; titolo: string; aiuto: string; ricavo: boolean }[] = [
  { g: "ricavi", titolo: "💰 Ricavi", aiuto: "Lavori, contratti di manutenzione, ore vendute dei titolari (ore × tariffa)…", ricavo: true },
  { g: "personale", titolo: "👷 Dipendenti", aiuto: "Costo azienda al mese (stipendio + contributi + TFR), mensilità, ore fatturabili e tariffa", ricavo: false },
  { g: "costi_fissi", titolo: "🏢 Costi fissi", aiuto: "Affitto, mezzi, carburante, assicurazioni, bollette, commercialista, software…", ricavo: false },
  { g: "materiali", titolo: "📦 Materiali e acquisti", aiuto: "Acquisti dai fornitori per i lavori", ricavo: false },
  { g: "altri_costi", titolo: "📎 Altri costi", aiuto: "Tasse, rate di finanziamenti, attrezzature, spese una tantum…", ricavo: false },
];
const MESI = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];
const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const n = (v: unknown) => Number(v ?? 0) || 0;
const zeri = () => Array(12).fill(0) as number[];
const attivo = (v: Voce, i: number) => i + 1 >= v.dal_mese && i + 1 <= v.al_mese;

// Costi e ricavi mese per mese di una voce
export function calcolaVoce(v: Voce) {
  const costi = zeri(), ricavi = zeri();
  for (let i = 0; i < 12; i++) {
    if (!attivo(v, i)) continue;
    if (v.tipo === "dipendente") {
      costi[i] = n(v.costo_mese) * (n(v.mensilita) || 12) / 12;
      ricavi[i] = n(v.ore_mese) * n(v.tariffa);
    } else if (v.tipo === "ore") ricavi[i] = n(v.ore_mese) * n(v.tariffa);
    else if (v.gruppo === "ricavi") ricavi[i] = n(v.valori?.[i]);
    else costi[i] = n(v.valori?.[i]);
  }
  return { costi, ricavi };
}

export function riassuntoBudget(voci: Voce[]) {
  const ricavi = zeri(), costi = zeri();
  const perGruppo: Record<string, number[]> = {};
  for (const v of voci) {
    const c = calcolaVoce(v);
    for (let i = 0; i < 12; i++) {
      ricavi[i] += c.ricavi[i]; costi[i] += c.costi[i];
      (perGruppo[v.gruppo] ??= zeri())[i] += c.costi[i];
    }
  }
  const resta = ricavi.map((r, i) => r - costi[i]);
  let somma = 0;
  const cumulato = resta.map((r) => (somma += r));
  const tot = (l: number[]) => l.reduce((t, x) => t + x, 0);
  return { ricavi, costi, resta, cumulato, perGruppo, totRicavi: tot(ricavi), totCosti: tot(costi), totResta: tot(resta) };
}

const nuovaVoce = (anno: number, gruppo: Gruppo, tipo: Tipo, ordine: number): Voce => ({
  anno, gruppo, tipo, ordine, note: null, valori: zeri(), dal_mese: 1, al_mese: 12,
  nome: tipo === "dipendente" ? "" : tipo === "ore" ? "Ore vendute" : "",
  costo_mese: tipo === "dipendente" ? 2800 : null, mensilita: tipo === "dipendente" ? 14 : null,
  ore_mese: tipo === "dipendente" ? 120 : tipo === "ore" ? 100 : null, tariffa: tipo === "importi" ? null : 40,
  _chiave: Math.random().toString(36).slice(2),
});

function Numero({ valore, onCambia, largo, passo, segnaposto }: { valore: number | null; onCambia: (v: number | null) => void; largo?: number; passo?: number; segnaposto?: string }) {
  return <input type="number" inputMode="decimal" step={passo ?? 1} value={valore ?? ""} placeholder={segnaposto} style={largo ? { width: largo } : undefined}
    onChange={(e) => onCambia(e.target.value === "" ? null : Number(e.target.value))} />;
}

export default function Budget({ riepilogo, parametri, onRiassunto }: {
  riepilogo: Record<string, unknown> | null; parametri: Parametri; onRiassunto?: (r: Record<string, unknown> | null) => void;
}) {
  const [anno, setAnno] = useState(() => new Date().getFullYear() + (new Date().getMonth() >= 9 ? 1 : 0));
  const [voci, setVoci] = useState<Voce[]>([]);
  const [stato, setStato] = useState("");
  const [manca, setManca] = useState(false);
  const [aperta, setAperta] = useState<string | null>(null);
  const timer = useRef<Record<string, number>>({});

  useEffect(() => {
    setStato("Carico il budget…");
    supabase.from("budget_voci").select("*").eq("anno", anno).order("gruppo").order("ordine").order("id").then(({ data, error }) => {
      if (error) { setManca(/budget_voci|schema cache|does not exist/i.test(error.message)); setStato(error.message); return; }
      setManca(false); setStato("");
      setVoci(((data ?? []) as Voce[]).map((v) => ({ ...v, valori: (v.valori ?? []).map(Number).concat(zeri()).slice(0, 12), _chiave: String(v.id) })));
    });
  }, [anno]);

  const r = useMemo(() => riassuntoBudget(voci), [voci]);
  useEffect(() => {
    onRiassunto?.(voci.length ? {
      anno, ricavi_anno: Math.round(r.totRicavi), costi_anno: Math.round(r.totCosti), resta_anno: Math.round(r.totResta),
      mese_per_mese: MESI.map((m, i) => ({ mese: m, ricavi: Math.round(r.ricavi[i]), costi: Math.round(r.costi[i]), resta: Math.round(r.resta[i]) })),
      voci: voci.map((v) => {
        const c = calcolaVoce(v);
        return { gruppo: v.gruppo, nome: v.nome, tipo: v.tipo, costo_anno: Math.round(c.costi.reduce((t, x) => t + x, 0)), ricavo_anno: Math.round(c.ricavi.reduce((t, x) => t + x, 0)),
          ...(v.tipo !== "importi" ? { ore_mese: v.ore_mese, tariffa: v.tariffa } : {}), ...(v.tipo === "dipendente" ? { costo_mese: v.costo_mese, mensilita: v.mensilita } : {}) };
      }),
    } : null);
  }, [r, voci, anno]); // eslint-disable-line react-hooks/exhaustive-deps

  // Salvataggio automatico di una voce poco dopo l'ultima modifica
  const salva = async (v: Voce) => {
    const { _chiave, id, ...campi } = v;
    void _chiave;
    if (!campi.nome.trim()) return;
    setStato("Salvo…");
    if (id) {
      const { error } = await supabase.from("budget_voci").update(campi).eq("id", id);
      setStato(error ? error.message : "Salvato ✓");
    } else {
      const { data, error } = await supabase.from("budget_voci").insert(campi).select("id").single();
      if (error) return setStato(error.message);
      setVoci((l) => l.map((x) => (x._chiave === v._chiave ? { ...x, id: data.id } : x)));
      setStato("Salvato ✓");
    }
  };
  const cambia = (chiave: string, modifica: Partial<Voce>) => {
    setVoci((l) => l.map((x) => {
      if (x._chiave !== chiave) return x;
      const nuova = { ...x, ...modifica };
      clearTimeout(timer.current[chiave]);
      timer.current[chiave] = window.setTimeout(() => salva(nuova), 800);
      return nuova;
    }));
  };
  const aggiungi = (g: Gruppo, tipo: Tipo) => {
    const v = nuovaVoce(anno, g, tipo, voci.filter((x) => x.gruppo === g).length);
    setVoci((l) => [...l, v]);
    setAperta(v._chiave!);
    if (v.nome) salva(v);
  };
  const elimina = async (v: Voce) => {
    if (!confirm(`Eliminare "${v.nome || "voce"}" dal budget?`)) return;
    clearTimeout(timer.current[v._chiave!]);
    if (v.id) { const { error } = await supabase.from("budget_voci").delete().eq("id", v.id); if (error) return alert(error.message); }
    setVoci((l) => l.filter((x) => x._chiave !== v._chiave));
  };

  // Parte dai numeri del gestionale: previsione di fatturato e acquisti e spese aziendali per tipo (stesso mese dell'ultimo anno)
  const storico = riepilogo?.storico_mensile_36_mesi as Record<string, Mese> | undefined;
  const daGestionale = async () => {
    if (!storico) return alert("Prima premi \"Aggiorna i numeri\" in alto.");
    if (voci.some((v) => v.note === "dal gestionale") && !confirm("Le voci prese dal gestionale ci sono già: rifarle (le vecchie si sostituiscono)?")) return;
    const pr = calcolaPrevisione(storico, parametri);
    const perMese = (f: (m: string) => number) => MESI.map((_, i) => Math.round(f(String(i + 1).padStart(2, "0"))));
    const prev = (k: "fatturato" | "acquisti") => perMese((mm) => n(pr.previsti.find((x) => x.mese.slice(5) === mm)?.[k]));
    const mpm = (riepilogo?.mese_per_mese ?? {}) as Record<string, Record<string, number>>;
    const tipiSpesa = Object.keys((riepilogo?.totali_12_mesi as { spese_aziendali_per_tipo?: Record<string, number> })?.spese_aziendali_per_tipo ?? {});
    const nuove: Voce[] = [
      { ...nuovaVoce(anno, "ricavi", "importi", 0), nome: "Lavori (previsione dal gestionale)", valori: prev("fatturato"), note: "dal gestionale" },
      { ...nuovaVoce(anno, "materiali", "importi", 0), nome: "Acquisti dai fornitori (previsione)", valori: prev("acquisti"), note: "dal gestionale" },
      ...tipiSpesa.map((t, i) => ({
        ...nuovaVoce(anno, "costi_fissi", "importi", 100 + i), nome: t, note: "dal gestionale",
        valori: perMese((mm) => n(Object.entries(mpm).find(([k]) => k.slice(5) === mm)?.[1]?.[t]) * (1 + parametri.fisse / 100)),
      })),
    ];
    setStato("Salvo le voci dal gestionale…");
    const vecchie = voci.filter((v) => v.note === "dal gestionale" && v.id).map((v) => v.id!);
    if (vecchie.length) await supabase.from("budget_voci").delete().in("id", vecchie);
    const { data, error } = await supabase.from("budget_voci").insert(nuove.map(({ _chiave, ...c }) => { void _chiave; return c; })).select("*");
    if (error) return setStato(error.message);
    setVoci((l) => [...l.filter((v) => v.note !== "dal gestionale"), ...((data ?? []) as Voce[]).map((v) => ({ ...v, valori: v.valori.map(Number), _chiave: String(v.id) }))]);
    setStato("Voci prese dal gestionale ✓ (correggile come vuoi)");
  };

  if (manca) return (
    <div className="cns-invito">Per usare il budget va creata la tabella: su Supabase → SQL Editor esegui lo script <b>0094_budget.sql</b> che ti ho mandato, poi ricarica.</div>
  );

  // Grafico: ricavi e costi affiancati per mese, una sola scala in euro
  const W = 900, H = 240, sx = 44, basso = 26, alto = 10, passo = (W - sx) / 12;
  const max = Math.max(1, ...r.ricavi, ...r.costi);
  const y = (v: number) => H - basso - (Math.max(0, v) / max) * (H - basso - alto);
  const pareggio = r.cumulato.findIndex((x) => x > 0);
  const personale = voci.filter((v) => v.tipo === "dipendente");

  return (
    <div className="bg-pagina">
      <div className="bg-barra">
        <div className="bg-anno">
          <button type="button" className="btn grigio" onClick={() => setAnno(anno - 1)} aria-label="Anno prima"><ChevronLeft size={16} /></button>
          <b>Budget {anno}</b>
          <button type="button" className="btn grigio" onClick={() => setAnno(anno + 1)} aria-label="Anno dopo"><ChevronRight size={16} /></button>
        </div>
        <button type="button" className="btn grigio" onClick={daGestionale} title="Fatturato e acquisti previsti e spese aziendali dell'ultimo anno"><Download size={15} /> Prendi i numeri dal gestionale</button>
        {stato && <span className="piccolo">{stato}</span>}
      </div>

      <div className="cns-tessere">
        <div className="cns-tessera"><span>Ricavi {anno}</span><b>{euro(r.totRicavi)}</b><small>{euro(r.totRicavi / 12)} al mese</small></div>
        <div className="cns-tessera"><span>Costi {anno}</span><b>{euro(r.totCosti)}</b><small>{euro(r.totCosti / 12)} al mese</small></div>
        <div className="cns-tessera prev"><span>Resta</span><b className={r.totResta < 0 ? "rosso" : ""}>{euro(r.totResta)}</b>
          <small>{r.totRicavi ? `${Math.round((r.totResta / r.totRicavi) * 100)}% dei ricavi` : "—"}</small></div>
        <div className="cns-tessera"><span>In attivo da</span><b>{!voci.length ? "—" : pareggio < 0 ? "mai" : MESI[pareggio]}</b>
          <small>{pareggio < 0 && voci.length ? "i costi superano i ricavi" : "il totale da inizio anno diventa positivo"}</small></div>
      </div>

      {voci.length > 0 && (
        <div className="cns-grafico">
          <div className="cns-legenda"><span><i className="q fatt" /> Ricavi</span><span><i className="q costo" /> Costi</span></div>
          <div className="cns-scorri">
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Ricavi e costi del budget ${anno} mese per mese`}>
              {[0, 0.25, 0.5, 0.75, 1].map((f, i) => (
                <g key={i}><line x1={sx} x2={W} y1={y(max * f)} y2={y(max * f)} className="griglia" />
                  <text x={sx - 6} y={y(max * f) + 4} textAnchor="end" className="asse">{max * f >= 1000 ? `${Math.round((max * f) / 1000)}k` : Math.round(max * f)}</text></g>
              ))}
              {MESI.map((m, i) => {
                const bw = Math.max(4, passo / 2 - 5), x0 = sx + i * passo + 4;
                const tip = `${m} ${anno}\nRicavi: ${euro(r.ricavi[i])}\nCosti: ${euro(r.costi[i])}\nResta: ${euro(r.resta[i])}\nDa inizio anno: ${euro(r.cumulato[i])}`;
                return (
                  <g key={m}>
                    <rect x={x0} y={y(r.ricavi[i])} width={bw} height={H - basso - y(r.ricavi[i])} rx={3} className="fatt"><title>{tip}</title></rect>
                    <rect x={x0 + bw + 2} y={y(r.costi[i])} width={bw} height={H - basso - y(r.costi[i])} rx={3} className="costo"><title>{tip}</title></rect>
                    <text x={sx + i * passo + passo / 2} y={H - 8} textAnchor="middle" className="asse">{m}</text>
                  </g>
                );
              })}
            </svg>
          </div>
          <div className="cns-scorri">
            <table className="cns-tabella bg-mesi">
              <thead><tr><th></th>{MESI.map((m) => <th key={m}>{m}</th>)}<th>Anno</th></tr></thead>
              <tbody>
                <tr><td>Ricavi</td>{r.ricavi.map((x, i) => <td key={i}>{euro(x)}</td>)}<td><b>{euro(r.totRicavi)}</b></td></tr>
                {GRUPPI.filter((g) => !g.ricavo && r.perGruppo[g.g]).map((g) => (
                  <tr key={g.g} className="bg-costo"><td>{g.titolo.replace(/^\S+\s/, "")}</td>{r.perGruppo[g.g].map((x, i) => <td key={i}>{euro(x)}</td>)}<td>{euro(r.perGruppo[g.g].reduce((t, x) => t + x, 0))}</td></tr>
                ))}
                <tr className="tot"><td>Resta</td>{r.resta.map((x, i) => <td key={i} className={x < 0 ? "rosso" : ""}>{euro(x)}</td>)}<td className={r.totResta < 0 ? "rosso" : ""}>{euro(r.totResta)}</td></tr>
                <tr><td>Da inizio anno</td>{r.cumulato.map((x, i) => <td key={i} className={x < 0 ? "rosso" : "verde"}>{euro(x)}</td>)}<td></td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {personale.length > 0 && (
        <div className="bg-tariffario">
          <h3 className="cns-sotto">⏱️ Tariffario: quanto costa e quanto rende un'ora</h3>
          <div className="cns-scorri">
            <table className="cns-tabella">
              <thead><tr><th>Dipendente</th><th>Costo all'anno</th><th>Ore fatturabili all'anno</th><th>Costo di un'ora</th><th>Tariffa</th><th>Margine per ora</th></tr></thead>
              <tbody>{personale.map((v) => {
                const mesi = v.al_mese - v.dal_mese + 1;
                const costoAnno = n(v.costo_mese) * (n(v.mensilita) || 12) / 12 * mesi, ore = n(v.ore_mese) * mesi;
                const costoOra = ore ? costoAnno / ore : 0, margine = n(v.tariffa) - costoOra;
                return (
                  <tr key={v._chiave}><td>{v.nome || "—"}</td><td>{euro(costoAnno)}</td><td>{Math.round(ore).toLocaleString("it-IT")}</td>
                    <td><b>{costoOra.toLocaleString("it-IT", { style: "currency", currency: "EUR" })}</b></td><td>{euro(n(v.tariffa))}</td>
                    <td className={margine < 0 ? "rosso" : "verde"}><b>{margine.toLocaleString("it-IT", { style: "currency", currency: "EUR" })}</b></td></tr>
                );
              })}</tbody>
            </table>
          </div>
        </div>
      )}

      {GRUPPI.map((g) => {
        const sue = voci.filter((v) => v.gruppo === g.g);
        const totale = sue.reduce((t, v) => { const c = calcolaVoce(v); return t + (g.ricavo ? c.ricavi : c.costi).reduce((a, b) => a + b, 0); }, 0);
        return (
          <div key={g.g} className={`bg-gruppo ${g.ricavo ? "ricavo" : ""}`}>
            <div className="bg-gruppo-testa"><h3>{g.titolo}</h3><b>{euro(totale)}</b></div>
            <p className="piccolo">{g.aiuto}</p>
            {g.ricavo && personale.some((v) => n(v.ore_mese) * n(v.tariffa) > 0) && (
              <p className="piccolo bg-nota-dip">+ {euro(voci.filter((v) => v.tipo === "dipendente").reduce((t, v) => t + calcolaVoce(v).ricavi.reduce((a, b) => a + b, 0), 0))} dalle ore vendute dei dipendenti (sono nei ricavi totali in alto)</p>
            )}
            {sue.map((v) => {
              const c = calcolaVoce(v);
              const annoV = (g.ricavo ? c.ricavi : c.costi).reduce((a, b) => a + b, 0);
              const extra = v.tipo === "dipendente" ? c.ricavi.reduce((a, b) => a + b, 0) : 0;
              const aperto = aperta === v._chiave;
              return (
                <div key={v._chiave} className={`bg-voce${aperto ? " aperta" : ""}`}>
                  <div className="bg-voce-riga">
                    <input className="bg-nome" placeholder={v.tipo === "dipendente" ? "Nome del dipendente" : "Nome della voce (es. Affitto capannone)"} value={v.nome}
                      onChange={(e) => cambia(v._chiave!, { nome: e.target.value })} />
                    {v.tipo === "importi" && !aperto && (
                      <label className="bg-campo"><span>€ al mese</span>
                        <Numero valore={v.valori.every((x) => x === v.valori[0]) ? v.valori[0] : null} largo={100} segnaposto="varia"
                          onCambia={(x) => cambia(v._chiave!, { valori: Array(12).fill(x ?? 0) })} />
                      </label>
                    )}
                    {v.tipo === "dipendente" && <>
                      <label className="bg-campo"><span>Costo azienda/mese</span><Numero valore={v.costo_mese} largo={100} onCambia={(x) => cambia(v._chiave!, { costo_mese: x })} /></label>
                      <label className="bg-campo"><span>Mensilità</span><Numero valore={v.mensilita} largo={60} onCambia={(x) => cambia(v._chiave!, { mensilita: x })} /></label>
                    </>}
                    {v.tipo !== "importi" && <>
                      <label className="bg-campo"><span>Ore fatturate/mese</span><Numero valore={v.ore_mese} largo={80} onCambia={(x) => cambia(v._chiave!, { ore_mese: x })} /></label>
                      <label className="bg-campo"><span>Tariffa €/ora</span><Numero valore={v.tariffa} largo={70} onCambia={(x) => cambia(v._chiave!, { tariffa: x })} /></label>
                    </>}
                    <span className="bg-totale">{euro(annoV)}{extra ? <small>rende {euro(extra)}</small> : null}</span>
                    <button type="button" className="link" onClick={() => setAperta(aperto ? null : v._chiave!)}>{aperto ? "chiudi" : v.tipo === "importi" ? "mese per mese" : "mesi"}</button>
                    <button type="button" className="bg-elimina" onClick={() => elimina(v)} aria-label="Elimina la voce"><Trash2 size={16} /></button>
                  </div>
                  {aperto && (
                    <div className="bg-dettaglio">
                      <div className="bg-periodo">
                        <label>Dal mese <select value={v.dal_mese} onChange={(e) => cambia(v._chiave!, { dal_mese: Number(e.target.value), al_mese: Math.max(v.al_mese, Number(e.target.value)) })}>{MESI.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
                        <label>al mese <select value={v.al_mese} onChange={(e) => cambia(v._chiave!, { al_mese: Number(e.target.value), dal_mese: Math.min(v.dal_mese, Number(e.target.value)) })}>{MESI.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
                        {v.tipo === "importi" && <>
                          <button type="button" className="btn grigio" onClick={() => { const x = prompt("Importo all'anno da dividere sui mesi attivi:"); if (x) { const mesi = v.al_mese - v.dal_mese + 1; cambia(v._chiave!, { valori: MESI.map((_, i) => (i + 1 >= v.dal_mese && i + 1 <= v.al_mese ? Math.round((Number(x.replace(",", ".")) / mesi) * 100) / 100 : 0)) }); } }}>Dividi un importo annuo</button>
                          <button type="button" className="btn grigio" onClick={() => { const x = prompt("Importo una volta l'anno:"); const m = x ? prompt("In che mese? (1-12)", String(v.dal_mese)) : null; if (x && m) cambia(v._chiave!, { valori: MESI.map((_, i) => (i + 1 === Number(m) ? Number(x.replace(",", ".")) : 0)) }); }}>Una volta l'anno</button>
                        </>}
                      </div>
                      {v.tipo === "importi" && (
                        <div className="bg-mesi-input">
                          {MESI.map((m, i) => (
                            <label key={m} className={attivo(v, i) ? "" : "spento"}><span>{m}</span>
                              <Numero valore={v.valori[i]} onCambia={(x) => cambia(v._chiave!, { valori: v.valori.map((y, j) => (j === i ? x ?? 0 : y)) })} />
                            </label>
                          ))}
                        </div>
                      )}
                      <input className="bg-note" placeholder="Note" value={v.note ?? ""} onChange={(e) => cambia(v._chiave!, { note: e.target.value || null })} />
                    </div>
                  )}
                </div>
              );
            })}
            <div className="bg-aggiungi">
              {g.g === "personale" ? (
                <button type="button" className="btn grigio" onClick={() => aggiungi(g.g, "dipendente")}><Plus size={15} /> Aggiungi dipendente</button>
              ) : (
                <button type="button" className="btn grigio" onClick={() => aggiungi(g.g, "importi")}><Plus size={15} /> Aggiungi {g.ricavo ? "ricavo" : "spesa"}</button>
              )}
              {g.g === "ricavi" && <button type="button" className="btn grigio" onClick={() => aggiungi(g.g, "ore")}><Plus size={15} /> Ore × tariffa</button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
