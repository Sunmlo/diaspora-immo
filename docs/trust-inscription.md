# Inscription privée des prestataires

Le changement ciblé de la PR 66 ajoute uniquement le parcours `/trust/prestataire` à l’application existante. Sur les aperçus Vercel, le formulaire de profil simule l’inscription en mémoire. L’ouverture des missions et le paiement ne font pas partie de cette livraison.

## Vérifier l’inscription

- Avec les dépendances du projet installées, exécuter `node --test tests/trust-provider-*.test.mjs`, puis `npm run build` et `python tests/trust-provider-ui.py` avec Python, Playwright et Chromium. Le script intercepte toutes les requêtes. Il teste la redirection de confirmation, l’accès depuis un deuxième chargement, l’isolation des écrans et le cycle de vie du profil. La base et le navigateur sont testés séparément. Ces contrôles ne prouvent pas la réception d’un e-mail réel.
- L’application réutilise la connexion Sokilé. Un nouveau compte demande une confirmation si cette option est activée. La redirection demandée revient sur /trust/prestataire. Si le serveur renvoie à la racine, le traitement habituel de la confirmation récupère également cette route via l’intention d’inscription. Cette indication ne donne aucun droit.
- Le stockage est limité à une fiche par compte. Les droits dépendent de l’identifiant fourni par la session et des règles de la base. La suppression de la fiche conserve le compte. La suppression du compte supprime la fiche liée.

## Avant l’ouverture réelle

1. Confirmer les informations de l’exploitant et la notice de confidentialité adaptée à la collecte des profils. Le formulaire précise son fonctionnement. La politique générale existante reste à examiner.
2. Vérifier la configuration de la confirmation des adresses et des redirections, les conditions d’utilisation et le fonctionnement du retour d’inscription.
3. Une fois l’ouverture autorisée, appliquer uniquement `20261217171000_trust_provider_profiles.sql` au projet Sokilé. Ne pas lancer toutes les migrations du pilote. Vérifier que les quatre règles existent et que les visiteurs anonymes ne peuvent pas accéder aux fiches.
4. Mettre en ligne la modification ciblée, vérifier la route, la confirmation et la reconnexion avec un compte d’essai autorisé avant de diffuser le lien. La branche 65 reste réservée au pilote.
5. Pour suspendre les nouvelles saisies, revenir à la version précédente du site et retirer les droits d’écriture sur cette seule table. Conserver les profils enregistrés.

La notice de la fiche et les droits en base ne constituent pas une certification juridique ni une vérification d’identité. Aucune diffusion publique, candidature à une offre d’emploi, rémunération ou mission ne découle de la seule création d’une fiche.
