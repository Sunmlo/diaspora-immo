# Agent commercial Sokilé — réception événementielle

## Architecture

- Resend Inbox `commercial@agent.sokile.com` reçoit sur un sous-domaine dédié.
- L'Inbox existante `contact@notifications.sokile.com` conserve sa réception par transfert.
- L'agent natif Resend classe les nouveaux messages et prépare des réponses dans le fil.
- Un webhook signé rejoint `/api/sokile-agent-webhook` sur `www.sokile.com`.
- Le serveur Vercel enregistre uniquement les métadonnées nécessaires au suivi dans Supabase.
- Le rapport matinal existant lit ce registre. Les essais internes sont exclus des statistiques commerciales.

Le moteur natif n'a besoin ni d'une session ChatGPT ouverte, ni d'une session n8n. Une autorisation OAuth interactive n'est pas utilisée pour ce chemin serveur. La réception des messages des boîtes Proton/Instantly non transférés n'est pas couverte par ce nouveau chemin.

## Périmètre opérationnel

La configuration native dispose des actions `draft_reply` et `add_labels`. Resend ne propose pas l'envoi automatique parmi les actions de son agent natif : un brouillon n'est jamais présenté comme une réponse envoyée. Les éventuels envois réels sont enregistrés uniquement sur les événements fournisseur correspondants et après rapprochement avec une demande entrante.

La politique est versionnée dans `docs/sokile-agent-policy.txt`. Les demandes de publication/import sont signalées, sans modification automatique des annonces. Les litiges, conditions financières, dossiers AGIICAM et informations manquantes demandent une validation.

## Secrets et contrôle d'accès

Variables de production Vercel :

- `SOKILE_AGENT_WEBHOOK_SECRET` : clé de signature dédiée, type sensitive.
- `SOKILE_AGENT_INBOX_CONFIG` : identifiants des deux boîtes autorisées, labels de désinscription et condition de test interne.
- `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` : configuration serveur existante.

Aucune clé ni conversation n'est versionnée. Aucun secret n'est envoyé dans le navigateur. Les événements ne contiennent ni corps d'e-mail, ni objet, ni pièce jointe, ni lien de validation privé.

La vérification utilise les octets bruts, HMAC-SHA256, une comparaison en temps constant et une fenêtre de cinq minutes. Le registre transactionnel utilise l'identifiant Svix pour les réessais et l'identifiant de message pour rapprocher les événements. Les changements de labels ne peuvent pas annuler une désinscription enregistrée.

## Événements abonnés

`inbox.email.received`, `inbox.email.sent`, `inbox.draft.created`, `inbox.draft.updated`, `inbox.draft.sent`, `inbox.draft.deleted`, `inbox.thread.labels.updated`.

La preuve d'un brouillon natif IA est `source=agent`. Une création de brouillon via API ne prouve pas l'exécution du moteur natif.

## Validation et exploitation

```bash
node --test tests/sokile-agent-webhook.test.mjs tests/sokile-agent-db.test.mjs
npm run build
```

Le test de réception utilise une adresse interne de Sokilé et un objet commençant par `TEST INTERNE SOKILE`. Vérifier successivement la réception, la création d'un brouillon `source=agent`, la livraison du webhook, puis le registre Supabase avec `is_test=true`. Ne jamais envoyer de test à une agence réelle.

En cas d'erreur de base de données, l'endpoint répond 503 afin que Resend réessaie. Les événements d'autres boîtes et les brouillons autonomes sans fil sont acquittés sans collecte. Pour arrêter le traitement natif, vider les actions de l'agent dans chacune des deux boîtes ; désactiver seulement le webhook arrête la synchronisation, pas l'agent.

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
