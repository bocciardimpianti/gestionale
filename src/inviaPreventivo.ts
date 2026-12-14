import { registra, supabase } from "./supabase";
import { AZIENDA, htmlPreventivoImpaginato, type PiedePreventivo, type PreventivoImpaginato } from "./stampe";
import { linkWhatsapp } from "./whatsapp";

// Invio del preventivo al cliente per e-mail o WhatsApp: il preventivo diventa un PDF (come la stampa) e si manda
// il FILE PDF con la condivisione del telefono / tablet / PC (si sceglie WhatsApp o la posta e poi il contatto).
// Dove la condivisione dei file non c'è: il PDF si scarica e si apre la chat / la mail da completare con l'allegato.

export const PIEDE_PREVENTIVO: PiedePreventivo = {
  riga1: `VIA UGO FOSCOLO, 6 - 56029 STAFFOLI (PISA) - TEL. ${AZIENDA.telefono} - E-mail: ${AZIENDA.email}`,
  riga2: `PARTITA IVA ${AZIENDA.piva}`,
};

/** Piè di pagina dei preventivi impaginati (quello salvato in Impostazioni, altrimenti quello predefinito) */
export async function piedePreventivo(): Promise<PiedePreventivo> {
  const { data } = await supabase.from("impostazioni").select("valore").eq("chiave", "preventivo_piede").maybeSingle();
  return { ...PIEDE_PREVENTIVO, ...((data?.valore as PiedePreventivo | null) ?? {}) };
}

/** HTML del preventivo impaginato (senza far partire la stampa) */
export async function htmlImpaginato(d: { cliente: string; data: unknown; titolo: string }, p: PreventivoImpaginato) {
  return htmlPreventivoImpaginato(d, p, await piedePreventivo(), false);
}

const attendi = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Trasforma la pagina di stampa (HTML) in un PDF A4 */
export async function pdfDaHtml(html: string): Promise<Blob> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
  // La pagina si apre in una cornice nascosta larga come un foglio A4 (senza lo script che fa partire la stampa)
  const cornice = document.createElement("iframe");
  cornice.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:1300px;border:0;visibility:hidden";
  document.body.appendChild(cornice);
  try {
    const doc = cornice.contentDocument!;
    doc.open();
    doc.write(html.replace(/<script>\s*window\.onload\s*=\s*\(\)\s*=>\s*window\.print\(\)\s*<\/script>/g, ""));
    doc.close();
    // Immagini (logo, firma) e impaginazione fatta dallo script della pagina
    await new Promise<void>((ok) => (doc.readyState === "complete" ? ok() : cornice.contentWindow!.addEventListener("load", () => ok(), { once: true })));
    await Promise.all([...doc.images].map((i) => (i.complete ? null : new Promise((ok) => { i.onload = i.onerror = ok; }))));
    await attendi(600);
    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
    const fogli = [...doc.querySelectorAll<HTMLElement>(".foglio")];
    if (fogli.length) {
      // Preventivo impaginato: ogni foglio è già una pagina A4
      for (const [i, f] of fogli.entries()) {
        f.style.boxShadow = "none"; f.style.margin = "0";
        const tela = await html2canvas(f, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false });
        if (i) pdf.addPage();
        pdf.addImage(tela.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 210, 297);
      }
    } else {
      // Stampa normale: tutta la pagina, divisa in fogli A4 senza tagliare le righe della tabella
      const corpo = doc.body;
      corpo.style.width = "186mm"; corpo.style.margin = "0"; corpo.style.background = "#fff";
      const larghezza = corpo.scrollWidth;
      const mmPerPx = 186 / larghezza;
      const altezzaPagina = 273 / mmPerPx; // 297 - 2 × 12 mm di margine
      const tela = await html2canvas(corpo, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false, windowWidth: larghezza });
      const scala = tela.width / larghezza;
      // Punti dove si può tagliare: tra una riga e l'altra (righe di tabella e blocchi)
      const limiti = [...corpo.querySelectorAll<HTMLElement>("tr, h1, h2, h3, p, .blocco, table, div")]
        .map((e) => e.getBoundingClientRect().top - corpo.getBoundingClientRect().top).filter((y) => y > 0).sort((a, b) => a - b);
      let da = 0;
      let pagina = 0;
      const fine = corpo.scrollHeight;
      while (da < fine - 2) {
        let a = Math.min(da + altezzaPagina, fine);
        if (a < fine) {
          const taglio = limiti.filter((y) => y > da + altezzaPagina * 0.6 && y <= a).pop();
          if (taglio) a = taglio;
        }
        const pezzo = document.createElement("canvas");
        pezzo.width = tela.width;
        pezzo.height = Math.ceil((a - da) * scala);
        const ctx = pezzo.getContext("2d")!;
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, pezzo.width, pezzo.height);
        ctx.drawImage(tela, 0, -Math.floor(da * scala));
        if (pagina) pdf.addPage();
        pdf.addImage(pezzo.toDataURL("image/jpeg", 0.92), "JPEG", 12, 12, 186, (a - da) * mmPerPx);
        da = a;
        pagina++;
      }
    }
    return pdf.output("blob");
  } finally {
    cornice.remove();
  }
}

