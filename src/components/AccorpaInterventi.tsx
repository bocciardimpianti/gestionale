import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Clock, Search, X } from "lucide-react";
import Scheda from "./Scheda";
import { ARCHIVI } from "../archivi";
import { dataIt, leggiTutto, supabase } from "../supabase";
import { ordinaPerInizio } from "./Autocompleta";

// Interventi di un cliente accorpati (in Confronta preventivi): si sceglie il cliente, si spuntano uno per uno i suoi
// rapportini e si vede il lavoro nel complesso: ore per tecnico, materiali messi (costo d'acquisto e venduto),
// fatturato, guadagno sul materiale e guadagno complessivo con le ore lavorate.

type Rapp = { id: number; numero: number | null; data: string; totale_ore: number | null; imponibile: number | null; tariffa_oraria: number | null; diritto_chiamata?: number | null;
  attivita: string | null; rif_preventivo: string | null; tecnico?: { nome: string } | null };
type Riga = { rapporto_id: number; materiale_id: number | null; descrizione: string | null; quantita: number | null; unita_misura: string | null;
  prezzo: number | null; prezzo_finale: number | null; totale: number | null };
type Materiale = { chiave: string; descrizione: string; um: string; q: number; costo: number; venduto: number; senzaCosto: boolean; rapportini: Set<number> };

