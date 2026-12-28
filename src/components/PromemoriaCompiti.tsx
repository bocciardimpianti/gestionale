import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { BellRing, ListTodo, X } from "lucide-react";
import { supabase } from "../supabase";
import { EVENTO_COMPITI, PESO_PRIORITA, quando, tipoDi, type Compito } from "../bacheca";

// In alto: pulsante della bacheca compiti con il numero di cose per me non lette o scadute.
// In basso: avviso che resta finché non si apre la bacheca (o si rimanda), per gli urgenti, gli scaduti e quelli in scadenza.
const RIMANDA = "bacheca-rimandato-fino";

export default function PromemoriaCompiti({ io }: { io: string }) {
  const [miei, setMiei] = useState<Compito[]>([]);
  const [visti, setVisti] = useState<Set<number>>(new Set());
  const [rimandato, setRimandato] = useState(() => Number(localStorage.getItem(RIMANDA) ?? 0));
  const naviga = useNavigate();
  const inBacheca = useLocation().pathname === "/s/bacheca";

  const carica = useCallback(async () => {
    if (!io) return;
    const { data, error } = await supabase.from("compiti").select("id, testo, tipo, priorita, scadenza, assegnati, creato_da, creato_il")
      .eq("stato", "aperto").is("eliminato_il", null)
      .or(`assegnati.cs.{${io}},and(assegnati.eq.{},creato_da.neq.${io})`).limit(300);
    if (error) return;
    const elenco = (data ?? []) as Compito[];
    const ids = elenco.map((c) => c.id);
    const { data: v } = ids.length ? await supabase.from("compiti_visti").select("compito_id").eq("utente", io).in("compito_id", ids) : { data: [] };
    setMiei(elenco);
    setVisti(new Set((v ?? []).map((x) => x.compito_id as number)));
  }, [io]);

  useEffect(() => {
    carica();
    const ogni = setInterval(carica, 120_000);
    window.addEventListener(EVENTO_COMPITI, carica);
    let t: number | undefined;
    const presto = () => { clearTimeout(t); t = window.setTimeout(carica, 800); };
    const canale = supabase.channel("promemoria-compiti")
      .on("postgres_changes", { event: "*", schema: "public", table: "compiti" }, presto)
      .subscribe();
    return () => { clearInterval(ogni); clearTimeout(t); window.removeEventListener(EVENTO_COMPITI, carica); supabase.removeChannel(canale); };
  }, [carica]);
  // Il rimando scade da solo
  useEffect(() => { const t = setInterval(() => setRimandato(Number(localStorage.getItem(RIMANDA) ?? 0)), 60_000); return () => clearInterval(t); }, []);

  const adesso = Date.now();
  const nonLetti = miei.filter((c) => !visti.has(c.id));
  const scaduti = miei.filter((c) => c.scadenza && new Date(c.scadenza).getTime() < adesso);
  const numero = new Set([...nonLetti, ...scaduti].map((c) => c.id)).size;
  // Cosa merita l'avviso in basso
  const importanti = miei.filter((c) => {
    const ms = c.scadenza ? new Date(c.scadenza).getTime() - adesso : Infinity;
    return ms < 60 * 60_000 || (!visti.has(c.id) && (c.priorita === "urgente" || c.priorita === "alta"));
  }).sort((a, b) => PESO_PRIORITA[a.priorita] - PESO_PRIORITA[b.priorita]);
  const mostraAvviso = !inBacheca && importanti.length > 0 && adesso > rimandato;

  const rimanda = () => { const fino = Date.now() + 30 * 60_000; localStorage.setItem(RIMANDA, String(fino)); setRimandato(fino); };

  return (
    <>
      <button className={`bc-alto ${numero ? "con-numero" : ""}`} title="Bacheca compiti: cose da fare per te" onClick={() => naviga("/s/bacheca")}>
        <ListTodo size={24} strokeWidth={1.5} />
        {numero > 0 && <span className={`bc-badge ${scaduti.length ? "rosso" : ""}`}>{numero}</span>}
      </button>
      {mostraAvviso && (
        <div className="bc-avviso" role="alert">
          <BellRing size={22} className="bc-campanella" />
          <div className="bc-avviso-testo">
            <b>{importanti.length === 1 ? "Hai una cosa importante da fare" : `Hai ${importanti.length} cose importanti da fare`}</b>
            {importanti.slice(0, 3).map((c) => {
              const q = c.scadenza ? quando(c.scadenza) : null;
              return <span key={c.id} className={q?.scaduto ? "rosso" : ""}>{tipoDi(c.tipo).icona} {c.testo.slice(0, 80)}{q ? ` — ${q.testo}` : c.priorita === "urgente" ? " — URGENTE" : ""}</span>;
            })}
          </div>
          <div className="bc-avviso-azioni">
            <button type="button" className="btn bc-apri" onClick={() => naviga(`/s/bacheca?apri=${importanti[0].id}`)}>Apri</button>
            <button type="button" className="link" onClick={rimanda}>Tra 30 min</button>
          </div>
          <button type="button" className="bc-x" aria-label="Rimanda" onClick={rimanda}><X size={16} /></button>
        </div>
      )}
    </>
  );
}
