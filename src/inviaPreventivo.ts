import { registra, supabase } from "./supabase";
import { AZIENDA, htmlPreventivoImpaginato, type PiedePreventivo, type PreventivoImpaginato } from "./stampe";
import { linkWhatsapp } from "./whatsapp";

// Invio del preventivo al cliente per e-mail o WhatsApp: il preventivo diventa un PDF (come la stampa),
// il PDF si salva nell'archivio "preventivi" e al cliente arriva un messaggio con il link per vederlo e scaricarlo.
// Il link resta valido 60 giorni.

const GIORNI_LINK = 60;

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

/** Salva il PDF nell'archivio e restituisce il link (valido 60 giorni) da mandare al cliente */
export async function linkPdf(preventivoId: number, pdf: Blob, titolo: string) {
  const percorso = `inviati/${preventivoId}/${Date.now()}-${nomeFile(titolo).replace(/ /g, "_")}.pdf`;
  const up = await supabase.storage.from("preventivi").upload(percorso, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) throw new Error("PDF non salvato: " + up.error.message);
  const { data, error } = await supabase.storage.from("preventivi").createSignedUrl(percorso, GIORNI_LINK * 24 * 3600, { download: `${nomeFile(titolo)}.pdf` });
  if (error || !data) throw new Error("Link non creato: " + (error?.message ?? ""));
  return data.signedUrl;
}

export function testoMessaggio(c: Contatti, titolo: string, link: string) {
  return [
    `Buongiorno${c.nome ? ` ${c.nome}` : ""},`,
    `le inviamo il ${titolo.toLowerCase().startsWith("preventivo") ? `p${titolo.slice(1)}` : `preventivo ${titolo}`}.`,
    `Può vederlo e scaricarlo da qui:`,
    link,
    ``,
    `(il link resta attivo per ${GIORNI_LINK} giorni)`,
    ``,
    `Per qualsiasi domanda siamo a disposizione.`,
    `Cordiali saluti`,
    `Bocciardi Impianti`,
    `Tel. ${AZIENDA.telefono} - ${AZIENDA.email}`,
  ].join("\n");
}

export type Canale = "mail" | "whatsapp";

/**
 * Prepara il PDF e apre l'e-mail o WhatsApp con il messaggio già scritto.
 * Per WhatsApp la finestra va aperta subito al tocco (altrimenti il browser la blocca): la passa chi chiama.
 */
export async function inviaPreventivo(o: {
  canale: Canale; preventivoId: number; titolo: string; html: string; contatti: Contatti; finestra?: Window | null;
  avanzamento?: (s: string) => void;
}) {
  const p = o.avanzamento ?? (() => {});
  p("Preparo il PDF del preventivo…");
  const pdf = await pdfDaHtml(o.html);
  p("Salvo il PDF…");
  const link = await linkPdf(o.preventivoId, pdf, o.titolo);
  const testo = testoMessaggio(o.contatti, o.titolo, link);
  if (o.canale === "mail") {
    const oggetto = `${o.titolo.toLowerCase().startsWith("preventivo") ? o.titolo : `Preventivo ${o.titolo}`} - Bocciardi Impianti`;
    location.href = `mailto:${encodeURIComponent(o.contatti.email)}?subject=${encodeURIComponent(oggetto)}&body=${encodeURIComponent(testo)}`;
  } else {
    const base = linkWhatsapp(o.contatti.telefono) ?? "https://wa.me/";
    const url = `${base}?text=${encodeURIComponent(testo)}`;
    if (o.finestra && !o.finestra.closed) o.finestra.location.href = url;
    else location.href = url;
  }
  await registra("preventivo_inviato", { id: o.preventivoId, canale: o.canale, a: o.canale === "mail" ? o.contatti.email : o.contatti.telefono });
  return link;
}
