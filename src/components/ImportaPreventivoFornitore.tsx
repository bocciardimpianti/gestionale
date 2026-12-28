import { useEffect, useMemo, useRef, useState } from "react";
import { FileStack, Search, Upload, X } from "lucide-react";
import { dataIso, dataIt, prossimiCodiciInterni, registra, supabase } from "../supabase";
import { ARCHIVI } from "../archivi";
import { categoriaDa } from "../categorie";
import { PREVENTIVI_FORNITORI, senzaDoppioni, type ProgettoFile } from "../progettiClienti";
import { leggiPdfDdt, umDa, type Rec } from "../ddtImport";

// Preventivi → "Da fornitore": un'offerta di un fornitore (arrivata per mail, sezione Preventivi fornitori, oppure un PDF
// caricato qui) diventa un nuovo preventivo, già salvato, con i suoi materiali. I materiali già in magazzino restano
// collegati (prezzo dell'offerta + ricarico del materiale); quelli che non ci sono vengono creati (segnati "da rivedere").
// Poi si modifica come un preventivo normale e si può impaginare (il testo parte dall'elenco dei materiali).

type Offerta = ProgettoFile & { cliente?: { nome: string } | null };
const RICARICO_PREDEFINITO = 35;

export type RigheOfferta = { righe: Record<string, unknown>[]; rif: string; magazzino: number; nuovi: number; libere: number };

