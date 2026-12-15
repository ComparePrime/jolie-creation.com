// Panier latéral : ouverture à l'ajout et depuis l'icône, fermeture
// (croix, fond, Échap), quantités, suppression, livraison offerte dès
// 150 CHF, panier Magie de Noël (retrait, jamais de seuil), passage au
// paiement. Lancer : npm run test:navigateur -- tiroir
const { BASE, ouvrir, largeur, compteur } = require('./socle.js');

(async () => {
  const w = largeur();
  const ok = compteur();
  const nav = await ouvrir();
  const page = await (await nav.newContext({ viewport: { width: w, height: 900 } })).newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));

  const ouvert = () => page.evaluate(() => !!document.querySelector('.tiroir.ouvert'));
  const texte = () => page.evaluate(() => document.querySelector('.tiroir').innerText.replace(/\s+/g, ' '));
  const attendre = (ms) => page.waitForTimeout(ms);

  await page.goto(BASE + '/collections/moto'); await attendre(700);

  // Ajout d'un produit classique : le tiroir s'ouvre, sans changer de page.
  await page.fill('#moto-vroom .choix-pas input', '12');
  await page.click('#moto-vroom .produit-ajouter'); await attendre(600);
  ok('un ajout ouvre le panier latéral sans quitter la page', await ouvert() && page.url().endsWith('/collections/moto'));
  const t1 = await texte();
  ok('le tiroir montre le nom, le prix unitaire, la quantité et le sous-total',
    /Petit rond/.test(t1) && /5 CHF l’unité/.test(t1) && /Sous-total 60 CHF/.test(t1));
  ok('il y a une miniature par article', await page.locator('.tiroir-vignette img').count() === 1);
  ok('sous 150 CHF : le montant restant pour la livraison offerte', /Plus que 90 CHF pour la livraison offerte dès 150 CHF/.test(t1));
  ok('le bouton principal mène au paiement existant',
    (await page.textContent('.tiroir-valider')).trim() === 'Valider ma commande' && await page.getAttribute('.tiroir-valider', 'href') === '/paiement.html');
  ok('« paiement sécurisé » et « continuer mes achats » sont présents', /Paiement sécurisé/.test(t1) && /Continuer mes achats/.test(t1));

  // Quantité : + met à jour les montants tout de suite.
  await page.click('.tiroir-pas button[aria-label^="Ajouter"]'); await attendre(200);
  ok('+ met à jour le sous-total immédiatement', /Sous-total 65 CHF/.test(await texte()));
  await page.click('.tiroir-pas button[aria-label^="Retirer un"]'); await attendre(200);
  ok('− met à jour le sous-total immédiatement', /Sous-total 60 CHF/.test(await texte()));

  // Fermetures.
  await page.keyboard.press('Escape'); await attendre(500);
  ok('Échap ferme le panier', !(await ouvert()));
  await page.click('[data-panier-lien]'); await attendre(500);
  ok('l’icône du header ouvre le panier sans nouvel ajout', await ouvert());
  await page.click('.tiroir-croix'); await attendre(500);
  ok('la croix ferme le panier', !(await ouvert()));
  await page.click('[data-panier-lien]'); await attendre(500);
  await page.mouse.click(5, 300); await attendre(500);
  ok('un clic à l’extérieur ferme le panier', !(await ouvert()));

  // Livraison offerte dès 150 CHF.
  await page.fill('#moto-vroom .choix-pas input', '18');
  await page.click('#moto-vroom .produit-ajouter'); await attendre(500);
  const t2 = await texte();
  ok('dès 150 CHF : livraison offerte en Suisse', /Livraison en Suisse Offerte/.test(t2) && !/Plus que/.test(t2), (t2.match(/Sous-total [^ ]+ [^ ]+/) || [])[0]);

  // Suppression.
  await page.click('.tiroir-retirer'); await attendre(300);
  ok('Retirer vide le panier et le dit', /Votre panier est vide/.test(await texte()));
  await page.click('.tiroir-croix'); await attendre(400);

  // Magie de Noël : retrait, jamais de seuil de livraison offerte.
  await page.goto(BASE + '/collections/magie-noel'); await attendre(700);
  await page.click('#magie-noel-sapin .produit-ajouter'); await attendre(600);
  const t3 = await texte();
  ok('Noël : retrait sur place, pas de livraison offerte ni de jauge',
    /Livraison Retrait sur place/.test(t3) && /1565 Vallon/.test(t3) && !/Plus que|Offerte/.test(t3));
  await page.fill('#magie-noel-sapin .choix-pas input', '40').catch(() => {});
  await page.keyboard.press('Escape'); await attendre(400);
  await page.fill('#magie-noel-sapin .choix-pas input', '40');
  await page.click('#magie-noel-sapin .produit-ajouter'); await attendre(500);
  ok('Noël : même au-dessus de 150 CHF, jamais « offerte »', !/Offerte/.test(await texte()), (await texte()).match(/Sous-total [^ ]+ [^ ]+/)[0]);

  // Passage au paiement.
  await page.click('.tiroir-valider'); await attendre(800);
  ok('« Valider ma commande » ouvre le parcours de paiement', /\/paiement(\.html)?$/.test(page.url()), page.url());

  ok('aucune erreur JavaScript', erreurs.length === 0, erreurs.join(' | '));
  await nav.close();
  process.exit(ok.bilan(w) === 0 ? 0 : 1);
})();
