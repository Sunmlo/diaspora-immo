# Inscription privée des prestataires

Les inscriptions sont ouvertes depuis le 17 décembre 2026 à l’adresse https://www.sokile.com/trust/prestataire. Sur les aperçus Vercel, le formulaire de profil simule l’inscription en mémoire. L’ouverture des missions et le paiement ne font pas partie de cette livraison.

## Vérifier l’inscription

- Avec les dépendances du projet installées, exécuter `node --test tests/trust-provider-*.test.mjs`, puis `npm run build` et les trois scripts `tests/trust-provider*-ui.py` avec Python, Playwright et Chromium. Les tests interceptent toutes les requêtes. Ils vérifient la redirection de confirmation, l’accès depuis un deuxième chargement, l’isolation des écrans et le cycle de vie du profil. La base et le navigateur sont testés séparément. Ces contrôles ne prouvent pas la réception d’un e-mail réel.
- L’application réutilise la connexion Sokilé. Un nouveau compte demande une confirmation si cette option est activée. La redirection demandée revient sur /trust/prestataire. Si le serveur renvoie à la racine, le traitement habituel de la confirmation récupère également cette route via l’intention d’inscription. Cette indication ne donne aucun droit.
- Le stockage est limité à une fiche par compte. Les droits dépendent de l’identifiant fourni par la session et des règles de la base. La suppression de la fiche conserve le compte. La suppression du compte supprime la fiche liée.

## Profils

- La personne choisit « Indépendant » ou « Entreprise » au début du formulaire. Pour une entreprise, elle renseigne le nom de l’entreprise, son nom et sa fonction et confirme son autorisation de la représenter. Il s’agit d’une déclaration. Elle ne modifie aucun droit du compte Sokilé.
- Le portrait ou logo est facultatif. Le navigateur traite l’image avant envoi. Seul le JPEG compressé est conservé dans la ligne privée, sans lien public. Le changement de type réinitialise ces données dans le formulaire. L’enregistrement remplace la fiche, l’annulation conserve la version existante.
- La modification de la photo seule passe par une mise à jour limitée à la colonne `photo_jpeg`. La suppression efface cette valeur.

## Exploitation

Les quatre migrations de ce parcours sont `20261217171000_trust_provider_profiles.sql`, `20261217175000_trust_open_registration.sql`, `20261217180000_trust_provider_photo.sql` et `20261217181000_trust_provider_companies.sql`, dans cet ordre. La deuxième remplace le délai du 18 décembre par une ouverture immédiate. La branche de développement de la place de marché reste distincte.

Vérifier que le délai renvoyé est nul et que les quatre règles de sécurité par ligne restent actives. Les visiteurs anonymes ne peuvent pas accéder aux fiches. Pour suspendre les saisies si nécessaire, le serveur peut renvoyer un délai positif via `trust_registration_delay()`. Ce délai s’applique aux créations et modifications.

La notice de la fiche et les droits en base ne constituent pas une certification juridique ni une vérification d’identité. Les informations de l’exploitant et la politique générale de confidentialité restent à confirmer. Aucune diffusion publique, rémunération ou mission ne découle de la seule création d’une fiche.
