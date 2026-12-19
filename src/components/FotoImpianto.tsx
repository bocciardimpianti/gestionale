import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { X } from "lucide-react";
import { Miniatura, useUrlImmagine } from "./CampoImmagine";

// Linguetta "Foto" dell'impianto: le foto fatte nei rapportini di questo impianto (collegati all'impianto
// o da cui vengono i suoi materiali). Non si copiano: si vedono sempre aggiornate dai rapportini.

type RapportoFoto = { id: number; numero: string | null; data: string | null; foto1: string | null; foto2: string | null; foto3: string | null; foto4: string | null; foto_matricola: string | null };
const CAMPI_FOTO: { chiave: keyof RapportoFoto; nome: string }[] = [
  { chiave: "foto1", nome: "Foto" }, { chiave: "foto2", nome: "Foto 2" }, { chiave: "foto3", nome: "Foto 3" }, { chiave: "foto4", nome: "Foto 4" },
  { chiave: "foto_matricola", nome: "Matricola" },
];
const dataIt = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "");

export default function FotoImpianto({ impiantoId, onApriRapporto }: { impiantoId?: number; onApriRapporto?: (id: number) => void }) {
  const [rapporti, setRapporti] = useState<RapportoFoto[] | null>(null);
  const [errore, setErrore] = useState("");
  const [grande, setGrande] = useState<{ percorso: string; titolo: string } | null>(null);

  useEffect(() => {
    if (!impiantoId) return setRapporti([]);
    let attivo = true;
    (async () => {
      const sel = "id, numero, data, foto1, foto2, foto3, foto4, foto_matricola";
      const [diretti, daMateriali] = await Promise.all([
        supabase.from("rapporti").select(sel).eq("impianto_id", impiantoId).is("eliminato_il", null),
        supabase.from("materiali_impianto").select("rapporto_id").eq("impianto_id", impiantoId),
      ]);
      if (!attivo) return;
      if (diretti.error) return setErrore(diretti.error.message);
      const visti = new Set(((diretti.data ?? []) as RapportoFoto[]).map((r) => r.id));
      const altri = [...new Set(((daMateriali.data ?? []) as { rapporto_id: number | null }[]).map((m) => m.rapporto_id).filter((x): x is number => !!x && !visti.has(x)))];
      let piu: RapportoFoto[] = [];
      if (altri.length) {
        const { data } = await supabase.from("rapporti").select(sel).in("id", altri.slice(0, 300)).is("eliminato_il", null);
        piu = (data ?? []) as RapportoFoto[];
      }
      if (!attivo) return;
      const tutti = [...((diretti.data ?? []) as RapportoFoto[]), ...piu]
        .filter((r) => CAMPI_FOTO.some((c) => r[c.chiave]))
        .sort((a, b) => String(b.data ?? "").localeCompare(String(a.data ?? "")));
      setRapporti(tutti);
    })();
    return () => { attivo = false; };
  }, [impiantoId]);

  if (errore) return <p className="errore">{errore}</p>;
  if (!rapporti) return <p className="vuoto-linguetta">Caricamento delle foto…</p>;
  const quante = rapporti.reduce((n, r) => n + CAMPI_FOTO.filter((c) => r[c.chiave]).length, 0);
  if (!quante) return <p className="vuoto-linguetta">Nessuna foto: qui compaiono da sole le foto fatte nei rapportini di questo impianto.</p>;
  return (
    <div className="foto-impianto">
      <p className="piccolo">{quante} {quante === 1 ? "foto" : "foto"} dai rapportini di questo impianto (tocca una foto per vederla grande).</p>
      {rapporti.map((r) => (
        <div key={r.id} className="fi-gruppo">
          <div className="fi-testa">
            {onApriRapporto
              ? <button type="button" className="link" onClick={() => onApriRapporto(r.id)}>Rapportino n. {r.numero ?? "—"} del {dataIt(r.data)}</button>
              : <span>Rapportino n. {r.numero ?? "—"} del {dataIt(r.data)}</span>}
          </div>
          <div className="fi-griglia">
            {CAMPI_FOTO.filter((c) => r[c.chiave]).map((c) => (
              <figure key={c.chiave} className="fi-foto" onClick={() => setGrande({ percorso: String(r[c.chiave]), titolo: `${c.nome} · rapportino n. ${r.numero ?? "—"} del ${dataIt(r.data)}` })}>
                <Miniatura percorso={String(r[c.chiave])} archivio="rapporti" />
                <figcaption>{c.nome}</figcaption>
              </figure>
            ))}
          </div>
        </div>
      ))}
      {grande && <FotoGrande {...grande} onChiudi={() => setGrande(null)} />}
    </div>
  );
}

function FotoGrande({ percorso, titolo, onChiudi }: { percorso: string; titolo: string; onChiudi: () => void }) {
  const url = useUrlImmagine(percorso, "rapporti");
  return (
    <div className="velo fi-velo" onClick={onChiudi}>
      <div className="fi-grande" onClick={(e) => e.stopPropagation()}>
        <div className="fi-grande-testa"><span>{titolo}</span><button type="button" aria-label="Chiudi" onClick={onChiudi}><X size={20} /></button></div>
        {url ? <img src={url} alt={titolo} /> : <p className="piccolo">Caricamento…</p>}
      </div>
    </div>
  );
}
