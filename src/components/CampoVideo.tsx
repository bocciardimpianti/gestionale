import { useRef, useState } from "react";
import { FolderOpen, Trash2, Video } from "lucide-react";
import { useUrlImmagine } from "./CampoImmagine";

// Video nei rapportini (linguetta Dettaglio, script 0085): registrato col telefono o scelto dalla galleria.
// Limiti: 30 secondi e 50 MB (il limite dei file dell'archivio). Un video del telefono in Full HD di 30 secondi
// pesa circa 30-40 MB; in 4K supera i 50 MB, quindi va registrato in 1080p.
export const MAX_SECONDI_VIDEO = 30;
export const MAX_MB_VIDEO = 50;

/** Durata del video in secondi (null se il browser non la sa leggere) */
function durata(f: Blob): Promise<number | null> {
  return new Promise((ok) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(f);
    const fine = (d: number | null) => { URL.revokeObjectURL(url); ok(d); };
    v.preload = "metadata";
    v.muted = true;
    v.onloadedmetadata = () => {
      // Alcuni browser danno Infinity finché non si salta in fondo al video
      if (Number.isFinite(v.duration)) return fine(v.duration);
      v.ontimeupdate = () => { v.ontimeupdate = null; fine(Number.isFinite(v.duration) ? v.duration : null); };
      v.currentTime = 1e7;
    };
    v.onerror = () => fine(null);
    setTimeout(() => fine(null), 8000);
    v.src = url;
  });
}

export default function CampoVideo({ etichetta, valore, archivio, modificabile, onCambia }: {
  etichetta: string; valore: unknown; archivio: string; modificabile: boolean; onCambia: (v: Blob | null) => void;
}) {
  const url = useUrlImmagine(valore, archivio);
  const registraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const touch = typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
  const [avviso, setAvviso] = useState("");
  const [controllo, setControllo] = useState(false);

  const scelto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!f.type.startsWith("video/") && !/\.(mp4|mov|m4v|webm|3gp)$/i.test(f.name)) return setAvviso("Il file scelto non è un video.");
    setControllo(true);
    const d = await durata(f);
    setControllo(false);
    if (d != null && d > MAX_SECONDI_VIDEO + 0.5)
      return setAvviso(`Il video dura ${Math.round(d)} secondi: il massimo è ${MAX_SECONDI_VIDEO}. Taglialo dalla galleria del telefono (Modifica) o registrane uno più corto.`);
    if (f.size > MAX_MB_VIDEO * 1048576)
      return setAvviso(`Il video pesa ${Math.round(f.size / 1048576)} MB: il massimo è ${MAX_MB_VIDEO} MB. Registra in Full HD (1080p) invece che in 4K, oppure fallo più corto.`);
    setAvviso("");
    onCambia(f);
  };

  return (
    <div className="cornice cornice-immagine cornice-video">
      <label>{etichetta} <span className="limite-video">max {MAX_SECONDI_VIDEO} secondi</span></label>
      <div className="contenuto-immagine">
        {url ? <video src={url} controls playsInline preload="metadata" className="video-rapporto" /> : null}
        {modificabile && (
          <span className="comandi-immagine">
            {touch && <button type="button" className="con-testo" title={`Registra un video (max ${MAX_SECONDI_VIDEO} secondi)`} onClick={() => registraRef.current?.click()}><Video size={15} /> Registra</button>}
            <button type="button" className={touch ? "con-testo" : ""} title="Scegli un video" onClick={() => fileRef.current?.click()}><FolderOpen size={touch ? 15 : 14} />{touch ? " Galleria" : ""}</button>
            {!!valore && <button type="button" title="Elimina il video" onClick={() => confirm(`Eliminare ${etichetta.toLowerCase()}?`) && onCambia(null)}><Trash2 size={14} /></button>}
          </span>
        )}
        {controllo && <span className="suggerimento-foto">Controllo il video…</span>}
        {!controllo && avviso && <span className="suggerimento-foto errore">{avviso}</span>}
        {!controllo && !avviso && modificabile && !url && (
          <span className="suggerimento-foto">{touch ? "Registra un video o sceglilo dalla galleria" : "Scegli un video dal computer"} · massimo {MAX_SECONDI_VIDEO} secondi ({MAX_MB_VIDEO} MB)</span>
        )}
        {valore instanceof Blob && <span className="suggerimento-foto">Si carica quando salvi il rapportino.</span>}
      </div>
      <input ref={fileRef} type="file" accept="video/*" hidden onChange={scelto} />
      <input ref={registraRef} type="file" accept="video/*" capture="environment" hidden onChange={scelto} />
    </div>
  );
}
