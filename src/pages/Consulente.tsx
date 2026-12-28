import { useState } from "react";
import { Lightbulb, RefreshCw, Send, Sparkles, TrendingDown, TriangleAlert, ThumbsUp } from "lucide-react";
import { supabase } from "../supabase";
import { usePreferenza } from "../preferenze";

// Consulente IA (solo titolari): il gestionale raccoglie i numeri degli ultimi 12 mesi (e dei 12 prima, per il confronto)
// e Claude (funzione server "consulente") dice dove si spende troppo e cosa migliorare. Si possono fare domande.
// A Claude arrivano solo totali e riepiloghi (spese per voce, acquisti per fornitore, fatturato per tecnico e per cliente…).

type Analisi = {
  sintesi: string; punti_forza: string[];
  spese_alte: { titolo: string; dettaglio: string; azione: string; risparmio_stimato: number | null }[];
  miglioramenti: { titolo: string; dettaglio: string; azione: string; priorita: "alta" | "media" | "bassa" }[];
  da_controllare: string[];
};
type Salvata = { analisi: Analisi | null; quando: string | null; riepilogo: Record<string, unknown> | null };

const n = (v: unknown) => Number(v ?? 0) || 0;
const r2 = (x: number) => Math.round(x * 100) / 100;
const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const mese = (d: unknown) => String(d ?? "").slice(0, 7);

// Tutte le righe di una ricerca, a pagine da 1000
async function tutte<T>(fai: (da: number, a: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let da = 0; ; da += 1000) {
    const { data, error } = await fai(da, da + 999);
    if (error) throw new Error(error.message);
    const righe = (data ?? []) as T[];
    out.push(...righe);
    if (righe.length < 1000) return out;
  }
}
// Somma per chiave, ordinata dalla più grande
const somme = <T,>(righe: T[], chiave: (r: T) => string, valore: (r: T) => number) => {
  const m = new Map<string, number>();
  for (const r of righe) { const k = chiave(r) || "—"; m.set(k, (m.get(k) ?? 0) + valore(r)); }
  return [...m].map(([k, v]) => [k, r2(v)] as const).sort((a, b) => b[1] - a[1]);
};
// Voce di una spesa: il fornitore/titolo prima del " - " (es. "Enel Energia - bolletta…" → "Enel Energia")
const voceSpesa = (d: unknown) => String(d ?? "").split(/\s+[-–]\s+/)[0].trim().slice(0, 60) || "senza descrizione";

// Nome con cui risponde la funzione server (trovato alla prima chiamata)
let nomeFunzione: string | null = null;

