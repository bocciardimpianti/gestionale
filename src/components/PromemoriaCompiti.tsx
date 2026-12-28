import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { BellRing, Check, ChevronDown, Plus, X } from "lucide-react";
import { supabase } from "../supabase";
import { EVENTO_COMPITI, PESO_PRIORITA, avvisaCompito, quando, tipoDi, type Compito } from "../bacheca";

// In alto, accanto all'avviso dei preventivi: tendina "Compiti" con le cose da fare per me (numero dei non letti o scaduti);
// si segnano fatte da lì o si apre il compito nella bacheca.
// In basso: avviso che resta finché non si apre la bacheca (o si rimanda), per gli urgenti, gli scaduti e quelli in scadenza.
const RIMANDA = "bacheca-rimandato-fino";

export default function PromemoriaCompiti({ io }: { io: string }) {
  const [miei, setMiei] = useState<Compito[]>([]);
  const [visti, setVisti] = useState<Set<number>>(new Set());
  const [rimandato, setRimandato] = useState(() => Number(localStorage.getItem(RIMANDA) ?? 0));
  const naviga = useNavigate();
  const [aperta, setAperta] = useState(false);
  const [pos, setPos] = useState({ top: 60, right: 8 });
  const rifPulsante = useRef<HTMLButtonElement>(null);
  const rifTendina = useRef<HTMLDivElement>(null);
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

  const ordinati = [...miei].sort((a, b) => {
    const sa = a.scadenza && new Date(a.scadenza).getTime() < adesso ? 0 : 1, sb = b.scadenza && new Date(b.scadenza).getTime() < adesso ? 0 : 1;
    if (sa !== sb) return sa - sb;
    if (PESO_PRIORITA[a.priorita] !== PESO_PRIORITA[b.priorita]) return PESO_PRIORITA[a.priorita] - PESO_PRIORITA[b.priorita];
    if (a.scadenza && b.scadenza) return a.scadenza.localeCompare(b.scadenza);
    if (a.scadenza || b.scadenza) return a.scadenza ? -1 : 1;
    return b.creato_il.localeCompare(a.creato_il);
  });

  // La tendina si apre sotto il pulsante e si chiude toccando fuori, con Esc o cambiando pagina
  const apriChiudi = () => {
    const r = rifPulsante.current?.getBoundingClientRect();
    // Sul telefono la tendina prende tutta la larghezza; altrimenti si allinea al pulsante senza uscire dallo schermo
    if (r) setPos({ top: r.bottom + 6, right: window.innerWidth < 600 ? 8 : Math.max(8, Math.min(window.innerWidth - r.right, window.innerWidth - 428)) });
    setAperta((a) => !a);
  };
  const percorsoAttuale = useLocation().pathname;
  useEffect(() => { setAperta(false); }, [percorsoAttuale]);
  useEffect(() => {
    if (!aperta) return;
    const fuori = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!rifTendina.current?.contains(t) && !rifPulsante.current?.contains(t)) setAperta(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAperta(false); };
    document.addEventListener("pointerdown", fuori);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", fuori); document.removeEventListener("keydown", esc); };
  }, [aperta]);

  const segnaFatto = async (c: Compito) => {
    setMiei((x) => x.filter((y) => y.id !== c.id));
    const { error } = await supabase.from("compiti").update({ stato: "fatto" }).eq("id", c.id);
    if (error) { alert(error.message); carica(); return; }
    avvisaCompito(c.id, "fatto");
    window.dispatchEvent(new Event(EVENTO_COMPITI));
  };

  const rimanda = () => { const fino = Date.now() + 30 * 60_000; localStorage.setItem(RIMANDA, String(fino)); setRimandato(fino); };

  return (
    <>
      <button ref={rifPulsante} className={`bc-tendina-pulsante ${numero ? "con-numero" : ""} ${scaduti.length ? "rosso" : ""}`} data-n={`📋 ${miei.length}`}
        title="Le tue cose da fare" aria-expanded={aperta} onClick={apriChiudi}>
        {numero > 0 && <span className="avviso-pallino" />}📋 {miei.length} {miei.length === 1 ? "compito" : "compiti"}<ChevronDown size={14} />
      </button>
      {aperta && createPortal(
        <div ref={rifTendina} className="bc-tendina" style={{ top: pos.top, right: pos.right }}>
          <div className="bc-tendina-testa">
            <b>Da fare per te</b>
            <span className="piccolo">{nonLetti.length ? `${nonLetti.length} da leggere` : ""}{nonLetti.length && scaduti.length ? " · " : ""}{scaduti.length ? `${scaduti.length} scaduti` : ""}</span>
          </div>
          <div className="bc-tendina-elenco">
            {!ordinati.length && <p className="bc-vuoto">Niente da fare per te. 👍</p>}
            {ordinati.map((c) => {
              const q = c.scadenza ? quando(c.scadenza) : null;
              return (
                <div key={c.id} className={`bc-tendina-riga pr-${c.priorita} ${q?.scaduto ? "scaduto" : ""} ${visti.has(c.id) ? "" : "nuovo"}`}>
                  <button type="button" className="bc-tendina-apri" onClick={() => { setAperta(false); naviga(`/s/bacheca?apri=${c.id}`); }}>
                    <span className="bc-mini-tipo">{tipoDi(c.tipo).icona} {tipoDi(c.tipo).etichetta}</span>
                    <span>{c.testo}</span>
                    <span className="piccolo">{!visti.has(c.id) && <b className="bc-nuovo-et">NUOVO </b>}{q ? <span className={q.scaduto ? "rosso" : q.vicino ? "giallo" : ""}>⏰ {q.testo}</span> : c.priorita === "urgente" ? "URGENTE" : ""}</span>
                  </button>
                  <button type="button" className="bc-tendina-fatto" title="Segna fatto" aria-label="Segna fatto" onClick={() => segnaFatto(c)}><Check size={16} /></button>
                </div>
              );
            })}
          </div>
          <div className="bc-tendina-piede">
            <button type="button" className="link" onClick={() => { setAperta(false); naviga("/s/bacheca"); }}>Apri la bacheca</button>
            <button type="button" className="btn blu" onClick={() => { setAperta(false); naviga("/s/bacheca"); }}><Plus size={15} /> Nuovo compito</button>
          </div>
        </div>,
        document.body,
      )}
      {mostraAvviso && (
        <div className="bc-avviso" role="alert">
          <BellRing size={22} className="bc-campanella" />
          <div className="bc-avviso-testo">
            <b>{importanti.length === 1 ? "Hai una cosa importante da fare" : `Hai ${importanti.length} cose importanti da fare`}</b>
            {importanti.slice(0, 3).map((c) => {
              const q = c.scadenza ? quando(c.scadenza) : null;
              return <span key={c.id} className={q?.scaduto ? "rosso" : ""}>{tipoDi(c.tipo).icona} {tipoDi(c.tipo).etichetta}: {c.testo.slice(0, 80)}{q ? ` — ${q.testo}` : c.priorita === "urgente" ? " — URGENTE" : ""}</span>;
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
