# Sokilé — raccordement Instantly au CRM

## État vérifié le 9 décembre 2026

Le schéma privé a été installé dans Supabase avec la migration
`20261209134857_add_private_instantly_event_ledger.sql`. À son installation, les deux
tables étaient vides ; les droits et la RLS ont été contrôlés. Les tests de ce
dépôt utilisent une base locale et des fournisseurs simulés.

**L'accès a été autorisé : la clé Instantly à huit droits et le secret du webhook
sont stockés comme paramètres sensibles sur Vercel. Le raccordement reste
désactivé (`SOKILE_INSTANTLY_ENABLED=false`) ; aucun webhook ni événement n'a été
créé.** Les lectures API ont été refusées par Cloudflare : HTTP 403, erreur 1010,
`browser_signature_banned`, avec `retryable=false` et `owner_action_required`.
Le 18 décembre, la réponse officielle du support Instantly (Petar, 9 décembre,
relance le 10) a été relue : leur équipe technique prescrit explicitement
`User-Agent: SokileIntegration/1.0` avec la clé existante, sans imitation de
navigateur. Cette configuration est désormais utilisée par le client serveur.
La recette autorisée est une seule lecture `GET /api/v2/webhooks?limit=1`.
En cas de nouveau refus, arrêter et transmettre au support le statut, l'heure et
le Ray ID ; ne pas changer de clé, de chemin ou de relais.

Le script manuel `node scripts/check-instantly-api.mjs` réalise uniquement cette
lecture depuis le serveur disposant déjà du secret. Il ne journalise ni clé,
ni corps de réponse, ni URL privée, et ne crée aucun webhook. Il n'est pas ajouté
au build habituel ou à une tâche récurrente. Son succès doit être relu avant de
poursuivre la configuration ; il ne valide pas à lui seul la synchronisation.
Le checkpoint privé `instantly_server_integration` conserve le résultat réel,
distinct du suivi navigateur `instantly_email`.

Les résultats de déploiement et de recette réelle doivent être inscrits dans ce
checkpoint avant de déclarer ce canal actif. Les tests locaux ne prouvent ni
réception de messages réels, ni continuité de couverture, ni envoi ou livraison.

## Fonctionnement et périmètre

La route `POST https://www.sokile.com/api/sokile-instantly-webhook` est hébergée sur
le serveur Vercel existant. Un événement authentifié provoque une relecture de
l'API Instantly v2. Seules les métadonnées confirmées sont inscrites dans le
registre puis, si l'adresse correspond exactement à une seule agence, dans
`sales_events`.

Ce raccordement n'installe ni cron, ni worker d'envoi, ni campagne. Il ne modifie
pas le pilote autorisé de 30 contacts, ses séquences, ses quotas ou ses règles.
Il ne crée ni lead, ni email, ni brouillon, ni annonce. La seule écriture dans
Instantly est l'ajout d'une adresse précise à la liste de blocage lorsqu'une
opposition vient d'être confirmée. Le worker Resend existant continue d'appliquer
ses propres limites ; il consulte déjà les événements CRM `stop`.

### Preuves conservées

| Preuve relue dans l'API | Registre Instantly | Effet CRM possible |
|---|---|---|
| Email reçu, explicitement non automatique | `received` | `inbound` |
| Réponse automatique | `auto_reply` | Aucun compteur de réponse humaine |
| Nature automatique inconnue | `unclassified_reply` | Révision ; aucun compteur humain |
| Email envoyé par campagne | `campaign_sent` | `sent` |
| Email envoyé manuellement | `manual_sent` | `sent` ; aucun `answered` sans lien de réponse prouvé |
| Désinscription, « pas intéressé » ou opposition explicite | `stopped` | `stop`, persistant |
| Lead actuellement en rebond | `bounced` | Registre seulement |
| Email seulement programmé (`ue_type=4`) | Ignoré | Aucun envoi compté |

`sent` constate l'envoi au sens du fournisseur : **ce n'est pas une preuve de
livraison**. Aucun événement de cette intégration ne signifie accord de
publication, inscription confirmée ou réponse commerciale résolue.

Les adresses internes déclarées dans `testEmails` restent visibles dans le
registre avec `is_test=true`, sans événement commercial ni blocage externe. Les
adresses inconnues ou correspondant à plusieurs agences sont conservées comme
`unmatched` ou `ambiguous`, sans création d'agence et sans rapprochement par nom.

### Corrélation des événements

L'identifiant d'email, le workspace, la campagne, le compte et les adresses sont
vérifiés dans l'API. La clé de dédoublonnage est déterministe. Une répétition de
webhook ne crée pas une nouvelle preuve CRM. Un ancien événement CRM est réutilisé
seulement s'il porte déjà la référence exacte du fournisseur ; les résumés
historiques sans identifiant ne sont pas assimilés à une preuve.

Le champ webhook `email_id` est documenté pour les envois. Il peut donc désigner
l'email initial, sans identifier la nouvelle réponse. Dans ce cas, le serveur
relit les messages du contact dans la campagne et exige un seul candidat avec :

