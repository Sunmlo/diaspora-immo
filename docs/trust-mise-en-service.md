# Sokilé Trust — dossier de préparation à la mise en service (pilote)
Dernière mise à jour : 30 décembre 2026. **Document de travail, non autorisation de mise en production.**
Aucun compte de paiement, contrat, activité payante, migration distante ni fonds réels.

## Périmètres à ne pas confondre
- Public : /trust redirige vers /trust/prestataire?demande=1 ; dépôt gratuit de demande et profil prestataire indépendant/entreprise. Pas de réservation ni paiement à ce stade. Ne pas exposer les fixtures.
- PR 65 : feature/sokile-trust-pilote vers main, brouillon ; démonstration en mémoire par défaut, données fictives. Les fonctionnalités connectées et les migrations ne sont pas déclarées disponibles publiquement. Consulter le journal technique et la recette de la tête exacte.
- Rapprochement finance : accès serveur distinct de la médiation, rôle réservé et non provisionné ; reçus simulés historiques uniquement côté RPC. Dans la démo, exemples PSP indépendants, remboursements/échecs fictifs inclus. Le journal serveur distinct `synthetic_psp_movements` (29/12) couvre le cycle simulé et les contrepassations, réservé aux financeurs habilités en lecture et aux opérateurs de simulation explicitement inscrits pour écrire ; aucun rôle provisionné. Rapport RPC séparé, raccordé à un écran/CSV de mouvements distinct des anciens reçus (30/12). Pas d'agrégat multi-devises ; commissions brutes, frais/TVA/net non déterminés.

## Checklist avant toute autorisation de mise en service
1. [ ] Choisir l'entité et obtenir les avis écrits adaptés à la situation (France Travail, CPAM/médecin si arrêt, expert-comptable). Ne pas immatriculer ni commencer l'activité commerciale par ce document.
2. [ ] Choisir le PSP sous contrat, contrôler pays par pays la collecte et les reversements carte/Mobile Money, le split, la prise en charge KYC/KYB, le cantonnement par le PSP, la disponibilité du virement de commission en France, la devise de règlement et les coûts. Ne pas encaisser sur le compte Sokilé les fonds dus aux tiers. Voir docs/trust-psp-evaluation.md ; couverture et coûts non confirmés = blocage, non « zéro ».
3. [ ] Valider tarif, assiette de commission, TVA, frais PSP/change/réserve/remboursement, facture et montant net. Le taux de 20 % reste une simulation, pas une décision de tarif public. Faire valider CGU/mentions légales, règles de litige/annulation, obligations de plateforme, confidentialité et conservation ; pas de garantie implicite, ni d'assurance sans accord.
4. [ ] Créer seulement après autorisation une base isolée pour valider Auth/PostgREST, politiques RLS, droits finance/médiation, révocation, accès direct, photos privées et notifications. Provisionner des identités fictives ; tester les migrations de la branche dans l'ordre et dans une base vierge, puis simuler une restauration sur copie fictive. Exécuter les advisors dans cet environnement. Vérifier la compatibilité des versions ; aucun schéma/donnée distant modifié par ce dossier.
5. [ ] Exécuter tous les tests unitaires, PGlite et navigateur : 17 secteurs / 12 pays, indépendant/entreprise, photo facultative, formulaires/reprise, demande→candidature→devis→suivi→avis, rappels, notifications ciblées, iOS/Android, lecture d'écran et écrans 320–1440 px. Valider délivrabilité et consentement/attribution GA4 avec données fictives identifiées, sans envoi externe non autorisé.
6. [ ] Compléter rapprochement serveur du cycle PSP simulé : journal privé et RPC synthétiques testés localement (échecs/retries par référence distincte, remboursements partiels/intégraux, contrepassation après répartition, idempotence, litiges, cohérence écritures/solde et filtres). Restent rattachement explicite au cycle de mission simulée, tests multi-session et vérification des permissions Auth/PostgREST. Ne pas additionner anciens reçus et scénarios synthétiques ; le journal ne représente aucun flux réel. Pas de PSP réel ni paiement sandbox externe sans nouvelle autorisation.
7. [ ] Après accord contractuel/technique, tester dans le sandbox isolé du PSP les webhooks authentifiés, replay, délais, signatures, rapprochement et réconciliation, KYC fictif si supporté. Conserver références, statuts et preuves ; jamais de PAN/CVV, ni de secrets dans le client ou les exports.
8. [ ] Préparer variables d'environnement par environnement : identifiant/URL Supabase isolé, clé publique client, secrets exclusivement serveur (service role si strictement nécessaire, signature webhook, identifiants PSP, secrets de cron/push). Ne donner aucune valeur ici ; documenter les noms définitifs lors du choix de l'adaptateur, pas inventer des clés/configurations. Séparer preview et production, refuser par défaut un mode monétaire réel en l'absence de configuration et autorisation.
9. [ ] Recette de préproduction par commit exact (aucun compte réel) ; URL/READY, tests, limitations fonctionnelles, tests de charge et sécurité. Approbation distincte de publication/fusion/migration et des paiements. Contrôler que les scripts automatiques ne notifient ni ne collectent de données réelles.
10. [ ] Plan de rollback à tester avant ouverture : sauvegarde vérifiée et restauration sur environnement isolé ; inventorier état/migrations/versions ; en cas d'incident suspendre les nouveaux flux via mécanisme documenté et validé, consigner clés d'idempotence et rapprochements pour éviter doublons ; retour à l'artefact précédent uniquement après vérification de compatibilité du schéma et des événements. Ne pas effacer l'historique financier ni tenter de rollback production depuis le pilote.

