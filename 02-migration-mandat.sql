-- Migration V2 : mode de proposition d'un chantier (participation ou mandat)
-- À exécuter dans le SQL Editor de best-a-l-ouest-v2.
alter table public.jobs
  add column if not exists proposer_mode text not null default 'participate';

alter table public.jobs
  drop constraint if exists jobs_proposer_mode_check;

alter table public.jobs
  add constraint jobs_proposer_mode_check
  check (proposer_mode in ('participate','mandated'));

comment on column public.jobs.proposer_mode is
  'participate = le créateur participe; mandated = il organise sans être participant.';