async function raccogliNumeri(costoOra: number | null) {
  const oggi = new Date();
  const dal = new Date(oggi); dal.setFullYear(dal.getFullYear() - 1);
  const dalPrima = new Date(oggi); dalPrima.setFullYear(dalPrima.getFullYear() - 2);
  const [D, P] = [iso(dal), iso(dalPrima)];
  const nell = (d: unknown) => String(d ?? "") >= D;

  type Spesa = { data: string; tipo: string; descrizione: string | null; importo: number };
  type Ddt = { data: string; totale: number; iva_totale: number; fornitore: { nome: string } | null };
  type Rapp = { id: number; data: string; imponibile: number; totale_ore: number | null; pagata: boolean; data_pagamento: string | null; tecnico: { nome: string } | null; cliente: { nome: string } | null };
  type Riga = { rapporto_id: number; descrizione: string | null; quantita: number | null; prezzo: number | null; totale: number | null };
  type Prev = { data: string; stato: string | null; prezzo_scontato: number | null; imponibile: number | null; totale: number | null };

  const [spese, ddt, rapporti, preventivi] = await Promise.all([
    tutte<Spesa>((a, b) => supabase.from("spese_aziendali").select("data, tipo, descrizione, importo").is("eliminato_il", null).gte("data", P).range(a, b)).catch(() => [] as Spesa[]),
    tutte<Ddt>((a, b) => supabase.from("ddt_acquisto").select("data, totale, iva_totale, fornitore:fornitori(nome)").is("eliminato_il", null).gte("data", P).range(a, b)),
    tutte<Rapp>((a, b) => supabase.from("rapporti").select("id, data, imponibile, totale_ore, pagata, data_pagamento, tecnico:tecnici(nome), cliente:clienti(nome)").is("eliminato_il", null).gte("data", P).range(a, b)),
    tutte<Prev>((a, b) => supabase.from("preventivi").select("data, stato, prezzo_scontato, imponibile, totale").is("eliminato_il", null).gte("data", D).range(a, b)),
  ]);
  const rappAnno = rapporti.filter((r) => nell(r.data));
  // Righe dei rapportini dell'anno: costo d'acquisto e venduto dei materiali
  const righe: Riga[] = [];
  const ids = rappAnno.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 300) {
    const { data, error } = await supabase.from("righe_rapporto").select("rapporto_id, descrizione, quantita, prezzo, totale").in("rapporto_id", ids.slice(i, i + 300));
    if (error) throw new Error(error.message);
    righe.push(...((data ?? []) as Riga[]));
  }
  // Crediti: rapportini non pagati di qualsiasi data
  const crediti = await tutte<Rapp>((a, b) => supabase.from("rapporti").select("id, data, imponibile, totale_ore, pagata, data_pagamento, tecnico:tecnici(nome), cliente:clienti(nome)")
    .is("eliminato_il", null).eq("pagata", false).is("data_pagamento", null).gt("imponibile", 0).range(a, b)).catch(() => [] as Rapp[]);

  const MANODOPERA = /manodopera|ore\s+(di\s+)?lavoro|^ore\b|mano\s+d['’]?opera|^diritto|trasferta/i;
  const materiali = righe.filter((r) => !MANODOPERA.test(String(r.descrizione ?? "").trim()) && n(r.totale) > 0);
  const conCosto = materiali.filter((r) => n(r.prezzo) > 0);
  const costo = r2(conCosto.reduce((t, r) => t + n(r.quantita) * n(r.prezzo), 0));
  const vendutoConCosto = r2(conCosto.reduce((t, r) => t + n(r.totale), 0));
  // Materiali venduti con ricarico basso (sotto il 15%) o in perdita, per volume
  const perMateriale = new Map<string, { costo: number; venduto: number; volte: number }>();
  for (const r of conCosto) {
    const k = String(r.descrizione ?? "").trim().slice(0, 70);
    const x = perMateriale.get(k) ?? { costo: 0, venduto: 0, volte: 0 };
    x.costo += n(r.quantita) * n(r.prezzo); x.venduto += n(r.totale); x.volte++;
    perMateriale.set(k, x);
  }
  const ricaricoBasso = [...perMateriale].filter(([, x]) => x.costo > 0 && x.venduto < x.costo * 1.15)
    .sort((a, b) => b[1].costo - a[1].costo).slice(0, 15)
    .map(([k, x]) => ({ materiale: k, costo: r2(x.costo), venduto: r2(x.venduto), ricarico_percento: Math.round((x.venduto / x.costo - 1) * 1000) / 10, volte: x.volte }));

  const anno = <T extends { data: string }>(l: T[]) => l.filter((x) => nell(x.data));
  const prima = <T extends { data: string }>(l: T[]) => l.filter((x) => !nell(x.data));
  const netto = (d: Ddt) => n(d.totale) - n(d.iva_totale);
  const fatturato = (l: Rapp[]) => r2(l.reduce((t, r) => t + n(r.imponibile), 0));
  const ore = (l: Rapp[]) => r2(l.reduce((t, r) => t + n(r.totale_ore), 0));

  // Mese per mese (ultimi 12)
  const mesi: Record<string, Record<string, number>> = {};
  const add = (m: string, k: string, v: number) => { (mesi[m] ??= {})[k] = r2((mesi[m][k] ?? 0) + v); };
  for (const r of rappAnno) { add(mese(r.data), "fatturato_rapportini", n(r.imponibile)); add(mese(r.data), "ore", n(r.totale_ore)); }
  for (const d of anno(ddt)) add(mese(d.data), "acquisti_fornitori", netto(d));
  for (const s of anno(spese)) add(mese(s.data), s.tipo, n(s.importo));

  const perTecnico = new Map<string, { ore: number; fatturato: number; interventi: number }>();
  for (const r of rappAnno) {
    const k = r.tecnico?.nome ?? "—";
    const x = perTecnico.get(k) ?? { ore: 0, fatturato: 0, interventi: 0 };
    x.ore += n(r.totale_ore); x.fatturato += n(r.imponibile); x.interventi++;
    perTecnico.set(k, x);
  }
  const vociPrima = new Map(somme(prima(spese), (s) => voceSpesa(s.descrizione), (s) => n(s.importo)));
  const fornPrima = new Map(somme(prima(ddt), (d) => d.fornitore?.nome ?? "", netto));
  const valPrev = (p: Prev) => (n(p.prezzo_scontato) > 0 ? n(p.prezzo_scontato) : n(p.imponibile) > 0 ? n(p.imponibile) : n(p.totale));

  return {
    periodo: { dal: D, al: iso(oggi), confronto_dal: P },
    totali_12_mesi: {
      fatturato_rapportini: fatturato(rappAnno), fatturato_12_mesi_prima: fatturato(prima(rapporti)),
      interventi: rappAnno.length, ore_lavorate: ore(rappAnno), ore_12_mesi_prima: ore(prima(rapporti)),
      acquisti_fornitori: r2(anno(ddt).reduce((t, d) => t + netto(d), 0)), acquisti_12_mesi_prima: r2(prima(ddt).reduce((t, d) => t + netto(d), 0)),
      spese_aziendali_per_tipo: Object.fromEntries(somme(anno(spese), (s) => s.tipo, (s) => n(s.importo))),
      spese_aziendali_per_tipo_12_mesi_prima: Object.fromEntries(somme(prima(spese), (s) => s.tipo, (s) => n(s.importo))),
      registrazioni_spese_aziendali: anno(spese).length,
    },
    mese_per_mese: Object.fromEntries(Object.entries(mesi).sort(([a], [b]) => a.localeCompare(b))),
    spese_aziendali_per_voce: somme(anno(spese), (s) => voceSpesa(s.descrizione), (s) => n(s.importo)).slice(0, 30)
      .map(([voce, importo]) => ({ voce, importo, anno_prima: vociPrima.get(voce) ?? null })),
    acquisti_per_fornitore: somme(anno(ddt), (d) => d.fornitore?.nome ?? "", netto).slice(0, 20)
      .map(([fornitore, importo]) => ({ fornitore, importo, anno_prima: fornPrima.get(fornitore) ?? null })),
    tecnici: [...perTecnico].map(([tecnico, x]) => ({ tecnico, ore: r2(x.ore), interventi: x.interventi, fatturato: r2(x.fatturato), fatturato_per_ora: x.ore ? r2(x.fatturato / x.ore) : null }))
      .sort((a, b) => b.fatturato - a.fatturato),
    costo_di_un_ora_indicato_dal_titolare: costoOra,
    materiali_nei_rapportini: {
      venduto_totale: r2(materiali.reduce((t, r) => t + n(r.totale), 0)),
      righe_con_prezzo_acquisto: conCosto.length, righe_senza_prezzo_acquisto: materiali.length - conCosto.length,
      costo_acquisto: costo, venduto_delle_righe_con_costo: vendutoConCosto,
      ricarico_medio_percento: costo ? Math.round((vendutoConCosto / costo - 1) * 1000) / 10 : null,
      venduti_con_ricarico_sotto_15_percento: ricaricoBasso,
    },
    clienti_principali: somme(rappAnno, (r) => r.cliente?.nome ?? "", (r) => n(r.imponibile)).slice(0, 12)
      .map(([cliente, fatturato]) => ({ cliente, fatturato })),
    clienti_totali_serviti: new Set(rappAnno.map((r) => r.cliente?.nome)).size,
    preventivi_12_mesi: somme(preventivi, (p) => p.stato ?? "senza stato", () => 1).map(([stato, numero]) => ({
      stato, numero, valore_senza_iva: r2(preventivi.filter((p) => (p.stato ?? "senza stato") === stato).reduce((t, p) => t + valPrev(p), 0)),
    })),
    crediti_da_incassare: {
      totale: fatturato(crediti), rapportini: crediti.length,
      piu_vecchi_di_90_giorni: fatturato(crediti.filter((r) => String(r.data) < iso(new Date(Date.now() - 90 * 86400000)))),
      clienti_con_piu_crediti: somme(crediti, (r) => r.cliente?.nome ?? "", (r) => n(r.imponibile)).slice(0, 10).map(([cliente, importo]) => ({ cliente, importo })),
    },
  };
}

