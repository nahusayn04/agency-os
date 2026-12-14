alter table public.leads
  add column if not exists visit_at timestamptz,
  add column if not exists visit_to uuid references public.users(id) on delete set null,
  add column if not exists visit_done_at timestamptz,
  add column if not exists visit_lat double precision,
  add column if not exists visit_lng double precision;

-- A member sent on a visit can see and update that lead.
create policy "leads_select_visitor" on public.leads for select to authenticated using (visit_to = auth.uid());
create policy "leads_update_visitor" on public.leads for update to authenticated using (visit_to = auth.uid()) with check (visit_to = auth.uid());
