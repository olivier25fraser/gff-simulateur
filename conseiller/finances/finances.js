"use strict";
/* GFF Finances : saisie à deux des revenus et dépenses. Les montants sont en cents. */
const CORPO = ["Logiciels", "Prêts compagnie", "Assurances corpo", "Comptabilité / légal", "Marketing / publicité", "Fournitures de bureau", "Frais bancaires", "Autre"];
const PERSO = ["Essence", "Entretien véhicule", "Assurance auto", "Location auto", "Intérêt prêt auto", "Restaurant", "Frais de bureau", "Téléphone / cellulaire", "Formation continue", "Cotisations professionnelles", "Autre"];
const TYPES = {
  revenu: { nom: "Revenu", liste: "Revenus", desc: "Provenance", ex: "UV Assurance" },
  corpo: { nom: "Dépense cabinet", liste: "Dépenses cabinet", cats: CORPO, desc: "Description", ex: "Netlify" },
  olivier: { nom: "Dépense Olivier", liste: "Dépenses Olivier", cats: PERSO, desc: "Description", ex: "Shell Trois-Pistoles" },
  maxime: { nom: "Dépense Maxime", liste: "Dépenses Maxime", cats: PERSO, desc: "Description", ex: "Shell Trois-Pistoles" },
  dividende: { nom: "Dividende", liste: "Dividendes", partage: true, desc: "Description", ex: "Dividendes janvier" },
  remboursement: { nom: "Remboursement", liste: "Remboursements", partage: true, desc: "Description", ex: "Remboursement avance" },
};
const MOIS = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Août", "Sep", "Oct", "Nov", "Déc"];
const MOIS_LONGS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

/* ---------- Petits outils ---------- */
const $ = (id) => document.getElementById(id);
const el = (nom, props = {}, ...enfants) => {
  const n = document.createElement(nom);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else if (k === "value") n.value = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...enfants.flat().filter((x) => x != null && x !== false));
  return n;
};
const fmt = new Intl.NumberFormat("fr-CA", { style: "currency", currency: "CAD" });
const argent = (c) => fmt.format(c / 100);
const saisissable = (c) => (c / 100).toFixed(2).replace(".", ",");
const aujourdhui = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, "0")).join("-"); };
const somme = (l, champ = "montant") => l.reduce((t, x) => t + (x[champ] || 0), 0);
const sansAccent = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const stocker = { lire(k) { try { return localStorage.getItem(k); } catch { return null; } }, ecrire(k, v) { try { localStorage.setItem(k, v); } catch { /* navigation privée */ } } };

/** « 1 234,56 », « 1,234.56 $ » ou « 75 - 57,76 » en cents. null si illisible. */
function lireMontant(texte) {
  let s = String(texte ?? "").replace(/[\s\u00a0\u202f$]/g, "").replace(/\u2212/g, "-");
  if (!s) return null;
  if (!/^[+-]?[\d.,]+([+-][\d.,]+)*$/.test(s)) return null;
  let total = 0;
  for (const [, signe, brut] of s.matchAll(/([+-]?)([\d.,]+)/g)) {
    let n = brut;
    if (n.includes(",") && n.includes(".")) n = n.lastIndexOf(",") > n.lastIndexOf(".") ? n.replace(/\./g, "").replace(",", ".") : n.replace(/,/g, "");
    else n = n.replace(",", ".");
    if (!/^(\d+\.?\d*|\.\d+)$/.test(n)) return null;
    total += Math.round(Number(n) * 100) * (signe === "-" ? -1 : 1);
  }
  return total;
}

/* ---------- État et serveur ---------- */
let mouvements = [], version = null, vue = "saisir", annee = new Date().getFullYear(), charge = false, minuterie;