export default function Consulente() {
  const [salvata, setSalvata] = usePreferenza<Salvata>("consulente_analisi", { analisi: null, quando: null, riepilogo: null });
  const [costoOra] = usePreferenza<{ euro: number | null }>("confronto_costo_orario", { euro: null });
  const [stato, setStato] = useState("");
  const [errore, setErrore] = useState("");
  const [domanda, setDomanda] = useState("");
  const [chat, setChat] = useState<{ d: string; r: string }[]>([]);
  const [inCorso, setInCorso] = useState(false);

  const chiama = async (body: Record<string, unknown>) => {
    const inizio = Date.now();
    // La funzione può essere stata creata come "Consulente" (l'indirizzo resta quello del primo nome):
    // si usa il nome che risponde (una richiesta vuota torna subito con "Riepilogo vuoto")
    if (!nomeFunzione) {
      for (const nome of ["consulente", "Consulente"]) {
        const p = await supabase.functions.invoke(nome, { body: {} });
        let e = "";
        try { e = (await (p.error as { context?: Response } | null)?.context?.json())?.errore ?? ""; } catch { /* niente */ }
        if (e) { nomeFunzione = nome; break; }
      }
    }
    const nome = nomeFunzione ?? "consulente";
    const { data: grezzi, error } = await supabase.functions.invoke(nome, { body });
    if (error) {
      let msg = error.message;
      try { msg = (await (error as { context?: Response }).context?.json())?.errore ?? msg; } catch { /* niente */ }
      const codice = (error as { context?: Response }).context?.status;
      if (codice === 404 || /not found/i.test(msg)) throw new Error("Su Supabase manca la funzione \"consulente\": pubblicala (Edge Functions) con questo nome, tutto minuscolo");
      if (/Failed to send|fetch/i.test(msg)) {
        const secondi = Math.round((Date.now() - inizio) / 1000);
        // La funzione risponde? (una richiesta vuota torna subito con "Riepilogo vuoto")
        const prova = await supabase.functions.invoke(nome, { body: {} });
        const ctx = (prova.error as { context?: Response } | null)?.context;
        let rispProva = "";
        try { rispProva = (await ctx?.json())?.errore ?? ""; } catch { /* niente */ }
        if (/Riepilogo vuoto/.test(rispProva)) throw new Error(`La funzione "consulente" c'è, ma l'analisi si è interrotta dopo ${secondi} secondi. Su Supabase ripubblica la funzione con l'ultimo codice che ti ho mandato (tiene aperta la richiesta mentre Claude ragiona) e riprova.`);
        if (rispProva) throw new Error(rispProva);
        throw new Error(`Il gestionale non riesce a raggiungere la funzione "consulente" (${msg}, dopo ${secondi} s). Su Supabase controlla che sia pubblicata con questo nome e con Verify JWT disattivato.`);
      }
      throw new Error(`${msg}${codice ? ` (codice ${codice})` : ""}`);
    }
    // L'analisi arriva come testo (spazi di attesa + JSON finale)
    const data = typeof grezzi === "string" ? JSON.parse(grezzi.trim() || "{}") : grezzi;
    if (data?.errore) throw new Error(data.errore);
    return data;
  };

  const analizza = async () => {
    setErrore(""); setInCorso(true);
    try {
      setStato("Raccolgo i numeri dell'ultimo anno…");
      const riepilogo = await raccogliNumeri(costoOra.euro);
      setStato("Il consulente sta studiando i numeri (può volerci un minuto)…");
      const { analisi } = await chiama({ riepilogo });
      setSalvata({ analisi, quando: new Date().toISOString(), riepilogo });
      setChat([]);
      setStato("");
    } catch (e) { setErrore((e as Error).message); setStato(""); }
    setInCorso(false);
  };
  const chiedi = async () => {
    const d = domanda.trim();
    if (!d || !salvata.riepilogo) return;
    setErrore(""); setInCorso(true); setStato("Il consulente sta rispondendo…");
    try {
      const { risposta } = await chiama({ riepilogo: salvata.riepilogo, analisi: salvata.analisi, domanda: d });
      setChat((c) => [...c, { d, r: String(risposta ?? "") }]);
      setDomanda("");
    } catch (e) { setErrore((e as Error).message); }
    setStato(""); setInCorso(false);
  };

  const a = salvata.analisi;
  const PRIO = { alta: "Priorità alta", media: "Priorità media", bassa: "Priorità bassa" };
  return (
    <div className="pagina-consulente">
      <div className="testata"><h1><span className="icona-titolo"><Sparkles size={20} /></span>Consulente IA</h1></div>
      <div className="cns-barra">
        <p className="piccolo">Il consulente guarda i numeri degli ultimi 12 mesi (spese aziendali, acquisti dai fornitori, rapportini, ore dei tecnici, ricarichi sui materiali, preventivi, crediti) e ti dice dove spendi troppo e cosa migliorare. Più dati sono nel gestionale, più i consigli sono precisi.</p>
        <button type="button" className="btn blu" disabled={inCorso} onClick={analizza}>
          {a ? <><RefreshCw size={16} /> Rifai l'analisi</> : <><Sparkles size={16} /> Analizza la mia azienda</>}
        </button>
      </div>
      {stato && <p className="cns-stato"><span className="cns-rotella" /> {stato}</p>}
      {errore && <p className="errore">{errore}</p>}
      {a && (
        <>
          <p className="piccolo">Analisi del {new Date(salvata.quando!).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}</p>
          <div className="cns-sintesi">{a.sintesi}</div>
          {a.spese_alte.length > 0 && <>
            <h2 className="cns-titolo"><TrendingDown size={18} /> Dove spendi troppo</h2>
            <div className="cns-schede">
              {a.spese_alte.map((s, i) => (
                <div key={i} className="cns-scheda rossa">
                  <b>{s.titolo}</b>{s.risparmio_stimato ? <span className="cns-risparmio">fino a {euro(s.risparmio_stimato)}/anno</span> : null}
                  <p>{s.dettaglio}</p><p className="cns-azione">👉 {s.azione}</p>
                </div>
              ))}
            </div>
          </>}
          {a.miglioramenti.length > 0 && <>
            <h2 className="cns-titolo"><Lightbulb size={18} /> Cosa migliorare per crescere</h2>
            <div className="cns-schede">
              {a.miglioramenti.map((m, i) => (
                <div key={i} className={`cns-scheda ${m.priorita}`}>
                  <b>{m.titolo}</b><span className={`cns-prio ${m.priorita}`}>{PRIO[m.priorita]}</span>
                  <p>{m.dettaglio}</p><p className="cns-azione">👉 {m.azione}</p>
                </div>
              ))}
            </div>
          </>}
          {a.punti_forza.length > 0 && <>
            <h2 className="cns-titolo"><ThumbsUp size={18} /> Cosa va bene</h2>
            <ul className="cns-elenco">{a.punti_forza.map((p, i) => <li key={i}>{p}</li>)}</ul>
          </>}
          {a.da_controllare.length > 0 && <>
            <h2 className="cns-titolo"><TriangleAlert size={18} /> Dati da controllare</h2>
            <ul className="cns-elenco piccolo">{a.da_controllare.map((p, i) => <li key={i}>{p}</li>)}</ul>
          </>}

          <h2 className="cns-titolo"><Send size={18} /> Chiedi al consulente</h2>
          {chat.map((c, i) => (
            <div key={i} className="cns-chat"><p className="cns-domanda">{c.d}</p><div className="cns-risposta">{c.r}</div></div>
          ))}
          <div className="cns-chiedi">
            <textarea rows={2} placeholder="Es. conviene alzare la tariffa oraria? Quale fornitore devo rinegoziare per primo?" value={domanda}
              onChange={(e) => setDomanda(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); chiedi(); } }} />
            <button type="button" className="btn blu" disabled={inCorso || !domanda.trim()} onClick={chiedi}><Send size={16} /> Chiedi</button>
          </div>
        </>
      )}
    </div>
  );
}