// Righe di preventivo da un PDF di offerta: i materiali riconosciuti restano collegati, gli altri si creano ("da rivedere")
async function righeDaPdf(file: Blob, nome: string, setStato: (s: string) => void): Promise<RigheOfferta> {
  const l = await leggiPdfDdt(file, nome, setStato);
  if (!l.righe.length) throw new Error(`In "${nome}" non ho trovato righe di materiali`);
  const fornitore = l.fornitori.find((f) => f.id === l.fornitoreId);
  const rif = [fornitore?.nome ?? "", l.ddt.numeroDdt ? `n. ${l.ddt.numeroDdt}` : "", l.ddt.data ? `del ${dataIt(l.ddt.data)}` : ""].filter(Boolean).join(" ") || nome;
  // Materiali: collegati se riconosciuti con sicurezza, altrimenti creati nuovi (uno per codice del fornitore)
  const sicuro = (r: (typeof l.righe)[number]) => !!r.materiale && (r.confermata || ["ricordato", "codice", "proposta", "scelto"].includes(r.stato));
  // Voci senza codice (es. "Contributo RAEE"): righe libere al prezzo del fornitore, senza materiale e senza ricarico
  const libera = (r: (typeof l.righe)[number]) => !r.pdf.codice.trim();
  const daCreare = [...new Map(l.righe.filter((r) => !libera(r) && !sicuro(r)).map((r) => [(r.pdf.codice || r.pdf.descrizione).trim().toLowerCase(), r])).values()];
  const creati = new Map<string, Rec>();
  if (daCreare.length) {
    setStato(`Creazione di ${daCreare.length} materiali nuovi…`);
    const codici = await prossimiCodiciInterni(daCreare.length);
    const nuovi = daCreare.map((r, k) => {
      const prezzo = Math.round(Number(r.pdf.prezzo || 0) * 10000) / 10000;
      const simile = r.materiale ?? r.candidati[0];
      return {
        codice_interno: codici[k], codice_barre: codici[k], descrizione: r.pdf.descrizione, categoria: categoriaDa(r.pdf.descrizione),
        unita_misura: umDa(r.pdf.um), fornitore1: fornitore?.nome ?? null, codice_fornitore1: r.pdf.codice || null,
        codice_produttore: r.pdf.codiceProduttore?.trim() || null,
        prezzo_base: prezzo, ricarico: RICARICO_PREDEFINITO, prezzo_ricaricato: Math.round(prezzo * (1 + RICARICO_PREDEFINITO / 100) * 10000) / 10000, giacenza: 0,
        da_rivedere: `Nuovo dall'offerta ${rif}`.trim() + (simile ? ` (forse è già: ${String(simile.descrizione ?? "")})` : ""), da_rivedere_il: new Date().toISOString(),
      };
    });
    let ins = await supabase.from("materiali").insert(nuovi).select("*");
    // Script 0057 non eseguito (niente "da rivedere"): si creano lo stesso
    if (ins.error && /da_rivedere|codice_produttore/.test(ins.error.message)) ins = await supabase.from("materiali").insert(nuovi.map(({ da_rivedere: _a, da_rivedere_il: _b, codice_produttore: _c, ...m }) => m)).select("*");
    if (ins.error || !ins.data) throw new Error("Nuovi materiali: " + (ins.error?.message ?? "creazione non riuscita"));
    daCreare.forEach((r, k) => creati.set((r.pdf.codice || r.pdf.descrizione).trim().toLowerCase(), ins.data![k] as Rec));
    // I codici del fornitore si ricordano: la prossima offerta o il prossimo DDT li trova già
    if (fornitore) await supabase.from("abbinamenti_fornitore").upsert(daCreare.filter((r) => r.pdf.codice).map((r) => ({
      fornitore_id: fornitore.id, codice: r.pdf.codice, materiale_id: creati.get(r.pdf.codice.trim().toLowerCase())!.id,
    })), { onConflict: "fornitore_id,codice" });
  }
  const cfg = ARCHIVI.preventivi;
  const righe = l.righe.map((r, i) => {
    if (libera(r)) return cfg.righe!.ricalcola({
      ordine: i, materiale_id: null, codice_barre: null, descrizione: r.pdf.descrizione, unita_misura: umDa(r.pdf.um),
      quantita: r.pdf.quantita || 1, prezzo_base: Math.round(Number(r.pdf.prezzo || 0) * 10000) / 10000, ricarico: 0,
    });
    const m = sicuro(r) ? r.materiale! : creati.get((r.pdf.codice || r.pdf.descrizione).trim().toLowerCase())!;
    const prezzoBase = Math.round(Number(r.pdf.prezzo || 0) * 10000) / 10000;
    const ricarico = m.ricarico != null ? Number(m.ricarico) : RICARICO_PREDEFINITO;
    return cfg.righe!.ricalcola({
      ordine: i, materiale_id: m.id, codice_barre: m.codice_barre ?? m.codice_interno ?? null, descrizione: m.descrizione,
      unita_misura: m.unita_misura ?? umDa(r.pdf.um), quantita: r.pdf.quantita || 1, prezzo_base: prezzoBase, ricarico,
    });
  });
  return { righe, rif, magazzino: l.righe.filter((r) => !libera(r) && sicuro(r)).length, nuovi: daCreare.length, libere: l.righe.filter(libera).length };
}

