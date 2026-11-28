// Codici del produttore nei testi dei materiali (es. "MSZ-AY20VGKP", "ST17322", "769100PC150"): con questi la ricerca
// delle foto trova quasi sempre l'articolo esatto. Si scartano misure e sigle tecniche (24KW, 16A, 30MA, 60X100, 3/4…).

const MISURA = /^\d+([.,]\d+)?(KW|KWH|W|V|VA|VAC|VCA|VDC|VCC|A|MA|KA|HZ|MM|CM|MT|M|ML|L|LT|BAR|KG|GR|MQ|HP|PZ|NR|MOD|MODULI|POLI|P)$/;

/** Codici trovati (lettere e almeno due cifre, 5-20 caratteri), dal più lungo; al massimo due */
export function codiciProdotto(...testi: unknown[]): string[] {
  const out = new Set<string>();
  for (const t of testi) {
    for (let tok of String(t ?? "").toUpperCase().split(/[\s;()"]+/)) {
      tok = tok.replace(/^[-.]+|[-.,:]+$/g, "");
      if (tok.length < 5 || tok.length > 20 || /[/,]/.test(tok)) continue;
      if (!/[A-Z]/.test(tok) || (tok.match(/\d/g) ?? []).length < 2) continue;
      if (MISURA.test(tok) || /^\d+X\d+/.test(tok) || /^[A-Z]{1,3}\d{1,2}$/.test(tok)) continue;
      out.add(tok);
    }
  }
  return [...out].sort((a, b) => b.length - a.length).slice(0, 2);
}
