# Recette d'intégration non destructive — 31/12/2026

**Décision : PR 65 reste en brouillon.** Ce document et le précontrôle statique ne
fusionnent rien et ne changent aucune route, règle Vercel, variable ou base.
Pilote, préproduction protégée et production publique demeurent distincts.

## Point de référence avant intervention

- Production READY : main `435029b680ba3d9c258677c12ea6034ad541482d`.
- Pilote READY : `a252fca4c68f7b65175655cc3e7cd987a6d08fc5` (preview protégé).
- GitHub compare : 8 commits propres à main, 25 propres au pilote.
- Collisions à résoudre explicitement : `src/App.jsx`, `src/TrustClient.jsx`,
  `src/TrustProvider.jsx`, `vercel.json`. Le pilote utilise /trust pour sa
  démo mémoire et ne possède pas l'entrée catalogue express récente de main.
  Ne pas remplacer ces fichiers de main par ceux du pilote.

## Stratégie proposée pour une future étape autorisée

1. Repartir du main **alors courant**, relever ses SHA, diff et contrats de route.
   Conserver la démo sur le preview protégé distinct et ne transférer vers le
   public que les composants nécessaires, après contrôle des dépendances ;
   absence de fixtures, d'adaptateur fictif et de route démo côté public.
2. Préserver les quatre redirections temporaires exactes /trust, /trust/,
   /trust/client et /trust/client/ vers /trust/prestataire?demande=1 ; conserver
   UTM, la route prestataire directe, les headers de confidentialité et le
   catalogue express. Ne pas écraser le catalogue, les liens ou les éventuelles
   nouveautés de main. Un point de contrôle statique sans credentials est
   disponible : depuis cette branche, lancer
   `node scripts/trust-integration-preflight.mjs /chemin/instantane`.
   Résultat 0 = critères statiques seulement ; 1 = écart bloquant ; 2 = usage.
   Le précontrôle exige des redirections exactes, le composant catalogue, la
   sélection de l'espace client et l'absence de route démo dans l'application
   publique analysée. Il ne simule pas le moteur Vercel, ni les rôles serveur ;
   un écart de structure doit être examiné, pas contourné. Un résultat
   `staticPass` ne rend **jamais** `readyToMerge` vrai.
3. Seulement après accord, préparer une intégration sur copie isolée (pas
   de compte, clés ou données de production, pas de cron actif, pas d'envoi et
   pas de PSP réel). Exécuter les suites locales, puis navigateur sur
   l'intégration protégée ; vérifier le SHA et build exacts. Sur cette
   branche pilote actuelle, on ne change pas les destinations.
4. Recette finance : compte fictif authentifié avec rôle finance dédié,
   acteur fictif ordinaire et anonyme ; tester les deux RPC distinctes,
   RLS, exports et révocation, en environnement Auth/PostgREST isolé.
   Aucun accès aux états mémoire depuis parcours public, aucun fallback
   fixtures après refus, aucun rapport combiné ni export sans autorisation.
5. Validation séparée de la fusion, des migrations, du déploiement et du
   lancement. Préparer rollback basé sur sauvegarde/version vérifiées,
   jamais par écrasement du main courant.

## Grille des cinq chemins

| Chemin | Production 31/12, lecture seule | Précontrôle piloté / prochaine preuve |
|---|---|---|
| /trust avec UTM RIDD | Redirige vers /trust/prestataire?demande=1 ; quatre UTM préservés, Espace client « Demandez un service », inscription/connexion, aucun paiement ni réservation | Pilotage mémoire /trust différent : blocage si candidat public. Formulaire après authentification à tester seulement sur compte fictif isolé. |
| /trust/client avec UTM DM IG | Même destination, source instagram, medium dm, campagne guide-trust et demande=1 préservés ; écran client constaté séparément | Alias manquant dans le pilote : blocage. Tester URL et écran avec UTM exclusivement QA en isolé ; ne jamais simuler une conversion avec une campagne réelle. |
| /trust/prestataire | Espace « Proposez vos services », profil privé, indépendant/entreprise, inscription/connexion ; aucune mission garantie | Précontrôle des rewrites et sélecteur client OK dans les deux copies ; identité, mobile et flux complet encore à vérifier sur candidat isolé. |
| /?connexion=rapide | Formulaire « Agences : connectez vos annonces à Sokilé », lien catalogue, e-mail professionnel et accord explicite ; aucun envoi | Composant absent du pilote : blocage, conserver la version main. |
| Mon espace → rapprochement → reçus et mouvements PSP | Aucun journal Trust activé publiquement par ce travail | 2 RPC et vues/CSV synthétiques, refus et exactitude testés localement ; test authentifié hébergé non réalisé, protection et absence de fixtures à vérifier sur candidat isolé avant toute publication. |

La lecture des liens commerciaux exacts est un contrôle interne, non une
conversion. Aucun formulaire soumis. Les résultats d'UTM sont des preuves
d'URL conservée et non des preuves d'ingestion ou d'attribution individuelle.

Précontrôle exécuté sur les instantanés : main = 5/5 garde-fous statiques,
pilote = 1/5 (prestataire) ; 4 écarts bloquants attendus. Cela confirme
l'absence d'une intégration prête ; aucun rapprochement de branches exécuté.