export default function ImportaPreventivoFornitore({ onChiudi, onPronto, onRighe, clienteId }: {
  onChiudi: () => void;
  // Nuovo preventivo creato (una o più offerte insieme): si apre la sua scheda
  onPronto?: (id: number) => void;
  // Dentro un preventivo già aperto: le righe delle offerte scelte si aggiungono a quelle che ci sono
  onRighe?: (righe: Record<string, unknown>[], riassunto: string) => void;
  // Offerte di questo cliente in cima all'elenco
  clienteId?: number | null;
}) {
  const [offerte, setOfferte] = useState<Offerta[] | null>(null);
  const [cerca, setCerca] = useState("");
  const [stato, setStato] = useState("");
  const [inCorso, setInCorso] = useState(false);
  const [scelte, setScelte] = useState<number[]>([]);
  const scegli = useRef<HTMLInputElement>(null);

  useEffect(() => {
    supabase.from("progetti_file").select("*, cliente:clienti(nome)").eq("categoria", PREVENTIVI_FORNITORI.nome).neq("stato", "scartato")
      .order("creato_il", { ascending: false }).limit(300)
      .then(({ data, error }) => { if (error) setStato("Errore: " + error.message); setOfferte((data ?? []) as Offerta[]); });
  }, []);
  const visibili = useMemo(() => {
    const q = cerca.trim().toLowerCase();
    const elenco = (offerte ?? []).filter((x) => !q || [x.nome_file, x.cliente?.nome, x.mail?.oggetto].some((t) => String(t ?? "").toLowerCase().includes(q)));
    return clienteId ? [...elenco.filter((x) => x.cliente_id === clienteId), ...elenco.filter((x) => x.cliente_id !== clienteId)] : elenco;
  }, [offerte, cerca, clienteId]);

  // Le offerte scelte (e i PDF caricati) → righe; poi un nuovo preventivo, oppure righe aggiunte a quello aperto
  const converti = async (fonti: { file?: Blob; nome: string; offerta?: Offerta }[]) => {
    if (!fonti.length) return;
    setInCorso(true);
    try {
      const unica = fonti.length === 1 ? fonti[0] : null;
      // La stessa offerta già convertita in un preventivo: si può aprire quello invece di crearne un altro uguale
      if (!onRighe && unica?.offerta) {
        const { data: gia } = await supabase.from("preventivi").select("id, numero, data").ilike("note", `%${unica.nome.replace(/\.pdf$/i, "").replace(/[%_]/g, "")}%`)
          .is("eliminato_il", null).order("id", { ascending: false }).limit(1);
        const g = gia?.[0] as { id: number; numero: string | null; data: string } | undefined;
        if (g && onPronto && confirm(`Questa offerta sembra già convertita nel preventivo "${g.numero ?? ""}" del ${dataIt(g.data)}.\n\nOK = apri quello già fatto\nAnnulla = creane comunque uno nuovo`)) {
          onPronto(g.id);
          return;
        }
      }
      const parti: RigheOfferta[] = [];
      for (const [k, f] of fonti.entries()) {
        setStato(`Lettura offerta ${k + 1} di ${fonti.length}: ${f.nome}…`);
        let file = f.file;
        if (!file && f.offerta) {
          const { data, error } = await supabase.storage.from("progetti").download(f.offerta.percorso);
          if (error || !data) throw new Error(`PDF di "${f.nome}" non trovato: ${error?.message ?? ""}`);
          file = data;
        }
        parti.push(await righeDaPdf(file!, f.nome, setStato));
      }
      const righe = parti.flatMap((p) => p.righe).map((r, i) => ({ ...r, ordine: i }));
      const riassunto = `${righe.length} righe da ${parti.length === 1 ? "un'offerta" : `${parti.length} offerte`} (${parti.map((p) => p.rif).join("; ")}): `
        + `${parti.reduce((t, p) => t + p.magazzino, 0)} materiali già in magazzino, ${parti.reduce((t, p) => t + p.nuovi, 0)} creati nuovi, ${parti.reduce((t, p) => t + p.libere, 0)} voci senza codice come RAEE`;
      await registra("preventivo_da_fornitore", { offerte: parti.map((p) => p.rif), righe: righe.length, nuovi_materiali: parti.reduce((t, p) => t + p.nuovi, 0), aggiunte: !!onRighe });
      if (onRighe) { onRighe(righe, riassunto); return; }
      // Nuovo preventivo, salvato subito (così si può impaginare); poi si apre per modificarlo
      setStato("Salvataggio del preventivo…");
      const cfg = ARCHIVI.preventivi;
      const prima = fonti.find((f) => f.offerta)?.offerta;
      const testata = {
        data: dataIso(new Date()), stato: "Aperto", sconto: 0, iva: 0,
        numero: prima?.mail?.oggetto?.split("*")[1]?.trim() || `Da offerta ${parti[0].rif}`.trim(),
        cliente_id: clienteId ?? fonti.find((f) => f.offerta?.cliente_id)?.offerta?.cliente_id ?? null,
        note: `Importato dall'offerta ${fonti.map((f) => f.nome.replace(/\.pdf$/i, "")).join(", ")}: ${riassunto}. Prezzi: quelli dell'offerta + ricarico (le voci senza codice senza ricarico).`,
      };
      const { data: prev, error } = await supabase.from("preventivi").insert({ ...testata, ...cfg.calcolaTotali!(testata, righe) }).select("id").single();
      if (error || !prev) throw new Error("Preventivo: " + (error?.message ?? "salvataggio non riuscito"));
      const { error: e2 } = await supabase.from("righe_preventivo").insert(righe.map((r) => ({ ...r, preventivo_id: prev.id })));
      if (e2) throw new Error("Righe del preventivo: " + e2.message);
      onPronto?.(prev.id as number);
    } catch (e) {
      setStato("Errore: " + (e as Error).message);
      setInCorso(false);
    }
  };
  const convertiScelte = () => converti(scelte.map((id) => offerte!.find((x) => x.id === id)!).filter(Boolean).map((o) => ({ nome: o.nome_file, offerta: o })));
  const spunta = (id: number) => setScelte((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));

  return (
    <div className="velo" onMouseDown={onChiudi}>
      <div className="finestra finestra-stampa-conto" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">{onRighe ? "Aggiungi materiali da preventivi fornitori" : "Importa preventivo da fornitore"}
          <button type="button" className="chiudi" onClick={onChiudi}><X size={20} /></button>
        </div>
        <div className="finestra-corpo">
          <p className="piccolo">Spunta una o più offerte arrivate per mail (sezione <b>Preventivi fornitori</b>) o carica dei PDF: i materiali {onRighe ? "si aggiungono alle righe di questo preventivo" : "diventano le righe di un nuovo preventivo, che poi modifichi come un preventivo normale"}.</p>
          <div className="ipf-barra">
            <label className="ipf-cerca"><Search size={15} /><input type="search" placeholder="Cerca offerta o cliente…" value={cerca} onChange={(e) => setCerca(e.target.value)} /></label>
            <button type="button" className="btn grigio" disabled={inCorso} onClick={() => scegli.current?.click()}><Upload size={15} /> Carica PDF</button>
            <input ref={scegli} type="file" accept="application/pdf" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) converti(f.map((x) => ({ file: x, nome: x.name }))); }} />
          </div>
          {stato && <p className={stato.startsWith("Errore") || stato.startsWith("PDF") ? "errore" : "piccolo"}>{stato}</p>}
          {!offerte && <p className="piccolo">Caricamento…</p>}
          {offerte && !visibili.length && <p className="vuoto-linguetta">Nessuna offerta{cerca ? " trovata" : " arrivata per mail"}: usa "Carica PDF".</p>}
          {visibili.map((x) => (
            <label key={x.id} className={`sc-voce ipf-voce ${scelte.includes(x.id) ? "scelta" : ""}`}>
              <input type="checkbox" checked={scelte.includes(x.id)} disabled={inCorso} onChange={() => spunta(x.id)} />
              <FileStack size={18} />
              <span className="sc-testi"><b>{x.nome_file.replace(/\.pdf$/i, "")}</b>
                <span className="piccolo">{new Date(x.creato_il).toLocaleDateString("it-IT")} · {x.cliente?.nome ? `👤 ${x.cliente.nome}` : "senza cliente"}{clienteId && x.cliente_id === clienteId ? " · di questo cliente" : ""}</span></span>
            </label>
          ))}
        </div>
        <div className="finestra-piede">
          <span className="piccolo" style={{ flex: 1 }}>{scelte.length ? `${scelte.length} ${scelte.length === 1 ? "offerta scelta" : "offerte scelte"}` : "Spunta le offerte da convertire"}</span>
          <button type="button" className="btn grigio" onClick={onChiudi}>Chiudi</button>
          <button type="button" className="btn blu" disabled={!scelte.length || inCorso} onClick={convertiScelte}>
            {inCorso ? "Conversione…" : onRighe ? `Aggiungi al preventivo${scelte.length > 1 ? ` (${scelte.length})` : ""}` : `Converti${scelte.length > 1 ? ` ${scelte.length} offerte in un preventivo` : ""}`}
          </button>
        </div>
      </div>
    </div>
  );
}
