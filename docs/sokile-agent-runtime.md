# Agent commercial Sokilé — réception événementielle

## Architecture

- Resend Inbox `commercial@agent.sokile.com` reçoit sur un sous-domaine dédié.
- L'Inbox existante `contact@notifications.sokile.com` conserve sa réception par transfert.
- L'agent natif Resend classe les nouveaux messages et prépare des réponses dans le fil.
- Un webhook signé rejoint `/api/sokile-agent-webhook` sur `www.sokile.com`.
- Le serveur Vercel enregistre uniquement les métadonnées nécessaires au suivi dans Supabase.
- Le worker Supabase `sokile-agent-dispatch` peut traiter les réponses simples, avec une outbox persistante et un coupe-circuit séparé.
- Le rapport matinal existant lit ce registre. Les essais internes sont exclus des statistiques commerciales.

Le moteur natif n'a besoin ni d'une session ChatGPT ouverte, ni d'une session n8n. Une autorisation OAuth interactive n'est pas utilisée pour ce chemin serveur. La réception des messages des boîtes Proton/Instantly non transférés n'est pas couverte par ce nouveau chemin.

## Périmètre opérationnel

La configuration native dispose des actions `draft_reply` et `add_labels`. Resend ne propose pas l'envoi automatique parmi les actions de son agent natif : un brouillon n'est jamais présenté comme une réponse envoyée. Le worker séparé dispose de trois modèles fixes, pour une question courte sur la gratuité, le lien du site ou une présentation de Sokilé. Il réserve l’envoi en base avant de contacter Resend, vérifie le contact CRM, le fil et les oppositions, puis conserve l’identifiant accepté par le fournisseur. Les autres demandes restent à examiner. La migration installe ce worker avec son coupe-circuit désactivé ; le compte rendu de mise en service précise son état effectif.

La politique est versionnée dans `docs/sokile-agent-policy.txt`. Les demandes de publication/import sont signalées, sans modification automatique des annonces. Les litiges, conditions financières, dossiers AGIICAM et informations manquantes demandent une validation.

## Secrets et contrôle d'accès

Variables de production Vercel :

- `SOKILE_AGENT_WEBHOOK_SECRET` : clé de signature dédiée, type sensitive.
- `SOKILE_AGENT_INBOX_CONFIG` : identifiants des deux boîtes autorisées, labels de désinscription et condition de test interne.
- `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` : configuration serveur existante.

La clé de messagerie dédiée est conservée chiffrée dans Vault sous le nom `sokile_agent_resend_api_key`. Le RPC sans argument `sokile_agent_provider_key()` est réservé au rôle serveur et ne lit que ce nom exact. Le worker ne lit plus la variable Resend historique. Aucun secret ne doit être ajouté au registre, au checkpoint, aux journaux ou au dépôt.

Aucune clé ni conversation n'est versionnée. Aucun secret n'est envoyé dans le navigateur. Les événements ne contiennent ni corps d'e-mail, ni objet, ni pièce jointe, ni lien de validation privé.

La vérification utilise les octets bruts, HMAC-SHA256, une comparaison en temps constant et une fenêtre de cinq minutes. Le registre transactionnel utilise l'identifiant Svix pour les réessais et l'identifiant de message pour rapprocher les événements. Les changements de labels ne peuvent pas annuler une désinscription enregistrée.

## Événements abonnés

`inbox.email.received`, `inbox.email.sent`, `inbox.draft.created`, `inbox.draft.updated`, `inbox.draft.sent`, `inbox.draft.deleted`, `inbox.thread.labels.updated`.

La preuve d'un brouillon natif IA est `source=agent`. Une création de brouillon via API ne prouve pas l'exécution du moteur natif.

## Validation et exploitation

```bash
node --test tests/sokile-agent-webhook.test.mjs tests/sokile-agent-db.test.mjs tests/sokile-agent-dispatch.test.mjs tests/sokile-agent-dispatch-db.test.mjs
npm run build
```

