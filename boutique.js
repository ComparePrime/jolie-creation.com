/* ============================================================
   JOLIE CRÉATION — panier
   ------------------------------------------------------------
   Chargé sur toutes les pages, après catalogue.js.
   Le panier vit dans localStorage : rien n'est envoyé au serveur
   avant le passage au paiement.

   Un principe de structure : chaque biscuit se commande à
   l'unité, à son propre prix, et le panier peut mélanger
   librement les collections. Le minimum de douze biscuits porte
   donc sur le TOTAL du panier, jamais sur une collection prise
   isolément. C'est blocage() qui le fait respecter, et la
   fonction serveur le revérifie avant d'encaisser.
   ============================================================ */
(function () {
  'use strict';

  var CLE = 'jc-panier-v3';
  var Cat = window.JCCatalogue;
  if (!Cat) return;

  /* ---------- Stockage ----------
     localStorage lève en navigation privée sur certains navigateurs :
     tout passe par try/catch, le panier retombe alors sur la mémoire
     de la page plutôt que de casser le site. */
  function lire() {
    try {
      var brut = window.localStorage.getItem(CLE);
      var lignes = brut ? JSON.parse(brut) : [];
      return Array.isArray(lignes) ? lignes.filter(valide) : [];
    } catch (e) {
      return [];
    }
  }

  function valide(ligne) {
    if (!ligne || typeof ligne.id !== 'string') return false;
    var a = Cat.article(ligne.id);
    if (!a || typeof ligne.qte !== 'number' || ligne.qte <= 0) return false;
    /* Un modèle d'une collection du moment ne se commande plus à
       l'unité. Le filtre est ici, à la lecture : un panier gardé de la
       veille le perd de lui-même, sans que le client ait à le vider. */
    return !a.seulEnPackage;
  }

  function ecrire(lignes) {
    try { window.localStorage.setItem(CLE, JSON.stringify(lignes)); } catch (e) { /* mémoire seule */ }
    majCompteurs();
    document.dispatchEvent(new CustomEvent('panier:maj'));
  }

  /* Deux fois le même biscuit avec des personnalisations différentes
     forment deux lignes distinctes : la clé de ligne reprend donc tout
     ce qui les distingue. C'est ce qui permet de commander « Léa » et
     « Tom » sur le même modèle. */
  function cleLigne(id, details, option) {
    var morceaux = [id];
    if (option) morceaux.push('+option');
    if (details) {
      Object.keys(details).sort().forEach(function (k) {
        if (details[k]) morceaux.push(k + '=' + details[k]);
      });
    }
    return morceaux.join('::');
  }

  function ajouter(id, qte, details, option) {
    var a = Cat.article(id);
    if (!a || a.seulEnPackage) return null;
    // Personnalisation indispensable : pas d'ajout sans elle.
    if (Cat.personnalisationManquante([{ id: id, details: details }]).length) return null;
    qte = Math.max(1, parseInt(qte, 10) || 1);
    option = !!(option && a.option);
    var lignes = lire();
    var cle = cleLigne(id, details, option);
    var existante = null;
    lignes.forEach(function (l) { if (l.cle === cle) existante = l; });
    if (existante) existante.qte += qte;
    else lignes.push({ cle: cle, id: id, qte: qte, details: details || null, option: option });
    ecrire(lignes);
    return a;
  }

  /* Ajout groupé depuis la modale d'une collection : une seule
     écriture, un seul événement, un seul message. */
  function ajouterPlusieurs(choix) {
    var lignes = lire();
    var nb = 0;
    choix.forEach(function (c) {
      var a = Cat.article(c.id);
      if (!a || a.seulEnPackage || c.qte <= 0) return;
      if (Cat.personnalisationManquante([{ id: c.id, details: c.details }]).length) return;
      var option = !!(c.option && a.option);
      var cle = cleLigne(c.id, c.details, option);
      var existante = null;
      lignes.forEach(function (l) { if (l.cle === cle) existante = l; });
      if (existante) existante.qte += c.qte;
      else lignes.push({ cle: cle, id: c.id, qte: c.qte, details: c.details || null, option: option });
      nb += c.qte;
    });
    if (nb) ecrire(lignes);
    return nb;
  }

  function definirQuantite(cle, qte) {
    qte = parseInt(qte, 10) || 0;
    var lignes = lire().filter(function (l) {
      if (l.cle !== cle) return true;
      l.qte = qte;
      return qte > 0;
    });
    ecrire(lignes);
  }

  function retirer(cle) { definirQuantite(cle, 0); }

  function vider() { ecrire([]); }

  /* ---------- Totaux ----------
     Tous les tarifs sont fixes : un seul montant, calculable en
     entier, payable en entier. */
  function prixLigne(ligne) {
    return Cat.prixUnitaire(Cat.article(ligne.id), ligne.option);
  }

  /* Un package compte pour sa composition, un biscuit pour un. C'est le
     catalogue qui le dit, pas le panier. */
  function biscuitsLigne(ligne) { return Cat.biscuitsLigne(ligne); }

  function totauxLigne(ligne) {
    return {
      unitaire: prixLigne(ligne),
      payable: prixLigne(ligne) * ligne.qte,
      biscuits: biscuitsLigne(ligne)
    };
  }

  /* Le pays n'est connu qu'à la page de livraison. Avant, on compte comme
     en Suisse : le panier ne doit pas bloquer sur une adresse que le
     client n'a pas encore saisie. */
  function totaux(pays) {
    var lignes = lire();
    var t = { lignes: lignes, nbArticles: 0, payable: 0, biscuits: 0, packages: 0 };
    lignes.forEach(function (l) {
      var a = Cat.article(l.id);
      t.nbArticles += l.qte;
      t.payable += prixLigne(l) * l.qte;
      t.biscuits += biscuitsLigne(l);
      if (a && a.categorie === 'package') t.packages += l.qte;
    });
    /* Le minimum ne regarde que les biscuits pris à l'unité : le
       contenu d'un package n'en fait jamais partie, et n'en dispense
       pas non plus. */
    t.individuels = Cat.biscuitsIndividuels(lignes);
    t.minimum = Cat.minimumRequis(lignes);
    t.horsZone = Cat.packagesHorsZone(lignes, pays);
    t.manquants = Math.max(0, t.minimum - t.individuels);
    return t;
  }

  /* Le panier groupé par collection, pour l'affichage. */
  function parCollection() {
    var groupes = [];
    var index = {};
    lire().forEach(function (l) {
      var a = Cat.article(l.id);
      if (!index[a.collectionId]) {
        index[a.collectionId] = { id: a.collectionId, nom: a.collection, lignes: [], biscuits: 0, total: 0 };
        groupes.push(index[a.collectionId]);
      }
      var g = index[a.collectionId];
      g.lignes.push(l);
      g.biscuits += biscuitsLigne(l);
      g.total += prixLigne(l) * l.qte;
    });
    return groupes;
  }

  /* Pourquoi le compte n'y est pas encore, ou null s'il y est.
     Une seule explication, utilisée par le panier comme par le blocage :
     deux formulations différentes du même refus finissent toujours par
     se contredire. */
  function manqueMinimum(t) {
    if (t.manquants <= 0) return null;
    var s = t.manquants > 1 ? 's' : '';
    /* Le message ne parle que des biscuits à l'unité : présenter le
       contenu d'un package comme un acompte sur les douze ferait
       attendre au client un compte qui ne viendra pas. */
    return 'Il vous reste ' + t.manquants + ' biscuit' + s +
      ' à l’unité pour atteindre le minimum de commande de ' +
      Cat.MIN_BISCUITS + ' biscuits.';
  }

  /* Un package que la destination n'accepte pas : c'est un refus en soi,
     sans rapport avec le minimum. */
  function refusDeZone(t, pays) {
    if (!t.horsZone.length) return null;
    var un = t.horsZone.length === 1;
    return 'Le' + (un ? '' : 's') + ' package' + (un ? '' : 's') + ' ' +
      t.horsZone.map(function (p) { return '« ' + p.nom + ' »'; }).join(' et ') +
      (un ? ' n’est proposé' : ' ne sont proposés') +
      ' que pour une livraison en Suisse. Pour ' + pays +
      ', choisissez le package complet, ou retirez-le de votre panier.';
  }

  /* Ce qui empêche de passer à la commande, ou null si tout va bien. */
  function blocage(pays) {
    var t = totaux(pays);
    if (!t.lignes.length) return 'Votre panier est vide.';
    var zone = refusDeZone(t, pays);
    if (zone) return zone;
    var manque = manqueMinimum(t);
    if (manque) return manque;
    if (t.payable <= 0) return 'Votre panier ne contient aucun article facturable.';
    return null;
  }

  /* La même information, formulée positivement quand le compte y est. */
  function messageMinimum(pays) {
    var t = totaux(pays);
    if (!t.lignes.length) return '';
    var manque = manqueMinimum(t);
    if (manque) return manque;
    if (!t.individuels) {
      return 'Cette commande se passe sans minimum de biscuits.';
    }
    return 'Minimum de ' + Cat.MIN_BISCUITS + ' biscuits à l’unité atteint.';
  }

  /* ---------- Compteur du header ---------- */
  function majCompteurs() {
    var n = 0;
    lire().forEach(function (l) { n += l.qte; });
    document.querySelectorAll('[data-panier-compteur]').forEach(function (el) {
      el.textContent = String(n);
      el.hidden = n === 0;
    });
    document.querySelectorAll('[data-panier-lien]').forEach(function (el) {
      el.setAttribute('aria-label', n === 0 ? 'Mon panier, vide'
        : 'Mon panier, ' + n + ' biscuit' + (n > 1 ? 's' : ''));
    });
  }

  /* ---------- Petit message de confirmation ---------- */
  var minuteur = null;
  function annoncer(texte) {
    var zone = document.querySelector('.panier-toast');
    if (!zone) {
      zone = document.createElement('div');
      zone.className = 'panier-toast';
      zone.setAttribute('role', 'status');
      zone.setAttribute('aria-live', 'polite');
      document.body.appendChild(zone);
    }
    zone.innerHTML = '';
    var p = document.createElement('span');
    p.textContent = texte;
    var lien = document.createElement('a');
    // Chemin absolu : cette notification s'affiche aussi bien depuis
    // /collections/<slug> (une URL propre sans .html) que depuis les pages
    // racine. Un chemin relatif s'y résolvait contre /collections/, d'où
    // la 404 sur « Voir mon panier » quand l'ajout se faisait depuis une
    // page collection.
    lien.href = '/panier.html';
    lien.textContent = 'Voir mon panier';
    zone.appendChild(p);
    zone.appendChild(lien);
    zone.classList.add('visible');
    if (minuteur) clearTimeout(minuteur);
    minuteur = setTimeout(function () { zone.classList.remove('visible'); }, 5000);
  }


  /* ============================================================
     PANIER LATÉRAL (tiroir)
     ------------------------------------------------------------
     S'ouvre depuis la droite à chaque ajout, ou depuis l'icône du
     header. Il ne calcule RIEN lui-même : les lignes, les prix, le
     minimum et la livraison viennent du même catalogue et des mêmes
     fonctions que la page panier et le serveur de paiement. Les
     erreurs de saisie (personnalisation manquante) restent dans le
     petit message en bas d'écran : seul le succès ouvre le tiroir.
     ============================================================ */
  var tiroir = null;
  var tiroirDeclencheur = null;
  var PAGES_SANS_TIROIR = /\/(panier|paiement|commande-confirmee)(\.html)?\/?$/;

  function elt(balise, classe, texte) {
    var n = document.createElement(balise);
    if (classe) n.className = classe;
    if (texte != null) n.textContent = texte;
    return n;
  }

  function iconeCadenas() {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var g = document.createElementNS(ns, 'g');
    g.setAttribute('class', 'ic-line');
    var rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', '5'); rect.setAttribute('y', '10.5'); rect.setAttribute('width', '14'); rect.setAttribute('height', '9.5'); rect.setAttribute('rx', '2');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5');
    g.appendChild(rect); g.appendChild(path); svg.appendChild(g);
    return svg;
  }

  function construireTiroir() {
    var fond = elt('div', 'tiroir-fond');
    fond.setAttribute('data-tiroir-fermer', '');
    var aside = elt('aside', 'tiroir');
    aside.setAttribute('role', 'dialog');
    aside.setAttribute('aria-modal', 'true');
    aside.setAttribute('aria-labelledby', 'tiroir-titre');
    aside.setAttribute('aria-hidden', 'true');

    var tete = elt('div', 'tiroir-tete');
    var titre = elt('h2', 'tiroir-titre', 'Mon panier');
    titre.id = 'tiroir-titre';
    var nb = elt('span', 'tiroir-nb');
    titre.appendChild(nb);
    var croix = elt('button', 'tiroir-croix', '×');
    croix.type = 'button';
    croix.setAttribute('aria-label', 'Fermer le panier');
    croix.setAttribute('data-tiroir-fermer', '');
    tete.appendChild(titre); tete.appendChild(croix);

    var annonce = elt('p', 'tiroir-annonce');
    annonce.setAttribute('role', 'status');
    annonce.setAttribute('aria-live', 'polite');

    var corps = elt('div', 'tiroir-corps');
    var pied = elt('div', 'tiroir-pied');
    aside.appendChild(tete); aside.appendChild(annonce); aside.appendChild(corps); aside.appendChild(pied);

    document.body.appendChild(fond);
    document.body.appendChild(aside);

    document.addEventListener('click', function (ev) {
      if (ev.target.closest && ev.target.closest('[data-tiroir-fermer]')) fermerTiroir();
    });
    document.addEventListener('keydown', function (ev) {
      if (!tiroir || !tiroir.aside.classList.contains('ouvert')) return;
      if (ev.key === 'Escape') { ev.preventDefault(); fermerTiroir(); return; }
      if (ev.key !== 'Tab') return;
      var f = aside.querySelectorAll('a[href], button:not([disabled]), input:not([disabled])');
      if (!f.length) return;
      var premier = f[0], dernier = f[f.length - 1];
      if (ev.shiftKey && document.activeElement === premier) { ev.preventDefault(); dernier.focus(); }
      else if (!ev.shiftKey && document.activeElement === dernier) { ev.preventDefault(); premier.focus(); }
    });
    document.addEventListener('panier:maj', function () {
      if (tiroir && tiroir.aside.classList.contains('ouvert')) rendreTiroir();
    });

    tiroir = { fond: fond, aside: aside, corps: corps, pied: pied, nb: nb, annonce: annonce, croix: croix };
  }

  function ligneTiroir(ligne, toutes) {
    var a = Cat.article(ligne.id);
    var estPackage = a.categorie === 'package';
    var li = elt('li', 'tiroir-ligne');

    var vignette = elt('span', 'tiroir-vignette');
    var img = document.createElement('img');
    img.src = '/' + a.image;
    img.alt = '';
    img.width = 72; img.height = 72;
    img.loading = 'lazy'; img.decoding = 'async';
    vignette.appendChild(img);

    var info = elt('div', 'tiroir-info');
    info.appendChild(elt('p', 'tiroir-nom', a.nom + (ligne.option ? ' (personnalisé)' : '')));
    if (estPackage) {
      info.appendChild(elt('p', 'tiroir-detail', 'Package · ' + a.biscuits + ' biscuits'));
    }
    var perso = resumeDetails(ligne);
    if (perso) info.appendChild(elt('p', 'tiroir-detail', perso));
    info.appendChild(elt('p', 'tiroir-prix', Cat.formater(prixLigne(ligne)) + (estPackage ? ' le package' : ' l’unité')));

    var actions = elt('div', 'tiroir-actions');
    var pas = elt('div', 'tiroir-pas');
    var moins = elt('button', null, '−');
    moins.type = 'button';
    moins.setAttribute('aria-label', 'Retirer un ' + a.nom);
    moins.disabled = ligne.qte <= 1;
    moins.addEventListener('click', function () { definirQuantite(ligne.cle, ligne.qte - 1); });
    var qte = elt('span', 'tiroir-qte', String(ligne.qte));
    qte.setAttribute('aria-label', 'Quantité : ' + ligne.qte);
    var plus = elt('button', null, '+');
    plus.type = 'button';
    plus.setAttribute('aria-label', 'Ajouter un ' + a.nom);
    // Le stock réel (quand il est renseigné) plafonne la quantité.
    var simulation = toutes.map(function (l) { return { id: l.id, qte: l.cle === ligne.cle ? l.qte + 1 : l.qte }; });
    plus.disabled = ligne.qte >= 99 || Cat.depassementsStock(simulation, {}).length > 0;
    plus.addEventListener('click', function () { definirQuantite(ligne.cle, ligne.qte + 1); });
    pas.appendChild(moins); pas.appendChild(qte); pas.appendChild(plus);
    var retirerBtn = elt('button', 'tiroir-retirer', 'Retirer');
    retirerBtn.type = 'button';
    retirerBtn.setAttribute('aria-label', 'Retirer ' + a.nom + ' du panier');
    retirerBtn.addEventListener('click', function () { retirer(ligne.cle); });
    actions.appendChild(pas); actions.appendChild(retirerBtn);
    info.appendChild(actions);

    li.appendChild(vignette);
    li.appendChild(info);
    li.appendChild(elt('span', 'tiroir-montant', Cat.formater(prixLigne(ligne) * ligne.qte)));
    return li;
  }

  function rangee(libelle, valeur, classe) {
    var r = elt('div', 'tiroir-rang' + (classe ? ' ' + classe : ''));
    r.appendChild(elt('span', null, libelle));
    r.appendChild(elt('span', null, valeur));
    return r;
  }

  function rendreTiroir() {
    var t = totaux();
    var lignes = t.lignes;
    tiroir.nb.textContent = t.nbArticles ? ' (' + t.nbArticles + ')' : '';
    tiroir.corps.innerHTML = '';
    tiroir.pied.innerHTML = '';

    if (!lignes.length) {
      var vide = elt('div', 'tiroir-vide');
      vide.appendChild(elt('p', 'tiroir-vide-titre', 'Votre panier est vide'));
      vide.appendChild(elt('p', null, 'Parcourez les collections pour composer votre commande.'));
      var voir = elt('a', 'btn btn-primary btn-small', 'Découvrir les collections');
      voir.href = '/biscuits-personnalises.html#collections';
      vide.appendChild(voir);
      tiroir.corps.appendChild(vide);
      return;
    }

    var liste = elt('ul', 'tiroir-liste');
    lignes.forEach(function (l) { liste.appendChild(ligneTiroir(l, lignes)); });
    tiroir.corps.appendChild(liste);

    /* Livraison : les règles viennent du catalogue. Un panier Magie de
       Noël se retire sur place (aucune livraison payée en ligne, aucun
       seuil des 150 CHF) ; sinon la livraison en Suisse est offerte dès
       le seuil, et coûte le tarif de base en dessous. */
    var retraitSeul = Cat.lignesRetraitSeul(lignes).length > 0;
    var seuil = Cat.SEUIL_LIVRAISON_OFFERTE;
    var offerte = !retraitSeul && t.payable >= seuil;

    tiroir.pied.appendChild(rangee('Sous-total', Cat.formater(t.payable)));
    var total;
    if (retraitSeul) {
      tiroir.pied.appendChild(rangee('Livraison', 'Retrait sur place'));
      total = rangee('Total', Cat.formater(t.payable), 'tiroir-total');
    } else if (offerte) {
      tiroir.pied.appendChild(rangee('Livraison en Suisse', 'Offerte'));
      total = rangee('Total', Cat.formater(t.payable), 'tiroir-total');
    } else {
      tiroir.pied.appendChild(rangee('Livraison', 'Calculée à l’étape suivante'));
      total = rangee('Total hors livraison', Cat.formater(t.payable), 'tiroir-total');
    }
    tiroir.pied.appendChild(total);

    var info = elt('div', 'tiroir-info-livraison');
    if (retraitSeul) {
      info.appendChild(elt('p', null, 'Magie de Noël : retrait à 1565 Vallon, dans le canton de Fribourg. Livraison à convenir par message selon votre code postal.'));
    } else if (offerte) {
      info.appendChild(elt('p', 'tiroir-bravo', 'Livraison offerte en Suisse.'));
    } else {
      var reste = seuil - t.payable;
      var p = elt('p', null, 'Plus que ');
      p.appendChild(elt('strong', null, Cat.formater(reste)));
      p.appendChild(document.createTextNode(' pour la livraison offerte dès ' + Cat.formater(seuil) + ' en Suisse.'));
      info.appendChild(p);
      var jauge = elt('span', 'tiroir-jauge');
      var rempli = elt('span', 'tiroir-jauge-rempli');
      rempli.style.width = Math.min(100, Math.round(t.payable * 100 / seuil)) + '%';
      jauge.appendChild(rempli);
      info.appendChild(jauge);
      info.appendChild(elt('p', 'tiroir-sous', 'En dessous, livraison en Suisse à ' + Cat.formater(Cat.FRAIS_LIVRAISON_SUISSE) + '. Retrait possible dans le canton de Fribourg.'));
    }
    tiroir.pied.appendChild(info);

    // Le minimum de commande : même phrase que la page panier.
    var manque = manqueMinimum(t);
    if (manque) tiroir.pied.appendChild(elt('p', 'tiroir-minimum', manque));

    var valider;
    if (manque) {
      valider = elt('a', 'btn btn-primary tiroir-valider', 'Compléter ma commande');
      valider.href = '/biscuits-personnalises.html#collections';
    } else {
      valider = elt('a', 'btn btn-primary tiroir-valider', 'Valider ma commande');
      valider.href = '/paiement.html';
    }
    tiroir.pied.appendChild(valider);
    var suite = elt('button', 'tiroir-continuer', 'Continuer mes achats');
    suite.type = 'button';
    suite.setAttribute('data-tiroir-fermer', '');
    tiroir.pied.appendChild(suite);

    var secu = elt('p', 'tiroir-secu');
    secu.appendChild(iconeCadenas());
    secu.appendChild(document.createTextNode('Paiement sécurisé'));
    tiroir.pied.appendChild(secu);
  }

  function ouvrirTiroir(annonce) {
    if (!tiroir) construireTiroir();
    tiroirDeclencheur = document.activeElement;
    rendreTiroir();
    tiroir.annonce.textContent = annonce || '';
    tiroir.aside.setAttribute('aria-hidden', 'false');
    tiroir.aside.classList.add('ouvert');
    tiroir.fond.classList.add('ouvert');
    document.body.classList.add('tiroir-ouvert');
    // Le focus entre dans le tiroir, sans faire défiler la page derrière.
    window.setTimeout(function () { tiroir.croix.focus({ preventScroll: true }); }, 30);
  }

  function fermerTiroir() {
    if (!tiroir) return;
    tiroir.aside.classList.remove('ouvert');
    tiroir.fond.classList.remove('ouvert');
    tiroir.aside.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('tiroir-ouvert');
    if (tiroirDeclencheur && tiroirDeclencheur.focus && document.contains(tiroirDeclencheur)) {
      tiroirDeclencheur.focus({ preventScroll: true });
    }
  }

  /* L'icône du header ouvre le tiroir, sauf sur les pages du parcours de
     commande où le lien renvoie normalement vers la page panier. */
  function brancherIconePanier() {
    if (PAGES_SANS_TIROIR.test(window.location.pathname)) return;
    document.querySelectorAll('[data-panier-lien]').forEach(function (lien) {
      lien.addEventListener('click', function (ev) {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button === 1) return;
        ev.preventDefault();
        ouvrirTiroir();
      });
    });
  }

  /* Un ajout réussi : le tiroir sur les pages boutique, le petit message
     partout ailleurs (pages du parcours de commande). */
  function confirmerAjout(texte) {
    if (PAGES_SANS_TIROIR.test(window.location.pathname)) annoncer(texte);
    else ouvrirTiroir(texte);
  }

  /* ---------- Photos de collection manquantes ----------
     Les images sont déposées au fur et à mesure. Tant qu'un fichier
     n'existe pas, on retire l'image plutôt que d'afficher l'icône
     de lien brisé : le cadre reste, sobre, et la carte tient. */
  function surveillerPhotos() {
    document.querySelectorAll('[data-photo-collection]').forEach(function (img) {
      function absente() {
        var cadre = img.closest('.collection-photo');
        if (cadre) cadre.classList.add('sans-photo');
        img.remove();
      }
      if (img.complete && img.naturalWidth === 0) absente();
      else img.addEventListener('error', absente);
    });
  }

  /* ============================================================
     MODALE DE SÉLECTION D'UNE COLLECTION
     ------------------------------------------------------------
     Le bouton d'une collection n'ajoute rien directement : il ouvre
     cette fenêtre, où le client compose son assortiment biscuit par
     biscuit. C'est ce qui permet de mélanger les modèles, et de
     mélanger ensuite les collections dans le panier.
     ============================================================ */
  var dialogue = null;
  var dernierDeclencheur = null;

  function construireDialogue() {
    if (dialogue) return dialogue;
    dialogue = document.createElement('div');
    dialogue.className = 'choix-modale';
    dialogue.setAttribute('role', 'dialog');
    dialogue.setAttribute('aria-modal', 'true');
    dialogue.setAttribute('aria-labelledby', 'choix-titre');
    dialogue.hidden = true;
    dialogue.innerHTML =
      '<div class="choix-fond" data-fermer></div>' +
      '<div class="choix-boite" role="document">' +
      '  <header class="choix-entete">' +
      '    <div>' +
      '      <span class="eyebrow" data-choix-sur-titre></span>' +
      '      <h2 id="choix-titre" data-choix-titre></h2>' +
      '    </div>' +
      '    <button type="button" class="choix-fermer" data-fermer aria-label="Fermer">&times;</button>' +
      '  </header>' +
      '  <p class="choix-intro" data-choix-intro></p>' +
      '  <div class="choix-liste" data-choix-liste></div>' +
      '  <footer class="choix-pied">' +
      '    <p class="choix-resume" data-choix-resume aria-live="polite"></p>' +
      '    <button type="button" class="btn btn-primary" data-choix-valider>Ajouter la sélection au panier</button>' +
      '  </footer>' +
      '</div>';
    document.body.appendChild(dialogue);
    dialogue.addEventListener('click', function (e) {
      if (e.target.hasAttribute('data-fermer')) fermerDialogue();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !dialogue.hidden) fermerDialogue();
    });
    return dialogue;
  }

  function fermerDialogue() {
    if (!dialogue) return;
    dialogue.hidden = true;
    document.body.classList.remove('modale-ouverte');
    if (dernierDeclencheur) dernierDeclencheur.focus();
  }

  /* Un champ de personnalisation, texte libre ou choix fermé. */
  function champHTML(champ, prefixe) {
    var bloc = document.createElement('div');
    bloc.className = 'choix-champ';
    var id = prefixe + '-' + champ.cle;
    var label = document.createElement('label');
    label.setAttribute('for', id);
    label.textContent = champ.libelle;
    var saisie;
    if (champ.type === 'choix') {
      saisie = document.createElement('select');
      (champ.options || []).forEach(function (o) {
        var opt = document.createElement('option');
        opt.value = o;
        opt.textContent = o;
        saisie.appendChild(opt);
      });
    } else {
      saisie = document.createElement('input');
      saisie.type = 'text';
      if (champ.exemple) saisie.placeholder = champ.exemple;
      if (champ.max) saisie.maxLength = champ.max;
    }
    saisie.id = id;
    saisie.name = champ.cle;
    bloc.appendChild(label);
    bloc.appendChild(saisie);
    return { bloc: bloc, saisie: saisie, cle: champ.cle };
  }

  function ouvrirCollection(c) {
    var d = construireDialogue();
    dernierDeclencheur = document.activeElement;

    d.querySelector('[data-choix-sur-titre]').textContent = c.occasion;
    d.querySelector('[data-choix-titre]').textContent = c.nom;
    d.querySelector('[data-choix-intro]').textContent =
      'Choisissez vos biscuits à l’unité. Vous pouvez ensuite compléter avec d’autres collections : ' +
      'le minimum de ' + Cat.MIN_BISCUITS + ' biscuits porte sur l’ensemble du panier.';

    var liste = d.querySelector('[data-choix-liste]');
    liste.innerHTML = '';
    var etats = [];
    /* Résumé et bouton relevés avant la boucle : chaque modèle appelle
       majResume() dès sa création pour se mettre à zéro, et majResume a
       besoin des deux. */
    var resume = d.querySelector('[data-choix-resume]');
    var valider = d.querySelector('[data-choix-valider]');
    // La coquille est partagée avec la modale des packages, qui change ce
    // libellé : le remettre plutôt que de supposer qu'il n'a pas bougé.
    valider.textContent = 'Ajouter la sélection au panier';

    c.produits.forEach(function (p) {
      var etat = { produit: p, qte: 0, champs: [], option: null, champsOption: [] };
      var rang = document.createElement('div');
      rang.className = 'choix-rang';

      var texte = document.createElement('div');
      texte.className = 'choix-rang-texte';
      var nom = document.createElement('span');
      nom.className = 'choix-nom';
      nom.textContent = p.nom;
      texte.appendChild(nom);
      var prix = document.createElement('span');
      prix.className = 'choix-prix';
      prix.textContent = Cat.formater(p.prix);
      texte.appendChild(prix);
      if (p.champs.length || p.option) {
        var badge = document.createElement('span');
        badge.className = 'choix-badge';
        badge.textContent = 'Personnalisable';
        texte.appendChild(badge);
      }
      rang.appendChild(texte);

      /* Compteur : deux boutons et un champ, assez grands pour le pouce. */
      var pas = document.createElement('div');
      pas.className = 'choix-pas';
      var moins = document.createElement('button');
      moins.type = 'button';
      moins.textContent = '−';
      moins.setAttribute('aria-label', 'Retirer un ' + p.nom);
      var champ = document.createElement('input');
      champ.type = 'number';
      champ.min = '0';
      champ.max = '99';
      champ.value = '0';
      champ.inputMode = 'numeric';
      champ.setAttribute('aria-label', 'Nombre de ' + p.nom);
      var plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = '+';
      plus.setAttribute('aria-label', 'Ajouter un ' + p.nom);
      pas.appendChild(moins); pas.appendChild(champ); pas.appendChild(plus);
      rang.appendChild(pas);

      /* Personnalisation : n'apparaît que si le biscuit est retenu. */
      var perso = document.createElement('div');
      perso.className = 'choix-perso';
      perso.hidden = true;

      if (p.option) {
        var ligneOption = document.createElement('label');
        ligneOption.className = 'choix-option';
        var coche = document.createElement('input');
        coche.type = 'checkbox';
        var libelle = document.createElement('span');
        libelle.textContent = p.option.libelle + ' (+ ' + Cat.formater(p.option.supplement) + ')';
        ligneOption.appendChild(coche);
        ligneOption.appendChild(libelle);
        perso.appendChild(ligneOption);
        etat.option = coche;
      }

      var zoneChamps = document.createElement('div');
      zoneChamps.className = 'choix-champs';
      p.champs.forEach(function (ch) {
        var f = champHTML(ch, 'ch-' + p.id);
        zoneChamps.appendChild(f.bloc);
        etat.champs.push(f);
      });
      if (p.option) {
        var zoneOption = document.createElement('div');
        zoneOption.className = 'choix-champs';
        zoneOption.hidden = true;
        p.option.champs.forEach(function (ch) {
          var f = champHTML(ch, 'op-' + p.id);
          zoneOption.appendChild(f.bloc);
          etat.champsOption.push(f);
        });
        perso.appendChild(zoneOption);
        etat.option.addEventListener('change', function () {
          zoneOption.hidden = !etat.option.checked;
          majResume();
        });
      }
      perso.insertBefore(zoneChamps, perso.firstChild);

      if (p.champs.length > 1 || (p.champs.length && p.option)) {
        var aide = document.createElement('p');
        aide.className = 'choix-aide';
        aide.textContent = 'Pour plusieurs personnalisations différentes du même biscuit, ajoutez-le une première fois, puis revenez le choisir à nouveau.';
        perso.appendChild(aide);
      }

      if (p.champs.length || p.option) rang.appendChild(perso);

      function definir(n) {
        etat.qte = Math.min(99, Math.max(0, n));
        champ.value = String(etat.qte);
        moins.disabled = etat.qte === 0;
        rang.classList.toggle('retenu', etat.qte > 0);
        perso.hidden = etat.qte === 0;
        majResume();
      }
      moins.addEventListener('click', function () { definir(etat.qte - 1); });
      plus.addEventListener('click', function () { definir(etat.qte + 1); });
      champ.addEventListener('input', function () { definir(parseInt(champ.value, 10) || 0); });
      definir(0);

      liste.appendChild(rang);
      etats.push(etat);
    });

    function majResume() {
      var n = 0, total = 0;
      etats.forEach(function (e) {
        if (!e.qte) return;
        n += e.qte;
        total += Cat.prixUnitaire(e.produit, e.option && e.option.checked) * e.qte;
      });
      valider.disabled = n === 0;
      if (!n) {
        resume.textContent = 'Aucun biscuit sélectionné pour l’instant.';
        return;
      }
      var t = totaux();
      /* On choisit ici des biscuits à l'unité : le minimum s'appliquera
         donc, quels que soient les packages déjà au panier. Ce qui
         compte, c'est ce qui s'y trouve déjà à l'unité, plus ce que
         cette modale va ajouter. */
      var reste = Math.max(0, Cat.MIN_BISCUITS - (t.individuels + n));
      resume.textContent = n + ' biscuit' + (n > 1 ? 's' : '') + ' · ' + Cat.formater(total) +
        (reste > 0
          ? ' — il en manquera ' + reste + ' pour atteindre le minimum de ' +
            Cat.MIN_BISCUITS + '.'
          : ' — minimum de ' + Cat.MIN_BISCUITS + ' biscuits à l’unité atteint.');
    }

    valider.onclick = function () {
      var choix = [];
      etats.forEach(function (e) {
        if (!e.qte) return;
        var details = {};
        e.champs.forEach(function (f) {
          var v = (f.saisie.value || '').trim();
          if (v) details[f.cle] = v;
        });
        var avecOption = !!(e.option && e.option.checked);
        if (avecOption) {
          e.champsOption.forEach(function (f) {
            var v = (f.saisie.value || '').trim();
            if (v) details[f.cle] = v;
          });
        }
        choix.push({ id: e.produit.id, qte: e.qte, option: avecOption,
                     details: Object.keys(details).length ? details : null });
      });
      var n = ajouterPlusieurs(choix);
      fermerDialogue();
      confirmerAjout(n + ' biscuit' + (n > 1 ? 's' : '') + ' de la collection ' + c.nom + ' ajouté' + (n > 1 ? 's' : '') + ' au panier.');
    };

    majResume();
    d.hidden = false;
    document.body.classList.add('modale-ouverte');
    d.querySelector('.choix-boite').scrollTop = 0;
    d.querySelector('.choix-fermer').focus();
  }

  /* ---------- Cartes package d'une page collection ----------
     Une carte package montre déjà l'offre en entier — nom, prix,
     composition : il n'y a rien à demander de plus. Le bouton ajoute
     donc CE package précis directement, avec la même fonction ajouter()
     que la modale du choix à l'unité utilise, sans ouvrir aucune
     fenêtre. */
  function brancherPackagesDirects() {
    document.querySelectorAll('[data-package-ajouter]').forEach(function (bouton) {
      if (bouton.dataset.branche) return;
      bouton.dataset.branche = '1';
      bouton.addEventListener('click', function () {
        /* Un package peut porter une personnalisation (le bonnet du coffret
           de Noël) : saisie dans sa carte, obligatoire si le catalogue
           l'exige. */
        var id = bouton.getAttribute('data-package-ajouter');
        var carte = bouton.closest('article');
        var saisies = carte ? carte.querySelectorAll('[data-champ]') : [];
        var details = {};
        var vide = null;
        saisies.forEach(function (saisie) {
          var v = (saisie.value || '').trim();
          if (v) details[saisie.getAttribute('data-champ')] = v;
          else if (!vide) vide = saisie;
        });
        details = Object.keys(details).length ? details : null;
        if (Cat.personnalisationManquante([{ id: id, details: details }]).length) {
          annoncer('Précisez le prénom ou le texte du bonnet avant d’ajouter le coffret.');
          if (vide) { vide.setAttribute('aria-invalid', 'true'); vide.focus(); }
          return;
        }
        var a = ajouter(id, 1, details, false);
        if (a && saisies.length) saisies.forEach(function (saisie) { saisie.value = ''; saisie.removeAttribute('aria-invalid'); });
        if (a) confirmerAjout('« ' + a.nom + ' » (' + a.biscuits + ' biscuits) ajouté au panier.');
      });
    });
  }

  /* ---------- Cartes produit d'une page collection ----------
     La grille d'une page /collections/<slug> ajoute directement depuis
     sa carte, sans passer par la modale : chaque carte réutilise telles
     quelles les classes du compteur et des champs de personnalisation
     de la modale (.choix-pas, .choix-champ…), déjà stylées, et son
     bouton appelle ajouter() — exactement la fonction que la modale
     utilise. Aucune seconde logique de panier. */
  function brancherCartesProduits() {
    document.querySelectorAll('[data-produit-carte]').forEach(function (carte) {
      if (carte.dataset.branche) return;
      carte.dataset.branche = '1';
      var a = Cat.article(carte.getAttribute('data-produit-carte'));
      if (!a) return;

      var champ = carte.querySelector('.choix-pas input');
      var moins = carte.querySelector('[data-role="moins"]');
      var plus = carte.querySelector('[data-role="plus"]');
      var option = carte.querySelector('.choix-option input');
      var champsPerso = carte.querySelectorAll('[data-champ]');
      var champsOption = carte.querySelectorAll('[data-champ-option]');
      var zoneOption = carte.querySelector('.produit-option-champs');
      var bouton = carte.querySelector('.produit-ajouter');
      if (!champ || !bouton) return;

      function definir(n) {
        n = Math.min(99, Math.max(1, parseInt(n, 10) || 1));
        champ.value = String(n);
      }
      if (moins) moins.addEventListener('click', function () { definir(champ.value - 1); });
      if (plus) plus.addEventListener('click', function () { definir(Number(champ.value) + 1); });
      champ.addEventListener('input', function () { definir(champ.value); });

      if (option && zoneOption) {
        option.addEventListener('change', function () { zoneOption.hidden = !option.checked; });
      }

      bouton.addEventListener('click', function () {
        var qte = parseInt(champ.value, 10) || 1;
        var details = {};
        champsPerso.forEach(function (saisie) {
          var v = (saisie.value || '').trim();
          if (v) details[saisie.getAttribute('data-champ')] = v;
        });
        // Personnalisation indispensable : on le dit, on ne l'ajoute pas.
        if (Cat.personnalisationManquante([{ id: a.id, details: details }]).length) {
          var vide = null;
          champsPerso.forEach(function (saisie) { if (!vide && !(saisie.value || '').trim()) vide = saisie; });
          annoncer('Précisez la personnalisation (' + a.champs.map(function (c) { return c.libelle.toLowerCase(); }).join(', ') + ') avant d’ajouter ce biscuit.');
          if (vide) { vide.setAttribute('aria-invalid', 'true'); vide.focus(); }
          return;
        }
        var avecOption = !!(option && option.checked);
        if (avecOption) {
          champsOption.forEach(function (saisie) {
            var v = (saisie.value || '').trim();
            if (v) details[saisie.getAttribute('data-champ-option')] = v;
          });
        }
        ajouter(a.id, qte, Object.keys(details).length ? details : null, avecOption);
        confirmerAjout(qte + ' × ' + a.nom + ' ajouté' + (qte > 1 ? 's' : '') + ' au panier.');
        definir(1);
        champsPerso.forEach(function (saisie) { saisie.value = ''; });
        champsOption.forEach(function (saisie) { saisie.value = ''; });
        if (option) { option.checked = false; if (zoneOption) zoneOption.hidden = true; }
      });
    });
  }

  /* ---------- Boutons « Choisir mes biscuits » ---------- */
  function brancherBoutons() {
    document.querySelectorAll('[data-collection]').forEach(function (bouton) {
      if (bouton.dataset.branche) return;
      bouton.dataset.branche = '1';
      bouton.addEventListener('click', function (e) {
        e.preventDefault();
        /* Une collection sans modèle tarifé n'ouvre rien : la modale
           serait vide. La page ne lui donne pas de bouton, mais un lien
           direct ne doit pas non plus mener dans le mur. */
        var c = Cat.collection(bouton.getAttribute('data-collection'));
        if (c && c.produits.length) ouvrirCollection(c);
      });
    });
  }

  /* ---------- Commande en cours ----------
     SumUp ne connaît qu'un montant et un libellé : la page de
     confirmation ne peut donc pas lui redemander le détail de la
     commande. On en garde une copie au moment de partir payer, et
     c'est elle qui est affichée au retour. Le montant et l'état du
     paiement, eux, restent relus auprès de SumUp : la copie décrit
     la commande, elle ne prouve pas le paiement. */
  var CLE_COMMANDE = 'jc-commande-v1';

  function memoriserCommande(commande) {
    try { window.localStorage.setItem(CLE_COMMANDE, JSON.stringify(commande)); } catch (e) { /* mémoire seule */ }
  }

  function commandeMemorisee(reference) {
    try {
      var c = JSON.parse(window.localStorage.getItem(CLE_COMMANDE) || 'null');
      if (!c || (reference && c.reference !== reference)) return null;
      return c;
    } catch (e) {
      return null;
    }
  }

  function oublierCommande() {
    try { window.localStorage.removeItem(CLE_COMMANDE); } catch (e) { /* mémoire seule */ }
  }

  /* La composition d'un package, en une ligne lisible. */
  function composition(a) {
    return (a.detail || []).map(function (d) {
      return d.qte + ' × ' + d.nom;
    }).join(', ');
  }

  /* Détails de personnalisation d'une ligne, en une phrase lisible. */
  function resumeDetails(ligne) {
    var d = ligne.details || {};
    var bouts = Object.keys(Cat.CHAMPS)
      .filter(function (k) { return d[k]; })
      .map(function (k) { return Cat.CHAMPS[k].libelle + ' : ' + d[k]; });
    return bouts.join(' · ');
  }

  /* Photographie du panier, lisible telle quelle par la page de
     confirmation et par l'e-mail : elles n'ont plus besoin du catalogue. */
  function resumeCommande() {
    var t = totaux();
    var lignes = [];
    parCollection().forEach(function (g) {
      lignes.push({ nom: g.nom, entete: true });
      g.lignes.forEach(function (l) {
        var a = Cat.article(l.id);
        lignes.push({
          nom: a.nom + (l.option ? ' (personnalisé)' : ''),
          // Un package part en cuisine par sa composition : sans elle,
          // la commande ne dit pas quoi décorer.
          details: a.categorie === 'package'
            ? composition(a) + (resumeDetails(l) ? ' — ' + resumeDetails(l) : '')
            : resumeDetails(l),
          qte: l.qte,
          unitaire: prixLigne(l),
          montant: prixLigne(l) * l.qte,
          sous: true
        });
      });
    });
    return { lignes: lignes, total: t.payable, biscuits: t.biscuits, devise: Cat.DEVISE };
  }

  window.JCPanier = {
    lire: lire,
    ajouter: ajouter,
    ajouterPlusieurs: ajouterPlusieurs,
    definirQuantite: definirQuantite,
    retirer: retirer,
    vider: vider,
    totaux: totaux,
    totauxLigne: totauxLigne,
    parCollection: parCollection,
    blocage: blocage,
    messageMinimum: messageMinimum,
    resumeDetails: resumeDetails,
    majCompteurs: majCompteurs,
    ouvrirCollection: ouvrirCollection,
    memoriserCommande: memoriserCommande,
    commandeMemorisee: commandeMemorisee,
    oublierCommande: oublierCommande,
    resumeCommande: resumeCommande,
    annoncer: annoncer,
    ouvrirTiroir: ouvrirTiroir,
    fermerTiroir: fermerTiroir
  };

  document.addEventListener('DOMContentLoaded', function () {
    majCompteurs();
    surveillerPhotos();
    brancherBoutons();
    brancherPackagesDirects();
    brancherCartesProduits();
    brancherIconePanier();
  });
})();
