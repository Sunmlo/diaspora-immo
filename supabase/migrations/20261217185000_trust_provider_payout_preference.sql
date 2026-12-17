-- Private preference only. No account identifiers, transfers or payment authorization.
-- Null allows existing profiles and people who want to decide later.
alter table public.trust_provider_profiles
  add column payout_preference text
    constraint trust_provider_payout_preference_check
    check (payout_preference in ('mobile_money', 'bank_transfer', 'cash_pickup'));

-- SELECT already covers the owner's profile. Keep the existing owner-only RLS policies.
grant insert (payout_preference), update (payout_preference)
  on public.trust_provider_profiles to authenticated;
notify pgrst, 'reload schema';
