# Sokilé Trust · pilote privé

La route `/trust` partage l’application et les 12 pays de Sokilé. Elle ouvre par défaut une démonstration en mémoire, y compris sur les aperçus Vercel. Les profils et les opérations y sont fictifs. L’actualisation de la page efface la simulation. Les actions de Trust dans ce mode ne déposent rien en base. Le reste de l’application conserve sa configuration habituelle.

## Essai rapide

1. Ouvrir Mon espace via le pictogramme de profil. Réserver une visite au Sénégal dans Agenda. Contrôler l’heure locale, l’heure de l’appareil et le message dans le suivi.
2. Ouvrir Suivre une mission et transmettre un compte rendu en tant que prestataire. Passer en Vue client. Demander une précision ou signaler une difficulté.
3. Vérifier la suspension pendant la médiation, simuler la clôture puis valider la prestation. Déposer une note sur cinq et éventuellement trois photos. Les photos du rapport restent privées. Chaque photo d’avis demande une autorisation séparée avant de figurer dans le portfolio et celle-ci peut être retirée.
4. Essayer les contrôles du prestataire et l’exercice de terrain. Le contrôle pilote ne certifie aucune identité. Ne saisir aucune pièce, donnée bancaire ni coordonnée personnelle.

## Tests reproductibles

Depuis la racine du dépôt avec les dépendances installées, lancer `node --test --test-concurrency=2 tests/trust-*.test.mjs`. Les tests PGlite construisent des bases éphémères. Le test de la boîte de réception charge l’ensemble des migrations Trust du 17 décembre 2026 dans l’ordre.

Pour le parcours navigateur, utiliser Python avec Playwright et Chromium installés et lancer `python tests/trust-ui/run.py`. La variable facultative `CHROMIUM_PATH` désigne un exécutable local. Ce test monte le composant React, utilise trois rôles fictifs, remplace la connexion et relie les appels de l’interface aux fonctions SQL par un processus PGlite local. Aucun serveur ni secret requis. Les requêtes d’accès réelles de Supabase Auth et PostgREST restent à vérifier séparément.

## Environnement connecté de test

Utiliser exclusivement une instance Supabase de test isolée avec des comptes fictifs, sans accès à la production. Appliquer dans cet environnement les migrations `supabase/migrations/20261217*_trust_*.sql` par ordre croissant. Le rôle interne se prépare côté base via `trust_staff.account_id` pour un compte tiers indépendant. Aucun droit de s’y inscrire depuis l’application.

La commande `npm run dev -- --mode trust-test` active la connexion de test. Définir `VITE_TRUST_TEST_URL` et `VITE_TRUST_TEST_ANON_KEY` pour ce projet, uniquement avec une clé publique. Ne jamais utiliser de clé privilégiée. Tester avec une origine et un profil de navigateur réservés aux essais. Le paramètre `?demo=1` force le mode en mémoire pour Trust même dans ce mode de développement.

## Limites avant ouverture

- Les notifications se consultent sur le site. Le compteur se rafraîchit chaque minute quand la page est visible. Aucun envoi de mail, SMS ou notification mobile.
- Le montant est calculé par intervention sur le tarif du prestataire. La commission de 20 % reste une hypothèse. Les reçus ne matérialisent aucun débit ou virement. Les contrôles et les décisions de médiation n’ont aucun effet financier.
- Tester la vraie session sur un environnement séparé, les permissions et la confidentialité des photos. Définir la procédure de vérification, la conservation des données et la politique de modération avant toute ouverture.
- À poursuivre sur la branche pilote avec données fictives uniquement. Prévoir le suivi récurrent avec historique par visite, puis les rappels internes, l’accessibilité et la reprise de saisie après interruption.
