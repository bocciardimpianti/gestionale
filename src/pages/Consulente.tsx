import { useState } from "react";
import { Lightbulb, MessageCircleQuestion, RefreshCw, Send, Sparkles, TrendingDown, TrendingUp, TriangleAlert, ThumbsUp } from "lucide-react";
import { supabase } from "../supabase";
import { usePreferenza } from "../preferenze";
import Budget from "../components/Budget";
import MeseTipo from "../components/MeseTipo";
import Andamenti, { calcolaPrevisione, haModifiche, NESSUNA_MODIFICA, PARAMETRI_BASE, type Mese, type Modifiche, type Parametri } from "../components/Andamenti";

// Domande pronte: con i parametri che si possono cambiare; il testo va al consulente con i numeri
// voce: come entra nello scenario composto; effetto: cosa cambia nella previsione (se si può calcolare)
type Domanda = { id: string; icona: string; titolo: string; par: { k: string; et: string; def: number }[]; testo: (v: Record<string, number>) => string;
  voce: (v: Record<string, number>) => string; effetto?: (v: Record<string, number>, r: Record<string, unknown>) => Partial<Modifiche> };
const DOMANDE: Domanda[] = [
  { id: "budget", icona: "📊", titolo: "Il mio budget sta in piedi?", par: [], voce: () => "controlla se il mio budget sta in piedi",
    testo: () => "Guarda il mio pronostico (pronostico_mese_tipo: il mese tipo applicato all'anno) e, se c'è, il budget dettagliato (budget), e confrontali con lo storico e la previsione del gestionale. Sta in piedi? Quali voci sono troppo ottimiste o mancano (tasse, ferie, mezzi, imprevisti)? I dipendenti rendono più di quanto costano? Dimmi cosa correggere e cosa fare per arrivare al risultato." },
  { id: "previsione", icona: "🔮", titolo: "Come andrà il prossimo anno?", par: [], voce: () => "valuta i mesi deboli e i rischi del prossimo anno",
    testo: () => "Guarda lo storico mese per mese e la previsione calcolata con i miei parametri (previsione_calcolata). Come andrà il prossimo anno? Dimmi in modo molto chiaro: il risultato previsto, i mesi deboli, i 3 rischi più grossi e le 3 cose da fare subito per migliorarlo." },
  { id: "tariffa", icona: "💶", titolo: "Se alzo la tariffa oraria…", par: [{ k: "euro", et: "di € all'ora", def: 5 }], voce: (v) => `alzo la tariffa oraria di ${v.euro} € all'ora`, effetto: (v) => ({ tariffa: v.euro }),
    testo: (v) => `Se aumento la tariffa oraria di ${v.euro} € all'ora, quanto fatturo in più in un anno con le ore degli ultimi 12 mesi? Quanto rischio di perdere in clienti? Conviene? Fammi il conto.` },
  { id: "obiettivo", icona: "🎯", titolo: "Voglio arrivare a un obiettivo", par: [{ k: "euro", et: "€ che restano all'anno", def: 50000 }], voce: (v) => `voglio che restino ${v.euro.toLocaleString("it-IT")} € all'anno: dimmi se ci arrivo e cosa manca`,
    testo: (v) => `Voglio che in un anno restino ${v.euro.toLocaleString("it-IT")} € (fatturato meno acquisti e spese). Quanto devo fatturare? Quante ore in più o quanto aumento dei prezzi serve? Dammi un piano semplice, con il fatturato da fare ogni mese.` },
  { id: "risparmio", icona: "✂️", titolo: "Dove taglio le spese?", par: [{ k: "euro", et: "€ da risparmiare all'anno", def: 5000 }], voce: (v) => `taglio ${v.euro.toLocaleString("it-IT")} € di spese all'anno`, effetto: (v) => ({ taglio: v.euro }),
    testo: (v) => `Voglio risparmiare ${v.euro.toLocaleString("it-IT")} € all'anno. Su quali spese aziendali e acquisti posso tagliare, voce per voce, con quanto si risparmia su ognuna?` },
  { id: "clienti", icona: "📉", titolo: "Quali clienti stanno calando?", par: [{ k: "perc", et: "% del lavoro perso da recuperare", def: 50 }], voce: (v) => `richiamo i clienti in calo e ne recupero il ${v.perc}% del lavoro perso`, effetto: (v, r) => ({ extraFatturato: ((r.clienti_in_calo as { anno_prima: number; ultimi_12_mesi: number }[] | undefined) ?? []).reduce((t, c) => t + (c.anno_prima - c.ultimi_12_mesi), 0) * v.perc / 100 }),
    testo: () => "Guarda clienti_in_calo e clienti_principali: quali clienti lavorano meno con noi rispetto all'anno prima? Chi devo richiamare per primo e cosa gli propongo (manutenzioni, contratti, controlli)?" },
  { id: "tecnici", icona: "👷", titolo: "Come vanno i tecnici?", par: [{ k: "euro", et: "costo di un'ora (€)", def: 30 }], voce: (v) => `valuta i tecnici con un costo di ${v.euro} € per ora`,
    testo: (v) => `Per ogni tecnico: ore, interventi e fatturato per ora. Con un costo di ${v.euro} € per ora, chi rende di più e chi di meno? Dove si perdono ore non fatturate e cosa faccio?` },
  { id: "fornitori", icona: "🏭", titolo: "Quali fornitori rinegoziare?", par: [{ k: "perc", et: "% di sconto da chiedere", def: 5 }], voce: (v) => `ottengo il ${v.perc}% di sconto dai fornitori`, effetto: (v) => ({ sconto: v.perc }),
    testo: (v) => `Se chiedo il ${v.perc}% di sconto ai fornitori da cui compro di più, quanto risparmio in un anno su ognuno? Con chi parto e come lo chiedo?` },
  { id: "ricarichi", icona: "📦", titolo: "Dove alzo i ricarichi?", par: [{ k: "perc", et: "% di ricarico minimo", def: 30 }], voce: (v) => `porto il ricarico minimo sui materiali al ${v.perc}%`,
    testo: (v) => `Voglio un ricarico minimo del ${v.perc}% sui materiali. Quali materiali vendo sotto questa soglia e quanto guadagnerei in più in un anno portandoli al ${v.perc}%?` },
  { id: "mesi", icona: "📅", titolo: "Mesi deboli: come li riempio?", par: [], voce: () => "riempio i mesi deboli con manutenzioni e offerte stagionali",
    testo: () => "Guarda lo storico mese per mese degli ultimi anni: quali sono i mesi deboli e quelli forti? Cosa posso proporre e quando (manutenzioni caldaie, climatizzatori, fotovoltaico, contratti) per riempire i mesi deboli?" },
  { id: "crediti", icona: "📬", titolo: "Chi devo sollecitare?", par: [], voce: () => "sollecito i crediti vecchi",
    testo: () => "Guarda i crediti da incassare: quanto c'è da incassare, quanto è vecchio di più di 90 giorni e quali clienti devo sollecitare per primi? Come imposto i pagamenti per non avere più crediti vecchi?" },
];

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
  const dalTre = new Date(oggi); dalTre.setFullYear(dalTre.getFullYear() - 3); dalTre.setDate(1);
  const [D, P, P3] = [iso(dal), iso(dalPrima), iso(dalTre)];
  const nell = (d: unknown) => String(d ?? "") >= D;
  const nelPrima = (d: unknown) => String(d ?? "") >= P && String(d ?? "") < D;

  type Spesa = { data: string; tipo: string; descrizione: string | null; importo: number };
  type Ddt = { data: string; totale: number; iva_totale: number; fornitore: { nome: string } | null };
  type Rapp = { id: number; data: string; imponibile: number; totale_ore: number | null; pagata: boolean; data_pagamento: string | null; tecnico: { nome: string } | null; cliente: { nome: string } | null };
  type Riga = { rapporto_id: number; descrizione: string | null; quantita: number | null; prezzo: number | null; totale: number | null };
  type Prev = { data: string; stato: string | null; prezzo_scontato: number | null; imponibile: number | null; totale: number | null };

  const [speseTutte, ddtTutti, rapportiTutti, preventivi] = await Promise.all([
    tutte<Spesa>((a, b) => supabase.from("spese_aziendali").select("data, tipo, descrizione, importo").is("eliminato_il", null).gte("data", P3).range(a, b)).catch(() => [] as Spesa[]),
    tutte<Ddt>((a, b) => supabase.from("ddt_acquisto").select("data, totale, iva_totale, fornitore:fornitori(nome)").is("eliminato_il", null).gte("data", P3).range(a, b)),
    tutte<Rapp>((a, b) => supabase.from("rapporti").select("id, data, imponibile, totale_ore, pagata, data_pagamento, tecnico:tecnici(nome), cliente:clienti(nome)").is("eliminato_il", null).gte("data", P3).range(a, b)),
    tutte<Prev>((a, b) => supabase.from("preventivi").select("data, stato, prezzo_scontato, imponibile, totale").is("eliminato_il", null).gte("data", D).range(a, b)),
  ]);
  const nettoDdt = (d: Ddt) => n(d.totale) - n(d.iva_totale);
  // Storico mese per mese (fino a 36 mesi) per gli andamenti e la previsione
  const storico: Record<string, { fatturato: number; acquisti: number; spese: number; ore: number; interventi: number }> = {};
  const st = (m: string) => (storico[m] ??= { fatturato: 0, acquisti: 0, spese: 0, ore: 0, interventi: 0 });
  for (const r of rapportiTutti) { const x = st(mese(r.data)); x.fatturato += n(r.imponibile); x.ore += n(r.totale_ore); x.interventi++; }
  for (const d of ddtTutti) st(mese(d.data)).acquisti += nettoDdt(d);
  for (const sp of speseTutte) st(mese(sp.data)).spese += n(sp.importo);
  for (const x of Object.values(storico)) { x.fatturato = r2(x.fatturato); x.acquisti = r2(x.acquisti); x.spese = r2(x.spese); x.ore = r2(x.ore); }
  const [spese, ddt, rapporti] = [speseTutte.filter((x) => x.data >= P), ddtTutti.filter((x) => x.data >= P), rapportiTutti.filter((x) => x.data >= P)];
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
  const prima = <T extends { data: string }>(l: T[]) => l.filter((x) => nelPrima(x.data));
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
    clienti_principali: (() => {
      const primaC = new Map(somme(prima(rapporti), (r) => r.cliente?.nome ?? "", (r) => n(r.imponibile)));
      return somme(rappAnno, (r) => r.cliente?.nome ?? "", (r) => n(r.imponibile)).slice(0, 20)
        .map(([cliente, fatturato]) => ({ cliente, fatturato, anno_prima: primaC.get(cliente) ?? 0 }));
    })(),
    clienti_in_calo: (() => {
      const oraC = new Map(somme(rappAnno, (r) => r.cliente?.nome ?? "", (r) => n(r.imponibile)));
      return somme(prima(rapporti), (r) => r.cliente?.nome ?? "", (r) => n(r.imponibile))
        .map(([cliente, anno_prima]) => ({ cliente, anno_prima, ultimi_12_mesi: oraC.get(cliente) ?? 0 }))
        .filter((c) => c.anno_prima >= 300 && c.ultimi_12_mesi < c.anno_prima * 0.6)
        .sort((a, b) => (b.anno_prima - b.ultimi_12_mesi) - (a.anno_prima - a.ultimi_12_mesi)).slice(0, 15);
    })(),
    storico_mensile_36_mesi: Object.fromEntries(Object.entries(storico).sort(([a], [b]) => a.localeCompare(b))),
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
  const [parametri, setParametri] = usePreferenza<Parametri>("consulente_parametri", PARAMETRI_BASE);
  const [valoriDomande, setValoriDomande] = usePreferenza<Record<string, Record<string, number>>>("consulente_domande", {});
  const [aperta, setAperta] = useState<string | null>(null);
  // Scenario: domande scelte insieme, con i loro numeri, per vedere come cambia il prospetto
  // (le preferenze si salvano come oggetto: l'elenco sta in "scelte")
  const [prefScenario, setPrefScenario] = usePreferenza<{ scelte: string[] }>("consulente_scenario", { scelte: [] });
  const scenario = Array.isArray(prefScenario.scelte) ? prefScenario.scelte : [];
  const setScenario = (f: (l: string[]) => string[]) => setPrefScenario((x) => ({ ...x, scelte: f(Array.isArray(x.scelte) ? x.scelte : []) }));
  const valoriDi = (q: Domanda) => ({ ...Object.fromEntries(q.par.map((x) => [x.k, x.def])), ...valoriDomande[q.id] }) as Record<string, number>;
  const nelloScenario = DOMANDE.filter((q) => scenario.includes(q.id));
  const modifiche: Modifiche = nelloScenario.reduce((m, q) => {
    const e = q.effetto?.(valoriDi(q), salvata.riepilogo ?? {}) ?? {};
    return { tariffa: m.tariffa + (e.tariffa ?? 0), taglio: m.taglio + (e.taglio ?? 0), sconto: m.sconto + (e.sconto ?? 0), extraFatturato: m.extraFatturato + (e.extraFatturato ?? 0) };
  }, NESSUNA_MODIFICA);
  const [scheda, setScheda] = usePreferenza<{ quale: "andamenti" | "budget" }>("consulente_scheda", { quale: "andamenti" });
  const [budget, setBudget] = useState<Record<string, unknown> | null>(null);
  const [meseTipo, setMeseTipo] = useState<Record<string, unknown> | null>(null);
  const [dettagliato, setDettagliato] = useState(false);
  const storico = salvata.riepilogo?.storico_mensile_36_mesi as Record<string, Mese> | undefined;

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
  const aggiornaNumeri = async () => {
    setErrore(""); setInCorso(true); setStato("Raccolgo i numeri degli ultimi anni…");
    try {
      const riepilogo = await raccogliNumeri(costoOra.euro);
      setSalvata((x) => ({ ...x, riepilogo }));
      setStato(""); setInCorso(false);
      return riepilogo;
    } catch (e) { setErrore((e as Error).message); setStato(""); setInCorso(false); return null; }
  };
  const chiedi = async (testo?: string, titolo?: string) => {
    const d = (testo ?? domanda).trim();
    if (!d) return;
    // Servono i numeri con lo storico mese per mese (le analisi vecchie non ce l'hanno)
    let riepilogo = salvata.riepilogo;
    if (!riepilogo?.storico_mensile_36_mesi) riepilogo = await aggiornaNumeri();
    if (!riepilogo) return;
    setErrore(""); setInCorso(true); setStato("Il consulente sta rispondendo…");
    try {
      const st = riepilogo.storico_mensile_36_mesi as Record<string, Mese>;
      const pr = calcolaPrevisione(st, parametri, modifiche);
      const senza = calcolaPrevisione(st, parametri);
      const previsione_calcolata = {
        parametri_del_titolare: { crescita_lavoro_percento: pr.crescita, aumento_miei_prezzi_percento: parametri.prezzi, aumento_prezzi_fornitori_percento: parametri.fornitori, aumento_spese_fisse_percento: parametri.fisse },
        tendenza_ultimo_anno_percento: pr.tendenza,
        metodo: "Ogni mese futuro = stesso mese dell'ultimo anno × crescita del lavoro × aumenti di prezzo",
        totali_12_mesi_prima: pr.totalePrecedenti, totali_ultimi_12_mesi: pr.totaleUltimi, totali_previsti_prossimi_12_mesi: senza.totalePrevisto,
        ...(haModifiche(modifiche) ? { scenario_del_titolare: nelloScenario.map((q) => q.voce(valoriDi(q))), modifiche_calcolate: modifiche,
          totali_previsti_con_lo_scenario: pr.totalePrevisto } : {}),
        mesi_previsti: pr.previsti,
      };
      const { risposta } = await chiama({ riepilogo: { ...riepilogo, previsione_calcolata, ...(budget ? { budget } : {}), ...(meseTipo ? { pronostico_mese_tipo: meseTipo } : {}) }, analisi: salvata.analisi, domanda: d });
      setChat((c) => [...c, { d: titolo ?? d, r: String(risposta ?? "") }]);
      if (!testo) setDomanda("");
      setTimeout(() => document.querySelector(".cns-chat:last-of-type")?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    } catch (e) { setErrore((e as Error).message); }
    setStato(""); setInCorso(false);
  };

  const a = salvata.analisi;
  const PRIO = { alta: "Priorità alta", media: "Priorità media", bassa: "Priorità bassa" };
  return (
    <div className="pagina-consulente">
      <div className="testata"><h1><span className="icona-titolo"><Sparkles size={20} /></span>Consulente IA</h1></div>
      <div className="cns-barra">
        <p className="piccolo">Andamenti mese per mese degli ultimi anni, previsione del prossimo anno con i tuoi parametri e domande pronte al consulente. L'analisi completa guarda gli ultimi 12 mesi e ti dice dove spendi troppo e cosa migliorare.</p>
        <button type="button" className="btn grigio" disabled={inCorso} onClick={aggiornaNumeri}><RefreshCw size={16} /> Aggiorna i numeri</button>
        <button type="button" className="btn blu" disabled={inCorso} onClick={analizza}>
          {a ? <><RefreshCw size={16} /> Rifai l'analisi</> : <><Sparkles size={16} /> Analizza la mia azienda</>}
        </button>
      </div>
      {stato && <p className="cns-stato"><span className="cns-rotella" /> {stato}</p>}
      {errore && <p className="errore">{errore}</p>}
      <div className="cns-schede-testa">
        <button type="button" className={scheda.quale === "andamenti" ? "attivo" : ""} onClick={() => setScheda({ quale: "andamenti" })}><TrendingUp size={16} /> Andamenti e previsione</button>
        <button type="button" className={scheda.quale === "budget" ? "attivo" : ""} onClick={() => setScheda({ quale: "budget" })}>📊 Pronostico: il mio mese tipo</button>
      </div>
      <div style={{ display: scheda.quale === "budget" ? "block" : "none" }}>
        <MeseTipo storico={storico} onRiassunto={setMeseTipo} />
        <button type="button" className="link mt-avanzato" onClick={() => setDettagliato(!dettagliato)}>
          {dettagliato ? "Nascondi il budget dettagliato" : "Budget dettagliato mese per mese (per chi vuole entrare nel dettaglio) ›"}
        </button>
        {dettagliato && <Budget riepilogo={salvata.riepilogo} parametri={parametri} onRiassunto={setBudget} />}
      </div>
      {scheda.quale === "budget" ? null : storico ? (
        <>
          <h2 className="cns-titolo"><TrendingUp size={18} /> Andamenti e previsione</h2>
          <Andamenti storico={storico} parametri={parametri} onParametri={setParametri} modifiche={modifiche} />
        </>
      ) : (
        <p className="cns-invito">📈 Premi <b>Aggiorna i numeri</b> per vedere gli andamenti mese per mese e la previsione del prossimo anno (non usa l'IA, è immediato).</p>
      )}

      <h2 className="cns-titolo"><MessageCircleQuestion size={18} /> Domande pronte</h2>
      <p className="piccolo">Apri una domanda, cambia i numeri e chiedi solo quella, oppure mettine più di una nello <b>scenario</b> e chiedi come cambia il prospetto con tutte le modifiche insieme.</p>
      <div className="cns-domande">
        {DOMANDE.map((q) => {
          const v = valoriDi(q);
          const aperto = aperta === q.id;
          const dentro = scenario.includes(q.id);
          const conNumeri = q.par.length ? ` (${q.par.map((x) => `${x.et}: ${v[x.k].toLocaleString("it-IT")}`).join(", ")})` : "";
          return (
            <div key={q.id} className={`cns-domanda-pronta${aperto ? " aperta" : ""}${dentro ? " nello-scenario" : ""}`}>
              <button type="button" className="cns-dp-titolo" onClick={() => setAperta(aperto ? null : q.id)}>
                <span>{q.icona}</span> {q.titolo}{dentro && <span className="cns-dp-segno">nello scenario</span>}
              </button>
              {aperto && (
                <div className="cns-dp-param">
                  {q.par.map((x) => (
                    <label key={x.k}><span>{x.et}</span>
                      <input type="number" value={v[x.k]} onChange={(e) => setValoriDomande((o) => ({ ...o, [q.id]: { ...v, [x.k]: Number(e.target.value) } }))} />
                    </label>
                  ))}
                  <button type="button" className="btn blu" disabled={inCorso} onClick={() => chiedi(q.testo(v), `${q.icona} ${q.titolo}${conNumeri}`)}>
                    <Send size={15} /> Chiedi solo questa
                  </button>
                  <button type="button" className={`btn ${dentro ? "grigio" : "giallo"}`} onClick={() => setScenario((l) => (dentro ? l.filter((x) => x !== q.id) : [...l, q.id]))}>
                    {dentro ? "✕ Togli dallo scenario" : "➕ Metti nello scenario"}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className={`cns-scenario${nelloScenario.length ? "" : " vuoto"}`}>
        <h3>🧩 Il tuo scenario per il prossimo anno</h3>
        {nelloScenario.length ? (
          <>
            <ol>{nelloScenario.map((q) => (
              <li key={q.id}><span>{q.icona} {q.voce(valoriDi(q))}</span>
                {!q.effetto && <small> (lo stima il consulente)</small>}
                <button type="button" className="link" onClick={() => setAperta(q.id)}>cambia</button>
                <button type="button" className="link rosso" onClick={() => setScenario((l) => l.filter((x) => x !== q.id))}>togli</button>
              </li>
            ))}</ol>
            {haModifiche(modifiche) && <p className="piccolo">Le modifiche che si possono calcolare sono già nel grafico, nei riquadri e nella colonna <b>Con lo scenario</b> della tabella qui sopra.</p>}
            <div className="cns-scenario-piede">
              <button type="button" className="btn blu" disabled={inCorso} onClick={() => chiedi(
                `Ho composto questo scenario per il prossimo anno, con tutte queste modifiche INSIEME:\n${nelloScenario.map((q, i) => `${i + 1}. ${q.voce(valoriDi(q))}`).join("\n")}\n\nUsa lo storico, la previsione senza modifiche e quella con lo scenario (previsione_calcolata). Dimmi in modo molto chiaro: come cambia il prospetto del prossimo anno (fatturato, costi, quanto resta) rispetto a senza modifiche, quanto vale ogni modifica da sola, cosa conviene davvero fare, i rischi e in che ordine farle. Stima tu le voci che non sono calcolate.`,
                `🧩 Come cambia il prospetto con lo scenario: ${nelloScenario.map((q) => q.voce(valoriDi(q))).join("; ")}`)}>
                <Sparkles size={15} /> Chiedi come cambia il prospetto
              </button>
              <button type="button" className="link" onClick={() => setScenario(() => [])}>Svuota lo scenario</button>
            </div>
          </>
        ) : <p className="piccolo">Apri le domande qui sopra, imposta i numeri e premi <b>Metti nello scenario</b>: puoi metterne insieme quante vuoi (es. alzo la tariffa + sconto dai fornitori + taglio le spese) e chiedere al consulente come cambia il prospetto con tutte le modifiche insieme.</p>}
      </div>

      {chat.map((c, i) => (
        <div key={i} className="cns-chat"><p className="cns-domanda">{c.d}</p><div className="cns-risposta">{c.r}</div></div>
      ))}
      <div className="cns-chiedi">
        <textarea rows={2} placeholder="Oppure scrivi tu: es. conviene prendere un altro tecnico? Quale fornitore devo rinegoziare per primo?" value={domanda}
          onChange={(e) => setDomanda(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); chiedi(); } }} />
        <button type="button" className="btn blu" disabled={inCorso || !domanda.trim()} onClick={() => chiedi()}><Send size={16} /> Chiedi</button>
      </div>
      {stato && chat.length > 0 && <p className="cns-stato"><span className="cns-rotella" /> {stato}</p>}

      {a && (
        <>
          <h2 className="cns-titolo"><Sparkles size={18} /> Analisi completa</h2>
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

        </>
      )}
    </div>
  );
}
