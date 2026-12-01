import { useEffect, useRef, useState } from "react";
import { Check, ImageOff, Loader2, X } from "lucide-react";
import { registra, supabase } from "../supabase";
import { useAuth } from "../auth";
import { ARCHIVI } from "../archivi";
import { cercaProgressiva, ricercheMateriale, scaricaFoto, type Risultato } from "../fotoMateriali/ricerca";

// Materiali → Azioni → "Trova foto mancanti": il gestionale cerca da solo le foto dei materiali che non ce l'hanno
// (prima i più usati), tre materiali alla volta, e per ognuno propone le foto migliori. Un tocco su una foto la salva
// nel materiale; "Salta" lo lascia senza foto. Si va avanti a gruppi di 15.

type Mat = Record<string, unknown> & { id: number; descrizione: string };
type Stato = { foto: Risultato[] | null; fatto?: "salvata" | "saltato" | "eliminato"; scelta?: string; errore?: string; salvo?: boolean };
const PER_GRUPPO = 15;
// Servizi e voci generiche: non hanno una foto da cercare
const SENZA_FOTO = /^(ore |foro |manutenzione|imprevist|perdit|material[ei] vari|ferramenta|diritto|trasferta|manodopera)/i;

export default function TrovaFotoMancanti({ onChiudi, onFinito }: { onChiudi: () => void; onFinito: () => void }) {
  const [tutti, setTutti] = useState<Mat[] | null>(null);
  const [da, setDa] = useState(0);
  const [stati, setStati] = useState<Record<number, Stato>>({});
  const [salvate, setSalvate] = useState(0);
  const [errore, setErrore] = useState("");
  const chiuso = useRef(false);
  const { puo } = useAuth();
  // Materiale che non si usa: nel Cestino (si può ripristinare da Materiali → Azioni → Cestino)
  const elimina = async (m: Mat) => {
    if (!confirm(`Eliminare "${m.descrizione}"?\n\nVa nel Cestino, da dove si può ripristinare.`)) return;
    const { error } = await supabase.from("materiali").update({ eliminato_il: new Date().toISOString() }).eq("id", m.id);
    if (error) return setStati((s) => ({ ...s, [m.id]: { ...s[m.id], foto: s[m.id]?.foto ?? [], errore: error.message } }));
    setStati((s) => ({ ...s, [m.id]: { ...s[m.id], foto: s[m.id]?.foto ?? [], fatto: "eliminato" } }));
    await registra("materiali_eliminato", { id: m.id, nome: m.descrizione });
    setEliminati((n) => n + 1);
  };
  const [eliminati, setEliminati] = useState(0);

  useEffect(() => {
    chiuso.current = false;
    // I più usati prima: giacenza più negativa = più usato nei rapportini (come la vista "Senza foto")
    supabase.from("materiali").select("*").is("eliminato_il", null).is("foto", null).order("giacenza", { ascending: true }).limit(600)
      .then(({ data, error }) => {
        if (error) return setErrore(error.message);
        setTutti(((data ?? []) as Mat[]).filter((m) => String(m.descrizione ?? "").trim() && !SENZA_FOTO.test(String(m.descrizione))));
      });
    return () => { chiuso.current = true; };
  }, []);

  const gruppo = (tutti ?? []).slice(da, da + PER_GRUPPO);
  // Ricerca delle foto del gruppo, tre materiali alla volta; per ognuno bastano 6 foto delle ricerche più precise
  useEffect(() => {
    if (!gruppo.length) return;
    let attivo = true;
    const campo = ARCHIVI.materiali.campi.find((c) => c.chiave === "foto")!;
    const coda = gruppo.filter((m) => !stati[m.id]);
    const lavora = async () => {
      while (attivo && !chiuso.current && coda.length) {
        const m = coda.shift()!;
        setStati((s) => ({ ...s, [m.id]: s[m.id] ?? { foto: null } }));
        try {
          const ricerche = ricercheMateriale(campo.cercaFoto!(m), campo.cercaFotoSito?.(m));
          const foto = await cercaProgressiva(ricerche, () => {}, 6, () => !attivo || chiuso.current);
          if (attivo) setStati((s) => ({ ...s, [m.id]: { ...s[m.id], foto: foto.slice(0, 6) } }));
        } catch (e) {
          if (attivo) setStati((s) => ({ ...s, [m.id]: { ...s[m.id], foto: [], errore: (e as Error).message } }));
        }
      }
    };
    lavora(); lavora(); lavora();
    return () => { attivo = false; };
  }, [da, tutti]); // eslint-disable-line react-hooks/exhaustive-deps

  const usa = async (m: Mat, r: Risultato) => {
    setStati((s) => ({ ...s, [m.id]: { ...s[m.id], salvo: true, scelta: r.immagine, errore: "" } }));
    try {
      const foto = await scaricaFoto(r);
      const percorso = `${m.id}/foto-${Date.now()}.${foto.type === "image/png" ? "png" : "jpg"}`;
      const up = await supabase.storage.from("materiali").upload(percorso, foto, { contentType: foto.type || "image/jpeg" });
      if (up.error) throw new Error(up.error.message);
      const { error } = await supabase.from("materiali").update({ foto: percorso }).eq("id", m.id);
      if (error) throw new Error(error.message);
      setStati((s) => ({ ...s, [m.id]: { ...s[m.id], salvo: false, fatto: "salvata" } }));
      setSalvate((n) => n + 1);
    } catch (e) {
      setStati((s) => ({ ...s, [m.id]: { ...s[m.id], salvo: false, scelta: undefined, errore: (e as Error).message } }));
    }
  };
  const chiudi = async () => {
    chiuso.current = true;
    if (salvate) await registra("foto_materiali_trovate", { quante: salvate });
    if (salvate || eliminati) onFinito();
    onChiudi();
  };

  const fatti = gruppo.filter((m) => stati[m.id]?.fatto).length;
  return (
    <div className="velo" onMouseDown={chiudi}>
      <div className="finestra finestra-trova-foto" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo">Trova foto mancanti
          <button type="button" className="chiudi" onClick={chiudi}><X size={20} /></button>
        </div>
        <div className="finestra-corpo">
          <p className="piccolo">Materiali senza foto, prima i più usati. Il gestionale cerca da solo (prima con il codice del produttore, poi dal sito
            del fornitore): <b>tocca la foto giusta</b> per salvarla nel materiale, oppure <b>Salta</b>.</p>
          {errore && <p className="errore">{errore}</p>}
          {!tutti && !errore && <p className="piccolo">Caricamento dei materiali senza foto…</p>}
          {tutti && !tutti.length && <p className="vuoto-linguetta">Tutti i materiali hanno la foto. 👍</p>}
          {gruppo.map((m) => {
            const st = stati[m.id];
            return (
              <div key={m.id} className={`tf-materiale${st?.fatto ? ` ${st.fatto}` : ""}`}>
                <div className="tf-testa">
                  <span className="tf-descr"><b>{m.descrizione}</b>
                    <span className="piccolo">{[m.codice_interno, m.nome_articolo, m.fornitore1].filter(Boolean).join(" · ")}</span></span>
                  {st?.fatto === "salvata" && <span className="tf-ok"><Check size={15} /> Foto salvata</span>}
                  {st?.fatto === "saltato" && <span className="piccolo">Saltato</span>}
                  {st?.fatto === "eliminato" && <span className="piccolo">Eliminato (nel Cestino)</span>}
                  {!st?.fatto && puo("materiali", "eliminare") && <button type="button" className="btn rosso piccolo-btn" title="Materiale che non usi: va nel Cestino" onClick={() => elimina(m)}>Elimina</button>}
                  {!st?.fatto && <button type="button" className="btn grigio piccolo-btn" onClick={() => setStati((s) => ({ ...s, [m.id]: { ...s[m.id], foto: s[m.id]?.foto ?? [], fatto: "saltato" } }))}>Salta</button>}
                </div>
                {!st?.fatto && (
                  <div className="tf-foto">
                    {(!st || st.foto === null) && <span className="piccolo tf-attesa"><Loader2 size={15} className="gira" /> Cerco…</span>}
                    {st?.foto?.length === 0 && <span className="piccolo tf-attesa"><ImageOff size={15} /> Nessuna foto trovata{st.errore ? `: ${st.errore}` : ""}</span>}
                    {st?.foto?.map((r) => (
                      <button key={r.immagine} type="button" className={`tf-scelta${st.scelta === r.immagine ? " scelta" : ""}`} disabled={!!st.salvo} title={r.titolo} onClick={() => usa(m, r)}>
                        <img src={r.miniatura} alt="" referrerPolicy="no-referrer" loading="lazy" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).style.display = "none"; }} />
                        {st.scelta === r.immagine && st.salvo && <span className="tf-salvo"><Loader2 size={18} className="gira" /></span>}
                      </button>
                    ))}
                    {st?.errore && !!st.foto?.length && <span className="errore piccolo">{st.errore}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="finestra-piede">
          <span className="piccolo">{tutti ? `${Math.min(da + PER_GRUPPO, tutti.length)} di ${tutti.length} senza foto · ${salvate} foto salvate` : ""}{gruppo.length ? ` · ${fatti}/${gruppo.length} di questo gruppo` : ""}</span>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn grigio" onClick={chiudi}>Chiudi</button>
          {tutti && da + PER_GRUPPO < tutti.length && <button type="button" className="btn blu" onClick={() => setDa(da + PER_GRUPPO)}>Altri {PER_GRUPPO}</button>}
        </div>
      </div>
    </div>
  );
}