- le bon sens et le bon type de message, humain ou automatique ;
- une empreinte identique du texte intégral ou du HTML intégral ;
- un `timestamp_created` fournisseur compris entre l'instant du webhook et cinq
  minutes après celui-ci.

Les empreintes ne vivent que dans la mémoire de la requête ; elles ne sont ni
journalisées ni enregistrées. Les corps privés ne sont pas conservés. Une ancienne
réponse, même identique, n'acquitte jamais un nouveau webhook. Une date `Date`
fournie par l'expéditeur ne suffit pas : le CRM utilise la création côté Instantly.

**Cette condition temporelle reste à valider sur un événement réel.** Si Instantly
crée l'email avant d'horodater le webhook, même de quelques millisecondes, et ne
fournit pas d'ID entrant exploitable, cette voie retourne explicitement
`provider_event_not_confirmed`. Il faudra établir le véritable lien fournisseur
avant de modifier cette condition. L'assouplir par une marge « avant le webhook »
réintroduirait la possibilité d'acquitter une ancienne réponse.

Les faits effectivement relus peuvent déjà être enregistrés quand la corrélation
du webhook échoue. Ils restent dédoublonnés ; l'erreur ne doit pas être présentée
comme une couverture complète.

## Oppositions et reprise d'erreur

Le serveur ne croit pas une désinscription sur la seule foi du payload : il relit
le statut du lead ou une formulation explicite dans la nouvelle partie du texte.
Les citations d'anciens échanges et les réponses automatiques sont exclues de
cette détection textuelle. Une opposition claire dans un email dont la nature
automatique est encore inconnue est traitée avec prudence comme un arrêt.

Le `stop` CRM et la demande de suppression sont écrits avant tout appel de blocage
externe et avant la lecture d'autres pages. Ils ne sont jamais annulés par un
statut ultérieur « actif » ou « intéressé ». La liste de blocage est relue ; un
blocage d'adresse exact déjà présent est réutilisé. Sinon, un claim transactionnel
autorise au plus un POST. Aucun domaine entier n'est ajouté.

Après un timeout sur ce POST, l'état reste `submitting`. Une reprise peut confirmer
le blocage par relecture ; elle ne répète pas aveuglément le POST. Si le fournisseur
ne montre toujours aucun blocage, une réconciliation explicite reste nécessaire.
Le système ne prétend donc pas réparer seul toute soumission incertaine.

Chaque pagination est bornée à trois pages de 100 objets. Une limite atteinte,
une pagination incohérente, un 429, une erreur fournisseur/base ou une corrélation
absente provoquent un 503 avec un code sans contenu privé. `Retry-After` numérique
est relayé s'il est fourni. Le journal de webhooks Instantly doit être contrôlé
pour organiser la reprise ; aucune cadence de réessai infinie n'est supposée.
Les oppositions en texte ambigu, HTML seul, pièce jointe ou contenu indisponible
nécessitent toujours une revue. Il n'y a pas de rattrapage global des historiques,
de tous les refus CRM ni de messages hors campagne autorisée.

## Accès et configuration

Le payload est authentifié par un en-tête personnalisé
`x-sokile-instantly-secret`, comparé en temps constant. Il s'agit d'un secret
partagé sur HTTPS, **pas d'une signature HMAC Instantly annoncée**. Les URLs du
payload ne sont jamais suivies. Tous les appels API ciblent un hôte fixe et
refusent les redirections.

Variables Vercel réservées au serveur, jamais préfixées `VITE_` :

| Variable | Valeur attendue |
|---|---|
| `SOKILE_INSTANTLY_ENABLED` | Absente ou `false` tant que l'activation n'est pas validée ; `true` explicite ensuite |
| `SOKILE_INSTANTLY_API_KEY` | Clé dédiée à droits limités, paramètre sensible |
| `SOKILE_INSTANTLY_WEBHOOK_SECRET` | Secret indépendant aléatoire : 32 octets en base64url, paramètre sensible |
| `SOKILE_INSTANTLY_CONFIG` | JSON serveur avec `workspaceId`, `campaignIds`, `accounts`, `since`, `testEmails` |
| `SUPABASE_URL` | Projet Supabase Sokilé déjà configuré |
| `SUPABASE_SERVICE_ROLE_KEY` | Accès serveur existant ; jamais dans le navigateur |

`campaignIds` et `accounts` sont des listes fermées des identifiants déjà autorisés.
`since` est une date ISO avec fuseau, définissant la borne de collecte. Les
`testEmails` sont des adresses internes explicitement désignées. Ne pas élargir
ces listes ou reculer la borne pour contourner une erreur de corrélation.

Huit scopes suffisent pour le périmètre livré :

| Usage | Scopes |
|---|---|
| Relecture runtime | `emails:read`, `leads:read`, `block_list_entries:read` |
| Arrêt d'un contact | `block_list_entries:create` |
| Installation et contrôle des hooks | `webhooks:read`, `webhooks:create`, `webhooks:update`, `webhook_events:read` |

