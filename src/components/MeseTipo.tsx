import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { supabase } from "../supabase";
import type { Mese } from "./Andamenti";

// Pronostico semplice: si scrive UN mese tipo (cosa entra e cosa esce) e lo si applica a tutto l'anno,
// uguale ogni mese oppure seguendo l'andamento dei mesi del gestionale (estate/inverno).
// Salvato in budget_voci con anno = 0 (il mese tipo; valori[0] = importo del mese).

type Riga = {
  id?: number; gruppo: "ricavi" | "personale" | "costi_fissi" | "materiali" | "altri_costi"; tipo: "importi" | "dipendente" | "ore";
  nome: string; valori: number[]; costo_mese: number | null; mensilita: number | null; ore_mese: number | null; tariffa: number | null; ordine: number; _k: string;
};
const MESI = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];
const n = (v: unknown) => Number(v ?? 0) || 0;
const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const chiave = () => Math.random().toString(36).slice(2);

const SUGGERITE_ENTRATE: [string, Riga["tipo"]][] = [["Ore di lavoro vendute", "ore"], ["Materiali venduti", "importi"], ["Contratti di manutenzione", "importi"], ["Impianti / lavori grossi", "importi"]];
const SUGGERITE_USCITE: [string, Riga["gruppo"]][] = [["Affitto", "costi_fissi"], ["Furgoni (rate, bollo, manutenzione)", "costi_fissi"], ["Carburante", "costi_fissi"],
  ["Assicurazioni", "costi_fissi"], ["Bollette", "costi_fissi"], ["Commercialista", "costi_fissi"], ["Telefoni e software", "costi_fissi"],
  ["Materiali acquistati", "materiali"], ["Tasse (da mettere da parte)", "altri_costi"], ["Rate finanziamenti", "altri_costi"]];

// Quanto vale una riga in un mese: entrata e uscita
const valore = (r: Riga) => r.tipo === "dipendente"
  ? { entra: n(r.ore_mese) * n(r.tariffa), esce: n(r.costo_mese) * (n(r.mensilita) || 12) / 12 }
  : r.tipo === "ore" ? { entra: n(r.ore_mese) * n(r.tariffa), esce: 0 }
  : r.gruppo === "ricavi" ? { entra: n(r.valori[0]), esce: 0 } : { entra: 0, esce: n(r.valori[0]) };

function Euro({ v, on, largo = 110, segnaposto }: { v: number | null; on: (x: number | null) => void; largo?: number; segnaposto?: string }) {
  return <input type="number" inputMode="decimal" className="mt-num" style={{ width: largo }} value={v ?? ""} placeholder={segnaposto}
    onChange={(e) => on(e.target.value === "" ? null : Number(e.target.value))} />;
}

