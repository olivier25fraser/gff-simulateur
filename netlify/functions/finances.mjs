/**
 * /api/finances — Revenus et dépenses de GFF, saisis à deux
 * Groupe Financier Formule
 *
 * GET  : tous les mouvements ({ inchange: true } si ?version= est à jour)
 * POST : { action: "ajouter" | "modifier" | "supprimer" | "retablir" | "importer", ... }
 *
 * Session du portail conseiller exigée. Aucune donnée n'est dans le dépôt :
 * tout est dans Netlify Blobs, avec une copie de sécurité par jour de saisie.
 * Chaque écriture est conditionnelle : si l'autre associé enregistre au même
 * moment, on relit et on recommence au lieu d'écraser sa saisie.
 */
import { getStore } from "blobs-v10";
import { randomUUID } from "node:crypto";
import { sessionValide } from "./_shared/session.mjs";

const CLE = "mouvements";
const CORPO = ["Logiciels", "Prêts compagnie", "Assurances corpo", "Comptabilité / légal", "Marketing / publicité", "Fournitures de bureau", "Frais bancaires", "Autre"];
const PERSO = ["Essence", "Entretien véhicule", "Assurance auto", "Location auto", "Intérêt prêt auto", "Restaurant", "Frais de bureau", "Téléphone / cellulaire", "Formation continue", "Cotisations professionnelles", "Autre"];
const CATEGORIES = { corpo: CORPO, olivier: PERSO, maxime: PERSO };
const TYPES = ["revenu", "corpo", "olivier", "maxime", "dividende", "remboursement"];
const PARTAGES = ["dividende", "remboursement"];
const MAX_CENTS = 100_000_000;

class Refus extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

const cents = (v, nom) => {
  if (!Number.isInteger(v) || Math.abs(v) > MAX_CENTS) throw new Refus(`Montant invalide (${nom})`);
  return v;
};

/** Garde seulement les champs connus, vérifiés. */
function valider(e) {
  if (!e || typeof e !== "object") throw new Refus("Saisie vide");
  if (!TYPES.includes(e.type)) throw new Refus("Type inconnu");
  const jour = /^20\d\d-\d\d-\d\d$/.test(e.date || "") ? new Date(e.date + "T00:00:00Z") : null;
  if (!jour || isNaN(jour) || jour.toISOString().slice(0, 10) !== e.date) throw new Refus("Date invalide");
  const description = String(e.description ?? "").trim().slice(0, 200);
  if (!description) throw new Refus("Description manquante");
  const propre = { type: e.type, date: e.date, description };
  if (PARTAGES.includes(e.type)) {
    propre.olivier = cents(e.olivier, "Olivier");
    propre.maxime = cents(e.maxime, "Maxime");
    propre.montant = propre.olivier + propre.maxime;
    if (!propre.olivier && !propre.maxime) throw new Refus("Montant manquant");
  } else {
    propre.montant = cents(e.montant, "montant");
    if (!propre.montant) throw new Refus("Montant manquant");
    if (CATEGORIES[e.type]) {
      if (!CATEGORIES[e.type].includes(e.categorie)) throw new Refus("Catégorie inconnue");
      propre.categorie = e.categorie;
    }
  }
  return propre;
}

const auteur = (p) => (["Olivier", "Maxime"].includes(p) ? p : "");

/** Applique l'action sur la liste. Renvoie ce que la page doit savoir. */
function appliquer(liste, corps, maintenant, nouvelId) {
  const par = auteur(corps.par);
  if (corps.action === "ajouter") {
    // Même id = même envoi répété après une coupure de réseau : on n'ajoute pas deux fois.
    const deja = liste.find((x) => x.id === nouvelId);
    if (deja) return { entree: deja };
    const entree = { id: nouvelId, ...valider(corps.entree), par, cree: maintenant, maj: maintenant };
    liste.push(entree);
    return { entree };
  }
  if (corps.action === "importer") {
    if (!Array.isArray(corps.entrees) || !corps.entrees.length || corps.entrees.length > 3000) throw new Refus("Importation vide ou trop grande");
    const connus = new Set(liste.map((x) => x.id));
    let ajoutes = 0;
    for (const e of corps.entrees) {
      if (!/^xl-[a-z0-9-]{3,80}$/.test(e?.id || "")) throw new Refus("Importation invalide");
      const propre = valider(e);
      if (connus.has(e.id)) continue;
      connus.add(e.id);
      liste.push({ id: e.id, ...propre, par: "Import", cree: maintenant, maj: maintenant });
      ajoutes++;
    }
    return { ajoutes, ignores: corps.entrees.length - ajoutes };
  }
  const i = liste.findIndex((x) => x.id === corps.id);
  if (i < 0) throw new Refus("Ce mouvement n'existe plus", 404);
  const avant = liste[i];
  if (corps.maj && corps.maj !== avant.maj) throw new Refus("Modifié entre-temps par l'autre personne", 409, { entree: avant });
  if (corps.action === "modifier") {
    liste[i] = { id: avant.id, ...valider(corps.entree), par: avant.par, cree: avant.cree, maj: maintenant, modifiePar: par };
  } else if (corps.action === "supprimer") {
    liste[i] = { ...avant, maj: maintenant, supprime: maintenant, modifiePar: par };
  } else if (corps.action === "retablir") {
    const { supprime, ...reste } = avant;
    liste[i] = { ...reste, maj: maintenant, modifiePar: par };
  } else throw new Refus("Action inconnue");
  return { entree: liste[i] };
}

export default async function handler(req) {
  if (!sessionValide(req)) return json({ error: "Session expirée" }, 401);
  const store = getStore({ name: "gff-finances", consistency: "strong" });
  const lire = async () => {
    const r = await store.getWithMetadata(CLE, { type: "json" });
    return { liste: r?.data?.mouvements ?? [], etag: r?.etag };
  };
  try {
    if (req.method === "GET") {
      const { liste, etag } = await lire();
      if (etag && new URL(req.url).searchParams.get("version") === etag) return json({ inchange: true });
      return json({ version: etag ?? "", mouvements: liste.filter((x) => !x.supprime) });
    }
    if (req.method !== "POST") return json({ error: "Méthode non supportée" }, 405);

    let corps;
    try { corps = await req.json(); } catch { throw new Refus("Requête invalide"); }
    const maintenant = new Date().toISOString();
    const nouvelId = /^[0-9a-f-]{36}$/.test(corps?.nouvelId || "") ? corps.nouvelId : randomUUID();

    for (let essai = 0; essai < 8; essai++) {
      const { liste, etag } = await lire();
      if (etag) await store.setJSON("sauvegarde/" + maintenant.slice(0, 10), { mouvements: liste }, { onlyIfNew: true });
      const resultat = appliquer(liste, corps ?? {}, maintenant, nouvelId);
      const ecrit = await store.setJSON(CLE, { mouvements: liste }, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
      if (ecrit.modified) return json({ ok: true, ...resultat });
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 120 * (essai + 1)));
    }
    return json({ error: "Trop d'enregistrements en même temps. Réessayez." }, 503);
  } catch (e) {
    if (e instanceof Refus) return json({ error: e.message, ...e.extra }, e.status);
    console.error("finances:", e);
    return json({ error: "Erreur du serveur" }, 500);
  }
}

export const config = { path: "/api/finances" };
