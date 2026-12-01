import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Search, Sparkles, Trash2 } from "lucide-react";
import { cercaProgressiva, dominio, ricercheMateriale, scaricaFoto, type DatiFoto, type Risultato } from "../fotoMateriali/ricerca";
import { ricercheFoto } from "../testoFoto";

// Foto automatica: cerca su internet (funzione server "cerca-foto") e propone le foto appena arrivano:
// prima quelle trovate con il codice del produttore, poi dal sito del fornitore, poi con le parole.
// "Usa questa" (o doppio tocco su una miniatura) la scarica, la riduce e la mette nel materiale.

// Nella vista "Senza foto": se attivo, la proposta si apre da sola anche sul materiale successivo
const nomeSito = (x: string) => ({ "lelettrica.it": "L'Elettrica", "cllat.it": "CLLAT", "mefsrl.it": "MEF" } as Record<string, string>)[x] ?? x;
let proponiAncheAlSuccessivo = false;
export const proponiSubito = () => proponiAncheAlSuccessivo;

export default function PropostaFoto({ testo, sito, onScelta, onChiudi, fotoVeloce, onElimina }: {
  testo: string;
  // Sito del fornitore dove cercare per primo (le sue foto vengono prima delle altre)
  sito?: DatiFoto;
  onScelta: (b: Blob) => void;
  onChiudi: () => void;
  fotoVeloce?: boolean;
  // Materiale che non si usa: lo sposta nel cestino (chiede conferma)
  onElimina?: () => void;
}) {
  const [ricerca, setRicerca] = useState(testo);
  const [risultati, setRisultati] = useState<Risultato[] | null>(null);
  const [indice, setIndice] = useState(0);
  const [errore, setErrore] = useState("");
  const [scarico, setScarico] = useState(false);
  const [continua, setContinua] = useState(proponiAncheAlSuccessivo);
  // Foto che non si caricano nell'anteprima: si saltano
  const [rotte, setRotte] = useState<Set<string>>(new Set());
  const [nota, setNota] = useState("");
  const [notaSito, setNotaSito] = useState("");

  // Ricerca in corso: se ne parte un'altra, la vecchia smette di aggiornare
  const giro = useRef(0);
  const [inCorso, setInCorso] = useState(false);
  const cerca = async (t: string) => {
    const mio = ++giro.current;
    setRisultati(null); setErrore(""); setIndice(0); setRotte(new Set()); setInCorso(true);
    const { preferisci, nota: n } = ricercheFoto(t);
    setNota(n);
    // Testo cambiato a mano: i codici del produttore restano, il resto si cerca con il testo nuovo
    const ricerche = ricercheMateriale(t, sito);
    const codici = sito?.codici ?? [];
    setNotaSito([codici.length ? `Cerco prima il codice ${codici.join(" / ")}` : "", sito?.siti.length ? `poi sul sito di ${sito.siti.map(nomeSito).join(" e ")}` : ""].filter(Boolean).join(", "));
    try {
      await cercaProgressiva(ricerche, (r, finito) => {
        if (giro.current !== mio) return;
        // Tra le foto trovate con le parole, prima quelle che nel titolo citano la variante giusta (es. colore)
        const ordinate = preferisci ? [...r.filter((x) => preferisci.test(x.titolo)), ...r.filter((x) => !preferisci.test(x.titolo))] : r;
        setRisultati(ordinate);
        if (finito) { setInCorso(false); if (!r.length) setErrore("Nessuna foto trovata: prova a cambiare le parole della ricerca"); }
      }, Infinity, () => giro.current !== mio);
    } catch (e) {
      if (giro.current === mio) { setRisultati([]); setErrore((e as Error).message); setInCorso(false); }
    }
  };
  useEffect(() => { cerca(testo); }, [testo]); // eslint-disable-line react-hooks/exhaustive-deps

  const validi = (risultati ?? []).filter((r) => !rotte.has(r.immagine));
  const attuale = validi[Math.min(indice, validi.length - 1)];

  const usa = async (r: Risultato) => {
    setScarico(true); setErrore("");
    try {
      const foto = await scaricaFoto(r);
      proponiAncheAlSuccessivo = !!fotoVeloce && continua;
      setScarico(false);
      onScelta(foto);
    } catch (e) {
      setScarico(false);
      setErrore((e as Error).message || "Questa foto non si riesce a scaricare: scegline un'altra");
    }
  };

  const chiudi = () => { proponiAncheAlSuccessivo = false; onChiudi(); };

  return (
    <div className="velo" onMouseDown={(e) => { e.stopPropagation(); chiudi(); }}>
      <div className="finestra finestra-proposta-foto" onMouseDown={(e) => e.stopPropagation()}>
        <div className="finestra-titolo"><Sparkles size={16} /> Foto proposta<button type="button" className="chiudi" onClick={chiudi}>×</button></div>
        <div className="finestra-corpo">
          <form className="ricerca-proposta" onSubmit={(e) => { e.preventDefault(); cerca(ricerca); }}>
            <input value={ricerca} onChange={(e) => setRicerca(e.target.value)} aria-label="Testo della ricerca" />
            <button type="submit" className="btn grigio"><Search size={14} /> Cerca</button>
          </form>
          {nota && <p className="piccolo nota-ricerca">Cerco anche con: <b>{nota}</b></p>}
          {notaSito && <p className="piccolo nota-ricerca">{notaSito}</p>}
          {(!risultati || (inCorso && !risultati.length)) && <p className="piccolo attesa-foto">Cerco le foto…</p>}
          {inCorso && !!risultati?.length && <p className="piccolo attesa-foto">Ne arrivano altre…</p>}
          {attuale && (
            <>
              <div className="foto-proposta">
                <button type="button" className="freccia" disabled={indice === 0} onClick={() => setIndice(indice - 1)} aria-label="Foto precedente"><ChevronLeft size={26} /></button>
                <img key={attuale.immagine} src={attuale.immagine} alt={attuale.titolo} referrerPolicy="no-referrer"
                  onError={(e) => {
                    // Anteprima grande non disponibile: si mostra la miniatura, e se manca anche quella si salta
                    const img = e.currentTarget;
                    if (!img.dataset.ripiego && attuale.miniatura && attuale.miniatura !== attuale.immagine) { img.dataset.ripiego = "1"; img.src = attuale.miniatura; }
                    else setRotte((s) => new Set(s).add(attuale.immagine));
                  }} />
                <button type="button" className="freccia" disabled={indice >= validi.length - 1} onClick={() => setIndice(indice + 1)} aria-label="Foto successiva"><ChevronRight size={26} /></button>
              </div>
              <div className="info-proposta piccolo">
                {indice + 1} di {validi.length} · {dominio(attuale.fonte) || dominio(attuale.immagine)}
                {attuale.larghezza ? ` · ${attuale.larghezza}×${attuale.altezza}` : ""}
                {attuale.titolo ? <> · <span title={attuale.titolo}>{attuale.titolo.slice(0, 70)}</span></> : null}
              </div>
              <div className="griglia-proposte">
                {validi.map((r, i) => (
                  <button type="button" key={r.immagine} className={i === indice ? "scelta" : ""} title="Tocca per vederla, doppio tocco per usarla"
                    onClick={() => setIndice(i)} onDoubleClick={() => usa(r)}>
                    <img src={r.miniatura} alt="" referrerPolicy="no-referrer" loading="lazy" onError={(e) => { (e.currentTarget.parentElement as HTMLElement).style.display = "none"; }} />
                  </button>
                ))}
              </div>
            </>
          )}
          {errore && <p className="errore">{errore}</p>}
        </div>
        <div className="finestra-piede">
          {onElimina && <button type="button" className="btn rosso elimina-materiale" title="Materiale che non usi: va nel Cestino (si può ripristinare)" onClick={onElimina}><Trash2 size={15} /> Elimina materiale</button>}
          {fotoVeloce && <label className="piccolo riga-continua"><input type="checkbox" checked={continua} onChange={(e) => setContinua(e.target.checked)} /> Proponi subito anche per il materiale successivo</label>}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn grigio" disabled={!attuale || indice >= validi.length - 1} onClick={() => setIndice(indice + 1)}>Un'altra <ChevronRight size={15} /></button>
          <button type="button" className="btn blu" disabled={!attuale || scarico} onClick={() => attuale && usa(attuale)}>
            <Check size={16} /> {scarico ? "Scarico…" : "Usa questa"}
          </button>
        </div>
      </div>
    </div>
  );
}
