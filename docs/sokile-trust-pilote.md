# Sokilé Trust · pilote privé

La route `/trust` partage l’application et les 12 pays de Sokilé. Elle ouvre par défaut une démonstration en mémoire, y compris sur les aperçus Vercel. Les profils et les opérations y sont fictifs. L’actualisation de la page efface la simulation. Les actions de Trust dans ce mode ne déposent rien en base. Le reste de l’application conserve sa configuration habituelle.

## Essai rapide

1. Ouvrir Mon espace via le pictogramme de profil. Réserver une visite au Sénégal dans Agenda. Contrôler l’heure locale, l’heure de l’appareil et le message dans le suivi.
2. Ouvrir Suivre une mission et choisir Mes visites et transmettre un compte rendu intermédiaire avec ou sans photo. Revenir au suivi puis rédiger le bilan final en tant que prestataire. Passer en Vue client. Demander une précision ou signaler une difficulté.
3. Vérifier la suspension pendant la médiation, simuler la clôture puis valider la prestation. Déposer une note sur cinq et éventuellement trois photos. Les photos du rapport restent privées. Chaque photo d’avis demande une autorisation séparée avant de figurer dans le portfolio et celle-ci peut être retirée.
4. Essayer les contrôles du prestataire et l’exercice de terrain. Le contrôle pilote ne certifie aucune identité. Ne saisir aucune pièce, donnée bancaire ni coordonnée personnelle.

## Tests reproductibles

Depuis la racine du dépôt avec les dépendances installées, lancer `node --test --test-concurrency=2 tests/trust-*.test.mjs`. Les tests PGlite construisent des bases éphémères. Le test de la boîte de réception charge l’ensemble des migrations Trust des 17 et 18 décembre 2026 dans l’ordre.

Pour le parcours navigateur, utiliser Python avec Playwright et Chromium installés et lancer `python tests/trust-ui/run.py`. La variable facultative `CHROMIUM_PATH` désigne un exécutable local. Ce test monte le composant React, utilise trois rôles fictifs, remplace la connexion et relie les appels de l’interface aux fonctions SQL par un processus PGlite local. Aucun serveur ni secret requis. Les requêtes d’accès réelles de Supabase Auth et PostgREST restent à vérifier séparément.

## Environnement connecté de test

Utiliser exclusivement une instance Supabase de test isolée avec des comptes fictifs, sans accès à la production. Appliquer dans cet environnement les migrations locales `supabase/migrations/2026121[78]*_trust_*.sql` par ordre croissant. Le rôle interne se prépare côté base via `trust_staff.account_id` pour un compte tiers indépendant. Aucun droit de s’y inscrire depuis l’application.

La commande `npm run dev -- --mode trust-test` active la connexion de test. Définir `VITE_TRUST_TEST_URL` et `VITE_TRUST_TEST_ANON_KEY` pour ce projet, uniquement avec une clé publique. Ne jamais utiliser de clé privilégiée. Tester avec une origine et un profil de navigateur réservés aux essais. Le paramètre `?demo=1` force le mode en mémoire pour Trust même dans ce mode de développement.

## Limites avant ouverture

- Les notifications se consultent sur le site. Le compteur se rafraîchit chaque minute quand la page est visible. Aucun envoi de mail, SMS ou notification mobile.
- Le montant est calculé par intervention sur le tarif du prestataire. La commission de 20 % reste une hypothèse. Les reçus ne matérialisent aucun débit ou virement. Les contrôles et les décisions de médiation n’ont aucun effet financier.
- Tester la vraie session sur un environnement séparé, les permissions et la confidentialité des photos. Définir la procédure de vérification, la conservation des données et la politique de modération avant toute ouverture.

## Journal du 18 décembre 2026

- Contrôle en lecture seule sur les versions publiques et de test. La page `/trust/prestataire` et son script répondent en HTTP 200. La version publique de `/trust` renvoie 404, le pilote répond en préproduction. La branche ne reprend pas la préférence de versement ajoutée sur main. Aucun changement de production.
- Dans Mon espace → Mes visites, le prestataire documente un rendez-vous passé ou ajoute une visite hors agenda. Les missions récurrentes et de longue durée restent en cours. L’historique est propre à chaque couple mission et prestataire. Jusqu’à trois photos privées par visite, consultables à la demande. Seul le bilan final déclenche la validation habituelle. Les avis et le règlement simulé restent au niveau de la mission.
- Les rappels internes apparaissent à l’ouverture de Mon espace pour les rendez-vous des prochaines 24 heures et les visites passées sans compte rendu. Une annulation ou un compte rendu rattaché retire le rappel. Aucun envoi externe. La démo conserve les brouillons de visite en mémoire pendant la navigation. Recharger la page les efface.
- Essais locaux sur données fictives. Tests Node et PGlite sur l’historique, les refus d’accès, les doublons, les photos, les rappels et les devises. Parcours des visites et formulaires prestataires indépendant et entreprise avec sauvegarde simulée à 320 et 390 px sous Qt WebEngine, avec adaptations de compatibilité pour le moteur Chromium 83. Le scénario de visites est repris dans `tests/trust-ui/run.py`. Le parcours Playwright complet reste à rejouer sur Chromium récent.
- Suite du pilote privé. Tester sur appareils physiques et avec lecteur d’écran, élargir la reprise de saisie aux autres formulaires et vérifier le cas d’un bilan final avec rendez-vous encore ouverts. Contrôler l’intégration Auth et PostgREST uniquement en environnement isolé autorisé. Aucun compte réel, aucune migration distante.
