// Link dentro le mail dei fornitori (preventivi, progetti…): si trovano nel testo e si mostrano in evidenza,
// ognuno con una breve descrizione di cosa apre (dal testo vicino al link e dal tipo di sito/file).

export type LinkMail = { url: string; tipo: string; icona: string; descrizione: string; dominio: string };

const URL_RE = /https?:\/\/[^\s<>"'\]\[(){}|\\^`]+/gi;
// Link che non servono: disiscrizione, privacy, social, immagini delle firme, tracciamenti
const DA_SCARTARE = /unsubscribe|disiscri|cancella(ti|zione)|privacy|cookie|gdpr|facebook\.com|instagram\.com|linkedin\.com|twitter\.com|\/\/x\.com|tiktok|whatsapp\.com|list-manage|mailchimp|sendgrid|\/track|click\.|pixel|\.(png|jpe?g|gif|bmp|svg)(\?|$)|schemas\.|w3\.org|aka\.ms\/LearnAboutSenderIdentification|mailtastic|signature|exclaimer|codetwo|newoldstamp|wisestamp/i;

const dominioDi = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

function tipoDi(url: string): { tipo: string; icona: string } {
  const u = url.toLowerCase();
  if (/wetransfer\.com|we\.tl/.test(u)) return { tipo: "File da scaricare (WeTransfer)", icona: "📦" };
  if (/smash|filemail|transfernow|swisstransfer|sendspace|mega\.nz/.test(u)) return { tipo: "File da scaricare", icona: "📦" };
  if (/drive\.google|docs\.google/.test(u)) return { tipo: "File su Google Drive", icona: "📁" };
  if (/dropbox\.com/.test(u)) return { tipo: "File su Dropbox", icona: "📦" };
  if (/onedrive|sharepoint|1drv\.ms/.test(u)) return { tipo: "File su OneDrive", icona: "📁" };
  if (/\.pdf(\?|#|$)/.test(u)) return { tipo: "Documento PDF", icona: "📄" };
  if (/\.(dwg|dxf)(\?|#|$)/.test(u)) return { tipo: "Disegno CAD", icona: "📐" };
  if (/\.(zip|rar|7z)(\?|#|$)/.test(u)) return { tipo: "Archivio compresso", icona: "🗜️" };
  if (/\.(xlsx?|csv)(\?|#|$)/.test(u)) return { tipo: "Foglio Excel", icona: "📊" };
  if (/\.(docx?)(\?|#|$)/.test(u)) return { tipo: "Documento Word", icona: "📝" };
  if (/maps\.google|google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo/.test(u)) return { tipo: "Posizione sulla mappa", icona: "📍" };
  if (/youtube\.com|youtu\.be|vimeo\.com/.test(u)) return { tipo: "Video", icona: "🎬" };
  if (/scheda|datasheet|catalog|brochure|manual/.test(u)) return { tipo: "Scheda tecnica / catalogo", icona: "📘" };
  return { tipo: `Pagina web (${dominioDi(url)})`, icona: "🌐" };
}

/** Link utili trovati nel testo della mail, con una descrizione presa dalla riga in cui si trovano */
export function linkDaMail(testo: string | undefined | null): LinkMail[] {
  const righe = String(testo ?? "").replace(/\r/g, "").split("\n");
  const visti = new Set<string>();
  const out: LinkMail[] = [];
  righe.forEach((riga, i) => {
    for (const m of riga.matchAll(URL_RE)) {
      const url = m[0].replace(/[.,;:!?>]+$/, "");
      if (DA_SCARTARE.test(url) || visti.has(url)) continue;
      // Solo il sito di qualcuno (es. "www.palagini.it" nella firma): non apre niente di utile
      try { const x = new URL(url); if ((x.pathname === "/" || x.pathname === "") && !x.search) continue; } catch { continue; }
      visti.add(url);
      // Descrizione: il testo della stessa riga senza il link, altrimenti la riga prima
      const pulisci = (t: string) => t.replace(URL_RE, "").replace(/[<>[\]()]/g, " ").replace(/\s+/g, " ").replace(/^[\s:\-–>.]+|[\s:\-–<.]+$/g, "").trim();
      let descrizione = pulisci(riga);
      // Riga con il solo link: vale la riga prima, se lo introduce (finisce con ":" o parla di link/scaricare)
      if (descrizione.length < 4 && i > 0) {
        const prima = righe[i - 1].trim();
        if (/:$|link|scaric|download|clicca|trovi|qui$/i.test(prima) && !URL_RE.test(prima)) descrizione = pulisci(prima);
        URL_RE.lastIndex = 0;
      }
      if (descrizione.length > 110) descrizione = descrizione.slice(0, 107) + "…";
      out.push({ url, ...tipoDi(url), descrizione, dominio: dominioDi(url) });
    }
  });
  return out.slice(0, 12);
}
