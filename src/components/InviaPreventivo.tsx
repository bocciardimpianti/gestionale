import { useState } from "react";
import { Mail } from "lucide-react";
import { contattiCliente, inviaPreventivo, type Canale } from "../inviaPreventivo";

// Due pulsanti per mandare il preventivo al cliente: per e-mail e su WhatsApp.
// Il preventivo diventa un PDF; nel messaggio (già scritto, da controllare e inviare) c'è il link per scaricarlo.

export type DatiInvio = { id: number; titolo: string; html: string; clienteId: unknown; cliente: string };

/** Logo di WhatsApp (fumetto con la cornetta) */
export function IconaWhatsapp({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15h-.01a8.23 8.23 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.23 8.25-8.23 2.2 0 4.27.86 5.83 2.42a8.18 8.18 0 0 1 2.41 5.82c0 4.54-3.7 8.23-8.24 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.78.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.13-.15.17-.25.25-.42.08-.16.04-.31-.02-.43-.06-.13-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.23 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.22-.16-.47-.28Z" />
    </svg>
  );
}

export default function InviaPreventivo({ prepara, compatto = false }: {
  // Salva (se serve) e restituisce il preventivo da mandare; null = non si può (il motivo lo mostra chi chiama)
  prepara: () => Promise<DatiInvio | null>;
  compatto?: boolean;
}) {
  const [inCorso, setInCorso] = useState<Canale | null>(null);
  const [stato, setStato] = useState("");

  const invia = async (canale: Canale) => {
    if (inCorso) return;
    // WhatsApp si apre in una finestra nuova: va aperta subito, al tocco, se no il browser la blocca
    const finestra = canale === "whatsapp" ? window.open("", "_blank") : null;
    finestra?.document.write("<p style='font:16px sans-serif;padding:20px'>Preparo il preventivo per WhatsApp…</p>");
    setInCorso(canale);
    setStato("");
    try {
      const d = await prepara();
      if (!d) { finestra?.close(); return; }
      const contatti = await contattiCliente(d.clienteId, d.cliente);
      if (canale === "mail" && !contatti.email) {
        const scritta = prompt(`${contatti.nome || "Il cliente"} non ha l'e-mail in anagrafica. A che indirizzo lo mando?`, "");
        if (scritta === null) return;
        contatti.email = scritta.trim();
      }
      await inviaPreventivo({ canale, preventivoId: d.id, titolo: d.titolo, html: d.html, contatti, finestra, avanzamento: setStato });
      setStato(canale === "mail"
        ? `E-mail pronta${contatti.email ? ` per ${contatti.email}` : ""}: controlla e premi Invia.`
        : `WhatsApp aperto${contatti.telefono ? "" : " (il cliente non ha il cellulare in anagrafica: scegli tu il contatto)"}: controlla e premi Invia.`);
    } catch (e) {
      finestra?.close();
      setStato("Errore: " + (e as Error).message);
    } finally {
      setInCorso(null);
    }
  };

  return (
    <span className={`invia-preventivo${compatto ? " compatto" : ""}`}>
      <button type="button" className="btn invia-mail" disabled={!!inCorso} onClick={() => invia("mail")} title="Manda il preventivo al cliente per e-mail (PDF)">
        <Mail size={17} /> {inCorso === "mail" ? "Preparo…" : "E-mail"}
      </button>
      <button type="button" className="btn invia-whatsapp" disabled={!!inCorso} onClick={() => invia("whatsapp")} title="Manda il preventivo al cliente su WhatsApp (PDF)">
        <IconaWhatsapp size={18} /> {inCorso === "whatsapp" ? "Preparo…" : "WhatsApp"}
      </button>
      {stato && <span className={`stato-invio${stato.startsWith("Errore") ? " errore" : ""}`}>{stato}</span>}
    </span>
  );
}