export type Contatti = { nome: string; email: string; telefono: string };

/** E-mail e cellulare del cliente del preventivo */
export async function contattiCliente(clienteId: unknown, nome = ""): Promise<Contatti> {
  if (!clienteId) return { nome, email: "", telefono: "" };
  const { data } = await supabase.from("clienti").select("nome, email, telefono, cellulare").eq("id", clienteId).maybeSingle();
  return {
    nome: String(data?.nome ?? nome ?? ""),
    email: String(data?.email ?? "").split(/[;,\s]+/).find((x) => x.includes("@")) ?? "",
    telefono: [data?.cellulare, data?.telefono].filter(Boolean).join(" / "),
  };
}

const nomeFile = (s: string) => s.replace(/[^\w\- .àèéìòù]+/gi, "-").replace(/\s+/g, " ").trim().slice(0, 80) || "Preventivo";

export type Canale = "mail" | "whatsapp";

/** Il PDF del preventivo come file (nome = titolo) */
export async function filePdf(html: string, titolo: string) {
  const pdf = await pdfDaHtml(html);
  return new File([pdf], `${nomeFile(titolo)}.pdf`, { type: "application/pdf" });
}

/** Il dispositivo sa condividere un file (telefono, tablet, PC con Chrome/Edge recenti) */
export const puoCondividere = (f: File) => typeof navigator.canShare === "function" && navigator.canShare({ files: [f] });

const oggettoMail = (titolo: string) => `${titolo} - Bocciardi Impianti`;

/**
 * Manda il file PDF: si apre la condivisione del dispositivo (si sceglie WhatsApp o la posta, poi il cliente).
 * Va chiamata subito dopo un tocco: se il browser dice che il tocco è "scaduto" lancia "SERVE_TOCCO".
 */
export async function condividiPdf(canale: Canale, file: File, titolo: string, c: Contatti, preventivoId: number) {
  if (puoCondividere(file)) {
    try {
      await navigator.share({ files: [file], title: oggettoMail(titolo), ...(canale === "mail" ? { text: `Buongiorno, in allegato il ${titolo.toLowerCase()}.\nCordiali saluti\nBocciardi Impianti - Tel. ${AZIENDA.telefono}` } : {}) });
    } catch (e) {
      const nome = (e as Error).name;
      if (nome === "AbortError") return "annullato";
      if (nome === "NotAllowedError") throw new Error("SERVE_TOCCO");
      throw e;
    }
    await registra("preventivo_inviato", { id: preventivoId, canale, come: "file" });
    return "condiviso";
  }
  // PC senza condivisione: il PDF si scarica, poi si apre la chat o la mail dove allegarlo
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  if (canale === "mail") location.href = `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(oggettoMail(titolo))}`;
  else window.open(linkWhatsapp(c.telefono) ?? "https://web.whatsapp.com/", "_blank");
  await registra("preventivo_inviato", { id: preventivoId, canale, come: "scaricato" });
  return "scaricato";
}
