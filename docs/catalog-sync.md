# Connexions de catalogues Sokilé

## Fonctionnement

L’import ponctuel existant reste disponible. Le module de connexion conserve une
source par agence, lit les changements sur le serveur et rattache chaque fiche à
sa référence d’origine. Fermer le navigateur ne suspend pas une connexion active.

Parcours professionnel : **Mon compte → Connecter mon catalogue**. L’administration
dispose de **Gérer les connexions de catalogues**. Les droits réels sont vérifiés
sur le serveur et en base, jamais déduits des seuls boutons affichés.

1. Renseigner une source HTTPS et les coordonnées qui doivent recevoir les contacts.
2. Enregistrer et tester. Ce test ne crée aucune annonce et ne copie aucune photo.
3. Examiner les informations manquantes ou ambiguës.
4. Confirmer l’autorisation de diffuser et actualiser les textes et photos.
5. Activer. Les nouveaux biens sont importés en attente de modération.

Page de présentation :
<https://www.sokile.com/professionnels/connexion-catalogue.html>.

## Sources prises en charge

- JSON, CSV ou XML au format explicite décrit dans les exemples publics.
- Pages immobilières publiques avec informations identifiables.
- Adaptateur du catalogue public AICI Côte d’Ivoire, avec identifiants WordPress
  stables, taxonomies et références de médias.

La compatibilité d’un logiciel ou d’un autre site n’est pas présumée. Un export
existant peut nécessiter un ajustement de format. Les API qui exigent un mécanisme
d’authentification spécifique demandent un raccordement complémentaire. Les
identifiants de connexion ne doivent pas être placés dans les formulaires de
description ou les annonces.

Le format structuré contient notamment `external_id`, `title`, `description`,
`transaction` (`vente` ou `location`), `nature`, `country`, `city`, `price` en FCFA,
`price_period` pour les locations, `photos` et `status`. Les champs facultatifs
comprennent la surface, le nombre de pièces, les salles de bain, le quartier et
le lien public de la fiche. La référence doit rester stable lors d’un changement
de prix ou de description. Les références `EXEMPLE-*` sont refusées à l’import.

Les exports JSON/XML peuvent confirmer leur exhaustivité par `complete: true`
ou l’attribut XML correspondant. Ce signal est ignoré si le flux est vide,
partiel ou contient une fiche invalide. Un CSV et la lecture d’un site ne
déclenchent jamais un retrait du seul fait de l’absence d’une référence.

## Actualisation et publication

Le cron vérifie toutes les quinze minutes les connexions arrivées à échéance.
Une connexion à jour est relue le lendemain ; les lots restants et les erreurs
transitoires sont repris plus tôt. Le prochain passage est affiché dans l’espace
professionnel. La cadence ne garantit pas une actualisation à la seconde près.

Les références stables servent à mettre à jour le bien correspondant sans
recréer une annonce à chaque passage. Un changement de prix seul conserve la
décision de modération tant que les contrôles professionnels l’autorisent. Les
nouveaux biens et les modifications de contenu ou de photos repassent en attente.
Les contacts restent ceux de l’agence. Les protections existantes de vérification
professionnelle, de modération et de durée de publication restent applicables.

Un statut explicite de bien vendu, loué ou retiré le rend indisponible sur Sokilé,
y compris s’il attendait encore sa première validation. Pour un flux JSON/XML
complet, deux absences consécutives peuvent provoquer le retrait ; une disparition
de plus de la moitié du catalogue est suspendue pour examen. Une panne, une page
inaccessible ou une lecture incomplète ne vaut jamais suppression du catalogue.

## Bornes et protections

- 500 fiches maximum par flux structuré ; 20 photos maximum par bien.
- Lecture AICI bornée à 60 fiches et 24 requêtes ; lecteur HTML générique borné.
- Import en lots, avec budget de temps, de photos et de changements.
- HTTPS public uniquement ; adresses locales et privées refusées, DNS contrôlé,
  redirections revérifiées, taille et délai des réponses bornés.
