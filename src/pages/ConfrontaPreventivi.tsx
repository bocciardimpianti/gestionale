import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, CheckCircle2, ChevronRight, Clock, ExternalLink, Search, X } from "lucide-react";
import Scheda from "../components/Scheda";
import { ARCHIVI } from "../archivi";
import { dataIt, supabase } from "../supabase";
import { useAuth } from "../auth";
import { testoRiferimento } from "../components/SceltaPreventivo";
import { mettiInMagazzino } from "../mettiInMagazzino";
import { usePreferenza } from "../preferenze";
import AccorpaInterventi from "../components/AccorpaInterventi";

// Confronta preventivi (solo titolari e amministrazione): un preventivo e tutti i rapportini che lo hanno come
// "Rif. Preventivo". Schermo diviso: a sinistra i materiali del preventivo, a destra quelli realmente messi
// nei rapportini, sulla stessa riga quando sono lo stesso materiale. Si vede cosa è installato del tutto,
// in parte, non installato e cosa è stato messo senza essere nel preventivo; poi le ore preventivate e lavorate.

type Prev = { id: number; data: string; numero: string | null; totale: number | null; imponibile: number | null; prezzo_scontato?: number | null; stato: string | null;
  ore_lavoro: number | null; numero_tecnici: number | null; tariffa_oraria: number | null; manodopera?: number | null; cliente?: { nome: string } | null; cliente_id: number | null;
  // Materiale del preventivo → materiale simile messo nei rapportini, abbinati a mano (script 0075)
  // (uno o più materiali messi per lo stesso materiale del preventivo)
  abbinamenti_confronto?: Abbinamenti | null;
  // Rapportini aggiunti a mano al confronto (es. vecchi interventi con un riferimento scritto in altro modo; script 0077)
  rapporti_confronto?: number[] | null };
type Abbinamenti = Record<string, string | string[]>;
// Importo del preventivo senza IVA (già scontato): le spese si confrontano con questo, non col totale IVA compresa
const senzaIva = (p: Prev) => (n(p.prezzo_scontato) > 0 ? n(p.prezzo_scontato) : n(p.imponibile) > 0 ? n(p.imponibile) : n(p.totale));
const listaDi = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);
type RigaPrev = { materiale_id: number | null; descrizione: string | null; quantita: number | null; unita_misura: string | null; totale: number | null; solo_preventivo?: boolean; codice_barre?: string | null };
type Rapp = { id: number; numero: number | null; data: string; totale_ore: number | null; imponibile: number | null; tecnico?: { nome: string } | null; attivita: string | null; rif_preventivo?: string | null; cliente?: { nome: string } | null; aMano?: boolean };
type RigaRapp = { rapporto_id: number; materiale_id: number | null; descrizione: string | null; quantita: number | null; unita_misura: string | null; totale: number | null; codice_barre?: string | null; codice_articolo?: string | null };
// Riga di un DDT di acquisto con lo stesso materiale (per i materiali che risultano non installati)
type RigaDdt = { ddt_id: number; materiale_id: number | null; codice_originale: string | null; codice_barre: string | null; descrizione: string | null; quantita: number | null;
  ddt?: { numero_ddt: string | null; data: string; eliminato_il: string | null; fornitore?: { nome: string } | null } | null };
// Codici di fornitori e produttori normalizzati (es. "USNP202A02-320"); i codici interni a 6 cifre non contano
const codiceNorm = (c: unknown) => String(c ?? "").toUpperCase().replace(/\s+/g, "");
const codiceValido = (c: string) => c.length >= 4 && !/^\d{6}$/.test(c);

type Voce = {
  chiave: string; descrizione: string; um: string;
  prev: { q: number; importo: number } | null;
  messo: { q: number; importo: number; rapportini: Set<number> } | null;
  // Abbinato a mano a un materiale simile installato
  simili?: { chiave: string; descrizione: string }[];
  // Codici del fornitore/produttore e materiali di magazzino della voce (per trovarla nei DDT)
  codici?: Set<string>; materiali?: Set<number>;
};
type Esito = "completo" | "parziale" | "di_piu" | "non_installato" | "non_preventivato";

