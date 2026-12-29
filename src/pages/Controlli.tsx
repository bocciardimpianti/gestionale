import { useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, EyeOff, RefreshCw, ShieldCheck } from "lucide-react";
import { supabase } from "../supabase";
import { usePreferenza } from "../preferenze";

// Menu "Controlli": controlli incrociati su magazzino, DDT, rapportini e pagamenti (funzione controlli_gestionale, script 0098).
// Ogni controllo dice cosa non torna e apre il documento da sistemare. Le segnalazioni giuste ma volute si possono nascondere.

type Esito = { codice: string; gravita: "errore" | "attenzione" | "info"; titolo: string; dettaglio: string; sezione: string | null; record_id: number | null };

const CONTROLLI: { gruppo: string; codici: { codice: string; nome: string; spiega: string }[] }[] = [
  { gruppo: "📦 Magazzino e DDT", codici: [
    { codice: "doppi_spostamenti", nome: "Spostamenti contati due volte", spiega: "Resto del DDT spostato in magazzino sia dal rapportino sia a mano da Materiali per tecnico" },
    { codice: "oltre_ddt", nome: "Rapportini oltre il DDT", spiega: "Nei rapportini c'è più materiale di quanto arrivato con il DDT" },
    { codice: "giacenza_negativa", nome: "Giacenze negative", spiega: "Installato più di quanto risulta comprato" },
    { codice: "ddt_doppi", nome: "DDT caricati due volte", spiega: "Stesso fornitore e stesso numero DDT" },
    { codice: "ddt_totale", nome: "Totale del DDT diverso dalle righe", spiega: "Il totale non è la somma delle righe" },
    { codice: "ddt_avvisi_pdf", nome: "DDT letti dal PDF con avvisi", spiega: "Righe o totali letti dal PDF da ricontrollare (ultimi 4 mesi)" },
    { codice: "ddt_senza_materiale", nome: "Righe di DDT senza materiale", spiega: "Righe non collegate al magazzino (ultimi 6 mesi)" },
    { codice: "fermo_dal_tecnico", nome: "Materiale fermo da un tecnico", spiega: "Preso con un DDT da più di 30 giorni, non installato né spostato" },
  ] },
  { gruppo: "📝 Rapportini", codici: [
    { codice: "rapportino_incompleto", nome: "Rapportini incompleti", spiega: "Senza cliente, tecnico o ore (ultimi 12 mesi)" },
    { codice: "ore_senza_imponibile", nome: "Ore lavorate ma imponibile 0", spiega: "Senza la spunta \"azzera imponibile\"" },
    { codice: "orari_sovrapposti", nome: "Orari sovrapposti", spiega: "Stesso tecnico, stesso giorno, orari che si accavallano" },
    { codice: "materiale_prezzo_zero", nome: "Materiali a prezzo 0", spiega: "Materiali messi nel rapportino senza prezzo (ultimi 6 mesi)" },
    { codice: "pagata_data", nome: "Pagata e data di pagamento", spiega: "Pagato senza data, o data senza la spunta pagata" },
    { codice: "numeri_doppi", nome: "Numeri doppi", spiega: "Lo stesso numero usato da più rapportini" },
    { codice: "numeri_saltati", nome: "Numeri saltati", spiega: "Numeri mancanti tra gli ultimi 300" },
  ] },
  { gruppo: "💶 Soldi", codici: [
    { codice: "ddt_rate", nome: "DDT e rate nello scadenziario", spiega: "Pagamento a rate senza scadenze, o rate che non fanno il totale" },
    { codice: "scadenze_passate", nome: "Scadenze passate non pagate", spiega: "Rosse se scadute da più di 30 giorni" },
    { codice: "preventivo_senza_rapportino", nome: "Preventivi accettati senza rapportino", spiega: "Lavoro fatto e non fatturato?" },
  ] },
];

const chiaveEsito = (e: Esito) => `${e.codice}|${e.record_id ?? ""}|${e.titolo}|${e.dettaglio}`;
const PESO = { errore: 0, attenzione: 1, info: 2 };

