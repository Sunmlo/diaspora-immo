create or replace view public.sales_agency_work_queue with (security_invoker=true,security_barrier=true) as
with raw_cases as (
  select s.checked_at as case_checked_at, c.key as case_key, c.value as dossier,
    case when c.value->>'agency_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         then (c.value->>'agency_id')::uuid end as agency_id
  from public.sales_sync_state s
  cross join lateral jsonb_each(coalesce(s.checkpoint->'cases','{}'::jsonb)) c
  where s.source_key='sokile_client_operations'
), cases as (
  select distinct on (agency_id) agency_id,case_checked_at,case_key,dossier
  from raw_cases where agency_id is not null
  order by agency_id,coalesce(dossier->>'last_checked_at','') desc,case_key
), source as (
  select a.id as agency_id,a.name,a.country,a.revision as draft_revision,
    coalesce(d.live,0) as live_listings,d.last_inbound,d.last_answer,d.last_event,d.review_status,
    coalesce(d.stopped,false) or coalesce(c.dossier->>'state','')='stop' as stopped,
    coalesce(d.contacted,false) as contacted,c.case_checked_at,c.case_key,c.dossier,
    d.last_inbound is not null and (d.last_answer is null or d.last_inbound>d.last_answer) as unanswered,
    coalesce(a.draft->'crm_work_20261209'->>'review_state','') as draft_review_state
  from public.sales_agencies a left join public.sales_dashboard d on d.id=a.id
  left join cases c on c.agency_id=a.id
), classified as (
 select *,
  case
    when stopped then 'closed'
    when unanswered then 'review_required'
    when dossier->>'next_action_owner'='Marie' then 'waiting_user_decision'
    when dossier->>'next_action_owner'='Agence' or dossier->>'next_action_owner'=name then 'waiting_agency'
    when dossier is not null then 'review_required'
    when review_status='submitted' then 'review_required'
    when live_listings>0 then 'monitoring'
    when contacted then 'waiting_agency'
    else 'not_qualified' end as work_bucket
 from source
)
select agency_id,name,country,work_bucket,
 case when stopped then 'stop'
      when unanswered then 'unanswered_inbound_to_review'
      else coalesce(dossier->>'state',
        case when review_status='submitted' then 'submitted_review_required'
             when live_listings>0 then 'published_monitoring'
             when contacted then 'sent_waiting_reply'
             else 'not_assessed' end) end as workflow_state,
 case when stopped then 'Sokilé'
      when unanswered then 'Assistant agences'
      when dossier->>'next_action_owner' is not null then dossier->>'next_action_owner'
      when contacted and live_listings=0 then 'Agence'
      else 'Assistant agences' end as action_owner,
 case when stopped then 'Dossier clos : aucune nouvelle sollicitation.'
      when unanswered then 'Relire le dernier entrant et les réponses existantes dans le canal autorisé avant de répondre ; conserver la preuve de traitement.'
      when dossier->>'next_action' is not null then dossier->>'next_action'
      when review_status='submitted' then 'Contrôler les avis et les faits, préparer le rendu corrigé, puis obtenir la validation requise avant publication.'
      when live_listings>0 then 'Suivre les demandes et corrections concernant les annonces publiées.'
      when contacted then 'Attendre un retour ; relire le fil avant toute relance autorisée.'
      else 'Qualifier le dossier et ses sources avant toute action commerciale.' end as next_action,
 work_bucket in ('review_required','not_qualified') as operator_action_required,
 stopped as contact_stopped,
 coalesce((dossier->>'do_not_resend')::boolean,false) as do_not_repeat_previous_message,
 false as n8n_required,
 'Supabase : sales_agencies, sales_events, sales_dashboard, sokile_client_operations'::text as operational_source,
 draft_revision,draft_review_state,live_listings,review_status,last_inbound,last_answer,last_event,
 case_checked_at,case_key,
 coalesce((select array_agg(e.id order by e.observed_at,e.id) from public.sales_events e where e.agency_id=classified.agency_id),'{}'::uuid[]) as crm_event_ids
from classified;
revoke all on public.sales_agency_work_queue from public,anon,authenticated,service_role;
grant select on public.sales_agency_work_queue to service_role;
comment on view public.sales_agency_work_queue is 'Private operational agency queue derived from the durable CRM. n8n is an optional mirror, never a dependency. Existing stops override every action; new inbound evidence overrides cached waiting states. Reading the queue does not authorize or send a message or publish a listing.';