## À poser à France Travail, à la CPAM et à l'expert-comptable (aucune démarche lancée)
- Quelle date exacte d'inscription et de démarrage effectif retenir compte tenu de la fin de contrat, des différés d'indemnisation et d'une éventuelle période d'arrêt ? Les essais techniques, gratuites inscriptions et prospection déjà déléguée ont-ils une incidence à déclarer ?
- Quel régime ARE s'applique à la date d'engagement de la procédure de licenciement et à la date d'ouverture des droits ? Quel calendrier de déclaration, quels justificatifs et quelles modalités de calcul du cumul, y compris si aucun revenu n'est versé au début ?
- Le plafond de 60 % des droits restants dans le régime applicable au cumul activité non salariée/ARE s'applique-t-il, et quelle procédure, quelles conditions et échéance pour demander au besoin le reliquat de 40 % ? Distinguer maintien mensuel ARE et ARCE. Demander une simulation individuelle écrite.
- Si un arrêt est en cours, quelles activités même non rémunérées sont expressément permises par le prescripteur et comment les déclarer à la CPAM ? Comment éviter un trop-perçu d'IJ et vérifier la disponibilité requise pour l'ARE ?
- Comparer SASU à l'IS sans rémunération initiale (décision formalisée), autres statuts et une ou deux entités ; déterminer traitement des dividendes, charges, TVA sur commissions France/étranger, établissement stable, obligations des plateformes, facturation et comptabilité des fonds tiers. Ne pas considérer une société sans rémunération comme une garantie de maintien ARE/IJ.
- Quelles attestations de non-rémunération, PV, déclarations mensuelles, pièces comptables et obligations fiscales/sociales fournir ? Faire déclarer intégralement activité/revenus selon les règles ; pas de dissimulation ni de paiement avant validation.