function avis(message, lien) {
  const a = $("avis");
  a.hidden = !message;
  a.replaceChildren(message || "", ...(lien ? [" ", el("a", { href: lien[0] }, lien[1])] : []));
}
async function appeler(corps) {
  const url = "/api/finances" + (corps ? "" : "?version=" + encodeURIComponent(version || ""));
  let r;
  try {
    r = await fetch(url, corps ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...corps, par: $("moi").value }) } : {});
  } catch { throw new Error("Pas de connexion. Rien n'a été perdu : réessayez dans un instant."); }
  const d = await r.json().catch(() => ({}));
  if (r.status === 401) {
    avis("Votre session est expirée.", ["/conseiller/?retour=/conseiller/finances/", "Se reconnecter"]);
    throw new Error("Session expirée. Reconnectez-vous : votre saisie sera conservée.");
  }
  if (!r.ok) throw Object.assign(new Error(d.error || "Le serveur n'a pas répondu. Réessayez."), { entree: d.entree, statut: r.status });
  return d;
}
async function charger() {
  try {
    const d = await appeler();
    avis("");
    if (d.inchange) return;
    mouvements = d.mouvements; version = d.version; charge = true;
    afficher();
  } catch (e) { if ($("avis").hidden) avis(e.message); }
}
/** Met la réponse du serveur dans la liste sans attendre la prochaine lecture. */
function integrer(entree) {
  mouvements = mouvements.filter((x) => x.id !== entree.id);
  if (!entree.supprime) mouvements.push(entree);
  afficher();
}

function toast(message, libelle, action) {
  const t = $("toast");
  clearTimeout(minuterie);
  t.replaceChildren(el("span", {}, message), action ? el("button", { type: "button", onclick: () => { t.hidden = true; action(); } }, libelle) : "");
  t.hidden = false;
  minuterie = setTimeout(() => { t.hidden = true; }, 7000);
}

/* ---------- Formulaire (nouvelle saisie et modification) ---------- */
let numero = 0;
function formulaire({ depart = {}, libelle, apres, envoyer, brouillon }) {
  const p = "c" + ++numero;
  let type = depart.type || "revenu", categorieTouchee = !!depart.categorie, nouvelId = crypto.randomUUID();
  const personnel = () => ($("moi").value === "Maxime" ? "maxime" : "olivier");
  const types = el("div", { class: "types", role: "group", "aria-label": "Type" });
  const date = el("input", { class: "champ", type: "date", id: p + "d", required: true, min: "2020-01-01", max: "2099-12-31", value: depart.date || aujourdhui() });
  const champMontant = (id, v) => el("input", { class: "champ montant", id, inputmode: "decimal", autocomplete: "off", placeholder: "0,00", value: v ? saisissable(v) : "" });
  const montant = champMontant(p + "m", depart.montant), partO = champMontant(p + "o", depart.olivier), partM = champMontant(p + "x", depart.maxime);
  const cat = el("select", { class: "champ", id: p + "c", onchange: () => { categorieTouchee = true; } });
  const desc = el("input", { class: "champ", id: p + "t", list: "noms", maxlength: 200, autocomplete: "off", value: depart.description || "" });
  const etiqDesc = el("label", { for: p + "t" });
  const total = el("p", { class: "aide" }), erreur = el("p", { class: "erreur", role: "alert", hidden: true });
  const bouton = el("button", { class: "principal" }, libelle);
  const blocMontant = el("div", {}, el("label", { for: p + "m" }, "Montant"), montant);
  const blocPartage = el("div", {}, el("div", { class: "deux" },
    el("div", {}, el("label", { for: p + "o" }, "Olivier"), partO), el("div", {}, el("label", { for: p + "x" }, "Maxime"), partM)), total);
  const blocCat = el("div", {}, el("label", { for: p + "c" }, "Catégorie"), cat);

  const calculer = () => {
    const o = lireMontant(partO.value), m = lireMontant(partM.value);
    total.textContent = o || m ? "Total : " + argent((o || 0) + (m || 0)) : "Laissez vide si rien n'est versé à l'un des deux.";
  };
  partO.addEventListener("input", calculer); partM.addEventListener("input", calculer);

  const memeNom = () => {
    if (!TYPES[type].cats || categorieTouchee) return;
    const cherche = sansAccent(desc.value.trim());
    const deja = cherche && mouvements.filter((x) => x.type === type && sansAccent(x.description) === cherche).sort(parDate)[0];
    if (deja) cat.value = deja.categorie;
  };
  desc.addEventListener("input", memeNom);

  const suggerer = () => {
    const vus = new Map();
    for (const x of mouvements.filter((x) => x.type === type).sort(parDate)) if (!vus.has(sansAccent(x.description))) vus.set(sansAccent(x.description), x.description);
    $("noms").replaceChildren(...[...vus.values()].slice(0, 80).map((v) => el("option", { value: v })));
  };
  desc.addEventListener("focus", suggerer);

  const dessiner = (garder) => {
    const t = TYPES[type];
    types.replaceChildren(...Object.entries(TYPES).map(([k, x]) => el("button", { type: "button", class: "puce", "aria-pressed": String(k === type), onclick: () => { type = k; categorieTouchee = false; dessiner(); types.children[Object.keys(TYPES).indexOf(k)].focus({ preventScroll: true }); } }, x.nom)));
    blocMontant.hidden = !!t.partage; blocPartage.hidden = !t.partage; blocCat.hidden = !t.cats;
    etiqDesc.textContent = t.desc; desc.placeholder = "Ex. : " + t.ex;
    if (t.cats) {
      const avant = garder || cat.value;
      cat.replaceChildren(el("option", { value: "" }, "Choisir une catégorie"), ...t.cats.map((c) => el("option", {}, c)));
      cat.value = t.cats.includes(avant) ? avant : "";
    }
    calculer();
  };
  const lire = () => {
    const t = TYPES[type], e = { type, date: date.value, description: desc.value.trim() };
    if (t.partage) {
      e.olivier = partO.value.trim() ? lireMontant(partO.value) : 0; e.maxime = partM.value.trim() ? lireMontant(partM.value) : 0;
      if (e.olivier === null || (!e.olivier && !e.maxime)) return [null, "Entrez un montant, par exemple 125,50.", partO];
      if (e.maxime === null) return [null, "Entrez un montant, par exemple 125,50.", partM];
    } else {
      e.montant = lireMontant(montant.value);
      if (!e.montant) return [null, "Entrez un montant, par exemple 125,50.", montant];
    }
    if (!e.date) return [null, "Choisissez une date.", date];
    if (!e.description) return [null, "Remplissez le champ « " + t.desc + " ».", desc];
    if (t.cats) { e.categorie = cat.value; if (!e.categorie) return [null, "Choisissez une catégorie.", cat]; }
    return [e];
  };
  const f = el("form", { novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    const [e, probleme, champ] = lire();
    erreur.hidden = !probleme; erreur.textContent = probleme || "";
    if (probleme) { champ.focus(); return; }
    bouton.disabled = true;
    try {
      const r = await envoyer(e, nouvelId);
      nouvelId = crypto.randomUUID();
      if (brouillon) sessionStorage.removeItem("gff-brouillon");
      montant.value = partO.value = partM.value = desc.value = ""; cat.value = ""; categorieTouchee = false; calculer();
      apres(r);
    } catch (x) {
      erreur.textContent = x.message; erreur.hidden = false;
      if (brouillon) sessionStorage.setItem("gff-brouillon", JSON.stringify(e));
    } finally { bouton.disabled = false; }
  } }, blocMontant, blocPartage, el("div", {}, etiqDesc, desc), blocCat, el("div", {}, el("label", { for: p + "d" }, "Date"), date), erreur, bouton);
  dessiner(depart.categorie);
  // Quand on choisit son nom, « Dépense » passe à la bonne personne
  if (brouillon) $("moi").addEventListener("change", () => { if (type === "olivier" || type === "maxime") { type = personnel(); dessiner(); } });
  return el("div", {}, types, f);
}

