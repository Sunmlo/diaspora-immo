# Alertes de missions Sokilé Trust

L’espace prestataire se trouve dans `/trust/prestataire`. La section « Mes alertes » affiche les missions correspondant au secteur, au pays et à la ville du profil. Lorsqu’un client précise une spécialité, elle doit figurer dans la formation, les services proposés ou les outils. Les différences de casse et d’accent sont ignorées. La zone de déplacement en texte libre ne sert pas au calcul de distance.

Une notification ouvre `/trust/prestataire?missions=1`. Le serveur contrôle les droits à la lecture et à la candidature. Les champs privés du représentant et la photo ne sont pas transmis. Les champs de présentation sont partagés avec le client après confirmation. Les contacts saisis par erreur dans les champs de texte libre peuvent rester identifiables. La suppression du profil supprime ses alertes et ses abonnements. Une candidature déjà envoyée reste distincte du profil.

## Téléphone

Le bouton d’activation demande l’autorisation du navigateur sur cet appareil. Sur iPhone et iPad compatibles, installer d’abord l’application web sur l’écran d’accueil et la lancer depuis son icône. L’espace web reste accessible sans autorisation. La déconnexion de l’espace prestataire demande la désactivation sur cet appareil. Le serveur lie chaque abonnement à son propriétaire et ne donne aucun accès direct aux adresses de livraison.

Le service worker s’applique à `/trust/`. Il ne conserve ni requêtes ni profils hors ligne. Les messages Web Push n’ont pas de contenu privé. Un clic recharge les offres depuis le compte connecté. La tâche Vercel consulte la file chaque minute, avec un maximum de 50 envois par passage. Les offres lues, clôturées, déjà traitées ou ne correspondant plus au profil sont écartées avant prise en charge. La tâche abandonne après quatre tentatives ou deux heures et retire les abonnements expirés (404 ou 410). Une alerte déjà remise au service de notification peut encore arriver après clôture. L’ouverture et la candidature restent soumises aux contrôles de la base.

Variables serveur requises en production : `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` et `TRUST_VAPID_JWK` (clé privée EC P-256 au format JWK). Ne jamais exposer ces secrets au navigateur. La route `/api/trust-push?config=1` retourne uniquement la clé publique. Le point d’entrée sans paramètre refuse les requêtes sans authentification de la tâche planifiée.

## Mise en service

Les migrations nécessaires sur la base de profils existante sont 103000, 120000, 182000, 183000 et 184000 du 17 décembre 2026. Pour la version limitée de production elles sont regroupées dans une seule transaction. Le dépôt client est séparé des inscriptions et se trouve dans `/trust/prestataire?demande=1`. Seul le droit d’exécution sur `trust_client_requests(text,jsonb)` active cette entrée pour les utilisateurs authentifiés. Le script de mise en service se trouve hors des migrations automatiques dans `supabase/releases/trust_client_open.sql`. Pour suspendre l’accès, révoquer ce seul droit. Aucun paiement ne peut être demandé par ce parcours. Chaque auteur peut ouvrir jusqu’à 10 demandes par période glissante de 24 heures.

Dans la version limitée, les écritures directes des anciennes vues du pilote sont désactivées. Toute extension du pilote devra conserver les contrôles d’ouverture et adapter son formulaire aux fonctions de production.

## Vérification

Exécuter les tests Node, puis la compilation Vite et les scripts Playwright `tests/trust-provider*-ui.py` et `tests/trust-opportunity-ui.py`. Ce dernier relie trois sessions locales à une base PGlite isolée, sans appel externe. Il couvre la demande, la compétence, une personne non ciblée, la candidature, la vue client et la clôture. Le test du transport Web Push utilise des services simulés. Il ne prouve pas l’affichage sur un téléphone physique.