export default function MeseTipo({ storico, onRiassunto }: { storico?: Record<string, Mese>; onRiassunto?: (r: Record<string, unknown> | null) => void }) {
  const [righe, setRighe] = useState<Riga[]>([]);
  const [stato, setStato] = useState("");
  const [manca, setManca] = useState(false);
  const [stagioni, setStagioni] = useState(() => localStorage.getItem("mese-tipo-stagioni") === "1");
  const timer = useRef<Record<string, number>>({});

  useEffect(() => {
    supabase.from("budget_voci").select("*").eq("anno", 0).order("ordine").order("id").then(({ data, error }) => {
      if (error) { setManca(/budget_voci|schema cache|does not exist/i.test(error.message)); setStato(error.message); return; }
      setRighe(((data ?? []) as Riga[]).map((r) => ({ ...r, valori: (r.valori ?? [0]).map(Number), _k: String(r.id) })));
    });
  }, []);

  const salva = async (r: Riga) => {
    const { _k, id, ...c } = r; void _k;
    if (!c.nome.trim()) return;
    setStato("Salvo…");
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
    timer.current[k] = window.setTimeout(() => salva(nuova), 700);
    return nuova;
  }));
  const aggiungi = (gruppo: Riga["gruppo"], tipo: Riga["tipo"], nome = "") => {
    const r: Riga = { gruppo, tipo, nome, valori: [0], ordine: righe.length, _k: chiave(),
      costo_mese: tipo === "dipendente" ? 2800 : null, mensilita: tipo === "dipendente" ? 14 : null,
      ore_mese: tipo === "importi" ? null : tipo === "dipendente" ? 120 : 100, tariffa: tipo === "importi" ? null : 40 };
    setRighe((l) => [...l, r]);
    if (nome) salva(r);
  };
  const togli = async (r: Riga) => {
    clearTimeout(timer.current[r._k]);
    if (r.id) { const { error } = await supabase.from("budget_voci").delete().eq("id", r.id); if (error) return alert(error.message); }
    setRighe((l) => l.filter((x) => x._k !== r._k));
  };

  // Il mese tipo
  const entrate = righe.filter((r) => r.gruppo === "ricavi");
  const dipendenti = righe.filter((r) => r.tipo === "dipendente");
  const uscite = righe.filter((r) => r.gruppo !== "ricavi" && r.tipo !== "dipendente");
  const entra = righe.reduce((t, r) => t + valore(r).entra, 0);
  const esce = righe.reduce((t, r) => t + valore(r).esce, 0);
  const resta = entra - esce;
  const materiali = righe.filter((r) => r.gruppo === "materiali").reduce((t, r) => t + valore(r).esce, 0);

  // Media reale degli ultimi 12 mesi dal gestionale, per confronto
  const reale = useMemo(() => {
    if (!storico) return null;
    const oggi = new Date();
    const mesi = Array.from({ length: 12 }, (_, i) => { const d = new Date(oggi.getFullYear(), oggi.getMonth() - 12 + i, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
    const v = mesi.map((m) => storico[m] ?? { fatturato: 0, acquisti: 0, spese: 0, ore: 0, interventi: 0 });
    const tot = v.reduce((t, x) => t + x.fatturato, 0);
    // peso di ogni mese dell'anno (1 = mese medio), per seguire le stagioni
    const pesi = Array(12).fill(1) as number[];
    if (tot > 0) mesi.forEach((m, i) => { pesi[Number(m.slice(5)) - 1] = v[i].fatturato / (tot / 12); });
    return { entra: tot / 12, esce: v.reduce((t, x) => t + x.acquisti + x.spese, 0) / 12, ore: v.reduce((t, x) => t + x.ore, 0) / 12, pesi };
  }, [storico]);

  // Applicato all'anno: uguale ogni mese, o con le stagioni (entrate e materiali seguono il lavoro, il resto resta fisso)
  const anno = MESI.map((m, i) => {
    const p = stagioni && reale ? reale.pesi[i] : 1;
    const e = entra * p, u = (esce - materiali) + materiali * p;
    return { m, entra: e, esce: u, resta: e - u };
  });
  let somma = 0;
  const cumulato = anno.map((x) => (somma += x.resta));
  const totAnno = { entra: anno.reduce((t, x) => t + x.entra, 0), esce: anno.reduce((t, x) => t + x.esce, 0) };

  useEffect(() => {
    onRiassunto?.(righe.length ? {
      mese_tipo: { entrate: entra, uscite: esce, resta: resta, voci: righe.map((r) => ({ nome: r.nome, gruppo: r.gruppo, tipo: r.tipo, ...valore(r), ore_mese: r.ore_mese, tariffa: r.tariffa, costo_mese: r.costo_mese, mensilita: r.mensilita })) },
      applicato_all_anno: { con_le_stagioni: stagioni, entrate: Math.round(totAnno.entra), uscite: Math.round(totAnno.esce), resta: Math.round(totAnno.entra - totAnno.esce), mese_per_mese: anno.map((x) => ({ mese: x.m, entrate: Math.round(x.entra), uscite: Math.round(x.esce), resta: Math.round(x.resta) })) },
      media_reale_ultimi_12_mesi: reale ? { entrate: Math.round(reale.entra), uscite: Math.round(reale.esce), ore: Math.round(reale.ore) } : null,
    } : null);
  }, [righe, stagioni, reale]); // eslint-disable-line react-hooks/exhaustive-deps

  if (manca) return <div className="cns-invito">Per il pronostico va creata la tabella: su Supabase → SQL Editor esegui lo script <b>0094_budget.sql</b>, poi ricarica.</div>;

  const riga = (r: Riga) => (
    <div key={r._k} className="mt-riga">
      <input className="mt-nome" placeholder={r.tipo === "dipendente" ? "Nome del dipendente" : "Che cos'è"} value={r.nome} onChange={(e) => cambia(r._k, { nome: e.target.value })} />
      {r.tipo === "importi" && <Euro v={r.valori[0] || null} segnaposto="€ al mese" on={(x) => cambia(r._k, { valori: [x ?? 0] })} />}
      {r.tipo === "ore" && <span className="mt-ore"><Euro v={r.ore_mese} largo={70} on={(x) => cambia(r._k, { ore_mese: x })} /> ore × <Euro v={r.tariffa} largo={64} on={(x) => cambia(r._k, { tariffa: x })} /> €/ora</span>}
      <b className="mt-val">{r.tipo === "ore" ? euro(valore(r).entra) : ""}</b>
      <button type="button" className="mt-togli" onClick={() => togli(r)} aria-label="Togli"><Trash2 size={16} /></button>
    </div>
  );
  const usate = new Set(righe.map((r) => r.nome));

  return (
    <div className="mt-pagina">
      <p className="mt-spiega">Scrivi <b>un mese normale</b>: quanto entra e quanto esce. Il gestionale lo applica a tutto l'anno e ti dice quanto resta.
        {stato && <span className="piccolo"> · {stato}</span>}</p>

      <div className="mt-colonne">
        <div className="mt-box entrate">
          <h3>💰 Cosa entra in un mese</h3>
          {entrate.map(riga)}
          <div className="mt-chips">
            {SUGGERITE_ENTRATE.filter(([nome]) => !usate.has(nome)).map(([nome, tipo]) => (
              <button key={nome} type="button" onClick={() => aggiungi("ricavi", tipo, nome)}><Plus size={13} /> {nome}</button>
            ))}
            <button type="button" onClick={() => aggiungi("ricavi", "importi")}><Plus size={13} /> Altro</button>
          </div>
          <div className="mt-tot">Entrano <b>{euro(entra)}</b></div>
        </div>

        <div className="mt-box uscite">
          <h3>💸 Cosa esce in un mese</h3>
          <h4>👷 Dipendenti</h4>
          {dipendenti.map((r) => {
            const v = valore(r), ore = n(r.ore_mese), costoOra = ore ? v.esce / ore : 0;
            return (
              <div key={r._k} className="mt-dip">
                <div className="mt-riga">
                  <input className="mt-nome" placeholder="Nome del dipendente" value={r.nome} onChange={(e) => cambia(r._k, { nome: e.target.value })} />
                  <button type="button" className="mt-togli" onClick={() => togli(r)} aria-label="Togli"><Trash2 size={16} /></button>
                </div>
                <div className="mt-dip-campi">
                  <label>Costo azienda al mese <Euro v={r.costo_mese} largo={90} on={(x) => cambia(r._k, { costo_mese: x })} /></label>
                  <label>Mensilità <Euro v={r.mensilita} largo={56} on={(x) => cambia(r._k, { mensilita: x })} /></label>
                  <label>Ore fatturate al mese <Euro v={r.ore_mese} largo={70} on={(x) => cambia(r._k, { ore_mese: x })} /></label>
                  <label>Tariffa €/ora <Euro v={r.tariffa} largo={64} on={(x) => cambia(r._k, { tariffa: x })} /></label>
                </div>
                <p className="mt-dip-conto">Costa <b>{euro(v.esce)}</b> al mese · porta <b>{euro(v.entra)}</b> di ore vendute ·
                  un'ora ti costa <b>{costoOra.toFixed(2).replace(".", ",")} €</b> e la vendi a <b>{n(r.tariffa)} €</b>
                  <span className={n(r.tariffa) - costoOra >= 0 ? "verde" : "rosso"}> ({n(r.tariffa) - costoOra >= 0 ? "+" : ""}{(n(r.tariffa) - costoOra).toFixed(2).replace(".", ",")} € l'ora)</span></p>
              </div>
            );
          })}
          <div className="mt-chips"><button type="button" onClick={() => aggiungi("personale", "dipendente")}><Plus size={13} /> Dipendente</button></div>
          <h4>🏢 Spese</h4>
          {uscite.map(riga)}
          <div className="mt-chips">
            {SUGGERITE_USCITE.filter(([nome]) => !usate.has(nome)).map(([nome, g]) => (
              <button key={nome} type="button" onClick={() => aggiungi(g, "importi", nome)}><Plus size={13} /> {nome}</button>
            ))}
            <button type="button" onClick={() => aggiungi("altri_costi", "importi")}><Plus size={13} /> Altro</button>
          </div>
          <div className="mt-tot">Escono <b>{euro(esce)}</b></div>
        </div>
      </div>

      <div className={`mt-risultato ${resta < 0 ? "rosso" : ""}`}>
        <div><span>In un mese restano</span><b>{euro(resta)}</b></div>
        <div className="mt-per12">× 12 mesi</div>
        <div><span>In un anno restano</span><b>{euro(totAnno.entra - totAnno.esce)}</b></div>
        {reale && (
          <p className="mt-reale">Per confronto, il tuo mese <strong>reale</strong> degli ultimi 12 mesi (dal gestionale): entrano {euro(reale.entra)}, escono {euro(reale.esce)} di acquisti e spese registrate
            {reale.ore ? `, ${Math.round(reale.ore)} ore lavorate` : ""}.</p>
        )}
      </div>

      {righe.length > 0 && (
        <div className="cns-grafico">
          <div className="mt-anno-testa">
            <b>L'anno con questo mese tipo</b>
            <label className={reale ? "" : "spento"} title={reale ? "" : "Premi Aggiorna i numeri in alto"}>
              <input type="checkbox" checked={stagioni && !!reale} disabled={!reale} onChange={(e) => { setStagioni(e.target.checked); localStorage.setItem("mese-tipo-stagioni", e.target.checked ? "1" : "0"); }} />
              Segui le stagioni (mesi forti e deboli come nel gestionale)
            </label>
          </div>
          <div className="mt-barre">
            {anno.map((x, i) => {
              const max = Math.max(1, ...anno.map((y) => Math.abs(y.resta)));
              return (
                <div key={x.m} className="mt-barra" title={`${x.m}: entrano ${euro(x.entra)}, escono ${euro(x.esce)}, restano ${euro(x.resta)}; da inizio anno ${euro(cumulato[i])}`}>
                  <span className="mt-barra-v">{Math.abs(x.resta) >= 1000 ? `${Math.round(x.resta / 100) / 10}k` : Math.round(x.resta)}</span>
                  <div className="mt-barra-c"><i className={x.resta < 0 ? "neg" : ""} style={{ height: `${(Math.abs(x.resta) / max) * 100}%` }} /></div>
                  <span className="mt-barra-m">{x.m}</span>
                  <span className={`mt-barra-cum ${cumulato[i] < 0 ? "rosso" : ""}`}>{euro(cumulato[i])}</span>
                </div>
              );
            })}
          </div>
          <p className="piccolo">Barre = quanto resta ogni mese · sotto = quanto hai messo da parte da inizio anno.</p>
        </div>
      )}
    </div>
  );
}