Les droits d'envoi, de création de leads et de modification de campagnes ne sont
pas utilisés. `campaigns:read` et `accounts:read` ne sont pas nécessaires au
runtime livré. Ne pas créer une clé plus large pour une fonction future.

Les RPC `sokile_instantly_record_event`, `sokile_instantly_claim_suppression` et
`sokile_instantly_confirm_suppression` utilisent `SECURITY INVOKER`. Leur exécution
est réservée à `service_role`. Les tables ont la RLS ; l'accès client autorisé est
une lecture administrateur, sans mutation. Ni corps, objet, clé, pièce jointe,
URL privée ou réponse brute du fournisseur ne doivent apparaître dans les logs.

## Recette et activation restantes

1. Faire résoudre le refus d'accès API par le propriétaire et le fournisseur.
   L'autorisation des huit droits est acquise ; ne pas recréer une clé ni élargir
   ses droits pour traiter ce blocage.
2. Après rétablissement de l'accès, vérifier la clé déjà stockée et définir les
   identifiants réels du workspace, des campagnes et des comptes autorisés, ainsi
   qu'une borne de collecte explicite. Garder la route désactivée pendant cette préparation.
3. Relire les webhooks existants avant installation pour éviter tout doublon.
   Prévoir cinq souscriptions par campagne retenue : `email_sent`, `reply_received`,
   `lead_unsubscribed`, `lead_not_interested`, `email_bounced`. Les réponses
   automatiques peuvent arriver avec le type de payload `auto_reply_received` via
   la souscription `reply_received` ; ce n'est pas une sixième souscription.
   Vérifier les types disponibles, utiliser l'URL `www.sokile.com` ci-dessus et
   l'en-tête secret ; ne placer aucun secret dans l'URL.
4. Après activation explicite, le test fournisseur `POST /webhooks/{id}/test`
   vérifie uniquement le transport avec un payload synthétique. Un `200` avec
   `ignored:true` ne prouve aucune inscription CRM. Valider séparément un événement
   réel par le journal Instantly, l'email API correspondant et son inscription
   unique. Un essai interne reste exclu du CRM par `testEmails` ; ne pas créer de
   campagne ou contacter une agence pour obtenir une fixture.
5. Vérifier les IDs réellement relus, la corrélation de réponse, les répétitions,
   l'exclusion des essais et le journal natif des webhooks. Valider séparément un
   arrêt dans un périmètre interne autorisé avant de déclarer la suppression externe
   opérationnelle. La route exclut volontairement les essais internes de ce POST.
6. Consigner les limites et preuves dans `instantly_server_integration`. Ne passer
   à `ok` qu'après la recette réelle. Conserver un seul rapport matinal existant.

Le coupe-circuit `SOKILE_INSTANTLY_ENABLED=false` ferme la route sans nouvelle
mutation. Il ne suspend pas les campagnes Instantly existantes et ne retire aucun
blocage déjà posé. Si une reprise ou un arrêt reste incertain, l'état du rapport
doit le dire précisément sans réclamer une reconnexion quotidienne.

## Vérification locale

```bash
node --test tests/sokile-instantly-webhook.test.mjs tests/sokile-instantly-db.test.mjs
npm run build
```

Les 24 tests ciblés couvrent notamment les payloads forgés, la relecture réelle
simulée, les anciennes réponses, les réponses automatiques, les dates de
l'expéditeur, les ambiguïtés de contenu et de CRM, les réessais, l'ordre des
événements, les droits SQL, les oppositions persistantes, les timeouts de blocage
et les erreurs de pagination. Ils ne remplacent pas la recette fournisseur.

## Références officielles utilisées

- [API v2 et droits](https://help.instantly.ai/en/articles/10432807-api-v2)
- [Webhooks et en-têtes personnalisés](https://help.instantly.ai/en/articles/6261906-webhooks)
- [Payloads et types d'événements](https://developer.instantly.ai/guides/webhook-events)
- [Schéma Email](https://developer.instantly.ai/api-reference/schemas/email)
- [Liste d'emails](https://developer.instantly.ai/api-reference/email/list-email)
- [Lecture d'un email](https://developer.instantly.ai/api-reference/email/get-email)
- [Relecture de leads](https://developer.instantly.ai/api-reference/lead/list-leads)
- [Liste de blocage](https://developer.instantly.ai/api-reference/blocklistentry/list-block-list-entry)
- [Ajout d'un blocage](https://developer.instantly.ai/api-reference/blocklistentry/create-block-list-entry)
- [Configuration d'un webhook](https://developer.instantly.ai/api-reference/webhook/create-webhook)
- [Souscriptions et types de payload](https://github.com/Instantly-ai/instantly-starter-kit/blob/main/docs/api/webhooks.md)
- [Test synthétique d'un webhook](https://developer.instantly.ai/api-reference/webhook/test-a-webhook)