/* ---------- Affichage ---------- */
const parDate = (a, b) => (a.date === b.date ? (a.cree < b.cree ? 1 : a.cree > b.cree ? -1 : 0) : a.date < b.date ? 1 : -1);
const deLAnnee = () => mouvements.filter((x) => x.date.startsWith(annee + "-"));

function ligne(x, avecDate) {
  const t = TYPES[x.type], details = [t.nom, x.categorie];
  if (t.partage) details.push([x.olivier && "Olivier " + argent(x.olivier), x.maxime && "Maxime " + argent(x.maxime)].filter(Boolean).join(", "));
  const [, m, j] = x.date.split("-");
  return el("li", {}, el("button", { type: "button", class: "ligne", onclick: () => ouvrir(x) },
    el("span", { class: "jour" }, avecDate ? Number(j) + "/" + m : String(Number(j))),
    el("span", { class: "quoi" }, x.description, el("small", {}, details.filter(Boolean).join(" · "))),
    el("span", { class: "somme" + (x.type === "revenu" ? " plus" : "") }, (x.type === "revenu" && x.montant > 0 ? "+" : "") + argent(x.montant))));
}

function ouvrir(x) {
  const d = $("dlg"), fermer = () => d.close();
  d.replaceChildren(el("h2", {}, "Modifier le mouvement"),
    formulaire({ depart: x, libelle: "Enregistrer les changements",
      envoyer: async (e) => { try { return await appeler({ action: "modifier", id: x.id, maj: x.maj, entree: e }); } catch (err) { if (err.statut === 409 || err.statut === 404) { version = null; charger(); } throw err; } },
      apres: (r) => { fermer(); integrer(r.entree); toast("Changements enregistrés"); } }),
    el("p", { class: "aide", style: "margin-top:14px" }, x.par === "Import" ? "Importé de la fiche Excel" : x.par ? "Saisi par " + x.par : "", x.modifiePar ? ", modifié par " + x.modifiePar : ""),
    el("div", { class: "actions" },
      el("button", { type: "button", class: "second", onclick: fermer }, "Fermer"),
      el("button", { type: "button", class: "second danger", onclick: async (ev) => {
        ev.target.disabled = true;
        try {
          const r = await appeler({ action: "supprimer", id: x.id, maj: x.maj });
          fermer(); integrer(r.entree);
          toast("Mouvement supprimé", "Annuler", () => appeler({ action: "retablir", id: x.id }).then((z) => integrer(z.entree)).catch((e) => toast(e.message)));
        } catch (e) { fermer(); toast(e.message); version = null; charger(); }
      } }, "Supprimer")));
  d.showModal();
}