Sources officielles consultées le 28/12/2026, à vérifier de nouveau au moment de la décision :
- France Travail, [Je crée, je reprends une entreprise](https://www.francetravail.fr/candidat/mes-droits-aux-aides-et-allocati/a-chaque-situation-son-allocatio/quelle-est-ma-situation-professi/je-reprends-une-activite-ou-une/je-cree-je-reprends-une-entrepri.html) : cumul et plafond lié aux droits et à la date de la procédure.
- France Travail, [ARCE](https://www.francetravail.fr/candidat/je-creereprends-une-entreprise/les-aides-financieres-creation-d/aide-a-la-reprise-et-a-la-creati.html) : option distincte du maintien mensuel et conditions.
- Assurance Maladie, [Arrêt maladie salarié et SASU (réponse certifiée)](https://forum-assures.ameli.fr/questions/3708921) : activité durant l'arrêt non présumée autorisée. Demander un avis individualisé avant toute démarche.

## Pré-recette du 30/12 — grille à confirmer sur le commit final

| Fonction | Public | Pilote / test | Dépendance ou limite |
|---|---|---|---|
| Parcours client et prestataire | URL et écran de connexion/inscription gratuits vérifiés le 30/12 | indépendant/entreprise, photo facultative privée, formulaire/reprise fictifs | aucun compte créé aujourd'hui, délivrabilité et attribution complète à surveiller |
| Demandes, candidatures, devis, missions/visites, avis | demande gratuite et espace prestataire ; fonctionnalités avancées non publiées | Node/PGlite avec acteurs fictifs et droits isolés | Auth/PostgREST isolé et parcours navigateur/mobile physique à confirmer |
| Devises | aucune transaction réelle | 7 devises, prix originaux en unités mineures, conversion indicative testée | taux de règlement et coûts PSP contractuels inconnus |
| Rappels / notifications | aucun envoi testé aujourd'hui | rappels internes et push ciblé testé avec mocks et permissions simulées | iOS/Android physiques, délivrance et consentement, service externe désactivé |
| Paiements/commission | non activés | simulateur 20 %, échec/retry, split, litige, remboursement et contrepassation ; journal serveur synthétique séparé | aucun PSP/contrat, aucun rôle provisionné, pas de rapprochement réel |
| Administration finance | non publiée | deux rapports et CSV séparés, refus et données périmées testés ; jamais de fallback mémoire connecté | vue physique et Auth/PostgREST, concurrence réelle, liaison mission-journal non vérifiées |
| Lancement légal et financier | non autorisé | documentation technique préparée | France Travail, CPAM si applicable, expert-comptable, entité, CGU, KYC, accord PSP, tarifs et autorisations |

Suite de recette locale de la tête préparée le 30 : 72/72 tests Trust Node/PGlite (concurrence 2). Aucun test réel de paiement, aucune migration distante ni activation, aucune recette physique nouvelle. Valider le déploiement du commit effectivement enregistré avant de finaliser le bilan.

### Addendum 31/12 — non-régression de l'acquisition

Voir [recette d'intégration et grille des cinq chemins](trust-integration-recette.md).
Production publique : deux alias client avec UTM conservés, accès prestataire
distinct, formulaire catalogue express observés sans soumission. Le pilote
n'est pas un candidat d'intégration : 4 garde-fous statiques bloqués sur 5,
précontrôle exécutable ajouté et 76/76 tests Trust locaux réussis. Aucun nouveau
comportement, aucune fusion ni activation. Vérifier les deux journaux privés
avec identités fictives et refus en environnement Auth/PostgREST isolé avant
d'évaluer une intégration ; l'aperçu READY ne suffit pas.

### Addendum 01/01 — bilan de jalon

Voir [grille consolidée du 01/01](trust-bilan-2027-01-01.md) : **78/78 tests
Trust locaux réussis**, dont nouvelle preuve PGlite de la séparation des
deux rapports, droits des acteurs et révocation finance, et refus côté API
d'un résultat demandé sous un jeton remplacé. Aucune recette hébergée
Auth/PostgREST, mobile physique ou intégration nouvelle. Les quatre écarts
statiques de la branche, les conditions commerciales/contractuelles/juridiques
et le besoin de recette isolée restent ouverts ; aucun point de mise en
service réelle n'est validé par le seul build ou par cette grille.
