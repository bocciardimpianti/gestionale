import { useEffect, useState } from "react";
import { ArrowLeft, Pencil, Search, Star, X } from "lucide-react";
import { dataIso, dataIt, supabase } from "../supabase";
import { useIndietroChiude } from "../telefono";
import { pulisciRicerca } from "../testo";
import { Miniatura } from "./CampoImmagine";
import { useFotoMateriali } from "../fotoMateriali";
import { TestoConTecnici } from "./NomeTecnico";
import { usePreferenza } from "../preferenze";

// "Aggiungi da DDT" nel rapportino: si sceglie un DDT di acquisto (del giorno o tra tutti),
// poi i suoi materiali da aggiungere con la quantità. I DDT presi dal tecnico del rapportino hanno il bordo rosso.

type Ddt = { id: number; data: string; numero_ddt: string | null; fornitore: string | null; tecnico_id: number | null; tecnico: string | null; righe: number; righe_prese?: number;
  materiali?: string[] | null }; // primi materiali del DDT, per riconoscerlo senza aprirlo (script 0090)
// quantita_presa / presa_in: quanto è già stato messo nei rapportini e in quali (script 0038)
type RigaDdt = { id: number; materiale_id: number | null; codice_barre: string | null; descrizione: string | null; unita_misura: string | null; quantita: number | null;
  quantita_presa?: number | null; presa_in?: string | null; in_magazzino?: number | null }; // in_magazzino: resto spostato in magazzino (script 0095)
// inMagazzino: quanto del resto del DDT va spostato in magazzino (il resto non scelto rimane sul DDT)
export type MaterialeDaDdt = { riga: RigaDdt; quantita: number; inMagazzino?: number };

const numero = (v: string) => Number(v.replace(",", "."));
const testoQ = (n: number) => String(Math.round(n * 1000) / 1000).replace(".", ",");
const presa = (r: RigaDdt) => Number(r.quantita_presa ?? 0);
const rimasta = (r: RigaDdt) => Math.max(0, Number(r.quantita ?? 1) - presa(r));
const tuttaPresa = (r: RigaDdt) => presa(r) > 0 && rimasta(r) <= 0;
const spostata = (r: RigaDdt) => Number(r.in_magazzino ?? 0);
const usata = (r: RigaDdt) => Math.max(0, presa(r) - spostata(r)); // messa nei rapportini
// Fornitore preferito: "MEF" trova anche "MEF s.r.l." e "SPA" anche "S.P.A." (maiuscole, punti, spazi e simboli non contano)
const semplice = (t: string) => t.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "");
// Per la ricerca sul server basta la parola più lunga del nome (poi si filtra qui sopra)
const parolaChiave = (t: string) => (t.match(/[\p{L}\p{N}]+/gu) ?? []).sort((a, b) => b.length - a.length)[0] ?? "";
const delFornitore = (d: Ddt, nome: string) => !!nome && semplice(d.fornitore ?? "").includes(semplice(nome));
const QUANTI_PREFERITI = 5;
// Sul pulsante il nome senza forma societaria: "PALAGINI PIERO & FIGLI S.P.A." → "PALAGINI PIERO & FIGLI"
const etichetta = (nome: string) => nome.replace(/[\s,]+(s\.?\s?r\.?\s?l\.?(s\.?)?|s\.?\s?p\.?\s?a\.?|s\.?\s?n\.?\s?c\.?|s\.?\s?a\.?\s?s\.?|s\.?\s?c\.?\s?a\.?\s?r\.?\s?l\.?)\s*$/i, "").trim() || nome;