Le test de réception utilise une adresse interne de Sokilé et un objet commençant par `TEST INTERNE SOKILE`. Vérifier successivement la réception, la création d'un brouillon `source=agent`, la livraison du webhook, puis le registre Supabase avec `is_test=true`. Ne jamais envoyer de test à une agence réelle.

En cas d'erreur de base de données, l'endpoint répond 503 afin que Resend réessaie. Les événements d'autres boîtes et les brouillons autonomes sans fil sont acquittés sans collecte. Le coupe-circuit du worker est `public.sokile_agent_dispatch_config.enabled`. Le désactiver bloque les nouvelles soumissions, sans rappeler un message déjà confié au fournisseur. Pour arrêter le traitement natif, vider les actions de l'agent dans chacune des deux boîtes ; désactiver seulement le webhook arrête la synchronisation, pas l'agent.

Les quotas Resend existants restent applicables. Vérifier la consommation et les erreurs avant de conclure à une couverture continue. La valeur de crédits IA ne doit pas être convertie arbitrairement en nombre de réponses.

## Documentation de référence

- https://resend.com/docs/guides/inboxes/agent
- https://resend.com/docs/webhooks/inboxes/email-received
- https://resend.com/docs/webhooks/inboxes/draft-created
- https://resend.com/docs/webhooks/inboxes/email-sent
- https://resend.com/docs/webhooks/verify-webhooks-requests
- https://docs.svix.com/receiving/verifying-payloads/how-manual
- https://vercel.com/docs/functions/runtimes/node-js

## DNS

Le sous-domaine `agent.sokile.com` possède ses propres DKIM, SPF, retour d'erreur et MX entrants. Les MX Proton du domaine racine ne sont pas modifiés. Le domaine Resend doit rester vérifié pour l'envoi et la réception afin d'utiliser l'Inbox native.

## Réponses automatiques limitées

Le contrat, les modèles, les plafonds, la gestion des résultats incertains et les limites sont détaillés dans `supabase/functions/sokile-agent-dispatch/README.md`. La readiness est une lecture authentifiée : elle ne prouve pas l’envoi et ne déclenche aucun message. Un essai interne du worker reste en preview et hors CRM. Les événements réels doivent être vérifiés avant de déclarer la mise en service complète.

## Recette du 4 décembre 2026

- 126 tests ciblés réussis : signatures, permissions, événements désordonnés, oppositions, modifications humaines, budgets, résultats incertains et accès limité à la clé dédiée. Build du site réussi.
- Premier essai : message livré à la boîte commerciale ; brouillon réel `source=agent` ; exclusion du CRM confirmée. Il a révélé une différence entre credentials serveur et une ancienne clé Resend refusée, désormais corrigées.
- Second essai après correction : réception, classement IA, brouillon et traitement serveur `preview` confirmés ; tous les webhooks correspondants ont réussi. Aucun envoi commercial n'a été simulé dans le CRM.
- Une probe isolée a soumis un retour vers une adresse interne avec la clé dédiée du serveur et l'API de réponse. Elle a confirmé que le brouillon natif reste présent après `/reply`. L'acceptation API ne constitue pas une preuve de livraison ; le destinataire de ce premier retour n'avait pas encore de MX entrant à cet instant.
- La probe temporaire a ensuite été remplacée par une fonction inerte `410`. Le dépôt ne contient que cette version retirée, sans credential ni capacité d'envoi.
- `notifications.sokile.com` reçoit désormais : ajout d'un seul MX entrant fourni par Resend, vérifié par Resend, Google DNS et Cloudflare. Les MX Proton racine et les enregistrements d'envoi existants sont conservés.
- La tâche ChatGPT horaire provisoire est arrêtée. Le rapport matinal existant conserve son horaire de 9 h Europe/Paris et lit le registre, l'outbox et le checkpoint `sokile_agent_runtime`.

L'état effectif du coupe-circuit, les derniers tests, les IDs et la couverture vérifiée sont conservés dans le checkpoint privé, pas supposés depuis ce document. Les soumissions incertaines et les brouillons résiduels restent à examiner. La continuité d'un fil après une première réponse automatique n'est pas déclarée autonome.
