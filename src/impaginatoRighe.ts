import type { MaterialeImpaginato, SoluzionePreventivo } from "./stampe";

// Preventivo impaginato fatto dai materiali del preventivo (non dal foglio guidato): elenco e totale della prima soluzione
// si tengono allineati alle righe del preventivo, sia aprendo l'impaginato sia salvando la scheda del preventivo.

/** Voci dell'elenco: quantità e descrizione dei materiali (senza prezzi), in fondo la manodopera */
export function materialiDelPreventivo(righe: { descrizione?: unknown; quantita?: unknown; unita_misura?: unknown }[], ore: number, tecnici: number) {
  const elenco = righe.filter((x) => String(x.descrizione ?? "").trim());
  const qta = (q: unknown) => Number(q ?? 1).toLocaleString("it-IT", { maximumFractionDigits: 2 });
  return [
    ...elenco.map((x) => `${qta(x.quantita)} ${/^(pz|nr|n)\.?$/i.test(String(x.unita_misura ?? "")) || !x.unita_misura ? "x" : String(x.unita_misura).toLowerCase()} ${String(x.descrizione).trim()}`),
    ...(ore ? [`Manodopera: ${tecnici} ${tecnici === 1 ? "tecnico" : "tecnici"} per ${ore.toLocaleString("it-IT")} ${ore === 1 ? "ora" : "ore"}`] : []),
  ];
}

// Elenco dei materiali aggiornato con quelli di adesso del preventivo: le voci che ci sono ancora tengono nome e spunta,
// quelle nuove si aggiungono (spuntate), quelle tolte dal preventivo spariscono; la manodopera si aggiorna (ore e tecnici);
// le voci scritte a mano restano in fondo.
export function aggiornaElenco(vecchio: MaterialeImpaginato[] | undefined, ora: string[]) {
  const prima = vecchio ?? [];
  // Voci scritte a mano ("Aggiungi una voce"): restano sempre, in fondo
  const aMano = prima.filter((m) => m.origine === "");
  const dalPreventivo = prima.filter((m) => m.origine !== "");
  // Elenchi vecchi senza "origine": si confronta il nome
  const origine = (m: MaterialeImpaginato) => m.origine ?? m.nome;
  const usate = new Set<number>();
  const elenco: MaterialeImpaginato[] = ora.map((o) => {
    let k = dalPreventivo.findIndex((m, j) => !usate.has(j) && origine(m) === o);
    if (k < 0 && o.startsWith("Manodopera")) k = dalPreventivo.findIndex((m, j) => !usate.has(j) && origine(m).startsWith("Manodopera"));
    if (k < 0) return { nome: o, mostra: true, origine: o };
    usate.add(k);
    const m = dalPreventivo[k];
    // Voce cambiata nel preventivo (es. ore della manodopera): il nome si rifà, a meno che non fosse stato riscritto a mano
    const nome = origine(m) !== o && m.nome === origine(m) ? o : m.nome;
    return { nome, mostra: m.mostra, origine: o };
  });
  const finale = [...elenco, ...aMano];
  const chiave = (l: MaterialeImpaginato[]) => JSON.stringify(l.map((m) => [m.nome, m.mostra]));
  return { elenco: finale, cambiato: chiave(finale) !== chiave(prima) };
}
export const diverso = (a: unknown, b: unknown) => Math.abs(Number(a ?? 0) - Number(b ?? 0)) >= 0.005;
export const euroIt = (n: number) => n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Prima soluzione rifatta con i materiali e il totale di adesso del preventivo (prezzi o materiali cambiati).
 *  Il totale scritto a mano (diverso dall'ultimo totale dei materiali) resta: sotto la casella si propone quello nuovo. */
export function aggiornaSoluzione(s0: SoluzionePreventivo, ora: { materiali: string[]; totale: number }) {
  const agg = aggiornaElenco(s0.materiali, ora.materiali);
  const aMano = s0.totaleRighe != null && s0.totale != null && diverso(s0.totale, s0.totaleRighe);
  const prezziCambiati = !!ora.totale && diverso(ora.totale, s0.totaleRighe ?? s0.totale) && !aMano;
  if (!agg.cambiato && !prezziCambiati) return null;
  const totale = aMano ? s0.totale : (ora.totale || s0.totale);
  const messaggio = agg.cambiato
    ? "I materiali del preventivo sono cambiati: elenco e totale aggiornati (salva per tenerli)."
    : `I prezzi del preventivo sono cambiati: totale aggiornato${s0.totale ? ` da ${euroIt(Number(s0.totale))}` : ""} a ${euroIt(ora.totale)} € (salva per tenerlo).`;
  return { soluzione: { ...s0, materiali: agg.elenco, totale, totaleRighe: ora.totale || s0.totaleRighe || null }, messaggio };
}