function afficherListe() {
  const type = $("f-type").value, texte = sansAccent($("f-texte").value.trim()), chiffre = texte.replace(/[\s$]/g, "").replace(".", ",");
  const l = deLAnnee().filter((x) => (!type || x.type === type) &&
    (!texte || sansAccent(x.description + " " + (x.categorie || "")).includes(texte) || (/^\d/.test(chiffre) && saisissable(x.montant).includes(chiffre)))).sort(parDate);
  $("f-resultat").textContent = !charge ? "Chargement…" : l.length + (l.length > 1 ? " mouvements" : " mouvement") + (type && l.length ? ", total " + argent(somme(l)) : "");
  const sortie = [];
  let mois = "";
  for (const x of l) {
    if (x.date.slice(0, 7) !== mois) {
      mois = x.date.slice(0, 7);
      const duMois = l.filter((y) => y.date.startsWith(mois));
      sortie.push(el("li", { class: "mois" }, el("span", {}, MOIS_LONGS[Number(mois.slice(5)) - 1]), type ? el("span", { class: "somme" }, argent(somme(duMois))) : ""));
    }
    sortie.push(ligne(x));
  }
  if (charge && !l.length) sortie.push(el("li", { class: "vide" }, mouvements.length ? "Rien ne correspond pour " + annee + "." : "Aucun mouvement encore. Saisissez le premier, ou importez la fiche Excel dans Sommaire."));
  $("liste").replaceChildren(...sortie);
}

function parMois(titre, l, cle, ordre) {
  const groupes = new Map((ordre || []).map((k) => [sansAccent(k), { nom: k, m: Array(12).fill(0) }]));
  for (const x of [...l].sort(parDate)) {
    const k = sansAccent(cle(x));
    if (!groupes.has(k)) groupes.set(k, { nom: cle(x), m: Array(12).fill(0) });
    groupes.get(k).m[Number(x.date.slice(5, 7)) - 1] += x.montant;
  }
  let rangs = [...groupes.values()].filter((g) => g.m.some(Boolean));
  if (!rangs.length) return null;
  if (!ordre) rangs.sort((a, b) => b.m.reduce((s, v) => s + v, 0) - a.m.reduce((s, v) => s + v, 0));
  const colonnes = MOIS.map((_, i) => i).filter((i) => rangs.some((g) => g.m[i]));
  const nb = new Intl.NumberFormat("fr-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const c = (v, gras) => el("td", { class: gras ? "total" : v ? "" : "zero" }, v ? nb.format(v / 100) : "\u2013");
  return el("div", {}, el("h2", {}, titre), el("div", { class: "defile", tabindex: 0, role: "region", "aria-label": titre }, el("table", {},
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, ""), el("th", { scope: "col" }, "Total"), colonnes.map((i) => el("th", { scope: "col" }, MOIS[i])))),
    el("tbody", {}, rangs.map((g) => el("tr", {}, el("td", {}, g.nom), c(g.m.reduce((s, v) => s + v, 0), true), colonnes.map((i) => c(g.m[i]))))),
    el("tfoot", {}, el("tr", {}, el("td", {}, "Total"), c(somme(l), true), colonnes.map((i) => c(rangs.reduce((s, g) => s + g.m[i], 0), true)))))));
}

