import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileText, Search, X } from "lucide-react";
import { dataIt, supabase } from "../supabase";
import { COLORI_STATO, euro } from "./Griglia";

// Rapportino → "Rif. Preventivo": i preventivi del cliente con i dettagli (data, totale, stato, materiali);
// se ne spuntano uno o più e diventano il riferimento del rapportino (separati da "; ").

type Prev = { id: number; data: string; numero: string | null; totale: number | null; imponibile: number | null; prezzo_scontato?: number | null; stato: string | null; note: string | null; cliente?: { nome: string } | null };
type Riga = { descrizione: string | null; quantita: number | null; unita_misura: string | null; totale: number | null };

export type PreventivoScelto = Prev;
export const testoRiferimento = (p: Pick<Prev, "numero" | "data">) => `${p.numero ?? "Preventivo"} del ${dataIt(p.data)}`;
export const SEPARATORE_RIF = "; ";

export default function SceltaPreventivo({ clienteId, nomeCliente, attuale, onScelta, onChiudi }: {
  clienteId: number | null;
  nomeCliente: string;
  attuale: string;
  onScelta: (scelti: Prev[]) => void;
  onChiudi: () => void;
}) {
  const [tutti, setTutti] = useState(!clienteId);
  const [elenco, setElenco] = useState<Prev[] | null>(null);
  const [errore, setErrore] = useState("");
  const [cerca, setCerca] = useState("");
  const [aperto, setAperto] = useState<number | null>(null);
  const [righe, setRighe] = useState<Record<number, Riga[]>>({});
  // Preventivi spuntati (quelli già nel riferimento partono spuntati)
  const giaScelti = useMemo(() => attuale.split(SEPARATORE_RIF.trim()).map((x) => x.trim()).filter(Boolean), [attuale]);
  const [scelti, setScelti] = useState<Map<number, Prev>>(new Map());
  useEffect(() => {
    if (!elenco) return;
    setScelti((m) => (m.size ? m : new Map(elenco.filter((p) => giaScelti.includes(testoRiferimento(p))).map((p) => [p.id, p]))));
  }, [elenco, giaScelti]);
  const spunta = (p: Prev) => setScelti((m) => { const n = new Map(m); if (n.has(p.id)) n.delete(p.id); else n.set(p.id, p); return n; });
  const totaleScelti = [...scelti.values()].reduce((t, p) => t + Number(p.totale ?? p.imponibile ?? 0), 0);

  useEffect(() => {
    setElenco(null);
    let q = supabase.from("preventivi").select("id, data, numero, totale, imponibile, prezzo_scontato, stato, note, cliente:clienti(nome)").is("eliminato_il", null).order("data", { ascending: false }).limit(tutti ? 300 : 200);
    if (!tutti && clienteId) q = q.eq("cliente_id", clienteId);
    q.then(({ data, error }) => { if (error) setErrore(error.message); setElenco((data ?? []) as unknown as Prev[]); });
  }, [tutti, clienteId]);

  const visibili = useMemo(() => {
    const t = cerca.trim().toLowerCase();
    return (elenco ?? []).filter((p) => !t || [p.numero, p.cliente?.nome, p.note, dataIt(p.data)].some((x) => String(x ?? "").toLowerCase().includes(t)));
  }, [elenco, cerca]);

  const mostraRighe = async (id: number) => {
    setAperto(aperto === id ? null : id);
    if (righe[id]) return;
    const { data } = await supabase.from("righe_preventivo").select("descrizione, quantita, unita_misura, totale").eq("preventivo_id", id).order("ordine");
    setRighe((r) => ({ ...r, [id]: (data ?? []) as Riga[] }));
  };

  return (
    <div className="velo" onMouseDown={onChiudi}>
      <div className="finestra finestra-scelta-preventivo" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo"><FileText size={16} /> Preventivi {tutti ? "di tutti i clienti" : `di ${nomeCliente}`}
          <button type="button" className="chiudi" onClick={onChiudi}><X size={20} /></button>
        </div>
        <div className="finestra-corpo">
          <div className="sp-barra">
            <label className="sp-cerca"><Search size={15} /><input type="search" placeholder="Cerca oggetto, data, note…" value={cerca} onChange={(e) => setCerca(e.target.value)} /></label>
            {clienteId && <label className="piccolo"><input type="checkbox" checked={tutti} onChange={(e) => setTutti(e.target.checked)} /> Tutti i clienti</label>}
          </div>
          {!clienteId && <p className="piccolo">Nel rapportino non c'è ancora il cliente: vedi i preventivi di tutti i clienti.</p>}
          {errore && <p className="errore">{errore}</p>}
          {!elenco && <p className="piccolo">Caricamento…</p>}
          {elenco && !visibili.length && <p className="vuoto-linguetta">Nessun preventivo{cerca ? " trovato" : tutti ? "" : " per questo cliente"}.</p>}
          {visibili.map((p) => {
            const scelto = scelti.has(p.id);
            return (
              <div key={p.id} className={`sp-prev${scelto ? " scelto" : ""}`}>
                <div className="sp-testa">
                  <input type="checkbox" className="sp-spunta" checked={scelto} onChange={() => spunta(p)} aria-label="Scegli questo preventivo" />
                  <button type="button" className="sp-freccia" title="Mostra i materiali" onClick={() => mostraRighe(p.id)}>{aperto === p.id ? <ChevronDown size={18} /> : <ChevronRight size={18} />}</button>
                  <span className="sp-testi">
                    <b>{p.numero || "Preventivo"}</b>
                    <span className="piccolo">{dataIt(p.data)}{tutti && p.cliente?.nome ? ` · ${p.cliente.nome}` : ""}
                      {p.stato ? <> · <span className="quadratino" style={{ background: COLORI_STATO[p.stato] ?? "#999" }} /> {p.stato}</> : null}</span>
                    {p.note && <span className="piccolo sp-note">{p.note.slice(0, 160)}</span>}
                  </span>
                  <span className="sp-totale">{euro(p.totale ?? p.imponibile ?? 0) || "0,00 €"}</span>

                </div>
                {aperto === p.id && (
                  <div className="sp-righe">
                    {!righe[p.id] && <span className="piccolo">Caricamento…</span>}
                    {righe[p.id]?.length === 0 && <span className="piccolo">Nessun materiale.</span>}
                    {righe[p.id]?.map((r, i) => (
                      <div key={i} className="sp-riga"><span>{r.descrizione}</span><span className="piccolo">{Number(r.quantita ?? 0).toLocaleString("it-IT")} {r.unita_misura ?? ""}</span><span>{euro(r.totale ?? 0)}</span></div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="finestra-piede">
          <span className="piccolo">{scelti.size ? `${scelti.size} ${scelti.size === 1 ? "preventivo scelto" : "preventivi scelti"} · totale ${euro(totaleScelti) || "0,00 €"}` : "Spunta uno o più preventivi (▸ per vedere i materiali)"}</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn grigio" onClick={onChiudi}>Chiudi</button>
          <button type="button" className="btn blu" onClick={() => onScelta([...scelti.values()])}>{scelti.size ? `Conferma (${scelti.size})` : "Togli il riferimento"}</button>
        </div>
      </div>
    </div>
  );
}
