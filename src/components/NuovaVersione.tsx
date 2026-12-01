import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

// App su telefono e tablet (installata o lasciata aperta per giorni): controlla se è stata pubblicata una versione
// nuova del gestionale. Se non c'è nessuna scheda aperta si ricarica da sola quando l'app torna in primo piano,
// altrimenti compare un avviso con "Aggiorna" (così non si perde niente di non salvato).

const scriptAttuale = () => (document.querySelector('script[type="module"][src*="assets/"]') as HTMLScriptElement | null)?.src.split("/assets/")[1] ?? "";

async function scriptPubblicato() {
  const r = await fetch(`./index.html?v=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) return "";
  return /assets\/([^"']+\.js)/.exec(await r.text())?.[1] ?? "";
}

const libero = () => !document.querySelector(".finestra-scheda, .finestra, .velo") && !(document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLTextAreaElement);

export default function NuovaVersione() {
  const [nuova, setNuova] = useState(false);
  useEffect(() => {
    const attuale = scriptAttuale();
    if (!attuale || import.meta.env.DEV) return;
    let trovata = false;
    const controlla = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const pubblicato = trovata || (await scriptPubblicato()) !== attuale;
        if (!pubblicato) return;
        trovata = true;
        if (libero()) location.reload(); else setNuova(true);
      } catch { /* senza rete si riprova dopo */ }
    };
    const ogni = window.setInterval(controlla, 5 * 60 * 1000);
    document.addEventListener("visibilitychange", controlla);
    return () => { window.clearInterval(ogni); document.removeEventListener("visibilitychange", controlla); };
  }, []);
  if (!nuova) return null;
  return (
    <div className="nuova-versione">
      <span>È disponibile una versione nuova del gestionale.</span>
      <button type="button" className="btn blu piccolo-btn" onClick={() => location.reload()}><RefreshCw size={14} /> Aggiorna</button>
      <button type="button" className="link" onClick={() => setNuova(false)}>Dopo</button>
    </div>
  );
}