export default function Controlli() {
  const [esiti, setEsiti] = useState<Esito[] | null>(null);
  const [errore, setErrore] = useState("");
  const [inCorso, setInCorso] = useState(false);
  const [quando, setQuando] = useState("");
  const [aperti, setAperti] = useState<Record<string, boolean>>({});
  const [nascosti, setNascosti] = usePreferenza<{ chiavi: string[] }>("controlli_nascosti", { chiavi: [] });
  const [mostraNascosti, setMostraNascosti] = useState(false);
  const elencoNascosti = new Set(nascosti.chiavi ?? []);

  const controlla = async () => {
    setInCorso(true); setErrore("");
    const { data, error } = await supabase.rpc("controlli_gestionale");
    setInCorso(false);
    if (error) return setErrore(/controlli_gestionale|schema cache/.test(error.message) ? "Esegui su Supabase lo script 0098_controlli.sql" : error.message);
    setEsiti((data ?? []) as Esito[]);
    setQuando(new Date().toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }));
  };
  useEffect(() => { controlla(); }, []);

  const visibili = (esiti ?? []).filter((e) => mostraNascosti || !elencoNascosti.has(chiaveEsito(e)));
  const di = (codice: string) => visibili.filter((e) => e.codice === codice).sort((a, b) => PESO[a.gravita] - PESO[b.gravita]);
  const conta = (g: Esito["gravita"]) => visibili.filter((e) => e.gravita === g).length;
  const quantiNascosti = (esiti ?? []).filter((e) => elencoNascosti.has(chiaveEsito(e))).length;
  const nascondi = (e: Esito) => setNascosti((n) => ({ chiavi: [...(n.chiavi ?? []).filter((k) => k !== chiaveEsito(e)), chiaveEsito(e)] }));
  const mostra = (e: Esito) => setNascosti((n) => ({ chiavi: (n.chiavi ?? []).filter((k) => k !== chiaveEsito(e)) }));

  return (
    <div className="pagina-controlli">
      <div className="testata"><h1><span className="icona-titolo"><ShieldCheck size={20} /></span>Controlli</h1></div>
      <div className="ctl-barra">
        <p className="piccolo">Controlli incrociati tra magazzino, DDT, rapportini e pagamenti. Tocca un controllo per vedere cosa non torna e apri il documento per sistemarlo.
          Se una segnalazione è giusta così, nascondila.</p>
        <button type="button" className="btn blu" disabled={inCorso} onClick={controlla}><RefreshCw size={16} className={inCorso ? "gira" : ""} /> {inCorso ? "Controllo…" : "Controlla adesso"}</button>
      </div>
      {errore && <p className="errore">{errore}</p>}
      {esiti && (
        <div className="ctl-riepilogo">
          <span className={`ctl-tessera errore${conta("errore") ? "" : " zero"}`}><b>{conta("errore")}</b> errori</span>
          <span className={`ctl-tessera attenzione${conta("attenzione") ? "" : " zero"}`}><b>{conta("attenzione")}</b> da controllare</span>
          <span className={`ctl-tessera info${conta("info") ? "" : " zero"}`}><b>{conta("info")}</b> avvisi</span>
          <span className="piccolo ctl-quando">Controllato alle {quando}
            {quantiNascosti > 0 && <> · <button type="button" className="link" onClick={() => setMostraNascosti((m) => !m)}>{mostraNascosti ? "Nascondi" : "Mostra"} i {quantiNascosti} nascosti</button></>}
          </span>
        </div>
      )}
      {!esiti && !errore && <p className="piccolo">Controllo in corso…</p>}
      {esiti && CONTROLLI.map((g) => (
        <section key={g.gruppo} className="ctl-gruppo">
          <h2>{g.gruppo}</h2>
          {g.codici.map((c) => {
            const elenco = di(c.codice);
            const peggio = elenco[0]?.gravita;
            const aperto = !!aperti[c.codice];
            return (
              <div key={c.codice} className={`ctl-controllo ${peggio ?? "ok"}`}>
                <button type="button" className="ctl-testa" disabled={!elenco.length} onClick={() => setAperti((a) => ({ ...a, [c.codice]: !aperto }))}>
                  {elenco.length ? (aperto ? <ChevronDown size={18} /> : <ChevronRight size={18} />) : <CheckCircle2 size={18} className="ctl-ok" />}
                  <span className="ctl-nome"><b>{c.nome}</b><small>{c.spiega}</small></span>
                  <span className={`ctl-conta ${peggio ?? "ok"}`}>{elenco.length ? (elenco.length >= 100 ? "100+" : elenco.length) : "✓"}</span>
                </button>
                {aperto && elenco.length > 0 && (
                  <ul className="ctl-elenco">
                    {elenco.map((e, j) => {
                      const nascosto = elencoNascosti.has(chiaveEsito(e));
                      return (
                        <li key={j} className={`${e.gravita}${nascosto ? " nascosto" : ""}`}>
                          <span className="ctl-voce"><b>{e.titolo}</b><span>{e.dettaglio}</span></span>
                          <span className="ctl-azioni">
                            {e.sezione && e.record_id && <a className="btn blu piccolo-btn" href={`#/s/${e.sezione}?apri=${e.record_id}`}>Apri</a>}
                            {nascosto
                              ? <button type="button" className="btn grigio piccolo-btn" onClick={() => mostra(e)}>Mostra</button>
                              : <button type="button" className="btn grigio piccolo-btn" title="È giusto così: non mostrarlo più" onClick={() => nascondi(e)}><EyeOff size={14} /> Nascondi</button>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