export default function AggiungiDaDdt({ tecnicoId, data, onAggiungi, onChiudi }: {
  tecnicoId: number | null;
  data: string; // data del rapportino: i "DDT del giorno" sono quelli di questa data
  onAggiungi: (scelti: MaterialeDaDdt[]) => Promise<void> | void;
  onChiudi: () => void;
}) {
  const [vista, setVista] = useState<"giorno" | "tutti">("giorno");
  const [giorno, setGiorno] = useState(dataIso(data) ?? new Date().toISOString().slice(0, 10));
  const [cerca, setCerca] = useState("");
  const [ddt, setDdt] = useState<Ddt[] | null>(null);
  const [errore, setErrore] = useState("");
  const [aperto, setAperto] = useState<Ddt | null>(null);
  const [righe, setRighe] = useState<RigaDdt[] | null>(null);
  const [scelte, setScelte] = useState<Record<number, string>>({}); // id riga → quantità (presente = spuntata)
  const [inCorso, setInCorso] = useState(false);
  // Materiali presi solo in parte: cosa fare del resto (id riga → magazzino o rimane sul DDT)
  const [resti, setResti] = useState<Record<number, "magazzino" | "ddt"> | null>(null);
  // 5 pulsanti con i fornitori preferiti di ciascun utente (salvati nelle sue preferenze)
  const [pref, setPref] = usePreferenza<{ nomi: string[] }>("ddt_fornitori_preferiti", { nomi: [] });
  const preferiti = Array.from({ length: QUANTI_PREFERITI }, (_, j) => String(pref.nomi?.[j] ?? "").trim());
  const [fornitore, setFornitore] = useState(""); // preferito scelto ("" = tutti)
  const [modificaPref, setModificaPref] = useState(false);
  const [nomiFornitori, setNomiFornitori] = useState<string[]>([]);
  useIndietroChiude(true, onChiudi);
  const fotoDi = useFotoMateriali((righe ?? []).map((r) => r.materiale_id));
  // Indietro dal DDT aperto torna all'elenco dei DDT
  useIndietroChiude(!!aperto, () => setAperto(null));

  useEffect(() => {
    let attivo = true;
    setDdt(null); setErrore("");
    const t = setTimeout(async () => {
      // Con un fornitore preferito scelto e nessun testo, si cerca per il suo nome
      const testo = pulisciRicerca(cerca) || (fornitore ? parolaChiave(fornitore) : "");
      const { data: d, error } = await supabase.rpc("ddt_per_rapportino", vista === "giorno"
        ? { p_dal: giorno, p_al: giorno, p_cerca: null, p_limite: 200 }
        : { p_dal: null, p_al: null, p_cerca: testo || null, p_limite: fornitore ? 500 : 200 });
      if (!attivo) return;
      if (error) return setErrore(/ddt_per_rapportino/.test(error.message)
        ? "Esegui su Supabase lo script 0028_ddt_per_rapportino.sql" : error.message);
      const elenco = ((d ?? []) as Ddt[]).filter((x) => !fornitore || delFornitore(x, fornitore));
      // Nel giorno: prima i DDT presi dal tecnico del rapportino
      setDdt(vista === "giorno" && tecnicoId ? [...elenco].sort((a, b) => Number(b.tecnico_id === tecnicoId) - Number(a.tecnico_id === tecnicoId)) : elenco);
    }, vista === "tutti" ? 300 : 0);
    return () => { attivo = false; clearTimeout(t); };
  }, [vista, giorno, cerca, tecnicoId, fornitore]);

  // Nomi dei fornitori da proporre quando si scelgono i preferiti
  useEffect(() => {
    if (!modificaPref || nomiFornitori.length) return;
    supabase.from("fornitori").select("nome").order("nome").limit(3000).then(({ data }) => {
      const nomi = new Set<string>(((data ?? []) as { nome: string | null }[]).map((f) => String(f.nome ?? "").trim()).filter(Boolean));
      for (const x of ddt ?? []) if (x.fornitore) nomi.add(x.fornitore);
      setNomiFornitori([...nomi].sort((a, b) => a.localeCompare(b, "it")));
    });
  }, [modificaPref, nomiFornitori.length, ddt]);
  const cambiaPreferito = (j: number, nome: string) => {
    if (fornitore && preferiti[j] === fornitore) setFornitore("");
    setPref((p) => ({ ...p, nomi: Array.from({ length: QUANTI_PREFERITI }, (_, k) => (k === j ? nome : String(p.nomi?.[k] ?? ""))) }));
  };

  const apri = async (d: Ddt) => {
    setAperto(d); setRighe(null); setScelte({}); setResti(null);
    const { data: r, error } = await supabase.rpc("righe_ddt_per_rapportino", { p_ddt: d.id });
    if (error) { setErrore(error.message); return; }
    setRighe((r ?? []) as RigaDdt[]);
  };

  const spuntate = Object.entries(scelte).filter(([, q]) => numero(q) > 0);
  // Spuntati con meno di quanto rimane sul DDT: es. arrivati 250 m, usati 200 → 50 da decidere
  const parziali = (righe ?? []).filter((r) => scelte[r.id] !== undefined && numero(scelte[r.id]) > 0 && !tuttaPresa(r) && numero(scelte[r.id]) < rimasta(r) - 0.0005);
  // Più di quanto rimane sul DDT: si avvisa subito e si chiede conferma (si può volerlo fare comunque)
  const disponibile = (r: RigaDdt) => (tuttaPresa(r) ? 0 : rimasta(r));
  const supera = (r: RigaDdt) => scelte[r.id] !== undefined && numero(scelte[r.id]) > disponibile(r) + 0.0005;
  const avanti = () => {
    const oltre = (righe ?? []).filter(supera);
    if (oltre.length && !confirm(`Stai prendendo più di quello che rimane sul DDT:\n\n${oltre.map((r) => `• ${r.descrizione}: ${scelte[r.id]} ${r.unita_misura ?? ""} (sul DDT ne rimangono ${testoQ(disponibile(r))})`).join("\n")}\n\nAggiungerli comunque?`)) return;
    if (parziali.length && !resti) return setResti(Object.fromEntries(parziali.map((r) => [r.id, "ddt" as const])));
    aggiungi();
  };
  const aggiungi = async () => {
    if (!righe) return;
    setInCorso(true);
    try {
      await onAggiungi(spuntate.map(([id, q]) => {
        const r = righe.find((x) => x.id === Number(id))!;
        const resto = Math.max(0, rimasta(r) - numero(q));
        return { riga: r, quantita: numero(q), inMagazzino: resti?.[r.id] === "magazzino" && resto > 0 ? Math.round(resto * 1000) / 1000 : 0 };
      }));
      onChiudi();
    } catch (e) {
      setErrore((e as Error).message);
      setInCorso(false);
    }
  };

  return (
    <div className="velo" onMouseDown={onChiudi}>
      <div className="finestra finestra-da-ddt" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">
          {aperto ? <button type="button" className="indietro-ddt" aria-label="Torna ai DDT" onClick={() => setAperto(null)}><ArrowLeft size={20} /></button> : null}
          {aperto ? `${aperto.fornitore ?? "DDT"} – n. ${aperto.numero_ddt ?? ""}` : "Aggiungi da DDT"}
          <button type="button" className="chiudi" onClick={onChiudi}><X size={20} /></button>
        </div>
        <div className="finestra-corpo">
          {!aperto ? (
            <>
              <div className="scelta-vista-ddt">
                <button type="button" className={vista === "giorno" ? "attiva" : ""} onClick={() => setVista("giorno")}>DDT del giorno</button>
                <button type="button" className={vista === "tutti" ? "attiva" : ""} onClick={() => setVista("tutti")}>Tutti i DDT</button>
              </div>
              <div className="preferiti-ddt">
                {preferiti.map((nome, j) => nome ? (
                  <button type="button" key={j} className={fornitore === nome ? "attivo" : ""} title={fornitore === nome ? "Tocca di nuovo per vedere tutti i fornitori" : `Solo i DDT di ${nome}`}
                    onClick={() => setFornitore(fornitore === nome ? "" : nome)}><Star size={13} /><span className="nome">{etichetta(nome)}</span></button>
                ) : (
                  <button type="button" key={j} className="vuoto" title="Scegli un fornitore preferito" onClick={() => setModificaPref(true)}>+ Fornitore</button>
                ))}
                <button type="button" className={`modifica${modificaPref ? " attivo" : ""}`} aria-label="Scegli i fornitori preferiti" title="Scegli i fornitori preferiti"
                  onClick={() => setModificaPref((m) => !m)}><Pencil size={15} /></button>
              </div>
              {modificaPref && (
                <div className="modifica-preferiti-ddt">
                  <p className="piccolo">I tuoi 5 fornitori preferiti: scrivi le prime lettere e scegli dall'elenco. Valgono solo per te.</p>
                  {preferiti.map((nome, j) => (
                    <label key={j}><span>{j + 1}</span>
                      <input list="elenco-fornitori-ddt" value={String(pref.nomi?.[j] ?? "")} placeholder="Nessuno" onChange={(e) => cambiaPreferito(j, e.target.value)} />
                      {!!nome && <button type="button" className="togli" aria-label="Togli" onClick={() => cambiaPreferito(j, "")}><X size={15} /></button>}
                    </label>
                  ))}
                  <datalist id="elenco-fornitori-ddt">{nomiFornitori.map((n) => <option key={n} value={n} />)}</datalist>
                  <button type="button" className="btn blu" onClick={() => setModificaPref(false)}>Fatto</button>
                </div>
              )}
              {vista === "giorno" ? (
                <label className="giorno-ddt">Giorno <input type="date" value={giorno} onChange={(e) => e.target.value && setGiorno(e.target.value)} /></label>
              ) : (
                <div className="cerca-ddt"><Search size={16} /><input value={cerca} onChange={(e) => setCerca(e.target.value)} placeholder="Fornitore, numero, tecnico o materiale…" /></div>
              )}
              {tecnicoId ? <p className="piccolo legenda-ddt"><span className="campione-mio" /> DDT presi dal tecnico del rapportino</p> : null}
              {errore && <p className="errore">{errore}</p>}
              {!ddt && !errore && <p className="piccolo">Caricamento…</p>}
              {ddt && !ddt.length && <p className="vuoto-linguetta">{vista === "giorno" ? `Nessun DDT${fornitore ? ` di ${fornitore}` : ""} del ${dataIt(giorno)}.` : `Nessun DDT${fornitore ? ` di ${fornitore}` : ""} trovato.`}</p>}
              <div className="elenco-ddt">
                {ddt?.map((d) => (
                  <button type="button" key={d.id} className={`carta-ddt${tecnicoId && d.tecnico_id === tecnicoId ? " mio" : ""}${d.materiali?.length ? " con-anteprima" : ""}`} onClick={() => apri(d)}>
                    <span className="carta-ddt-info">
                      <b>{d.fornitore ?? "(fornitore?)"}</b>
                      <span>DDT n. {d.numero_ddt ?? "—"} del {dataIt(d.data)} · {d.righe} {d.righe === 1 ? "materiale" : "materiali"}</span>
                      {!!d.righe_prese && <span className={`gia-inserito${d.righe_prese >= d.righe ? "" : " in-parte"}`}>{d.righe_prese >= d.righe ? "✓ Tutti già inseriti nei rapportini" : `${d.righe_prese} di ${d.righe} già inseriti`}</span>}
                      {d.tecnico && <span className="cella-tecnico">{d.tecnico}</span>}
                    </span>
                    {!!d.materiali?.length && (
                      <span className="anteprima-ddt" title={d.materiali.join("\n")}>
                        {d.materiali.slice(0, 3).map((m, j) => <span key={j}>{m}</span>)}
                        {d.righe > Math.min(3, d.materiali.length) && <span className="altri">+ altri {d.righe - Math.min(3, d.materiali.length)}</span>}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              {errore && <p className="errore">{errore}</p>}
              {!righe && !errore && <p className="piccolo">Caricamento dei materiali…</p>}
              {righe && !righe.length && <p className="vuoto-linguetta">Questo DDT non ha materiali.</p>}
              {resti && (
                <div className="resti-ddt">
                  <p><b>Non hai preso tutto.</b> Cosa fai di quello che rimane?</p>
                  {parziali.map((r) => {
                    const resto = rimasta(r) - numero(scelte[r.id]);
                    const um = r.unita_misura ?? "";
                    return (
                      <div key={r.id} className="resto-ddt">
                        <div className="resto-conto">
                          <b>{r.descrizione}</b>
                          <span>Sul DDT {testoQ(rimasta(r))} {um} · nel rapportino <b>{scelte[r.id]} {um}</b> · rimangono <b>{testoQ(resto)} {um}</b></span>
                        </div>
                        <div className="resto-scelta">
                          <button type="button" className={resti[r.id] === "ddt" ? "attiva" : ""} onClick={() => setResti({ ...resti, [r.id]: "ddt" })}>
                            📌 Lasciali sul DDT<small>per un altro lavoro: li ritrovi qui</small></button>
                          {!!r.materiale_id && <button type="button" className={resti[r.id] === "magazzino" ? "attiva" : ""} onClick={() => setResti({ ...resti, [r.id]: "magazzino" })}>
                            📦 Spostali in magazzino<small>il DDT risulta chiuso per questo materiale</small></button>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {!resti && righe && righe.length > 0 && (
                <label className="tutti-ddt">
                  <input type="checkbox" checked={spuntate.length === righe.length}
                    onChange={(e) => setScelte(e.target.checked ? Object.fromEntries(righe.filter((r) => !tuttaPresa(r)).map((r) => [r.id, testoQ(rimasta(r))])) : {})} />
                  Seleziona tutti{righe.some(tuttaPresa) ? " (tranne quelli già inseriti)" : ""}
                </label>
              )}
              {!resti && <div className="righe-ddt">
                {righe?.map((r) => {
                  const q = scelte[r.id];
                  return (
                    <div key={r.id} className={`riga-ddt${q !== undefined ? " scelta" : ""}${tuttaPresa(r) ? " gia-presa" : ""}`}>
                      <label>
                        <input type="checkbox" checked={q !== undefined} onChange={(e) => {
                          // Già messo in un altro rapportino: si chiede conferma prima di prenderlo di nuovo
                          if (e.target.checked && tuttaPresa(r) && !confirm(`"${r.descrizione}" è già stato inserito in: ${r.presa_in}.\n\nAggiungerlo comunque a questo rapportino?`)) return;
                          setScelte((s) => {
                            const n = { ...s };
                            if (e.target.checked) n[r.id] = testoQ(tuttaPresa(r) ? Number(r.quantita ?? 1) : rimasta(r)); else delete n[r.id];
                            return n;
                          });
                        }} />
                        <span className="riga-telefono-foto">{fotoDi(r.materiale_id) ? <Miniatura percorso={fotoDi(r.materiale_id)!} archivio="materiali" /> : null}</span>
                        <span>
                          {r.descrizione}{!r.materiale_id && <span className="piccolo"> (non in magazzino: riga libera)</span>}
                          {presa(r) > 0 && (
                            <span className={`gia-inserito${tuttaPresa(r) ? "" : " in-parte"}`}>
                              {tuttaPresa(r) ? "✓ Già inserito" : `Usati ${testoQ(usata(r))} su ${testoQ(Number(r.quantita ?? 0))}`}: <TestoConTecnici testo={r.presa_in ?? ""} />
                            </span>
                          )}
                          {presa(r) > 0 && !tuttaPresa(r) && <span className="resto-sul-ddt">📌 Rimangono {testoQ(rimasta(r))} {r.unita_misura ?? ""} sul DDT</span>}
                        </span>
                      </label>
                      <span className={`quantita-ddt${supera(r) ? " supera" : ""}`}>
                        {supera(r) && <span className="avviso-supera">⚠ Ne rimangono {testoQ(disponibile(r))}</span>}
                        <input type="text" inputMode="decimal" aria-label="Quantità" value={q ?? testoQ(presa(r) > 0 && !tuttaPresa(r) ? rimasta(r) : Number(r.quantita ?? 0))}
                          onChange={(e) => setScelte((s) => ({ ...s, [r.id]: e.target.value.replace(/[^0-9.,]/g, "") }))} />
                        <span>{r.unita_misura}</span>
                      </span>
                    </div>
                  );
                })}
              </div>}
            </>
          )}
        </div>
        <div className="finestra-piede">
          <button type="button" className="btn grigio" onClick={resti ? () => setResti(null) : aperto ? () => setAperto(null) : onChiudi}>{resti ? "Indietro" : aperto ? "Altri DDT" : "Chiudi"}</button>
          <span style={{ flex: 1 }} />
          {aperto && (
            <button type="button" className="btn blu" disabled={!spuntate.length || inCorso} onClick={resti ? aggiungi : avanti}>
              {inCorso ? "Aggiunta…" : resti ? "Conferma e aggiungi" : `Aggiungi ${spuntate.length || ""} ${spuntate.length === 1 ? "materiale" : "materiali"}`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