const n = (v: unknown) => Number(v ?? 0) || 0;
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR" });
const qta = (v: number) => v.toLocaleString("it-IT", { maximumFractionDigits: 3 });
// Righe di manodopera / ore di lavoro (contano nelle ore) e righe che non sono materiali (diritto di chiamata, trasferta)
const MANODOPERA = /manodopera|ore\s+(di\s+)?lavoro|^ore\b|mano\s+d['’]?opera/i;
const eManodopera = (r: { descrizione: string | null }) => MANODOPERA.test(String(r.descrizione ?? ""));
const eDiritto = (r: { descrizione: string | null }) => /^diritto/i.test(String(r.descrizione ?? "").trim());
const nonMateriale = (r: Riga) => eManodopera(r) || (!r.materiale_id && /^(diritto|trasferta|uscita|km\b)/i.test(String(r.descrizione ?? "").trim()));
const SELECT = "id, numero, data, totale_ore, imponibile, tariffa_oraria, diritto_chiamata, attivita, rif_preventivo, tecnico:tecnici(nome)";

export default function AccorpaInterventi({ costoOra, setCostoOra }: {
  costoOra: { euro: number | null }; setCostoOra: (v: { euro: number | null }) => void;
}) {
  const [clienti, setClienti] = useState<{ id: number; nome: string }[] | null>(null);
  const [cercaCliente, setCercaCliente] = useState("");
  const [cliente, setCliente] = useState<{ id: number; nome: string } | null>(null);
  const [elenco, setElenco] = useState<Rapp[] | null>(null);
  const [cerca, setCerca] = useState("");
  const [spunte, setSpunte] = useState<Set<number>>(new Set());
  const [accorpati, setAccorpati] = useState<Rapp[] | null>(null);
  const [righe, setRighe] = useState<Riga[] | null>(null);
  const [errore, setErrore] = useState("");
  const [scheda, setScheda] = useState<Record<string, unknown> | null>(null);
  const [versione, setVersione] = useState(0);

  useEffect(() => {
    leggiTutto("clienti", "id, nome", true).then((c) => setClienti(c as { id: number; nome: string }[])).catch((e) => setErrore((e as Error).message));
  }, []);
  // Rapportini del cliente scelto (dal più recente)
  useEffect(() => {
    if (!cliente) return;
    setElenco(null);
    supabase.from("rapporti").select(SELECT).eq("cliente_id", cliente.id).is("eliminato_il", null).order("data", { ascending: false }).limit(1000)
      .then(({ data, error }) => { if (error) setErrore(error.message); setElenco((data ?? []) as unknown as Rapp[]); });
  }, [cliente, versione]);
  // Rapportini accorpati: le loro righe (materiali e ore)
  useEffect(() => {
    if (!accorpati?.length) return;
    setRighe(null);
    (async () => {
      const ids = accorpati.map((r) => r.id);
      const tutte: Riga[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await supabase.from("righe_rapporto").select("rapporto_id, materiale_id, descrizione, quantita, unita_misura, prezzo, prezzo_finale, totale").in("rapporto_id", ids.slice(i, i + 200));
        if (error) return setErrore(error.message);
        tutte.push(...((data ?? []) as Riga[]));
      }
      setRighe(tutte);
    })();
  }, [accorpati]);

  const clientiVisibili = useMemo(() => {
    const t = cercaCliente.trim();
    if (!clienti || !t) return [];
    return ordinaPerInizio(clienti, t, (c) => c.nome, 40);
  }, [clienti, cercaCliente]);
  const visibili = useMemo(() => {
    const t = cerca.trim().toLowerCase();
    return (elenco ?? []).filter((r) => !t || [r.numero, r.rif_preventivo, r.attivita, r.tecnico?.nome, dataIt(r.data)].some((x) => String(x ?? "").toLowerCase().includes(t)));
  }, [elenco, cerca]);
  const spunta = (id: number) => setSpunte((s) => { const x = new Set(s); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const spuntati = (elenco ?? []).filter((r) => spunte.has(r.id));

  const apri = async (id: number) => {
    const cfg = ARCHIVI.rapporti;
    const { data } = await supabase.from(cfg.tabella).select(cfg.select ?? "*").eq("id", id).single();
    if (data) setScheda(data as unknown as Record<string, unknown>);
  };
  // Dopo aver salvato un rapportino aperto da qui: si rileggono elenco e conti
  const ricarica = async () => {
    setVersione((v) => v + 1);
    if (!accorpati) return;
    const { data } = await supabase.from("rapporti").select(SELECT).in("id", accorpati.map((r) => r.id)).is("eliminato_il", null);
    setAccorpati(((data ?? []) as unknown as Rapp[]).sort((a, b) => a.data.localeCompare(b.data)));
  };

  // ---- Conti dei rapportini accorpati ----
  const conti = useMemo(() => {
    if (!accorpati || !righe) return null;
    const oreRighe = new Map<number, number>();
    const importoOreRighe = { ore: 0, euro: 0 };
    for (const r of righe) if (eManodopera(r)) {
      oreRighe.set(r.rapporto_id, (oreRighe.get(r.rapporto_id) ?? 0) + n(r.quantita));
      importoOreRighe.ore += n(r.quantita); importoOreRighe.euro += n(r.totale);
    }
    // Ore di un intervento: quelle del rapportino, o le righe "Manodopera" se sono di più (es. rapportini importati)
    const oreDi = (r: Rapp) => Math.max(n(r.totale_ore), oreRighe.get(r.id) ?? 0);
    const ore = accorpati.reduce((t, r) => t + oreDi(r), 0);
    const perTecnico = new Map<string, number>();
    for (const r of accorpati) perTecnico.set(r.tecnico?.nome ?? "—", (perTecnico.get(r.tecnico?.nome ?? "—") ?? 0) + oreDi(r));
    // Materiali messi: costo d'acquisto (quantità × prezzo) e venduto (totale della riga)
    const m = new Map<string, Materiale>();
    for (const r of righe) {
      if (nonMateriale(r) || (!String(r.descrizione ?? "").trim() && !r.materiale_id)) continue;
      const k = r.materiale_id ? `m${r.materiale_id}` : `d${norm(r.descrizione)}`;
      const v = m.get(k) ?? { chiave: k, descrizione: String(r.descrizione ?? ""), um: String(r.unita_misura ?? ""), q: 0, costo: 0, venduto: 0, senzaCosto: false, rapportini: new Set<number>() };
      // Senza prezzo d'acquisto (es. rapportini importati) il costo vale quanto il venduto: il guadagno non risulta gonfiato
      const costo = r.prezzo != null && n(r.prezzo) > 0 ? n(r.quantita) * n(r.prezzo) : n(r.totale);
      if (!(r.prezzo != null && n(r.prezzo) > 0) && n(r.totale) > 0) v.senzaCosto = true;
      v.q += n(r.quantita); v.costo += costo; v.venduto += n(r.totale); v.rapportini.add(r.rapporto_id);
      m.set(k, v);
    }
    const materiali = [...m.values()].sort((a, b) => b.venduto - a.venduto || a.descrizione.localeCompare(b.descrizione));
    const costoMateriali = Math.round(materiali.reduce((t, v) => t + v.costo, 0) * 100) / 100;
    const vendutoMateriali = Math.round(materiali.reduce((t, v) => t + v.venduto, 0) * 100) / 100;
    const fatturato = accorpati.reduce((t, r) => t + n(r.imponibile), 0);
    // Diritto di chiamata: quello del rapportino (Tariffe) più le eventuali righe "Diritto di chiamata"
    const dirittoRighe = new Map<number, number>();
    for (const r of righe) if (eDiritto(r) && !r.materiale_id) dirittoRighe.set(r.rapporto_id, (dirittoRighe.get(r.rapporto_id) ?? 0) + n(r.totale));
    const dirittoDi = (r: Rapp) => n(r.diritto_chiamata) + (dirittoRighe.get(r.id) ?? 0);
    const diritto = Math.round(accorpati.reduce((t, r) => t + dirittoDi(r), 0) * 100) / 100;
    const conDiritto = accorpati.filter((r) => dirittoDi(r) > 0).length;
    // Ore fatturate: ore × tariffa del rapportino più le righe "Manodopera"
    const oreFatturate = Math.round((accorpati.reduce((t, r) => t + n(r.totale_ore) * n(r.tariffa_oraria), 0) + importoOreRighe.euro) * 100) / 100;
    // Tariffa degli interventi: quella dei rapportini (media pesata sulle ore), se no quella delle righe "Manodopera"
    const conTariffa = accorpati.filter((r) => n(r.tariffa_oraria) > 0 && oreDi(r) > 0);
    const oreConTariffa = conTariffa.reduce((t, r) => t + oreDi(r), 0);
    const tariffaRapp = oreConTariffa > 0
      ? Math.round((conTariffa.reduce((t, r) => t + oreDi(r) * n(r.tariffa_oraria), 0) / oreConTariffa) * 100) / 100
      : importoOreRighe.ore > 0 ? Math.round((importoOreRighe.euro / importoOreRighe.ore) * 100) / 100 : 0;
    return { ore, oreDi, perTecnico, diritto, conDiritto, dirittoDi, oreFatturate, materiali, costoMateriali, vendutoMateriali, fatturato, tariffaRapp, senzaCosto: materiali.filter((v) => v.senzaCosto).length };
  }, [accorpati, righe]);

  // ---- 1. Scelta del cliente ----
  if (!cliente) return (
    <>
      {errore && <p className="errore">{errore}</p>}
      <p className="piccolo">Scegli il cliente, poi spunta uno per uno i suoi interventi: vengono accorpati e vedi ore, materiali, spese e guadagno del lavoro nel complesso.</p>
      <label className="cp-cerca"><Search size={16} /><input type="search" placeholder="Nome del cliente…" value={cercaCliente} onChange={(e) => setCercaCliente(e.target.value)} autoFocus /></label>
      {!clienti && <p className="piccolo">Caricamento…</p>}
      <div className="cp-elenco">
        {clientiVisibili.map((c) => (
          <button key={c.id} type="button" className="cp-voce" onClick={() => { setCliente(c); setSpunte(new Set()); setCerca(""); }}>
            <span className="cp-voce-testi"><b>{c.nome}</b></span><ChevronRight size={18} />
          </button>
        ))}
        {clienti && cercaCliente.trim() && !clientiVisibili.length && <p className="vuoto-linguetta">Nessun cliente trovato.</p>}
      </div>
    </>
  );

  // ---- 2. Scelta degli interventi ----
  if (!accorpati) return (
    <>
      {errore && <p className="errore">{errore}</p>}
      <div className="cp-intestazione">
        <div><b className="cp-titolo">{cliente.nome}</b><span className="piccolo">Spunta gli interventi da accorpare</span></div>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn grigio piccolo-btn" onClick={() => { setCliente(null); setElenco(null); }}><X size={14} /> Cambia cliente</button>
      </div>
      <div className="sp-barra">
        <label className="sp-cerca"><Search size={15} /><input type="search" placeholder="Cerca numero, riferimento, attività, tecnico, data…" value={cerca} onChange={(e) => setCerca(e.target.value)} /></label>
        {visibili.length > 0 && <button type="button" className="link" onClick={() => setSpunte((s) => new Set([...s, ...visibili.map((r) => r.id)]))}>Spunta tutti{cerca ? " quelli trovati" : ""}</button>}
      </div>
      {!elenco && <p className="piccolo">Caricamento…</p>}
      {elenco && !visibili.length && <p className="vuoto-linguetta">Nessun intervento{cerca ? " trovato" : " per questo cliente"}.</p>}
      <div className="cp-elenco">
        {visibili.map((r) => (
          <button key={r.id} type="button" className={`cp-voce${spunte.has(r.id) ? " spuntato" : ""}`} onClick={() => spunta(r.id)}>
            <input type="checkbox" className="sp-spunta" checked={spunte.has(r.id)} readOnly tabIndex={-1} />
            <span className="cp-voce-testi"><b>n. {r.numero ?? "?"} · {dataIt(r.data)}</b>
              <span className="piccolo">{r.tecnico?.nome ?? "—"} · {qta(n(r.totale_ore))} h{r.rif_preventivo ? ` · rif.: ${r.rif_preventivo}` : ""}</span>
              {r.attivita && <span className="piccolo sp-note">{r.attivita}</span>}</span>
            <span className="cp-voce-totale">{euro(n(r.imponibile))}</span>
          </button>
        ))}
      </div>
      {spuntati.length > 0 && (
        <div className="cp-conferma">
          <span>{spuntati.length === 1 ? "1 intervento" : `${spuntati.length} interventi accorpati`} · {qta(spuntati.reduce((t, r) => t + n(r.totale_ore), 0))} h · {euro(spuntati.reduce((t, r) => t + n(r.imponibile), 0))}</span>
          <button type="button" className="link" onClick={() => setSpunte(new Set())}>Togli le spunte</button>
          <button type="button" className="btn blu" onClick={() => setAccorpati([...spuntati].sort((a, b) => a.data.localeCompare(b.data)))}>Accorpa <ChevronRight size={16} /></button>
        </div>
      )}
    </>
  );

  // ---- 3. Vista d'insieme ----
  const c = conti;
  const tariffa = costoOra.euro != null && costoOra.euro >= 0 ? costoOra.euro : c?.tariffaRapp ?? 0;
  const costoOre = (c?.ore ?? 0) * tariffa;
  const margineMateriale = (c?.fatturato ?? 0) - (c?.costoMateriali ?? 0);
  const speseComplessive = (c?.costoMateriali ?? 0) + costoOre;
  const margine = (c?.fatturato ?? 0) - speseComplessive;
  const perc = (x: number) => (c?.fatturato ? `${Math.round((x / c.fatturato) * 1000) / 10}% del fatturato` : "");
  const numeroDi = new Map(accorpati.map((r) => [r.id, r.numero]));
  const dal = accorpati[0]?.data, al = accorpati[accorpati.length - 1]?.data;
  return (
    <>
      {errore && <p className="errore">{errore}</p>}
      <div className="cp-intestazione">
        <div>
          <b className="cp-titolo">{cliente.nome}</b>
          <span className="piccolo">{accorpati.length === 1 ? "1 intervento" : `${accorpati.length} interventi accorpati`}{dal ? ` · ${dal === al ? `del ${dataIt(dal)}` : `dal ${dataIt(dal)} al ${dataIt(al!)}`}` : ""}</span>
        </div>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn grigio piccolo-btn" onClick={() => { setAccorpati(null); setRighe(null); }}>Cambia interventi</button>
        <button type="button" className="btn grigio piccolo-btn" onClick={() => { setAccorpati(null); setRighe(null); setCliente(null); setElenco(null); }}><X size={14} /> Cambia cliente</button>
      </div>
      <div className="cp-rapportini">
        <span className="piccolo"><b>{accorpati.length}</b> {accorpati.length === 1 ? "intervento" : "interventi"}:</span>
        {accorpati.map((r) => (
          <span key={r.id} className="cp-chip">
            <button type="button" title={r.attivita ?? ""} onClick={() => apri(r.id)}>n. {r.numero ?? "?"} · {dataIt(r.data)} · {r.tecnico?.nome ?? "—"} · {qta(c ? c.oreDi(r) : n(r.totale_ore))} h{c && c.dirittoDi(r) > 0 ? ` · diritto ${euro(c.dirittoDi(r))}` : ""}</button>
            <button type="button" className="cp-chip-togli" title="Togli dall'accorpamento" onClick={() => { setSpunte((s) => { const x = new Set(s); x.delete(r.id); return x; }); setAccorpati((a) => (a ?? []).filter((x) => x.id !== r.id)); }}>✕</button>
          </span>
        ))}
      </div>
      {!c && <p className="piccolo">Calcolo in corso…</p>}
      {c && (
        <>
          <div className="cp-riepilogo">
            <div className="cp-tile"><span className="piccolo">Interventi</span><b>{accorpati.length}</b>
              <span className="piccolo">fatturato {euro(c.fatturato)} senza IVA</span></div>
            <div className="cp-tile"><span className="piccolo"><Clock size={13} /> Ore</span>
              <b>{qta(c.ore)} <small>lavorate</small></b>
              {c.perTecnico.size > 0 && <span className="piccolo">{[...c.perTecnico].map(([t, h]) => `${t} ${qta(h)} h`).join(" · ")}</span>}</div>
            <div className="cp-tile"><span className="piccolo">Diritto di chiamata</span><b>{euro(c.diritto)}</b>
              <span className="piccolo">{c.conDiritto ? `in ${c.conDiritto} ${c.conDiritto === 1 ? "intervento" : "interventi"} su ${accorpati.length}` : "nessun intervento con diritto di chiamata"}</span></div>
            <div className="cp-tile"><span className="piccolo">Materiali</span><b>{c.materiali.length} <small>articoli</small></b>
              <span className="piccolo">costo {euro(c.costoMateriali)} · venduti a {euro(c.vendutoMateriali)}</span></div>
            <div className={`cp-tile${c.vendutoMateriali - c.costoMateriali >= 0 ? "" : " arancio"}`}><span className="piccolo">Ricarico sul materiale</span>
              <b>{euro(c.vendutoMateriali - c.costoMateriali)}</b>
              <span className="piccolo">venduto − costo d'acquisto{c.costoMateriali ? ` · +${Math.round(((c.vendutoMateriali - c.costoMateriali) / c.costoMateriali) * 1000) / 10}%` : ""}</span></div>
          </div>

          <div className="cp-guadagno">
            <div className="cp-g-voce"><span className="piccolo">Fatturato (senza IVA)</span><b>{euro(c.fatturato)}</b>
              <span className="piccolo">materiali {euro(c.vendutoMateriali)} · ore {euro(c.oreFatturate)} · diritto di chiamata {euro(c.diritto)}{Math.abs(c.fatturato - c.vendutoMateriali - c.oreFatturate - c.diritto) >= 0.01 ? ` · altro ${euro(c.fatturato - c.vendutoMateriali - c.oreFatturate - c.diritto)}` : ""}</span></div>
            <div className="cp-g-voce"><span className="piccolo">Spese materiale</span><b>{euro(c.costoMateriali)}</b>
              <span className="piccolo">costo d'acquisto dei materiali messi (senza le ore)</span></div>
            <div className={`cp-g-voce ${margineMateriale >= 0 ? "verde" : "rosso"}`}><span className="piccolo">Guadagno sul materiale</span><b>{euro(margineMateriale)}</b>
              <span className="piccolo">fatturato − materiali · {perc(margineMateriale)}</span></div>
            <div className="cp-g-voce"><span className="piccolo">Spese complessive</span><b>{euro(speseComplessive)}</b>
              <span className="piccolo">materiali {euro(c.costoMateriali)} + {qta(c.ore)} h lavorate × {euro(tariffa)} = {euro(costoOre)}</span>
              <div className="piccolo cp-costo-ora"><span>Costo di un'ora</span>
                <input aria-label="Costo di un'ora" type="number" min={0} step="0.5" inputMode="decimal" value={costoOra.euro ?? ""} placeholder={c.tariffaRapp ? String(c.tariffaRapp).replace(".", ",") : "0"}
                  onChange={(e) => setCostoOra({ euro: e.target.value === "" ? null : Number(e.target.value) })} /><span>€/h</span>
                <span className="cp-costo-nota">{costoOra.euro != null ? <button type="button" className="link" onClick={() => setCostoOra({ euro: null })}>usa quella dei rapportini{c.tariffaRapp ? ` (${euro(c.tariffaRapp)})` : ""}</button> : c.tariffaRapp ? "tariffa dei rapportini" : "i rapportini non hanno una tariffa: scrivila"}</span>
              </div></div>
            <div className={`cp-g-voce ${margine >= 0 ? "verde" : "rosso"}`}><span className="piccolo">Guadagno complessivo</span><b>{euro(margine)}</b>
              <span className="piccolo">fatturato − materiali − ore lavorate · {perc(margine)}</span></div>
          </div>
          {c.senzaCosto > 0 && <p className="piccolo cp-fuori"><span><b>{c.senzaCosto}</b> {c.senzaCosto === 1 ? "materiale non ha" : "materiali non hanno"} il prezzo d'acquisto nel rapportino: {c.senzaCosto === 1 ? "è contato" : "sono contati"} al prezzo di vendita.</span></p>}

          <div className="ai-tabella">
            <div className="ai-riga ai-titoli"><span>MATERIALE MESSO</span><span>Quantità</span><span>Costo</span><span>Venduto</span><span>Ricarico</span></div>
            {c.materiali.map((v) => (
              <div key={v.chiave} className="ai-riga">
                <span className="cp-descr">{v.descrizione}<span className="piccolo cp-dove">{[...v.rapportini].map((id) => `n. ${numeroDi.get(id) ?? "?"}`).join(", ")}{v.senzaCosto ? " · senza prezzo d'acquisto" : ""}</span></span>
                <span className="cp-num"><b>{qta(v.q)}</b> {v.um}</span>
                <span className="cp-num">{euro(v.costo)}</span>
                <span className="cp-num">{euro(v.venduto)}</span>
                <span className={`cp-num ${v.venduto - v.costo >= 0 ? "ai-piu" : "ai-meno"}`}>{euro(v.venduto - v.costo)}</span>
              </div>
            ))}
            {!c.materiali.length && <p className="vuoto-linguetta">Negli interventi scelti non ci sono materiali.</p>}
          </div>
        </>
      )}
      {scheda && (
        <Scheda cfg={ARCHIVI.rapporti} valori={scheda} cartelle={[]} nelCestino={false}
          onChiudi={() => setScheda(null)}
          onSalvato={() => { setScheda(null); ricarica(); }}
          onElimina={() => alert("Per eliminare apri il rapportino dalla sezione Rapporti")}
          onSposta={() => alert("Per spostarlo apri il rapportino dalla sezione Rapporti")} />
      )}
    </>
  );
}