const n = (v: unknown) => Number(v ?? 0) || 0;
const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const chiaveDi = (r: { materiale_id: number | null; descrizione: string | null }) => (r.materiale_id ? `m${r.materiale_id}` : `d${norm(r.descrizione)}`);
const euro = (v: number) => v.toLocaleString("it-IT", { style: "currency", currency: "EUR" });
const qta = (v: number) => v.toLocaleString("it-IT", { maximumFractionDigits: 3 });
const esitoDi = (v: Voce): Esito => {
  if (!v.messo) return "non_installato";
  if (!v.prev) return "non_preventivato";
  if (v.messo.q < v.prev.q - 1e-9) return "parziale";
  if (v.messo.q > v.prev.q + 1e-9) return "di_piu";
  return "completo";
};
// Prezzo unitario (importo ÷ quantità) di una parte della voce
const unitario = (x: { q: number; importo: number } | null | undefined) => (x && x.q ? x.importo / x.q : 0);
// Quanto due prezzi si somigliano: "uguale" (entro l'1%), "simile" (entro il 15%), altrimenti niente
const somiglianza = (a: number, b: number) => {
  if (!a || !b) return "";
  const d = Math.abs(a - b) / Math.max(a, b);
  return d <= 0.01 ? "uguale" : d <= 0.15 ? "simile" : "";
};
// Righe di manodopera / ore di lavoro: non sono materiali, contano nelle ore
const MANODOPERA = /manodopera|ore\s+(di\s+)?lavoro|^ore\b|mano\s+d['’]?opera/i;
const eManodopera = (r: { descrizione: string | null }) => MANODOPERA.test(String(r.descrizione ?? ""));
// Voci di guadagno del preventivo (materiale vario, perdite di tempo, imprevisti…): non si installano, sono margine
// (anche solo "Vario", "Varie", "Vari" in qualsiasi punto: non "Variatore", "Variabile")
const GUADAGNO = /\bvari[oe]?\b|perdit[ae]\s+(di\s+)?tempo|imprevist|spese\s+general|margine|^minuteri/i;
const eGuadagno = (r: { descrizione: string | null }) => GUADAGNO.test(String(r.descrizione ?? "").trim());
const ETICHETTE: Record<Esito, string> = {
  completo: "Installato", parziale: "In parte", di_piu: "Messo di più", non_installato: "Non installato", non_preventivato: "Non preventivato",
};

export default function ConfrontaPreventivi() {
  const { profilo, puo } = useAuth();
  const [preventivi, setPreventivi] = useState<Prev[] | null>(null);
  const [cerca, setCerca] = useState("");
  // Preventivi spuntati nell'elenco e preventivi messi a confronto (uno o più, accorpati)
  const [spuntati, setSpuntati] = useState<Map<number, Prev>>(new Map());
  const [confronto, setConfronto] = useState<Prev[] | null>(null);
  // Vista unica dei preventivi a confronto: nomi uniti, totali e ore sommati
  const scelto = useMemo<Prev | null>(() => {
    if (!confronto?.length) return null;
    const primo = confronto[0];
    if (confronto.length === 1) return primo;
    const clienti = [...new Set(confronto.map((p) => p.cliente?.nome ?? "senza cliente"))];
    return {
      ...primo, numero: confronto.map((p) => p.numero || "Preventivo").join(" + "),
      totale: confronto.reduce((t, p) => t + n(p.totale ?? p.imponibile), 0), imponibile: null,
      prezzo_scontato: confronto.reduce((t, p) => t + senzaIva(p), 0),
      ore_lavoro: confronto.reduce((t, p) => t + n(p.ore_lavoro) * (p.numero_tecnici == null ? 1 : n(p.numero_tecnici)), 0), numero_tecnici: 1,
      cliente: { nome: clienti.join(", ") },
      abbinamenti_confronto: Object.assign({}, ...confronto.map((p) => p.abbinamenti_confronto ?? {})),
    };
  }, [confronto]);
  const setScelto = (p: Prev | null) => { if (!p) setConfronto(null); else setConfronto((c) => (c ? [...c] : [p])); };
  const [dati, setDati] = useState<{ righePrev: RigaPrev[]; rapporti: Rapp[]; righeRapp: RigaRapp[]; codiciMat: Map<number, string[]>; righeDdt: RigaDdt[] } | null>(null);
  const [errore, setErrore] = useState("");
  const [filtro, setFiltro] = useState<Esito | "tutti">("tutti");
  // Cosa si accorpa: preventivi (con i loro rapportini) o interventi di un cliente scelti uno per uno
  const [modo, setModo] = useState<"preventivi" | "interventi">("preventivi");
  // Costo di un'ora di lavoro scritto a mano (vale per tutti i confronti); vuoto = la tariffa del preventivo
  const [costoOra, setCostoOra] = usePreferenza<{ euro: number | null }>("confronto_costo_orario", { euro: null });
  const [scheda, setScheda] = useState<{ sezione: string; valori: Record<string, unknown> } | null>(null);
  const [abbinamenti, setAbbinamenti] = useState<Abbinamenti>({});
  // Finestra di abbinamento: da un materiale del preventivo ("prev") o da uno messo non preventivato ("messo")
  const [abbina, setAbbina] = useState<{ verso: "prev" | "messo"; voce: Voce } | null>(null);
  const usati = useMemo(() => new Set(Object.values(abbinamenti).flatMap(listaDi)), [abbinamenti]);
  const abbinaA = (kPrev: string, kMesso: string) => { salvaAbbinamenti({ ...abbinamenti, [kPrev]: [...listaDi(abbinamenti[kPrev]), kMesso] }); setAbbina(null); };
  const [inCorso, setInCorso] = useState("");
  // Rapportini aggiunti a mano (vecchi interventi): si salvano in ognuno dei preventivi a confronto
  const [aggiungiRapp, setAggiungiRapp] = useState(false);
  const manuali = useMemo(() => [...new Set((confronto ?? []).flatMap((p) => p.rapporti_confronto ?? []))], [confronto]);
  const salvaRapportiAMano = async (ids: number[]) => {
    const prev = (confronto ?? []).map((p) => p.id);
    const { error } = await supabase.from("preventivi").update({ rapporti_confronto: ids }).in("id", prev);
    if (error) return setErrore(/rapporti_confronto/.test(error.message) ? "Per aggiungere i vecchi interventi esegui su Supabase lo script 0077" : error.message);
    setPreventivi((l) => (l ?? []).map((p) => (prev.includes(p.id) ? { ...p, rapporti_confronto: ids } : p)));
    setConfronto((c) => (c ?? []).map((p) => ({ ...p, rapporti_confronto: ids })));
  };
  // Materiali senza articolo di magazzino (preventivo e rapportini): diventano articoli, così il confronto è preciso
  const inMagazzino = async () => {
    if (!scelto || !dati) return;
    setInCorso("Collegamento al magazzino…");
    try {
      const a = await mettiInMagazzino("righe_preventivo", { campo: "preventivo_id", valori: (confronto ?? []).map((p) => p.id) });
      const b = await mettiInMagazzino("righe_rapporto", { campo: "rapporto_id", valori: dati.rapporti.map((r) => r.id) });
      setInCorso(`${a.righe + b.righe} righe collegate al magazzino (${a.creati + b.creati} articoli nuovi, segnati "da rivedere" in Materiali).`);
      setScelto({ ...scelto });
    } catch (e) { setInCorso("Errore: " + (e as Error).message); }
  };
  useEffect(() => { setAbbinamenti(scelto?.abbinamenti_confronto ?? {}); }, [scelto]);
  const salvaAbbinamenti = async (nuovi: Abbinamenti) => {
    setAbbinamenti(nuovi);
    // Con più preventivi accorpati gli abbinamenti si salvano in ognuno
    const ids = (confronto ?? []).map((p) => p.id);
    const { error } = await supabase.from("preventivi").update({ abbinamenti_confronto: nuovi }).in("id", ids);
    if (error) setErrore(/abbinamenti_confronto/.test(error.message) ? "Per ricordare gli abbinamenti esegui su Supabase lo script 0075 (per ora valgono finché resti in questa pagina)" : error.message);
    else {
      setPreventivi((l) => (l ?? []).map((p) => (ids.includes(p.id) ? { ...p, abbinamenti_confronto: nuovi } : p)));
      setConfronto((c) => (c ?? []).map((p) => ({ ...p, abbinamenti_confronto: nuovi })));
    }
  };

  useEffect(() => {
    supabase.from("preventivi").select("*, cliente:clienti(nome)")
      .is("eliminato_il", null).order("data", { ascending: false }).limit(1000)
      .then(async ({ data, error }) => {
        // Script 0068 non eseguito: senza le colonne della manodopera
        if (error && /ore_lavoro|manodopera|numero_tecnici|tariffa_oraria/.test(error.message)) {
          const r = await supabase.from("preventivi").select("id, data, numero, totale, imponibile, stato, cliente_id, cliente:clienti(nome)").is("eliminato_il", null).order("data", { ascending: false }).limit(1000);
          return setPreventivi((r.data ?? []) as unknown as Prev[]);
        }
        if (error) setErrore(error.message);
        setPreventivi((data ?? []) as unknown as Prev[]);
      });
  }, []);

  // Preventivo scelto: le sue righe e i rapportini che lo citano in "Rif. Preventivo"
  useEffect(() => {
    if (!confronto?.length) return;
    setDati(null);
    (async () => {
      // Rapportini che citano almeno uno dei preventivi (una ricerca per preventivo, senza doppioni)
      const [rp, ...ra] = await Promise.all([
        supabase.from("righe_preventivo").select("*").in("preventivo_id", confronto.map((p) => p.id)).order("ordine"),
        ...confronto.map((p) => supabase.from("rapporti").select("id, numero, data, totale_ore, imponibile, attivita, rif_preventivo, tecnico:tecnici(nome)")
          .ilike("rif_preventivo", `%${testoRiferimento(p).replace(/[%_]/g, "")}%`).is("eliminato_il", null)),
      ]);
      const errRa = ra.find((x) => x.error)?.error;
      if (rp.error || errRa) return setErrore((rp.error ?? errRa)!.message);
      const perId = new Map<number, Rapp>();
      for (const x of ra) for (const r of (x.data ?? []) as unknown as Rapp[]) perId.set(r.id, r);
      // Più i rapportini aggiunti a mano (vecchi interventi)
      const aMano = [...new Set(confronto.flatMap((p) => p.rapporti_confronto ?? []))].filter((id) => !perId.has(id));
      if (aMano.length) {
        const { data: extra } = await supabase.from("rapporti").select("id, numero, data, totale_ore, imponibile, attivita, rif_preventivo, tecnico:tecnici(nome)").in("id", aMano).is("eliminato_il", null);
        for (const r of (extra ?? []) as unknown as Rapp[]) perId.set(r.id, { ...r, aMano: true });
      }
      const rapporti = [...perId.values()].sort((a, b) => a.data.localeCompare(b.data));
      const rr = rapporti.length
        ? await supabase.from("righe_rapporto").select("rapporto_id, materiale_id, descrizione, quantita, unita_misura, totale, codice_barre, codice_articolo").in("rapporto_id", rapporti.map((r) => r.id))
        : { data: [], error: null };
      if (rr.error) return setErrore(rr.error.message);
      const righePrev = (rp.data ?? []) as RigaPrev[];
      const righeRapp = (rr.data ?? []) as RigaRapp[];
      // Codici del fornitore e del produttore dei materiali: lo stesso articolo si riconosce anche se è in magazzino due volte
      const idMat = [...new Set([...righePrev, ...righeRapp].map((r) => Number(r.materiale_id)).filter(Boolean))];
      const codiciMat = new Map<number, string[]>();
      for (let i = 0; i < idMat.length; i += 300) {
        const { data: mc } = await supabase.from("materiali").select("*").in("id", idMat.slice(i, i + 300));
        for (const x of (mc ?? []) as Record<string, unknown>[])
          codiciMat.set(Number(x.id), [x.codice_fornitore1, x.codice_fornitore2, x.codice_produttore].flatMap((c) => String(c ?? "").split(/\s+-\s+|\s*\/\s*/)).map(codiceNorm).filter(codiceValido));
      }
      // DDT di acquisto (da un mese prima del preventivo) con gli stessi materiali: dicono se un materiale "non installato" è stato comprato
      const dal = confronto.map((p) => p.data).sort()[0];
      const dalData = dal ? new Date(new Date(dal).getTime() - 31 * 86400000).toISOString().slice(0, 10) : "2000-01-01";
      const codiciPrev = [...new Set(righePrev.flatMap((r) => [...(codiciMat.get(Number(r.materiale_id)) ?? []), codiceNorm(r.codice_barre)]).filter(codiceValido))];
      const idPrev = [...new Set(righePrev.map((r) => Number(r.materiale_id)).filter(Boolean))];
      const selDdt = "ddt_id, materiale_id, codice_originale, codice_barre, descrizione, quantita, ddt:ddt_acquisto!inner(numero_ddt, data, eliminato_il, fornitore:fornitori(nome))";
      // (filtro sulla data nel database; se non riesce si filtra qui)
      const cercaDdt = async (campo: string, valori: (string | number)[]) => {
        if (!valori.length) return [] as RigaDdt[];
        let r = await supabase.from("righe_ddt_acquisto").select(selDdt).in(campo, valori).gte("ddt.data", dalData).limit(500);
        if (r.error) r = await supabase.from("righe_ddt_acquisto").select(selDdt).in(campo, valori).order("id", { ascending: false }).limit(800);
        return (r.data ?? []) as unknown as RigaDdt[];
      };
      const [d1, d2] = await Promise.all([cercaDdt("materiale_id", idPrev), cercaDdt("codice_originale", codiciPrev)]);
      const righeDdt = [...d1, ...d2].filter((r) => r.ddt && !r.ddt.eliminato_il && String(r.ddt.data) >= dalData);
      setDati({ righePrev, rapporti, righeRapp, codiciMat, righeDdt });
    })();
  }, [confronto]);

  const voci = useMemo(() => {
    if (!dati) return [];
    const m = new Map<string, Voce>();
    const codiciDi = (r: { materiale_id: number | null; codice_barre?: string | null; codice_articolo?: string | null }) =>
      [...(dati.codiciMat.get(Number(r.materiale_id)) ?? []), codiceNorm(r.codice_barre), codiceNorm(r.codice_articolo)].filter(codiceValido);
    // Codice del fornitore → voce del preventivo: lo stesso articolo messo con un altro materiale/descrizione si riconosce dal codice
    const perCodice = new Map<string, string>();
    for (const r of dati.righePrev) {
      if (eManodopera(r) || eGuadagno(r) || r.solo_preventivo) continue;
      const k = chiaveDi(r);
      const v = m.get(k) ?? { chiave: k, descrizione: String(r.descrizione ?? ""), um: String(r.unita_misura ?? ""), prev: null, messo: null, codici: new Set<string>(), materiali: new Set<number>() };
      v.prev = { q: (v.prev?.q ?? 0) + n(r.quantita), importo: (v.prev?.importo ?? 0) + n(r.totale) };
      for (const c of codiciDi(r)) { v.codici!.add(c); if (!perCodice.has(c)) perCodice.set(c, k); }
      if (r.materiale_id) v.materiali!.add(Number(r.materiale_id));
      m.set(k, v);
    }
    for (const r of dati.righeRapp) {
      // Ore, diritto di chiamata e simili non sono materiali
      if (eManodopera(r) || (!r.materiale_id && /^(diritto|trasferta)/i.test(String(r.descrizione ?? "")))) continue;
      let k = chiaveDi(r);
      if (!m.get(k)?.prev) { const c = codiciDi(r).find((x) => perCodice.has(x)); if (c) k = perCodice.get(c)!; }
      const v = m.get(k) ?? { chiave: k, descrizione: String(r.descrizione ?? ""), um: String(r.unita_misura ?? ""), prev: null, messo: null };
      const messo = v.messo ?? { q: 0, importo: 0, rapportini: new Set<number>() };
      messo.q += n(r.quantita); messo.importo += n(r.totale); messo.rapportini.add(r.rapporto_id);
      v.messo = messo;
      m.set(k, v);
    }
    // Abbinamenti fatti a mano: il materiale simile messo vale come installato per quello del preventivo
    for (const [kPrev, val] of Object.entries(abbinamenti)) for (const kMesso of listaDi(val)) {
      const v = m.get(kPrev), w = m.get(kMesso);
      if (!v?.prev || !w?.messo || v === w) continue;
      const messo = v.messo ?? { q: 0, importo: 0, rapportini: new Set<number>() };
      messo.q += w.messo.q; messo.importo += w.messo.importo; w.messo.rapportini.forEach((id) => messo.rapportini.add(id));
      v.messo = messo;
      v.simili = [...(v.simili ?? []), { chiave: kMesso, descrizione: w.descrizione }];
      if (w.prev) w.messo = null; else m.delete(kMesso);
    }
    const ordine: Esito[] = ["non_installato", "parziale", "di_piu", "completo", "non_preventivato"];
    return [...m.values()].sort((a, b) => ordine.indexOf(esitoDi(a)) - ordine.indexOf(esitoDi(b)) || a.descrizione.localeCompare(b.descrizione));
  }, [dati, abbinamenti]);

  const conta = useMemo(() => {
    const c: Record<Esito, number> = { completo: 0, parziale: 0, di_piu: 0, non_installato: 0, non_preventivato: 0 };
    for (const v of voci) c[esitoDi(v)]++;
    return c;
  }, [voci]);

  const visibiliPrev = useMemo(() => {
    const t = cerca.trim().toLowerCase();
    return (preventivi ?? []).filter((p) => !t || [p.numero, p.cliente?.nome, dataIt(p.data)].some((x) => String(x ?? "").toLowerCase().includes(t))).slice(0, 80);
  }, [preventivi, cerca]);

  if (profilo?.ruolo !== "admin" && !puo("confronta_preventivi", "vedere")) return <p className="errore">Sezione riservata ai titolari e all'amministrazione.</p>;

  // Ore preventivate: riquadro Manodopera (ore × tecnici) + righe "Manodopera" del preventivo
  const oreRighePrev = (dati?.righePrev ?? []).filter(eManodopera).reduce((t, r) => t + n(r.quantita), 0);
  const orePrev = (scelto ? n(scelto.ore_lavoro) * (scelto.numero_tecnici == null ? 1 : n(scelto.numero_tecnici)) : 0) + oreRighePrev;
  // Ore lavorate: per ogni rapportino le ore dell'intervento, o le righe "Manodopera" se sono di più (es. rapportini importati)
  const oreRighe = new Map<number, number>();
  for (const r of dati?.righeRapp ?? []) if (eManodopera(r)) oreRighe.set(r.rapporto_id, (oreRighe.get(r.rapporto_id) ?? 0) + n(r.quantita));
  const oreDi = (r: Rapp) => Math.max(n(r.totale_ore), oreRighe.get(r.id) ?? 0);
  const oreLavorate = (dati?.rapporti ?? []).reduce((t, r) => t + oreDi(r), 0);
  const perTecnico = new Map<string, number>();
  for (const r of dati?.rapporti ?? []) perTecnico.set(r.tecnico?.nome ?? "—", (perTecnico.get(r.tecnico?.nome ?? "—") ?? 0) + oreDi(r));
  const importoPrevMat = voci.reduce((t, v) => t + (v.prev?.importo ?? 0), 0);
  const importoMessoMat = voci.reduce((t, v) => t + (v.messo?.importo ?? 0), 0);
  const importoRapporti = (dati?.rapporti ?? []).reduce((t, r) => t + n(r.imponibile), 0);
  // Guadagno: voci di guadagno del preventivo e quanto è costato davvero il lavoro (materiali messi + ore lavorate)
  const vociGuadagno = (dati?.righePrev ?? []).filter(eGuadagno);
  const importoGuadagno = vociGuadagno.reduce((t, r) => t + n(r.totale), 0);
  // Voci descrittive scritte solo per il preventivo (non si installano)
  const importoDescrittive = (dati?.righePrev ?? []).filter((r) => r.solo_preventivo && !eGuadagno(r) && !eManodopera(r)).reduce((t, r) => t + n(r.totale), 0);
  const manodoperaRighePrev = (dati?.righePrev ?? []).filter(eManodopera).reduce((t, r) => t + n(r.totale), 0);
  // Tariffa oraria del preventivo: quella del riquadro Manodopera, se no quella delle righe "Manodopera" (importo ÷ ore)
  const tariffaPrev = (confronto ?? []).map((p) => n(p.tariffa_oraria)).find((x) => x > 0)
    ?? (oreRighePrev > 0 ? Math.round((manodoperaRighePrev / oreRighePrev) * 100) / 100 : 0);
  const tariffa = costoOra.euro != null && costoOra.euro >= 0 ? costoOra.euro : tariffaPrev;
  const manodoperaPrev = (confronto ?? []).reduce((t, p) => t + n(p.ore_lavoro) * (p.numero_tecnici == null ? 1 : n(p.numero_tecnici)) * n(p.tariffa_oraria), 0) + manodoperaRighePrev;
  const totalePrev = scelto ? senzaIva(scelto) : 0;
  // Si detraggono le ore lavorate davvero (dai rapportini), non quelle preventivate
  const costoOre = oreLavorate * tariffa;
  const margineMateriale = totalePrev - importoMessoMat;
  const speseComplessive = importoMessoMat + costoOre;
  const margine = totalePrev - speseComplessive;
  const perc = (x: number) => (totalePrev ? `${Math.round((x / totalePrev) * 1000) / 10}% del preventivo` : "");
  const numeroDi = new Map((dati?.rapporti ?? []).map((r) => [r.id, r]));
  // DDT di acquisto in cui c'è il materiale (stesso articolo o stesso codice del fornitore), raggruppati per DDT
  const ddtDi = (v: Voce) => {
    const per = new Map<number, { numero: string; data: string; fornitore: string; q: number }>();
    for (const r of dati?.righeDdt ?? []) {
      const stesso = (r.materiale_id && v.materiali?.has(Number(r.materiale_id))) || [r.codice_originale, r.codice_barre].some((c) => v.codici?.has(codiceNorm(c)));
      if (!stesso) continue;
      const x = per.get(r.ddt_id) ?? { numero: r.ddt?.numero_ddt ?? "?", data: r.ddt?.data ?? "", fornitore: r.ddt?.fornitore?.nome ?? "", q: 0 };
      x.q += n(r.quantita);
      per.set(r.ddt_id, x);
    }
    return [...per.entries()].map(([id, x]) => ({ id, ...x })).sort((a, b) => b.data.localeCompare(a.data));
  };
  const apri = async (sezione: string, id: number) => {
    const cfg = ARCHIVI[sezione];
    const { data } = await supabase.from(cfg.tabella).select(cfg.select ?? "*").eq("id", id).single();
    if (data) setScheda({ sezione, valori: data as unknown as Record<string, unknown> });
  };

  return (
    <div className="pagina-confronta">
      <div className="testata">
        <h1><span className="icona-titolo"><ArrowLeftRight size={20} /></span>Confronta preventivi</h1>
      </div>
      {errore && modo === "preventivi" && <p className="errore">{errore}</p>}
      {!scelto && (
        <div className="sc-rapidi cp-modo">
          <button type="button" className={`sc-filtro${modo === "preventivi" ? " attivo" : ""}`} onClick={() => setModo("preventivi")}>Preventivi</button>
          <button type="button" className={`sc-filtro${modo === "interventi" ? " attivo" : ""}`} onClick={() => setModo("interventi")}>Interventi di un cliente</button>
        </div>
      )}
      {modo === "interventi" && !scelto && <AccorpaInterventi costoOra={costoOra} setCostoOra={setCostoOra} />}

      {!scelto && modo === "preventivi" && (
        <>
          <p className="piccolo">Spunta uno o più preventivi (es. gli appartamenti dello stesso cantiere): vengono accorpati e confrontati con tutti i rapportini che li hanno in <b>Rif. Preventivo</b>.</p>
          <label className="cp-cerca"><Search size={16} /><input type="search" placeholder="Cerca oggetto, cliente, data…" value={cerca} onChange={(e) => setCerca(e.target.value)} autoFocus /></label>
          {!preventivi && <p className="piccolo">Caricamento…</p>}
          <div className="cp-elenco">
            {visibiliPrev.map((p) => (
              <button key={p.id} type="button" className={`cp-voce${spuntati.has(p.id) ? " spuntato" : ""}`}
                onClick={() => setSpuntati((m) => { const x = new Map(m); if (x.has(p.id)) x.delete(p.id); else x.set(p.id, p); return x; })}>
                <input type="checkbox" className="sp-spunta" checked={spuntati.has(p.id)} readOnly tabIndex={-1} />
                <span className="cp-voce-testi"><b>{p.numero || "Preventivo"}</b><span className="piccolo">{dataIt(p.data)} · {p.cliente?.nome ?? "senza cliente"}{p.stato ? ` · ${p.stato}` : ""}</span></span>
                <span className="cp-voce-totale">{euro(n(p.totale ?? p.imponibile))}</span>
              </button>
            ))}
          </div>
          {spuntati.size > 0 && (
            <div className="cp-conferma">
              <span>{spuntati.size === 1 ? "1 preventivo" : `${spuntati.size} preventivi accorpati`} · {euro([...spuntati.values()].reduce((t, p) => t + n(p.totale ?? p.imponibile), 0))}</span>
              <button type="button" className="link" onClick={() => setSpuntati(new Map())}>Togli le spunte</button>
              <button type="button" className="btn blu" onClick={() => { setConfronto([...spuntati.values()]); setFiltro("tutti"); }}>Confronta <ChevronRight size={16} /></button>
            </div>
          )}
        </>
      )}

      {scelto && (
        <>
          <div className="cp-intestazione">
            <div>
              <b className="cp-titolo">{scelto.numero || "Preventivo"}</b>
              <span className="piccolo">{scelto.cliente?.nome ?? "senza cliente"} · {confronto!.length > 1 ? `${confronto!.length} preventivi accorpati` : `del ${dataIt(scelto.data)}`} · totale {euro(n(scelto.totale ?? scelto.imponibile))}</span>
            </div>
            <span style={{ flex: 1 }} />
            {(confronto ?? []).map((p) => (
              <button key={p.id} type="button" className="btn grigio piccolo-btn" onClick={() => apri("preventivi", p.id)}><ExternalLink size={14} /> {confronto!.length > 1 ? p.numero || "Preventivo" : "Apri preventivo"}</button>
            ))}
            <button type="button" className="btn grigio piccolo-btn" onClick={() => { setScelto(null); setDati(null); }}><X size={14} /> Cambia</button>
          </div>

          {!dati && <p className="piccolo">Confronto in corso…</p>}
          {dati && (
            <>
              <div className="cp-rapportini">
                <span className="piccolo"><b>{dati.rapporti.length}</b> {dati.rapporti.length === 1 ? "rapportino collegato" : "rapportini collegati"}:</span>
                {!dati.rapporti.length && <span className="piccolo">nessuno. Nei rapportini scegli questo preventivo in "Rif. Preventivo".</span>}
                {dati.rapporti.map((r) => (
                  <span key={r.id} className={`cp-chip${r.aMano ? " a-mano" : ""}`}>
                    <button type="button" title={r.attivita ?? ""} onClick={() => apri("rapporti", r.id)}>n. {r.numero ?? "?"} · {dataIt(r.data)} · {r.tecnico?.nome ?? "—"} · {qta(oreDi(r))} h</button>
                    {r.aMano && <button type="button" className="cp-chip-togli" title="Togli dal confronto" onClick={() => salvaRapportiAMano(manuali.filter((x) => x !== r.id))}>✕</button>}
                  </span>
                ))}
                <button type="button" className="cp-chip cp-aggiungi" onClick={() => setAggiungiRapp(true)}>+ Aggiungi interventi</button>
              </div>

              <div className="cp-riepilogo">
                <div className="cp-tile"><span className="piccolo">Materiali</span>
                  <b>{conta.completo} <small>installati</small></b>
                  <span className="piccolo">{conta.parziale} in parte · {conta.non_installato} non installati · {conta.di_piu} messi di più</span></div>
                <div className="cp-tile arancio"><span className="piccolo">Non preventivati</span><b>{conta.non_preventivato}</b><span className="piccolo">{euro(voci.filter((v) => !v.prev).reduce((t, v) => t + (v.messo?.importo ?? 0), 0))}</span></div>
                <div className="cp-tile"><span className="piccolo"><Clock size={13} /> Ore</span>
                  <b>{qta(oreLavorate)} <small>lavorate</small></b>
                  <span className={`piccolo${orePrev && oreLavorate > orePrev ? " cp-oltre" : ""}`}>su {qta(orePrev)} preventivate{orePrev ? ` (${oreLavorate > orePrev ? "+" : ""}${qta(oreLavorate - orePrev)} h)` : ""}</span>
                  {perTecnico.size > 0 && <span className="piccolo">{[...perTecnico].map(([t, h]) => `${t} ${qta(h)} h`).join(" · ")}</span>}</div>
                <div className="cp-tile"><span className="piccolo">Importi materiali</span>
                  <b>{euro(importoMessoMat)} <small>messi</small></b>
                  <span className="piccolo">su {euro(importoPrevMat)} preventivati · rapportini in tutto {euro(importoRapporti)}</span></div>
              </div>

              <div className="cp-guadagno">
                <div className="cp-g-voce"><span className="piccolo">Preventivato (senza IVA)</span><b>{euro(totalePrev)}</b>
                  <span className="piccolo">materiali {euro(importoPrevMat)} · manodopera {euro(manodoperaPrev)}{importoGuadagno ? ` · voci di guadagno ${euro(importoGuadagno)} (${vociGuadagno.map((r) => r.descrizione).join(", ")})` : ""}{importoDescrittive ? ` · voci descrittive ${euro(importoDescrittive)}` : ""}</span></div>
                <div className="cp-g-voce"><span className="piccolo">Spese materiale</span><b>{euro(importoMessoMat)}</b>
                  <span className="piccolo">materiali messi nei rapportini (senza le ore)</span></div>
                <div className={`cp-g-voce ${margineMateriale >= 0 ? "verde" : "rosso"}`}><span className="piccolo">Guadagno sul materiale</span><b>{euro(margineMateriale)}</b>
                  <span className="piccolo">preventivo − materiali · {perc(margineMateriale)}</span></div>
                <div className="cp-g-voce"><span className="piccolo">Spese complessive</span><b>{euro(speseComplessive)}</b>
                  <span className="piccolo">materiali {euro(importoMessoMat)} + {qta(oreLavorate)} h lavorate × {euro(tariffa)} = {euro(costoOre)}</span>
                  <div className="piccolo cp-costo-ora"><span>Costo di un'ora</span>
                    <input aria-label="Costo di un'ora" type="number" min={0} step="0.5" inputMode="decimal" value={costoOra.euro ?? ""} placeholder={tariffaPrev ? String(tariffaPrev).replace(".", ",") : "0"}
                      onChange={(e) => setCostoOra({ euro: e.target.value === "" ? null : Number(e.target.value) })} /><span>€/h</span>
                    <span className="cp-costo-nota">{costoOra.euro != null ? <button type="button" className="link" onClick={() => setCostoOra({ euro: null })}>usa quella del preventivo{tariffaPrev ? ` (${euro(tariffaPrev)})` : ""}</button> : tariffaPrev ? "dal preventivo" : "il preventivo non ha una tariffa: scrivila"}</span>
                  </div></div>
                <div className={`cp-g-voce ${margine >= 0 ? "verde" : "rosso"}`}><span className="piccolo">Guadagno complessivo</span><b>{euro(margine)}</b>
                  <span className="piccolo">preventivo − materiali − ore lavorate · {perc(margine)}</span></div>
              </div>

              {voci.some((v) => v.chiave.startsWith("d")) && (
                <div className="cp-fuori">
                  <span><b>{voci.filter((v) => v.chiave.startsWith("d")).length}</b> materiali non sono articoli di magazzino: si confrontano solo per descrizione uguale.</span>
                  <button type="button" className="btn blu piccolo-btn" onClick={inMagazzino}>Mettili in magazzino</button>
                </div>
              )}
              {inCorso && <p className={inCorso.startsWith("Errore") ? "errore" : "piccolo"}>{inCorso}</p>}
              <div className="sc-rapidi cp-filtri">
                {(["tutti", "non_installato", "parziale", "di_piu", "completo", "non_preventivato"] as const).map((f) => (
                  <button key={f} type="button" className={`sc-filtro${filtro === f ? " attivo" : ""}`} onClick={() => setFiltro(f)}>
                    {f === "tutti" ? `Tutti (${voci.length})` : `${ETICHETTE[f]} (${conta[f]})`}
                  </button>
                ))}
              </div>

              <div className="cp-tabella">
                <div className="cp-riga cp-titoli">
                  <div className="cp-lato">PREVENTIVO</div>
                  <div className="cp-esito" />
                  <div className="cp-lato">REALMENTE MESSO NEI RAPPORTINI</div>
                </div>
                {voci.filter((v) => filtro === "tutti" || esitoDi(v) === filtro).map((v) => {
                  const e = esitoDi(v);
                  return (
                    <div key={v.chiave} className={`cp-riga esito-${e}`}>
                      <div className="cp-lato">
                        {v.prev ? <>
                          <span className="cp-descr">{v.descrizione}{v.chiave.startsWith("d") && <span className="cp-fuori-tag">fuori magazzino</span>}</span>
                          <span className="cp-num"><b>{qta(v.prev.q)}</b> {v.um}</span>
                          <span className="cp-num piccolo">{euro(v.prev.importo)}</span>
                        </> : <span className="piccolo cp-vuoto">non nel preventivo</span>}
                      </div>
                      <div className="cp-esito"><span className={`cp-badge ${e}`}>{e === "completo" && <CheckCircle2 size={12} />} {ETICHETTE[e]}</span></div>
                      <div className="cp-lato">
                        {v.messo ? <>
                          <span className="cp-descr">{v.simili?.length ? <span className="cp-simile">{v.simili.map((x) => `≈ ${x.descrizione}`).join(" · ")}</span> : v.descrizione}
                            <span className="piccolo cp-dove">{[...v.messo.rapportini].map((id) => `n. ${numeroDi.get(id)?.numero ?? "?"}`).join(", ")}</span></span>
                          <span className="cp-num"><b>{qta(v.messo.q)}</b> {v.um}</span>
                          <span className="cp-num piccolo">{euro(v.messo.importo)}</span>
                        </> : <span className="piccolo cp-vuoto">non installato</span>}
                        {v.prev && (e === "non_installato" || e === "parziale") && ddtDi(v).slice(0, 3).map((d) => (
                          <button key={d.id} type="button" className="cp-nel-ddt" title="Apri il DDT" onClick={() => apri("ddt_acquisto", d.id)}>
                            📦 Comprato nel DDT n. {d.numero}{d.fornitore ? ` (${d.fornitore.split(" ")[0]})` : ""} del {dataIt(d.data)}: {qta(d.q)} {v.um} — non ancora in un rapportino collegato
                          </button>
                        ))}
                        {v.prev && (e === "non_installato" || e === "parziale") && (
                          <button type="button" className="link cp-abbina" onClick={() => setAbbina({ verso: "prev", voce: v })}>{v.simili?.length ? "Aggiungi un altro materiale messo…" : "È stato messo con un altro nome / simile…"}</button>
                        )}
                        {!v.prev && v.messo && (
                          <button type="button" className="link cp-abbina" onClick={() => setAbbina({ verso: "messo", voce: v })}>È un materiale del preventivo…</button>
                        )}
                        {!!v.simili?.length && <button type="button" className="link cp-abbina" onClick={() => { const n = { ...abbinamenti }; delete n[v.chiave]; salvaAbbinamenti(n); }}>Togli abbinamento</button>}
                      </div>
                    </div>
                  );
                })}
                {!voci.length && <p className="vuoto-linguetta">Né il preventivo né i rapportini hanno materiali.</p>}
              </div>
            </>
          )}
        </>
      )}

      {aggiungiRapp && confronto && (
        <AggiungiInterventi preventivi={confronto} giaCollegati={new Set((dati?.rapporti ?? []).filter((r) => !r.aMano).map((r) => r.id))} scelti={manuali}
          onChiudi={() => setAggiungiRapp(false)} onConferma={(ids) => { setAggiungiRapp(false); salvaRapportiAMano(ids); }} />
      )}
      {abbina && (
        <div className="velo" onMouseDown={() => setAbbina(null)}>
          <div className="finestra finestra-abbina" onMouseDown={(e) => e.stopPropagation()}>
            <div className="finestra-titolo">{abbina.verso === "prev" ? "Materiale messo nei rapportini" : "Materiale del preventivo"}<button type="button" className="chiudi" onClick={() => setAbbina(null)}><X size={20} /></button></div>
            <div className="finestra-corpo">
              {abbina.verso === "prev" ? <>
                <p className="piccolo">Nel preventivo: <b>{abbina.voce.descrizione}</b> ({qta(abbina.voce.prev?.q ?? 0)} {abbina.voce.um} a <b>{euro(unitario(abbina.voce.prev))}</b> l'uno). Scegli il materiale che è stato messo per questo: quelli con il prezzo più vicino sono in cima.</p>
                {/* Solo i materiali messi non ancora assegnati a una voce del preventivo */}
                {voci.filter((w) => w.messo && !w.prev && w.chiave !== abbina.voce.chiave && !usati.has(w.chiave))
                  .sort((x, y) => Math.abs(unitario(x.messo) - unitario(abbina.voce.prev)) - Math.abs(unitario(y.messo) - unitario(abbina.voce.prev)))
                  .map((w) => {
                    const sim = somiglianza(unitario(w.messo), unitario(abbina.voce.prev));
                    return (
                      <button key={w.chiave} type="button" className="cp-voce" onClick={() => abbinaA(abbina.voce.chiave, w.chiave)}>
                        <span className="cp-voce-testi"><b>{w.descrizione}</b><span className="piccolo">{qta(w.messo!.q)} {w.um} messi · non preventivato</span></span>
                        <span className="cp-prezzo">{euro(unitario(w.messo))}{sim && <span className={`cp-sim ${sim}`}>prezzo {sim}</span>}</span>
                        <ChevronRight size={18} />
                      </button>
                    );
                  })}
                {!voci.some((w) => w.messo && !w.prev && w.chiave !== abbina.voce.chiave && !usati.has(w.chiave)) && <p className="vuoto-linguetta">Nessun materiale messo da assegnare: quelli non preventivati sono già tutti abbinati.</p>}
              </> : <>
                <p className="piccolo">Messo nei rapportini: <b>{abbina.voce.descrizione}</b> ({qta(abbina.voce.messo?.q ?? 0)} {abbina.voce.um} a <b>{euro(unitario(abbina.voce.messo))}</b> l'uno). Scegli a quale materiale del preventivo corrisponde: quelli con il prezzo più vicino sono in cima.</p>
                {/* Solo le voci del preventivo non ancora installate del tutto */}
                {voci.filter((w) => w.prev && w.chiave !== abbina.voce.chiave && (esitoDi(w) === "non_installato" || esitoDi(w) === "parziale"))
                  .sort((x, y) => Math.abs(unitario(x.prev) - unitario(abbina.voce.messo)) - Math.abs(unitario(y.prev) - unitario(abbina.voce.messo)))
                  .map((w) => {
                    const sim = somiglianza(unitario(w.prev), unitario(abbina.voce.messo));
                    return (
                      <button key={w.chiave} type="button" className="cp-voce" onClick={() => abbinaA(w.chiave, abbina.voce.chiave)}>
                        <span className="cp-voce-testi"><b>{w.descrizione}</b><span className="piccolo">{qta(w.prev!.q)} {w.um} nel preventivo · {ETICHETTE[esitoDi(w)].toLowerCase()}</span></span>
                        <span className="cp-prezzo">{euro(unitario(w.prev))}{sim && <span className={`cp-sim ${sim}`}>prezzo {sim}</span>}</span>
                        <ChevronRight size={18} />
                      </button>
                    );
                  })}
                {!voci.some((w) => w.prev && w.chiave !== abbina.voce.chiave && (esitoDi(w) === "non_installato" || esitoDi(w) === "parziale")) && <p className="vuoto-linguetta">Tutti i materiali del preventivo risultano già installati.</p>}
              </>}
            </div>
          </div>
        </div>
      )}
      {scheda && (
        <Scheda cfg={ARCHIVI[scheda.sezione]} valori={scheda.valori} cartelle={[]} nelCestino={false}
          onChiudi={() => setScheda(null)}
          onSalvato={() => { setScheda(null); if (scelto) setScelto({ ...scelto }); }}
          onElimina={() => alert(`Per eliminare apri il documento dalla sezione ${ARCHIVI[scheda.sezione].titolo}`)}
          onSposta={() => alert(`Per spostarlo apri il documento dalla sezione ${ARCHIVI[scheda.sezione].titolo}`)} />
      )}
    </div>
  );
}

// Vecchi interventi da aggiungere al confronto: i rapportini dei clienti dei preventivi (prima quelli che nel
// "Rif. Preventivo" hanno parole dell'oggetto del preventivo), con ricerca; se ne spuntano quanti servono.
function AggiungiInterventi({ preventivi, giaCollegati, scelti, onChiudi, onConferma }: {
  preventivi: Prev[]; giaCollegati: Set<number>; scelti: number[]; onChiudi: () => void; onConferma: (ids: number[]) => void;
}) {
  const [elenco, setElenco] = useState<Rapp[] | null>(null);
  const [tutti, setTutti] = useState(false);
  const [cerca, setCerca] = useState("");
  const [spunte, setSpunte] = useState<Set<number>>(new Set(scelti));
  const clienti = [...new Set(preventivi.map((p) => p.cliente_id).filter((x): x is number => !!x))];
  // Parole dell'oggetto dei preventivi (es. "app", "b1"): servono a proporre prima i rapportini con quel riferimento
  const parole = [...new Set(preventivi.flatMap((p) => norm(p.numero).split(" ")).filter((w) => w.length >= 2 && !["del", "di", "e", "il", "la"].includes(w)))];
  const punti = (r: Rapp) => { const t = norm(`${r.rif_preventivo ?? ""} ${r.attivita ?? ""}`); return parole.filter((w) => t.includes(w)).length; };
  useEffect(() => {
    setElenco(null);
    let q = supabase.from("rapporti").select("id, numero, data, totale_ore, imponibile, attivita, rif_preventivo, tecnico:tecnici(nome), cliente:clienti(nome)").is("eliminato_il", null).order("data", { ascending: false }).limit(tutti ? 400 : 500);
    if (!tutti && clienti.length) q = q.in("cliente_id", clienti);
    q.then(({ data }) => setElenco((data ?? []) as unknown as Rapp[]));
  }, [tutti]); // eslint-disable-line react-hooks/exhaustive-deps
  const visibili = useMemo(() => {
    const t = cerca.trim().toLowerCase();
    return (elenco ?? []).filter((r) => !giaCollegati.has(r.id))
      .filter((r) => !t || [r.numero, r.rif_preventivo, r.attivita, r.cliente?.nome, r.tecnico?.nome, dataIt(r.data)].some((x) => String(x ?? "").toLowerCase().includes(t)))
      .sort((a, b) => punti(b) - punti(a) || b.data.localeCompare(a.data));
  }, [elenco, cerca, giaCollegati]); // eslint-disable-line react-hooks/exhaustive-deps
  const spunta = (id: number) => setSpunte((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="velo" onMouseDown={onChiudi}>
      <div className="finestra finestra-scelta-preventivo" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">Aggiungi interventi al confronto<button type="button" className="chiudi" onClick={onChiudi}><X size={20} /></button></div>
        <div className="finestra-corpo">
          <p className="piccolo">Spunta i vecchi interventi che appartengono a questo lavoro. In cima quelli con un riferimento simile all'oggetto del preventivo{parole.length ? ` (${parole.join(", ")})` : ""}.</p>
          <div className="sp-barra">
            <label className="sp-cerca"><Search size={15} /><input type="search" placeholder="Cerca numero, riferimento, attività, tecnico…" value={cerca} onChange={(e) => setCerca(e.target.value)} /></label>
            <label className="piccolo"><input type="checkbox" checked={tutti} onChange={(e) => setTutti(e.target.checked)} /> Tutti i clienti</label>
          </div>
          {!elenco && <p className="piccolo">Caricamento…</p>}
          {elenco && !visibili.length && <p className="vuoto-linguetta">Nessun intervento{cerca ? " trovato" : ""}.</p>}
          {visibili.slice(0, 200).map((r) => (
            <button key={r.id} type="button" className={`cp-voce${spunte.has(r.id) ? " spuntato" : ""}`} onClick={() => spunta(r.id)}>
              <input type="checkbox" className="sp-spunta" checked={spunte.has(r.id)} readOnly tabIndex={-1} />
              <span className="cp-voce-testi"><b>n. {r.numero ?? "?"} · {dataIt(r.data)}{tutti && r.cliente?.nome ? ` · ${r.cliente.nome}` : ""}</b>
                <span className="piccolo">{r.tecnico?.nome ?? "—"} · {qta(n(r.totale_ore))} h{r.rif_preventivo ? ` · rif.: ${r.rif_preventivo}` : ""}</span>
                {r.attivita && <span className="piccolo sp-note">{r.attivita}</span>}</span>
              {punti(r) > 0 && <span className="cp-sim simile">riferimento simile</span>}
            </button>
          ))}
        </div>
        <div className="finestra-piede">
          <span className="piccolo">{spunte.size} {spunte.size === 1 ? "intervento aggiunto" : "interventi aggiunti"}</span><span style={{ flex: 1 }} />
          <button type="button" className="btn grigio" onClick={onChiudi}>Chiudi</button>
          <button type="button" className="btn blu" onClick={() => onConferma([...spunte])}>Conferma</button>
        </div>
      </div>
    </div>
  );
}
