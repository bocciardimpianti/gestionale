import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, ChevronDown, ChevronRight, PackageSearch, Users, Warehouse } from "lucide-react";
import { dataIso, dataIt, supabase } from "../../supabase";
import { ugualePerDescrizione } from "../../ddtImport";

// Registro materiali per tecnico: nel periodo scelto, per ogni tecnico (e per il Magazzino)
// materiali ordinati nei DDT di acquisto, installati nei rapportini, spostati, e quanto è rimasto.
// I materiali rimasti si possono spostare al Magazzino (o a un altro tecnico).

type Tecnico = { id: number; nome: string };
type Voce = { chiave: string; materiale_id: number | null; descrizione: string; um: string };
type Riga = Voce & {
  ordinato: number; installato: number; ricevuto: number; spostato: number;
  ddt: string[]; rapportini: string[];
  // Per ordinare: data più recente (DDT, rapportino o spostamento) e fornitori dei DDT
  ultima: string; fornitori: string[];
};
type RigaTec = Riga & { tec: number };
const MAGAZZINO = 0; // "tecnico" del Magazzino
const TUTTI = -1; // scheda "Tutti i tecnici"
const RAPPORTINO = -2; // destinazione "dentro un rapportino"
type RapScelta = { id: number; numero: number | null; data: string; tecnico_id: number | null; imponibile: number | null; azzera_imponibile: boolean | null; attivita: string | null; cliente: { nome: string } | null };
type Ordine = "materiale" | "data" | "tecnico" | "fornitore";

const n = (v: unknown) => Number(v ?? 0) || 0;
const fmt = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString("it-IT");
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const chiaveDi = (materiale_id: unknown, descrizione: unknown) => (materiale_id ? `m${materiale_id}` : `d${norm(String(descrizione ?? ""))}`);

// Lettura a pagine di 1000 righe con un filtro (la query va ricreata a ogni pagina)
type Pagina<T> = { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> } & T;
async function tutte<T>(query: () => unknown): Promise<T[]> {
  const out: T[] = [];
  for (let da = 0; ; da += 1000) {
    const { data, error } = await (query() as Pagina<object>).range(da, da + 999);
    if (error) throw new Error(error.message);
    const righe = (data ?? []) as T[];
    out.push(...righe);
    if (righe.length < 1000) return out;
  }
}
async function perId<T>(tabella: string, select: string, campo: string, ids: number[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const parte = ids.slice(i, i + 150);
    out.push(...(await tutte<T>(() => supabase.from(tabella).select(select).in(campo, parte).order("id") as never)));
  }
  return out;
}

const oggi = () => dataIso(new Date())!;
const primaDi = (d: string) => { const x = new Date(d); x.setDate(x.getDate() - 14); return dataIso(x)!; };