function afficherSommaire() {
  const l = deLAnnee(), de = (t) => l.filter((x) => x.type === t);
  $("titre-sommaire").textContent = "Sommaire " + annee;
  $("chiffres").replaceChildren(...Object.entries(TYPES).map(([k, t]) => el("div", {}, el("dt", {}, t.liste), el("dd", {}, argent(somme(de(k)))))));
  const partages = ["dividende", "remboursement"].filter((k) => de(k).length);
  $("tableaux").replaceChildren(...[
    parMois("Revenus par provenance", de("revenu"), (x) => x.description),
    parMois("Dépenses du cabinet (partagées 50/50)", de("corpo"), (x) => x.categorie, CORPO),
    parMois("Dépenses d'Olivier", de("olivier"), (x) => x.categorie, PERSO),
    parMois("Dépenses de Maxime", de("maxime"), (x) => x.categorie, PERSO),
    partages.length ? el("div", {}, el("h2", {}, "Versé à chacun"), el("div", { class: "defile" }, el("table", {},
      el("thead", {}, el("tr", {}, el("th", {}, ""), el("th", {}, "Olivier"), el("th", {}, "Maxime"), el("th", {}, "Total"))),
      el("tbody", {}, partages.map((k) => el("tr", {}, el("td", {}, TYPES[k].liste), el("td", {}, argent(somme(de(k), "olivier"))), el("td", {}, argent(somme(de(k), "maxime"))), el("td", { class: "total" }, argent(somme(de(k)))))))))) : null,
    l.length || !charge ? null : el("p", { class: "vide" }, "Rien pour " + annee + "."),
  ].filter(Boolean));
  $("exporter").disabled = !l.length;
}

