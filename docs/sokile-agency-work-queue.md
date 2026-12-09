# File de travail des agences

La vue `public.sales_agency_work_queue` rassemble les preuves du CRM existant et les prochaines actions des dossiers. Elle ne dépend pas d'une session n8n. Le tableau n8n reste un miroir facultatif ; son état de connexion doit être conservé séparément de l'état opérationnel du CRM.

## Sources et priorité

- `sales_agencies` : identité et révision du brouillon.
- `sales_events` et `sales_dashboard` : contacts, réponses, refus et annonces publiées.
- `sales_sync_state/sokile_client_operations` : attentes factuelles des dossiers connus.

Un refus ferme la sollicitation. Un entrant plus récent que la dernière réponse connue remet le dossier en révision, même si une ancienne note indiquait une attente de l'agence. Les dossiers sans sources suffisantes restent à qualifier. Les prochaines actions sont des propositions de travail ; la lecture de cette vue n'envoie aucun message et ne publie aucune annonce.

## Accès

La vue utilise `security_invoker` et `security_barrier`. `PUBLIC`, `anon` et `authenticated` n'ont aucun privilège sur cette vue ; le rôle serveur dispose de la lecture uniquement. Aucun nom de client ni contenu de conversation n'est versionné dans cette documentation ou la définition générique de la vue.

## Intégration du suivi

Les reprises doivent conserver leur identifiant d'événement CRM existant. Une copie non effectuée dans n8n ne crée pas une nouvelle action client et ne justifie pas de renvoyer un message. La source privée `agency_work_queue` distingue le rapprochement opérationnel du statut du miroir.

La migration versionnée correspond à la définition de production vérifiée. Le classement du responsable utilise le nom enregistré dans le dossier, sans exception codée pour un client particulier.