- Photos recopiées avec vérification de leur format, sans dépendance permanente
  à l’affichage des images du site d’origine.
- Connexions visibles seulement par leur propriétaire et l’administration.
  Écritures et fonctions de traitement réservées au serveur.
- Verrou temporaire par connexion pour empêcher deux traitements simultanés.
- Consentement nécessaire à l’activation ; mise en pause disponible dans l’espace.
- Secret du cron conservé dans Vercel, jamais dans le dépôt ou le navigateur.

Les annonces publiées dans WordPress ne sont pas assimilées à des disponibilités
confirmées. Le module affiche les incertitudes et n’invente pas un prix, une
période de location ou une ville manquante. Les photos qui changent de contenu
sans changer de lien ne sont pas identifiables à partir de la seule URL ; les
prestataires doivent transmettre une nouvelle URL ou un export adapté.

## Essai public AICI — 12 décembre 2026

Sources : <https://aici.ci/recherche/> et API publique annoncée par le site.
Ce choix fournit un cas réel significatif ; aucun classement ne permet d’affirmer
ici qu’AICI serait la plus grande agence de Côte d’Ivoire.

Lecture de test de données publiques récentes, sans publication ni copie de
photos dans Sokilé :

| Mesure | Résultat |
|---|---:|
| Fiches lues | 22 |
| Requêtes de données | 4 |
| Fiches avec références de photos | 22 |
| Références de photos | 112 |
| Fiches présentant plusieurs prix | 6 |
| Fiches regroupant plusieurs biens ou typologies | 4 |
| Fiches avec au moins une donnée nécessitant confirmation | 21 |
| Fiches techniquement complètes selon le normaliseur | 1 |
| Disponibilités confirmées explicitement | 0 |

Les catégories d’anomalies se recoupent. Ces mesures décrivent l’état observé à
la date de l’essai, pas une appréciation de la qualité commerciale de l’agence.
Les données ont été lues en mémoire, sans ajouter leur contenu au dépôt.

Le lecteur Node sécurisé local rencontrait une erreur DNS `EAI_AGAIN`. La lecture
publique et le parsing ont donc été validés avec un getter de test borné, sans
modifier la protection SSRF de production. La validation réseau dans Vercel est
un contrôle distinct à consigner après déploiement. Aucun accord de diffusion
d’AICI n’est présumé par cet essai.

## Exploitation et diagnostic

Validation de livraison du 12 décembre 2026 : 387 tests réussis, aucun échec,
compilation Vite et génération SEO réussies. Les 34 tests propres aux catalogues
incluent le rapprochement des anciens imports, la concurrence entre modification
et activation, les retraits d’annonces encore en attente, les reprises de photos
et les ambiguïtés de tarifs. Migration additive appliquée dans Supabase ; droits
de lecture et d’écriture contrôlés séparément après application.

`GET/POST /api/catalog-connections` nécessite une session Sokilé confirmée.
Actions : `save`, `preview`, `activate`, `pause`, `sync`. `GET /api/catalog-sync`
est réservé au cron authentifié. Aucun secret serveur n’est renvoyé au client.

La migration `20261212165732_agency_catalog_sync.sql` ajoute les tables
`catalog_connections`, `catalog_runs`, `catalog_items` et trois fonctions de
traitement. Elle ne modifie pas les règles existantes de publication.

Examiner d’abord le dernier passage, ses compteurs `created`, `updated`,
`withdrawn`, `unchanged`, `blocked`, `deferred` et `missing_guard`. Retester la
source pour identifier les champs à corriger. Une absence de données ou de
photos ne doit pas être compensée par des valeurs inventées.

Pour suspendre un raccordement, utiliser sa mise en pause. Un retour à la version
précédente du site n’exige pas de supprimer les nouvelles tables : conserver les
rattachements et l’historique évite de recréer les biens lors d’une reprise.

Les nouveaux modèles de prospection et leur état réel dans Instantly sont
documentés dans `agency-catalog-outreach.md` et `agency-catalog-outreach.json`.