// Periodi già pronti
const lunedi = (d: Date) => { const x = new Date(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
function periodo(tipo: string): [string, string] {
  const oggi = new Date();
  const f = (d: Date) => dataIso(d)!;
  if (tipo === "settimana") { const l = lunedi(oggi); const v = new Date(l); v.setDate(l.getDate() + 6); return [f(l), f(v)]; }
  if (tipo === "settimana-scorsa") { const l = lunedi(oggi); l.setDate(l.getDate() - 7); const v = new Date(l); v.setDate(l.getDate() + 6); return [f(l), f(v)]; }
  if (tipo === "mese") return [f(new Date(oggi.getFullYear(), oggi.getMonth(), 1)), f(new Date(oggi.getFullYear(), oggi.getMonth() + 1, 0))];
  return [f(new Date(oggi.getFullYear(), oggi.getMonth() - 1, 1)), f(new Date(oggi.getFullYear(), oggi.getMonth(), 0))];
}

export default function MaterialiTecnici() {
  const [tipo, setTipo] = useState("settimana-scorsa");
  const [[dal, al], setPeriodo] = useState<[string, string]>(() => periodo("settimana-scorsa"));
  const [tecnici, setTecnici] = useState<Tecnico[]>([]);
  // Per ogni tecnico (0 = Magazzino) le righe del registro
  const [registro, setRegistro] = useState<Map<number, Map<string, Riga>> | null>(null);
  const [scelto, setScelto] = useState<number>(MAGAZZINO);
  const [soloRimasti, setSoloRimasti] = useState(true);
  const [aperta, setAperta] = useState<string | null>(null);
  const [sposta, setSposta] = useState<{ riga: Riga; da: number; quantita: string; a: number; note: string; rapporto?: number } | null>(null);
  // Rapportini in cui mettere il materiale (del tecnico da cui si sposta; dal Magazzino di tutti)
  const [rapScelta, setRapScelta] = useState<RapScelta[] | null>(null);
  useEffect(() => {
    if (sposta?.a !== RAPPORTINO) return;
    setRapScelta(null);
    const da = new Date(); da.setDate(da.getDate() - 90);
    const inizio = dal < dataIso(da)! ? dal : dataIso(da)!;
    let q = supabase.from("rapporti").select("id, numero, data, tecnico_id, imponibile, azzera_imponibile, attivita, cliente:clienti(nome)").is("eliminato_il", null).gte("data", inizio);
    if (sposta.da !== MAGAZZINO) q = q.eq("tecnico_id", sposta.da);
    q.order("data", { ascending: false }).order("numero", { ascending: false }).limit(300).then(({ data, error }) => {
      if (error) return setErrore(error.message);
      const l = (data ?? []) as unknown as RapScelta[];
      setRapScelta(l);
    });
  }, [sposta?.a, sposta?.da]); // eslint-disable-line react-hooks/exhaustive-deps
  const [ordine, setOrdine] = useState<Ordine>(() => { try { return (localStorage.getItem("registro-ordine") as Ordine) || "materiale"; } catch { return "materiale"; } });
  const cambiaOrdine = (o: Ordine) => { setOrdine(o); try { localStorage.setItem("registro-ordine", o); } catch { /* niente */ } };
  const [errore, setErrore] = useState("");
  const [messaggio, setMessaggio] = useState("");
  const [versione, setVersione] = useState(0);

  useEffect(() => {
    supabase.from("tecnici").select("id, nome").is("eliminato_il", null).order("nome").then(({ data }) => {
      const t = ((data ?? []) as Tecnico[]).filter((x) => !/amministrazione/i.test(x.nome));
      setTecnici(t);
      setScelto((s) => (s === MAGAZZINO && t.length ? t[0].id : s));
    });
  }, []);

  useEffect(() => {
    let attivo = true;
    setRegistro(null); setErrore("");
    (async () => {
      type Ddt = { id: number; data: string; numero_ddt: string | null; tecnico_id: number | null; fornitore: { nome: string } | null };
      type Rap = { id: number; data: string; numero: number | null; tecnico_id: number | null };
      type RigaD = { ddt_id: number; materiale_id: number | null; descrizione: string | null; unita_misura: string | null; quantita: number | null; servizio: boolean };
      type RigaR = { rapporto_id: number; materiale_id: number | null; descrizione: string | null; unita_misura: string | null; quantita: number | null };
      type Mov = { id: number; data: string; materiale_id: number | null; descrizione: string | null; unita_misura: string | null; quantita: number; da_tecnico_id: number | null; a_tecnico_id: number | null };
      const [ddt, rap, mov] = await Promise.all([
        tutte<Ddt>(() => supabase.from("ddt_acquisto").select("id, data, numero_ddt, tecnico_id, fornitore:fornitori(nome)").gte("data", dal).lte("data", al).is("eliminato_il", null).order("id") as never),
        // Anche i rapportini delle 2 settimane prima e quelli fatti dopo il periodo (fino a oggi): il materiale ordinato
        // nel periodo spesso si monta dopo (o il DDT arriva dopo il lavoro)
        tutte<Rap>(() => supabase.from("rapporti").select("id, data, numero, tecnico_id").gte("data", primaDi(dal)).lte("data", al > oggi() ? al : oggi()).is("eliminato_il", null).order("id") as never),
        tutte<Mov>(() => supabase.from("movimenti_materiali").select("id, data, materiale_id, descrizione, unita_misura, quantita, da_tecnico_id, a_tecnico_id").gte("data", dal).lte("data", al).order("id") as never)
          .catch((e) => { throw new Error(/movimenti_materiali/.test(String(e.message)) ? "Esegui su Supabase lo script 0030_movimenti_materiali.sql" : e.message); }),
      ]);
      const [righeD, righeR] = await Promise.all([
        perId<RigaD>("righe_ddt_acquisto", "ddt_id, materiale_id, descrizione, unita_misura, quantita, servizio", "ddt_id", ddt.map((d) => d.id)),
        perId<RigaR>("righe_rapporto", "rapporto_id, materiale_id, descrizione, unita_misura, quantita", "rapporto_id", rap.map((r) => r.id)),
      ]);
      // Righe senza articolo di magazzino (es. riga del DDT "senza magazzino") con la stessa descrizione di una riga
      // che invece ha l'articolo (es. nel rapportino): sono lo stesso materiale e si contano insieme
      const matPerDescrizione = new Map<string, number>();
      for (const x of [...righeD, ...righeR, ...mov]) if (x.materiale_id && x.descrizione) matPerDescrizione.set(norm(String(x.descrizione)), Number(x.materiale_id));
      const matDi = (id: number | null, descrizione: string | null) => id ?? (descrizione ? matPerDescrizione.get(norm(descrizione)) ?? null : null);
      const ddtPerId = new Map(ddt.map((d) => [d.id, d]));
      const nelPeriodo = (p: Rap) => p.data >= dal && p.data <= al;
      const rapPerId = new Map(rap.map((r) => [r.id, r]));
      const reg = new Map<number, Map<string, Riga>>();
      const riga = (tec: number, materiale_id: number | null, descrizione: string | null, um: string | null, data = "", chiave?: string) => {
        const t = reg.get(tec) ?? new Map<string, Riga>();
        reg.set(tec, t);
        const k = chiave ?? chiaveDi(materiale_id, descrizione);
        let r = t.get(k);
        if (!r) {
          r = { chiave: k, materiale_id, descrizione: String(descrizione ?? "").trim() || "(senza descrizione)", um: String(um ?? ""), ordinato: 0, installato: 0, ricevuto: 0, spostato: 0, ddt: [], rapportini: [], ultima: "", fornitori: [] };
          t.set(k, r);
        }
        if (data > r.ultima) r.ultima = data;
        return r;
      };
      for (const x of righeD) {
        if (x.servizio || !(n(x.quantita) > 0)) continue;
        const d = ddtPerId.get(x.ddt_id);
        if (!d) continue;
        const r = riga(d.tecnico_id ?? MAGAZZINO, matDi(x.materiale_id, x.descrizione), x.descrizione, x.unita_misura, d.data);
        r.ordinato += n(x.quantita);
        if (d.fornitore?.nome && !r.fornitori.includes(d.fornitore.nome)) r.fornitori.push(d.fornitore.nome);
        const nome = `DDT ${d.numero_ddt ?? ""} del ${dataIt(d.data)}${d.fornitore?.nome ? ` (${d.fornitore.nome})` : ""}`;
        if (!r.ddt.includes(nome)) r.ddt.push(nome);
      }
      // Materiali ordinati nel periodo: un rapportino che ha lo stesso materiale scritto in modo un po' diverso
      // (o collegato a un altro articolo di magazzino con la stessa descrizione) si conta su quello ordinato
      const ordinati = new Map<string, { id: number; descrizione: string; chiave: string }>();
      for (const t of reg.values()) for (const r of t.values()) if (!ordinati.has(r.chiave)) ordinati.set(r.chiave, { id: ordinati.size + 1, descrizione: r.descrizione, chiave: r.chiave });
      const listaOrdinati = [...ordinati.values()];
      const esiste = (k: string) => [...reg.values()].some((t) => t.has(k));
      const chiaveRap = (x: RigaR) => {
        const k = chiaveDi(matDi(x.materiale_id, x.descrizione), x.descrizione);
        if (esiste(k) || !x.descrizione) return k;
        const simile = ugualePerDescrizione(String(x.descrizione), listaOrdinati) as unknown as { chiave: string } | null;
        return simile?.chiave ?? k;
      };
      const dopo: RigaR[] = [];
      for (const x of righeR) {
        if (!(n(x.quantita) > 0)) continue;
        const p = rapPerId.get(x.rapporto_id);
        if (!p || p.tecnico_id === null) continue;
        if (!nelPeriodo(p)) { dopo.push(x); continue; }
        const r = riga(p.tecnico_id, matDi(x.materiale_id, x.descrizione), x.descrizione, x.unita_misura, p.data, chiaveRap(x));
        r.installato += n(x.quantita);
        const nome = `Rapportino ${p.numero ?? ""} del ${dataIt(p.data)}`;
        if (!r.rapportini.includes(nome)) r.rapportini.push(nome);
      }
      for (const m of mov) {
        riga(m.da_tecnico_id ?? MAGAZZINO, m.materiale_id, m.descrizione, m.unita_misura, m.data).spostato += n(m.quantita);
        riga(m.a_tecnico_id ?? MAGAZZINO, m.materiale_id, m.descrizione, m.unita_misura, m.data).ricevuto += n(m.quantita);
      }
      // Materiale arrivato al Magazzino o a un tecnico (DDT) e installato da un altro tecnico: passa da solo a chi l'ha
      // installato (prima dal Magazzino), così non risulta "da installare" da una parte e "in meno" dall'altra
      const resto = (r: Riga) => r.ordinato + r.ricevuto - r.installato - r.spostato;
      const perChiave = new Map<string, { tec: number; r: Riga }[]>();
      for (const [tec, righe] of reg) for (const r of righe.values()) perChiave.set(r.chiave, [...(perChiave.get(r.chiave) ?? []), { tec, r }]);
      for (const voci of perChiave.values()) {
        const chiDa = voci.filter((v) => resto(v.r) > 0).sort((x, y) => Number(y.tec === MAGAZZINO) - Number(x.tec === MAGAZZINO));
        for (const prende of voci.filter((v) => resto(v.r) < 0)) {
          for (const da of chiDa) {
            const q = Math.min(-resto(prende.r), resto(da.r));
            if (!(q > 0)) continue;
            prende.r.ricevuto += q; da.r.spostato += q;
            for (const f of da.r.fornitori) if (!prende.r.fornitori.includes(f)) prende.r.fornitori.push(f);
            for (const d of da.r.ddt) if (!prende.r.ddt.includes(d)) prende.r.ddt.push(d);
            if (!(resto(prende.r) < 0)) break;
          }
        }
      }
      // Rapportini fuori dal periodo: scalano solo il materiale ordinato nel periodo e non ancora installato
      // (prima del tecnico che ha fatto il rapportino, poi del Magazzino, poi degli altri)
      for (const x of dopo) {
        const p = rapPerId.get(x.rapporto_id)!;
        const voci = perChiave.get(chiaveRap(x)) ?? [];
        let q = n(x.quantita);
        const ordine = [...voci].sort((a, b) => Number(b.tec === p.tecnico_id) - Number(a.tec === p.tecnico_id) || Number(b.tec === MAGAZZINO) - Number(a.tec === MAGAZZINO));
        for (const v of ordine) {
          const presa = Math.min(q, resto(v.r));
          if (!(presa > 0)) continue;
          v.r.installato += presa; q -= presa;
          const nome = `Rapportino ${p.numero ?? ""} del ${dataIt(p.data)}${v.tec !== p.tecnico_id ? " (altro tecnico)" : ""}`;
          if (!v.r.rapportini.includes(nome)) v.r.rapportini.push(nome);
          if (p.data > v.r.ultima) v.r.ultima = p.data;
          if (!(q > 0)) break;
        }
      }
      if (attivo) setRegistro(reg);
    })().catch((e) => attivo && setErrore((e as Error).message));
    return () => { attivo = false; };
  }, [dal, al, versione]);

  const rimasto = (r: Riga) => Math.round((r.ordinato + r.ricevuto - r.installato - r.spostato) * 1000) / 1000;
  const righeDi = (tec: number) => [...(registro?.get(tec)?.values() ?? [])].sort((a, b) => a.descrizione.localeCompare(b.descrizione));
  const nomeDi = (tec: number) => (tec === MAGAZZINO ? "Magazzino" : tec === TUTTI ? "Tutti i tecnici" : tecnici.find((t) => t.id === tec)?.nome ?? "?");
  // Righe della scheda scelta (con "Tutti i tecnici": quelle di tutti, Magazzino compreso), nell'ordine scelto
  const elenco: RigaTec[] = useMemo(() => {
    const tec = scelto === TUTTI ? [...tecnici.map((t) => t.id), MAGAZZINO] : [scelto];
    const righe = tec.flatMap((t) => righeDi(t).map((r) => ({ ...r, tec: t }))).filter((r) => !soloRimasti || rimasto(r) > 0);
    const perNome = (a: RigaTec, b: RigaTec) => a.descrizione.localeCompare(b.descrizione, "it");
    // Magazzino e "senza fornitore" sempre in fondo
    const perTec = (a: RigaTec, b: RigaTec) => Number(a.tec === MAGAZZINO) - Number(b.tec === MAGAZZINO) || nomeDi(a.tec).localeCompare(nomeDi(b.tec), "it");
    const perForn = (a: RigaTec, b: RigaTec) => Number(!a.fornitori.length) - Number(!b.fornitori.length) || (a.fornitori[0] ?? "").localeCompare(b.fornitori[0] ?? "", "it");
    return righe.sort((a, b) =>
      ordine === "data" ? b.ultima.localeCompare(a.ultima) || perNome(a, b)
      : ordine === "tecnico" ? perTec(a, b) || perNome(a, b)
      : ordine === "fornitore" ? perForn(a, b) || perNome(a, b)
      : perNome(a, b) || perTec(a, b));
  }, [registro, scelto, soloRimasti, ordine, tecnici]); // eslint-disable-line react-hooks/exhaustive-deps
  const tutti = scelto === TUTTI;
  // Ordinando per tecnico o fornitore, una riga di titolo per ogni gruppo
  const gruppoDi = (r: RigaTec) => (ordine === "tecnico" ? nomeDi(r.tec) : ordine === "fornitore" ? (r.fornitori[0] ?? "Senza fornitore (installati o spostati)") : "");

  const conferma = async () => {
    if (!sposta) return;
    const q = Number(sposta.quantita.replace(",", "."));
    if (!(q > 0)) return setErrore("Quantità non valida");
    if (sposta.a === RAPPORTINO) return mettiNelRapportino(q);
    const { error } = await supabase.from("movimenti_materiali").insert({
      data: al < dataIso(new Date())! ? al : dataIso(new Date()),
      materiale_id: sposta.riga.materiale_id, descrizione: sposta.riga.descrizione, unita_misura: sposta.riga.um || null, quantita: q,
      da_tecnico_id: sposta.da === MAGAZZINO ? null : sposta.da, a_tecnico_id: sposta.a === MAGAZZINO ? null : sposta.a, note: sposta.note.trim() || null,
    });
    if (error) return setErrore(/movimenti_materiali/.test(error.message) ? "Esegui su Supabase lo script 0030_movimenti_materiali.sql" : error.message);
    setMessaggio(`${fmt(q)} ${sposta.riga.um} di "${sposta.riga.descrizione}" spostati da ${nomeDi(sposta.da)} a ${nomeDi(sposta.a)}`);
    setSposta(null);
    setVersione((v) => v + 1);
  };

  // Il materiale rimasto va tra i materiali di un rapportino (come se il tecnico l'avesse messo lì):
  // riga con prezzo e ricarico del magazzino, imponibile del rapportino aggiornato
  const mettiNelRapportino = async (q: number) => {
    if (!sposta) return;
    const rap = rapScelta?.find((x) => x.id === sposta.rapporto);
    if (!rap) return setErrore("Scegli il rapportino");
    let m: Record<string, unknown> = {};
    if (sposta.riga.materiale_id) {
      const { data } = await supabase.from("materiali").select("id, codice_barre, codice_interno, descrizione, unita_misura, prezzo_base, ricarico, nome_articolo").eq("id", sposta.riga.materiale_id).maybeSingle();
      m = data ?? {};
    }
    const { data: ultima } = await supabase.from("righe_rapporto").select("ordine").eq("rapporto_id", rap.id).order("ordine", { ascending: false }).limit(1);
    const prezzo = n(m.prezzo_base), ricarico = n(m.ricarico);
    const prezzoFinale = Math.round(prezzo * (1 + ricarico / 100) * 10000) / 10000;
    const totale = Math.round(q * prezzoFinale * 100) / 100;
    const { error } = await supabase.from("righe_rapporto").insert({
      rapporto_id: rap.id, ordine: n(ultima?.[0]?.ordine) + 1, materiale_id: sposta.riga.materiale_id,
      codice_barre: m.codice_barre ?? null, codice_articolo: m.codice_interno ?? null,
      descrizione: (m.descrizione as string) ?? sposta.riga.descrizione, unita_misura: (m.unita_misura as string) ?? (sposta.riga.um || null),
      quantita: q, prezzo, ricarico, prezzo_finale: prezzoFinale, totale, nome_articolo: m.nome_articolo ?? null,
    });
    if (error) return setErrore(error.message);
    if (!rap.azzera_imponibile && totale) {
      const { error: e2 } = await supabase.from("rapporti").update({ imponibile: Math.round((n(rap.imponibile) + totale) * 100) / 100 }).eq("id", rap.id);
      if (e2) setErrore("Materiale aggiunto, ma l'imponibile non si è aggiornato: " + e2.message);
    }
    setMessaggio(`${fmt(q)} ${sposta.riga.um} di "${sposta.riga.descrizione}" messi nel rapportino ${rap.numero ?? ""} del ${dataIt(rap.data)}${rap.cliente?.nome ? ` (${rap.cliente.nome})` : ""}`);
    setSposta(null);
    setVersione((v) => v + 1);
  };

  const spostaTuttiInMagazzino = async () => {
    const daSpostare = righeDi(scelto).filter((r) => rimasto(r) > 0);
    if (!daSpostare.length || !confirm(`Spostare in Magazzino tutti i ${daSpostare.length} materiali rimasti di ${nomeDi(scelto)}?`)) return;
    const { error } = await supabase.from("movimenti_materiali").insert(daSpostare.map((r) => ({
      data: al < dataIso(new Date())! ? al : dataIso(new Date()),
      materiale_id: r.materiale_id, descrizione: r.descrizione, unita_misura: r.um || null, quantita: rimasto(r),
      da_tecnico_id: scelto, a_tecnico_id: null, note: "Rimasti non installati",
    })));
    if (error) return setErrore(error.message);
    setMessaggio(`${daSpostare.length} materiali di ${nomeDi(scelto)} spostati in Magazzino`);
    setVersione((v) => v + 1);
  };

  const schede = [TUTTI, ...tecnici.map((t) => t.id), MAGAZZINO];
  return (
    <div className="pagina-registro">
      <div className="testata"><h1><span className="icona-titolo"><PackageSearch size={20} strokeWidth={2} /></span>Materiali per tecnico</h1></div>
      <p className="piccolo">Per il periodo scelto: materiali <b>ordinati</b> nei DDT di acquisto di ogni tecnico, <b>installati</b> nei suoi rapportini e <b>rimasti</b>. I DDT senza tecnico vanno al Magazzino. I rapportini fatti dopo il periodo (fino a oggi) o nelle 2 settimane prima scalano il materiale ordinato nel periodo. I rimasti si possono spostare in Magazzino, a un altro tecnico o dentro un suo rapportino.</p>

      <div className="periodo-registro">
        {[["settimana", "Questa settimana"], ["settimana-scorsa", "Settimana scorsa"], ["mese", "Questo mese"], ["mese-scorso", "Mese scorso"]].map(([k, t]) => (
          <button key={k} className={`btn ${tipo === k ? "blu" : "grigio"}`} onClick={() => { setTipo(k); setPeriodo(periodo(k)); }}>{t}</button>
        ))}
        <label>dal <input type="date" value={dal} onChange={(e) => { setTipo(""); setPeriodo([e.target.value, al]); }} /></label>
        <label>al <input type="date" value={al} onChange={(e) => { setTipo(""); setPeriodo([dal, e.target.value]); }} /></label>
      </div>
      {errore && <p className="errore">{errore}</p>}
      {messaggio && <p className="ok">{messaggio}</p>}

      <div className="schede-tecnici">
        {schede.map((t) => {
          const righe = t === TUTTI ? schede.filter((x) => x !== TUTTI).flatMap((x) => righeDi(x)) : righeDi(t);
          const rimasti = righe.filter((r) => rimasto(r) > 0).length;
          return (
            <button key={t} className={`scheda-tecnico${t === scelto ? " attiva" : ""}${t === MAGAZZINO ? " magazzino" : ""}${t === TUTTI ? " tutti" : ""}`} onClick={() => { setScelto(t); setAperta(null); }}>
              <b>{t === MAGAZZINO ? <><Warehouse size={15} /> Magazzino</> : t === TUTTI ? <><Users size={15} /> Tutti i tecnici</> : <span className="nome-tecnico">{nomeDi(t)}</span>}</b>
              <span>{registro ? `${rimasti} ${rimasti === 1 ? "materiale rimasto" : "materiali rimasti"}` : "…"}</span>
              <span className="piccolo">{registro ? `${fmt(righe.reduce((s, r) => s + r.ordinato, 0))} ordinati · ${fmt(righe.reduce((s, r) => s + r.installato, 0))} installati` : ""}</span>
            </button>
          );
        })}
      </div>

      <div className="barra-registro">
        <label><input type="checkbox" checked={soloRimasti} onChange={(e) => setSoloRimasti(e.target.checked)} /> Solo i materiali rimasti</label>
        <label className="ordina-registro">Ordina per
          <select value={ordine} onChange={(e) => cambiaOrdine(e.target.value as Ordine)}>
            <option value="materiale">Materiale</option>
            <option value="data">Data (più recenti prima)</option>
            {tutti && <option value="tecnico">Tecnico</option>}
            <option value="fornitore">Fornitore</option>
          </select>
        </label>
        <span style={{ flex: 1 }} />
        {scelto !== MAGAZZINO && !tutti && <button className="btn grigio" onClick={spostaTuttiInMagazzino}><Warehouse size={15} /> Sposta tutti i rimasti in Magazzino</button>}
      </div>

      {!registro && !errore ? <p className="piccolo">Calcolo…</p> : (
        <table className="griglia tabella-registro">
          <thead>
            <tr><th /><th>Materiale</th>{tutti && <th>Tecnico</th>}<th className="c-data">Data</th><th>UM</th><th className="destra">Ordinato</th><th className="destra c-ricevuto">Ricevuto</th><th className="destra">Installato</th><th className="destra c-spostato">Spostato</th><th className="destra">Rimasto</th><th /></tr>
          </thead>
          <tbody>
            {elenco.map((r, i) => {
              const rim = rimasto(r);
              const id = `${r.tec}-${r.chiave}`;
              const gruppo = gruppoDi(r);
              const colonne = tutti ? 11 : 10;
              return [
                gruppo && gruppo !== (i ? gruppoDi(elenco[i - 1]) : null) && (
                  <tr key={`${id}-g`} className="gruppo-registro"><td colSpan={colonne}>
                    {ordine === "tecnico" && r.tec !== MAGAZZINO ? <span className="nome-tecnico">{gruppo}</span> : gruppo}
                  </td></tr>
                ),
                <tr key={id} className={rim > 0 ? "rimasto" : rim < 0 ? "in-piu" : ""}>
                  <td><button className="link" onClick={() => setAperta(aperta === id ? null : id)} aria-label="Dettagli">{aperta === id ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button></td>
                  <td>{r.descrizione}{ordine !== "fornitore" && r.fornitori.length > 0 && <div className="piccolo fornitore-registro">{r.fornitori.join(", ")}</div>}</td>
                  {tutti && <td>{r.tec === MAGAZZINO ? <><Warehouse size={13} /> Magazzino</> : <span className="nome-tecnico">{nomeDi(r.tec)}</span>}</td>}
                  <td className="c-data">{r.ultima ? dataIt(r.ultima) : ""}</td>
                  <td>{r.um}</td>
                  <td className="destra">{r.ordinato ? fmt(r.ordinato) : ""}</td>
                  <td className="destra c-ricevuto">{r.ricevuto ? fmt(r.ricevuto) : ""}</td>
                  <td className="destra">{r.installato ? fmt(r.installato) : ""}</td>
                  <td className="destra c-spostato">{r.spostato ? fmt(r.spostato) : ""}</td>
                  <td className="destra c-rimasto"><b>{fmt(rim)}</b></td>
                  <td>{rim > 0 && <button className="btn grigio piccolo-btn" onClick={() => setSposta({ riga: r, da: r.tec, quantita: fmt(rim), a: r.tec === MAGAZZINO ? (tecnici[0]?.id ?? MAGAZZINO) : RAPPORTINO, note: "" })}><ArrowRightLeft size={14} /> Sposta</button>}</td>
                </tr>,
                aperta === id && (
                  <tr key={`${id}-d`} className="dettaglio-registro"><td /><td colSpan={colonne - 1}>
                    {r.ddt.length > 0 && <div><b>Ordinato in:</b> {r.ddt.join(" · ")}</div>}
                    {r.rapportini.length > 0 && <div><b>Installato in:</b> {r.rapportini.join(" · ")}</div>}
                    {rim < 0 && <div className="piccolo">Installato più di quanto ordinato nel periodo: preso dal Magazzino o ordinato in un periodo precedente.</div>}
                  </td></tr>
                ),
              ];
            })}
            {!elenco.length && <tr><td colSpan={tutti ? 11 : 10} className="piccolo">{soloRimasti ? "Nessun materiale rimasto in questo periodo." : "Nessun materiale in questo periodo."}</td></tr>}
          </tbody>
        </table>
      )}

      {sposta && (
        <div className="velo" onMouseDown={() => setSposta(null)}>
          <div className="finestra finestra-sposta" onMouseDown={(e) => e.stopPropagation()}>
            <div className="finestra-titolo">Sposta materiale</div>
            <div className="finestra-corpo campi-sposta">
              <p><b>{sposta.riga.descrizione}</b><br /><span className="piccolo">da {nomeDi(sposta.da)} · rimasti {fmt(rimasto(sposta.riga))} {sposta.riga.um}</span></p>
              <label>Quantità <input inputMode="decimal" value={sposta.quantita} onChange={(e) => setSposta({ ...sposta, quantita: e.target.value })} /></label>
              <div className="scelta-sposta">
                <button type="button" className={sposta.a === RAPPORTINO ? "attiva" : ""} onClick={() => setSposta({ ...sposta, a: RAPPORTINO, rapporto: undefined })}>Metti in un rapportino</button>
                <button type="button" className={sposta.a !== RAPPORTINO ? "attiva" : ""} onClick={() => setSposta({ ...sposta, a: sposta.da === MAGAZZINO ? (tecnici[0]?.id ?? MAGAZZINO) : MAGAZZINO, rapporto: undefined })}>Sposta a Magazzino / tecnico</button>
              </div>
              {sposta.a !== RAPPORTINO && (
                <label>A
                  <select value={sposta.a} onChange={(e) => setSposta({ ...sposta, a: Number(e.target.value) })}>
                    {[MAGAZZINO, ...tecnici.map((t) => t.id)].filter((t) => t !== sposta.da).map((t) => <option key={t} value={t}>{nomeDi(t)}</option>)}
                  </select>
                </label>
              )}
              {sposta.a === RAPPORTINO && (
                <div className="rapportini-sposta">
                  <span className="piccolo">{sposta.da === MAGAZZINO ? "Rapportini degli ultimi 3 mesi" : `Rapportini di ${nomeDi(sposta.da)} degli ultimi 3 mesi`}: tocca quello giusto. Il materiale si aggiunge ai suoi materiali con il prezzo del magazzino.</span>
                  {!rapScelta ? <p className="piccolo">Lettura dei rapportini…</p> : !rapScelta.length ? <p className="piccolo">Nessun rapportino negli ultimi 3 mesi.</p> : (
                    <div className="elenco-rap-sposta">
                      {rapScelta.map((x) => (
                        <button type="button" key={x.id} className={sposta.rapporto === x.id ? "scelto" : ""} onClick={() => setSposta({ ...sposta, rapporto: x.id })}>
                          <span className="rs-testa"><b>N. {x.numero ?? "?"}</b> · {dataIt(x.data)}{x.cliente?.nome ? <> · <b>{x.cliente.nome}</b></> : ""}{sposta.da === MAGAZZINO && x.tecnico_id ? ` · ${nomeDi(x.tecnico_id)}` : ""}</span>
                          <span className="rs-attivita">{x.attivita?.trim() || "(nessuna descrizione)"}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {sposta.a !== RAPPORTINO && <label>Note <input value={sposta.note} onChange={(e) => setSposta({ ...sposta, note: e.target.value })} placeholder="es. reso in sede, scorta furgone…" /></label>}
            </div>
            <div className="finestra-piede">
              <button className="btn grigio" onClick={() => setSposta(null)}>Annulla</button>
              <span style={{ flex: 1 }} />
              <button className="btn blu" onClick={conferma} disabled={sposta.a === RAPPORTINO && !sposta.rapporto}>{sposta.a === RAPPORTINO ? "Metti nel rapportino" : "Sposta"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
