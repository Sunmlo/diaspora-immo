# Sokilé Trust — jalon du 1er janvier 2027

**Bilan de recette, pas une autorisation de fusion, lancement ni paiement.**
Le front public gratuit existe ; le pilote avancé est une démonstration isolée
avec tests locaux sur données fictives. La recette intégrée hébergée reste
bloquante. Aucun pourcentage de préparation ne peut être extrapolé du nombre
de tests ni du statut Vercel.

## Référence vérifiée avant le passage

- PR [65](https://github.com/Sunmlo/diaspora-immo/pull/65) ouverte, brouillon,
  destination main, branche unique feature/sokile-trust-pilote.
  Tête initiale `d267ef3d8fc2fbc70d9c6f30b6b5757aca838672`.
- [Dernier aperçu READY avant intervention](https://diaspora-immo-8rxeyouhf-leonard16.vercel.app/trust)
  (fiche [Vercel](https://vercel.com/leonard16/diaspora-immo/8XTBXV2gqYr3KUWirBPcTb4pyA1W)).
  Aperçu historiquement protégé ; aucune nouvelle recette visuelle hébergée.
  Le nouveau commit contenant ce bilan doit être contrôlé séparément.
- Production READY `435029b680ba3d9c258677c12ea6034ad541482d` ; divergence
  GitHub avant intervention : main +8, pilote +26.
  Lecture réelle le 01/01 : /trust redirige vers
  /trust/prestataire?demande=1 (« Demandez un service »), /trust/prestataire
  direct (« Proposez vos services »), choix indépendant/entreprise, inscription
  et connexion gratuites. Aucun compte ni formulaire soumis.
  Dernière recette réelle autorisée du 21/12 : compte technique confirmé,
  demande créée puis clôturée, aucune opportunité ni notification.
  Ne compter ni ce compte ni la demande de test dans les résultats commerciaux.

## Grille fonctionnelle

| Fonction | Public / vérifié | Pilote / preuve | Reste avant activation |
|---|---|---|---|
| Accès client / prestataire | Les deux entrées ci-dessus visibles au 01/01 ; alias DM et paramètres UTM contrôlés séparément le 31/12 | Démo mémoire, routes de test distinctes | Quatre garde-fous d'intégration bloqués ; parcours connecté isolé |
| Profils indépendant / entreprise ; photo facultative | Écrans d'inscription publics ; 2 profils avec e-mail confirmé hors QA (Cameroun et Congo-Brazzaville déclaré), pas preuve de compétences | CRUD propriétaire, entreprise, photo facultative privée, contrôles et restrictions PGlite | Auth, photos et stockage isolés, reprise connectée, délivrabilité ; procédure métier et consentement |
| 17 secteurs / 12 pays, demande, opportunité et candidature | Demande gratuite ; pas de mission ni mise en relation garantie | Parcours fictif demande → ouverture → candidature compatible ; critères secteur/pays/ville/compétence, notifications internes et réconciliation idempotente testées | Parcours multi-session complet isolé, concurrence et articulation avec inscriptions publiques |
| Devis, attribution, bilan, avis | Non déclarés disponibles au public | Devis privé versionné, acceptation explicite, montant/devise figés, bilan/validation et avis par prestataire testés en local | Recette bout-en-bout avec identités fictives |
| Agenda, suivi récurrent | Non déclaré public | Historique par visite, rendez-vous/annulation, photos privées et rappels avant/retard ; verrou de bilan final testé | Concurrence et mobile physique |
| Devises | Pas de transaction réelle | EUR USD CAD GBP CHF XOF XAF ; montant exact en unités mineures, conversion indicative, règle CFA par pays | FX de règlement, prix et frais contractuels |
| UX / accessibilité / reprise | Écrans publics visibles ; pas de nouvelle recette mobile | Brouillons en mémoire par session, doubles soumissions bloquées ; anciennes recettes locales 320/390 px avec Qt WebEngine, pas d'essai physique nouveau | Rechargement non persistant par conception actuelle ; Chromium récent, 320–1440 px, clavier/lecteur d'écran, vraie saisie connectée |
| Notifications et push | Aucune livraison vérifiée dans ce passage | Alertes internes et ciblage, permissions Android/iOS, retrait, file/transport et confidentialité testés avec mocks locaux | Appareils physiques, réconciliation des abonnements, délivrance isolée ; aucun envoi réel autorisé |
| Médiation, vérifications et documents | Aucun statut de vérification métier déduit du profil confirmé | Accès séparés, pièces privées, indépendance de décision, blocage de validation en litige ; tests locaux | Gouvernance, procédure de médiation, accès Auth/PostgREST, stockage et conservation |
| PSP / commission | Aucun paiement, réservation garantie, assurance ou reversement réel | Simulateur 20 % configurable ; carte et moyens Mobile Money fictifs ; échec/retry, split, litige, libération, remboursements et contrepassations, XOF/XAF exacts ; idempotence | 0 corridor validé contractuellement, pas de devis reçu, frais/TVA/net inconnus ; contrat/KYC/entité et sandbox distinct autorisé |
| Admin finance : reçus de missions | Non activée/publication interdite | Rôle serveur réservé et refus, filtres période pays devise, CSV page courante ; historique séparé des mouvements fictifs | Auth/PostgREST isolé et révocation entre plusieurs sessions ; écran et export en navigateur |
| Admin finance : mouvements PSP | Non activée/publication interdite | Journal append-only de scénarios fictifs indépendants, montants/deltas exacts, filtres/CSV séparés ; rôle finance lecture et opérateur explicite d'écriture | Rattachement explicite au cycle de mission simulée si nécessaire, concurrence, recette hébergée ; aucune addition aux reçus |
| GA4 / acquisition | Événement mesuré signup_request du 23/12, capeafrique / job_board / trust-prestataires-afrique-centrale ; rapport distinct une session engagée ; pas d'attribution individuelle | UTM QA distinctes prévues en isolé | Consentement, instrumentation de bout en bout ; pas de conversion fictive en campagne réelle |
| Mise en service | Pas de lancement payant | Dossier technique, questions juridiques/comptables, revue documentaire PSP : [dossier](trust-mise-en-service.md), [PSP](trust-psp-evaluation.md) | Vérifications France Travail / CPAM si applicable / expert-comptable, CGU, KYC, accord contractuel, tarifs et autorisations ; plan rollback à éprouver isolément |

## Progrès concret du 01/01 : frontière des deux rapports privés

- Renforcement dans `src/trust-api.mjs` : un résultat finance ou mouvements
  demandé sous un jeton remplacé est désormais refusé même si le compte est le
  même, avant traitement de la réponse et après décodage. La règle est
  volontairement restrictive pour éviter qu'un résultat antérieur réapparaisse.
- Nouveau test transversal PGlite `tests/trust-finance-boundary.test.mjs` :
  une seule base isolée, rôles SQL fictifs, un reçu de mission simulé XOF et un
  scénario indépendant CAD. L'adaptateur HTTP est un mock local qui exécute
  les vraies RPC ; aucun appel réseau. Anonyme, client, prestataire et médiateur
  refusés ; rôle finance lit les deux périmètres séparément ; totaux et exports
  sans informations personnelles ni mélange ; révocation interdit les deux
  rapports avec le jeton encore présent et retire le droit opérateur associé.
  Le reçu du test provient de la chaîne historique simulée ; il ne valide pas
  l'intégration du nouveau journal PSP au cycle mission.
- `node --test --test-concurrency=2 tests/trust*.test.mjs` : **78/78 réussis**,
  zéro échec/annulation/skip, dont 2 nouveaux tests et les suites existantes.
  Pas de véritable serveur Auth/PostgREST ni navigateur moderne au poste ;
  ne pas assimiler le mock local à un test hébergé.
- Précontrôle statique rejoué sur copies vérifiées : main 5/5, pilote 1/5,
  `readyToMerge: false` dans les deux cas. Garde-fous manquants côté
  pilote : alias public /trust, alias /trust/client (DM), entrée catalogue
  express /?connexion=rapide, séparation de la démo si publication.
  Les vérifications locales des deux rapports ne remplacent pas la recette
  des cinq chemins sur une future intégration isolée.

## Prochain verrou prioritaire (jusqu'au 15/01)

Reprendre [le contrat des cinq chemins](trust-integration-recette.md) depuis
main alors courant, sans écrasement. Tester identités fictives et révocation
sur Auth/PostgREST isolé, interfaces des deux journaux, absence de fixtures
publiques, puis appareils/lecteur d'écran et concurrence. Tester le chemin
DM avec UTM QA en environnement isolé, sans nouvelle conversion réelle.
Un preview READY atteste la compilation, jamais la fusion. Ne pas modifier
main, les réglages, schémas distants, comptes, données réelles ou paiements.
