# Tarifs et devises

Le tarif du prestataire et le budget du client restent distincts. La simulation de règlement reprend le tarif unitaire d’origine, y compris si le client affiche son équivalent en livres sterling, en dollars canadiens ou en euros. Un changement d’affichage ne réécrit jamais une offre ou un reçu.

- La région du navigateur suggère une première devise. Seul le code choisi manuellement est mémorisé sur cet appareil. Aucun service de géolocalisation.
- XOF au Bénin, au Burkina Faso, en Côte d’Ivoire, au Mali, au Niger, au Sénégal et au Togo. XAF au Cameroun, en Centrafrique, au Congo, au Gabon et au Tchad. La saisie locale est en francs entiers.
- Les devises EUR, CAD, USD, GBP et CHF peuvent être saisies avec deux décimales au maximum. Le prix minimum de simulation est de cinq unités mineures.
- Les deux francs CFA gardent des codes séparés. Les équivalences indicatives en euros reposent sur la parité de 655,957 de la [BCEAO](https://www.bceao.int/fr/cours/cours-de-reference-des-principales-devises-contre-Franc-CFA) et de la [BEAC](https://www.beac.int/).
- Le service GET /api/trust-rates lit les [références BCE](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html) avec un délai de cache CDN de deux heures. Aucun prix ni compte transmis au fournisseur de taux. Le site tente une mise à jour à l’ouverture puis toutes les trois heures quand il est visible. Le relevé du 16 décembre 2026 sert de repli daté, jamais au-delà de sept jours en ligne. En cas d’indisponibilité, le tarif d’origine reste visible. La démo autonome utilise un exemple daté sans accès réseau.
- Les équivalences sont arrondies séparément. La commission de 20 % reste une hypothèse. Aucun taux n’est garanti et aucune opération financière n’est déclenchée.

## Vérification

Sur /trust, ouvrir Mon espace et changer la devise d’affichage. Vérifier le tarif de la mission sénégalaise et la simulation de règlement, puis changer de devise et contrôler l’invariance du reçu. Sur le formulaire de mission, choisir le Cameroun et vérifier le code XAF. Le parcours séparé /trust/prestataire enregistre uniquement le montant et la devise saisis.