function afficher() {
  const annees = new Set([new Date().getFullYear(), annee, ...mouvements.map((x) => Number(x.date.slice(0, 4)))]);
  $("annee").replaceChildren(...[...annees].sort((a, b) => b - a).map((a) => el("option", { value: a }, String(a))));
  $("annee").value = annee;
  $("liste-recents").replaceChildren(...(mouvements.length ? [...mouvements].sort((a, b) => (a.cree === b.cree ? parDate(a, b) : a.cree < b.cree ? 1 : -1)).slice(0, 5).map((x) => ligne(x, true)) : [el("li", { class: "vide" }, charge ? "Rien encore." : "Chargement…")]));
  afficherListe(); afficherSommaire();
}
function montrer(v) {
  vue = v;
  const large = matchMedia("(min-width:960px)").matches;
  if (large && v === "saisir") v = "mouvements";
  for (const k of ["saisir", "mouvements", "sommaire"]) $("v-" + k).hidden = k !== v;
  document.querySelectorAll("nav button").forEach((b) => (b.dataset.vue === v ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
}

/* ---------- Excel ---------- */
let excel;
const chargerExcel = () => (excel ??= new Promise((ok, non) => {
  document.head.append(el("script", { src: "exceljs.min.js", onload: () => ok(window.ExcelJS), onerror: () => { excel = null; non(new Error("Le module Excel n'a pas pu se charger. Réessayez.")); } }));
}));

/** Empreinte stable : réimporter la même fiche n'ajoute que les lignes nouvelles. */
function empreinte(s) {
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0; b = Math.imul(b ^ s.charCodeAt(i), 0x85ebca6b) >>> 0; b = (b ^ (b >>> 13)) >>> 0; }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}
/** Lit « Fiche des dépenses 2026 GFF.xlsx ». */
function lireFiche(wb) {
  const entrees = [], remarques = [], vus = new Map();
  const valeur = (c) => { const v = c.value; return v && typeof v === "object" && !(v instanceof Date) ? ("result" in v ? v.result : "formula" in v || "sharedFormula" in v ? null : v.richText ? v.richText.map((r) => r.text).join("") : v.text ?? null) : v; };
  const nombre = (c, ou) => {
    const v = valeur(c);
    if (v == null || v === "") return 0;
    if (typeof v === "number") return Math.round(v * 100);
    const n = lireMontant(v);
    if (n === null) { remarques.push(ou + " : montant illisible (« " + v + " »), ligne ignorée."); return NaN; }
    remarques.push(ou + " : « " + v + " » était du texte, donc absent du total Excel. Importé comme " + argent(n) + ".");
    return n;
  };
  const jour = (v) => (v instanceof Date && !isNaN(v) ? v.toISOString().slice(0, 10) : null);
  const ajouter = (e, ou) => {
    if (!e.date) { remarques.push(ou + " : date manquante, ligne ignorée."); return; }
    const base = [e.type, e.date, e.categorie || "", e.description, e.montant ?? "", e.olivier ?? "", e.maxime ?? ""].join("|");
    const n = (vus.get(base) || 0) + 1; vus.set(base, n);
    entrees.push({ id: "xl-" + empreinte(base) + "-" + n, ...e });
  };
  const div = wb.getWorksheet("Dividendes");
  let section = null;
  div?.eachRow((r, n) => {
    const a = valeur(r.getCell(1)), ou = "Dividendes, ligne " + n;
    if (typeof a === "string") {
      if (/^Revenus de la corporation/i.test(a)) section = "revenu";
      else if (/^Dividendes vers/i.test(a)) section = "dividende";
      else if (/^Remboursements vers/i.test(a)) section = "remboursement";
      else if (/^TOTAL/i.test(a)) section = null;
      return;
    }
    if (!section) return;
    const description = String(valeur(r.getCell(2)) ?? "").trim() || TYPES[section].nom;
    if (section === "revenu") {
      const montant = nombre(r.getCell(3), ou);
      if (montant) ajouter({ type: section, date: jour(a), description, montant }, ou);
    } else {
      const maxime = nombre(r.getCell(4), ou), olivier = nombre(r.getCell(5), ou), total = nombre(r.getCell(3), ou);
      if (isNaN(maxime) || isNaN(olivier)) return;
      if (total && total !== maxime + olivier) remarques.push(ou + " : le total (" + argent(total) + ") ne correspond pas aux deux parts (" + argent(maxime + olivier) + "). Les parts sont importées.");
      if (maxime || olivier) ajouter({ type: section, date: jour(a), description, olivier, maxime }, ou);
    }
  });
  for (const [nom, type] of [["Détail corpo", "corpo"], ["Détail Olivier", "olivier"], ["Détail Maxime", "maxime"]]) {
    const f = wb.getWorksheet(nom);
    if (!f) { remarques.push("Onglet « " + nom + " » introuvable."); continue; }
    f.eachRow((r, n) => {
      if (n < 5) return;
      const montant = nombre(r.getCell(4), nom + ", ligne " + n), date = jour(valeur(r.getCell(1)));
      if (!montant) return;
      let categorie = String(valeur(r.getCell(2)) ?? "").trim();
      if (!TYPES[type].cats.includes(categorie)) { remarques.push(nom + ", ligne " + n + " : catégorie « " + categorie + " » classée dans Autre."); categorie = "Autre"; }
      ajouter({ type, date, categorie, description: String(valeur(r.getCell(3)) ?? "").trim() || categorie, montant }, nom + ", ligne " + n);
    });
  }
  return { entrees, remarques };
}

async function importer(fichier) {
  const d = $("dlg");
  let lu;
  try {
    const X = await chargerExcel(), wb = new X.Workbook();
    await wb.xlsx.load(await fichier.arrayBuffer());
    lu = lireFiche(wb);
    if (!lu.entrees.length) throw new Error("Aucun mouvement trouvé dans ce fichier. Choisissez la « Fiche des dépenses 2026 GFF ».");
  } catch (e) { toast(/zip|central directory/i.test(e.message) ? "Ce fichier n'est pas un classeur Excel (.xlsx)." : e.message); return; }
  const erreur = el("p", { class: "erreur", role: "alert" });
  d.replaceChildren(el("h2", {}, "Importer " + lu.entrees.length + " mouvements?"),
    el("table", {}, el("tbody", {}, Object.entries(TYPES).map(([k, t]) => { const l = lu.entrees.filter((x) => x.type === k); return el("tr", {}, el("td", {}, t.liste), el("td", {}, String(l.length)), el("td", { class: "total" }, argent(t.partage ? somme(l, "olivier") + somme(l, "maxime") : somme(l)))); }))),
    lu.remarques.length ? el("div", { style: "margin-top:16px" }, el("strong", {}, "À vérifier"), el("ul", { style: "padding-left:20px" }, lu.remarques.map((r) => el("li", {}, r)))) : "",
    el("p", { class: "aide", style: "margin:14px 0" }, "Les lignes déjà importées ne seront pas ajoutées une deuxième fois."), erreur,
    el("div", { class: "actions" },
      el("button", { type: "button", class: "principal", onclick: async (ev) => {
        ev.target.disabled = true;
        try { const r = await appeler({ action: "importer", entrees: lu.entrees }); d.close(); version = null; await charger(); toast(r.ajoutes ? r.ajoutes + " mouvements importés" : "Tout était déjà importé"); }
        catch (e) { erreur.textContent = e.message; ev.target.disabled = false; }
      } }, "Importer"),
      el("button", { type: "button", class: "second", style: "height:52px", onclick: () => d.close() }, "Annuler")));
  d.showModal();
}

/** Classeur pour le comptable : un sommaire et un onglet par type, avec de vraies formules. */
function classeur(X, l, an) {
  const wb = new X.Workbook(); wb.creator = "Groupe Financier Formule";
  const sous = '#,##0.00\\ "$"', de = (t) => l.filter((x) => x.type === t).sort((a, b) => -parDate(a, b));
  const entete = (r) => r.eachCell((c) => { c.font = { bold: true, color: { argb: "FFFFFFFF" } }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F0F0F" } }; });
  const jourUTC = (d) => new Date(d + "T00:00:00Z");
  const som = wb.addWorksheet("Sommaire", { views: [{ state: "frozen", ySplit: 3 }] });
  const totaux = {};
  for (const [k, t] of Object.entries(TYPES)) {
    const lignes = de(k), f = wb.addWorksheet(t.liste, { views: [{ state: "frozen", ySplit: 3 }] });
    const tetes = ["Date", ...(t.cats ? ["Catégorie"] : []), t.desc, ...(t.partage ? ["Olivier", "Maxime"] : []), t.partage ? "Total" : "Montant"];
    f.getCell("A1").value = "GFF, " + t.liste.toLowerCase() + " " + an; f.getCell("A1").font = { bold: true, size: 14 };
    f.getRow(3).values = tetes; entete(f.getRow(3));
    const col = String.fromCharCode(64 + tetes.length), fin = 3 + Math.max(lignes.length, 1);
    lignes.forEach((x, i) => {
      const r = 4 + i;
      f.getRow(r).values = [jourUTC(x.date), ...(t.cats ? [x.categorie] : []), x.description, ...(t.partage ? [x.olivier / 100, x.maxime / 100, { formula: `C${r}+D${r}`, result: x.montant / 100 }] : [x.montant / 100])];
    });
    const rt = fin + 1, sommes = t.partage ? ["C", "D", "E"] : [col];
    f.getCell("A" + rt).value = "TOTAL";
    for (const c of sommes) f.getCell(c + rt).value = { formula: `SUM(${c}4:${c}${fin})`, result: somme(lignes, t.partage ? { C: "olivier", D: "maxime", E: "montant" }[c] : "montant") / 100 };
    f.getRow(rt).font = { bold: true };
    f.columns.forEach((c, i) => { c.width = i === 0 ? 13 : tetes[i] === t.desc ? 38 : tetes[i] === "Catégorie" ? 28 : 15; });
    f.getColumn(1).numFmt = "yyyy-mm-dd";
    for (const c of sommes) f.getColumn(c).numFmt = sous;
    totaux[k] = { feuille: t.liste, col, fin, rt };
  }
  som.getCell("A1").value = "GFF, sommaire " + an; som.getCell("A1").font = { bold: true, size: 14 };
  som.getRow(3).values = ["Poste", "Total", "Part Olivier", "Part Maxime"]; entete(som.getRow(3));
  let r = 4;
  for (const [k, t] of Object.entries(TYPES)) {
    const x = totaux[k], ref = (c) => `'${x.feuille}'!${c}${x.rt}`, v = [t.liste, { formula: ref(x.col), result: somme(de(k)) / 100 }];
    if (t.partage) v.push({ formula: ref("C"), result: somme(de(k), "olivier") / 100 }, { formula: ref("D"), result: somme(de(k), "maxime") / 100 });
    if (k === "olivier") v.push({ formula: "B" + r, result: somme(de(k)) / 100 });
    if (k === "maxime") v.push(null, { formula: "B" + r, result: somme(de(k)) / 100 });
    if (k === "corpo") v.push("50/50", "50/50");
    som.getRow(r++).values = v;
  }
  const bloc = (titre, k, noms, colonne) => {
    const x = totaux[k], lignes = de(k);
    if (!lignes.length) return;
    r += 2; som.getCell("A" + r).value = titre; som.getCell("A" + r).font = { bold: true, size: 12 };
    r++; som.getRow(r).values = ["", "Total", ...MOIS]; entete(som.getRow(r));
    const debut = r + 1, plage = (c) => `'${x.feuille}'!$${c}$4:$${c}$${x.fin}`;
    for (const nom of noms) {
      r++;
      const les = lignes.filter((e) => sansAccent(k === "revenu" ? e.description : e.categorie) === sansAccent(nom));
      som.getRow(r).values = [nom, { formula: `SUM(C${r}:N${r})`, result: somme(les) / 100 }, ...MOIS.map((_, i) => {
        const borne = (n) => (n > 12 ? `DATE(${Number(an) + 1},1,1)` : `DATE(${an},${n},1)`);
        return { formula: `SUMIFS(${plage(x.col)},${plage(colonne)},$A${r},${plage("A")},">="&${borne(i + 1)},${plage("A")},"<"&${borne(i + 2)})`, result: somme(les.filter((e) => Number(e.date.slice(5, 7)) === i + 1)) / 100 };
      })];
    }
    r++;
    som.getRow(r).values = ["TOTAL", ...["B", ..."CDEFGHIJKLMN"].map((c, i) => ({ formula: `SUM(${c}${debut}:${c}${r - 1})`, result: somme(i ? lignes.filter((e) => Number(e.date.slice(5, 7)) === i) : lignes) / 100 }))];
    som.getRow(r).font = { bold: true };
  };
  const sources = new Map(); for (const x of de("revenu")) if (!sources.has(sansAccent(x.description))) sources.set(sansAccent(x.description), x.description);
  bloc("Revenus par provenance", "revenu", [...sources.values()], "B");
  bloc("Dépenses du cabinet (partagées 50/50)", "corpo", CORPO, "B");
  bloc("Dépenses d'Olivier", "olivier", PERSO, "B");
  bloc("Dépenses de Maxime", "maxime", PERSO, "B");
  som.getColumn(1).width = 34; for (let c = 2; c <= 14; c++) { som.getColumn(c).width = 14; som.getColumn(c).numFmt = sous; }
  return wb;
}
async function exporter() {
  const b = $("exporter"); b.disabled = true; b.textContent = "Préparation…";
  try {
    const X = await chargerExcel(), nom = "GFF revenus et depenses " + annee + ".xlsx", type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const fichier = new File([await classeur(X, deLAnnee(), annee).xlsx.writeBuffer()], nom, { type });
    if (matchMedia("(pointer:coarse)").matches && navigator.canShare?.({ files: [fichier] })) {
      try { await navigator.share({ files: [fichier] }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    const url = URL.createObjectURL(fichier);
    el("a", { href: url, download: nom }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { toast(e.message); } finally { b.textContent = "Exporter en Excel"; b.disabled = !deLAnnee().length; }
}

/* ---------- Démarrage ---------- */
$("moi").value = stocker.lire("gff-moi") || "";
$("moi").addEventListener("change", () => stocker.ecrire("gff-moi", $("moi").value));
$("annee").addEventListener("change", () => { annee = Number($("annee").value); afficher(); });
$("f-type").append(el("option", { value: "" }, "Tous les types"), ...Object.entries(TYPES).map(([k, t]) => el("option", { value: k }, t.liste)));
$("f-type").addEventListener("change", afficherListe);
$("f-texte").addEventListener("input", afficherListe);
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => { montrer(b.dataset.vue); scrollTo(0, 0); }));
matchMedia("(min-width:960px)").addEventListener("change", () => montrer(vue));
$("exporter").addEventListener("click", exporter);
$("importer").addEventListener("click", () => $("fichier").click());
$("fichier").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) importer(f); });

let brouillon = {};
try { brouillon = JSON.parse(sessionStorage.getItem("gff-brouillon")) || {}; } catch { /* rien à reprendre */ }
$("hote-saisie").append(formulaire({
  depart: brouillon, libelle: "Enregistrer", brouillon: true,
  envoyer: (e, nouvelId) => appeler({ action: "ajouter", nouvelId, entree: e }),
  apres: ({ entree }) => {
    integrer(entree);
    toast(argent(entree.montant) + " enregistré", "Annuler", () => appeler({ action: "supprimer", id: entree.id }).then((r) => integrer(r.entree)).catch((e) => toast(e.message)));
  },
}));
montrer("saisir"); afficher(); charger();
// Voir les saisies de l'autre sans recharger la page
setInterval(() => { if (!document.hidden) charger(); }, 20000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) charger(); });
