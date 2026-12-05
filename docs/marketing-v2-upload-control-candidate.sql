-- Phase 6D candidate only: apply AFTER editor-control; no production execution.
-- Separate upload gate and server-only admission. No public storage or service key in clients.
begin;
create table marketing_v2_private.upload_control(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 window_start timestamptz not null default '-infinity',
 attempts integer not null default 0 check(attempts between 0 and 30)
);
create table marketing_v2_private.upload_actor_rate(
 actor uuid primary key references public.profiles(id) on delete cascade,
 window_start timestamptz not null,
 attempts integer not null check(attempts between 1 and 6)
);
alter table marketing_v2_private.upload_control enable row level security;
alter table marketing_v2_private.upload_actor_rate enable row level security;
revoke all on marketing_v2_private.upload_control,marketing_v2_private.upload_actor_rate from public,anon,authenticated,service_role;
insert into marketing_v2_private.upload_control(singleton) values(true);
create function marketing_v2_private.require_upload_enabled()
returns void language plpgsql security invoker set search_path='' as $$
begin
 perform marketing_v2_private.require_editor_enabled();
 perform 1 from marketing_v2_private.upload_control where singleton and enabled for share;
 if not found then raise exception 'Marketing upload disabled' using errcode='42501'; end if;
end $$;
revoke all on function marketing_v2_private.require_upload_enabled() from public,anon,authenticated,service_role;

-- Call exactly once per attempted decode, after server JWT validation and before body decoding.
-- Fixed transaction-minute windows: 6 attempts per admin and 30 total; boundary bursts are possible.
-- Lock order is editor gate, upload gate (exclusive for admission), actor role, counter.
-- Registration independently rechecks both gates and role; admission is not a publication grant.
create function public.marketing_admit_upload(p_actor uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
 v_window timestamptz:=date_trunc('minute',transaction_timestamp());
 v_count integer;
begin
 perform marketing_v2_private.require_editor_enabled();
 perform 1 from marketing_v2_private.upload_control where singleton and enabled for update;
 if not found then raise exception 'Marketing upload disabled' using errcode='42501'; end if;
 perform 1 from public.profiles where id=p_actor and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501'; end if;
 update marketing_v2_private.upload_control
 set window_start=v_window,attempts=case when window_start=v_window then attempts+1 else 1 end
 where singleton and (window_start<v_window or (window_start=v_window and attempts<30));
 if not found then raise exception 'Upload rate limit' using errcode='54000'; end if;
 insert into marketing_v2_private.upload_actor_rate as r(actor,window_start,attempts)
 values(p_actor,v_window,1)
 on conflict(actor) do update set window_start=excluded.window_start,
 attempts=case when r.window_start=excluded.window_start then r.attempts+1 else 1 end
 where r.window_start<excluded.window_start or (r.window_start=excluded.window_start and r.attempts<6)
 returning attempts into v_count;
 if not found then raise exception 'Upload rate limit' using errcode='54000'; end if;
 return true;
end $$;
revoke all on function public.marketing_admit_upload(uuid) from public,anon,authenticated,service_role;
grant execute on function public.marketing_admit_upload(uuid) to service_role;

-- Preserve the existing service-only registration protocol, add authoritative gates,
-- and accept only the normalized PNG output of the future decoder.
create or replace function marketing_v2_private.register_creative(
 p_actor uuid,p_campaign uuid,p_creative uuid,p_expected_revision integer,
 p_device text,p_format text,p_width integer,p_height integer,p_alt text,
 p_mime text,p_bytes integer,p_checksum text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_campaign public.marketing_campaigns%rowtype;
 v_existing public.marketing_creatives%rowtype;
 v_path text;
 v_alt text:=btrim(p_alt);
 v_storage_id uuid;
begin
 perform marketing_v2_private.require_upload_enabled();
 -- Only the service-only gateway may supply a verified actor; confirm current DB role
 -- and lock the role row against concurrent demotion until registration commits.
 if p_actor is null then raise exception 'Super admin required' using errcode='42501'; end if;
 perform 1 from public.profiles where id=p_actor and role='super_admin' for share;
 if not found then raise exception 'Super admin required' using errcode='42501'; end if;
 if p_campaign is null or p_creative is null or p_expected_revision is null
 or p_expected_revision not between 1 and 2147483646
 or p_device is null or p_device not in ('desktop','mobile')
 or p_format is null or p_format not in ('billboard','compact','rectangle','card')
 or p_width is null or p_height is null or v_alt is null or length(v_alt) not between 1 and 300
 or p_mime is null or p_mime <> 'image/png'
 or p_bytes is null or p_bytes not between 1 and 2097152
 or p_checksum is null or p_checksum !~ '^[0-9a-f]{64}$'
 then raise exception 'Invalid creative evidence' using errcode='22023'; end if;
 v_path:=p_campaign::text||'/'||p_creative::text||
  case p_mime when 'image/png' then '.png' when 'image/jpeg' then '.jpg' else '.webp' end;
 select * into v_campaign from public.marketing_campaigns where id=p_campaign for update;
 if not found then raise exception 'Draft unavailable' using errcode='42501'; end if;
 select * into v_existing from public.marketing_creatives where id=p_creative;
 if found then
  -- Same operation can be retried after a lost HTTP response, without duplicate audit/revision.
  if v_existing.campaign_id is distinct from p_campaign or v_existing.verified_by is distinct from p_actor
   or v_existing.registration_expected_revision is distinct from p_expected_revision
   or v_existing.storage_path is distinct from v_path or v_existing.device is distinct from p_device
   or v_existing.format is distinct from p_format or v_existing.width is distinct from p_width
   or v_existing.height is distinct from p_height or v_existing.alt is distinct from v_alt
   or v_existing.verified_mime is distinct from p_mime or v_existing.verified_bytes is distinct from p_bytes
   or v_existing.checksum is distinct from p_checksum then
    raise exception 'Creative operation conflict' using errcode='40001';
  end if;
  return jsonb_build_object('id',p_creative,'campaignRevision',p_expected_revision+1,'creativeRevision',1);
 end if;
 if v_campaign.status<>'draft' then raise exception 'Draft unavailable' using errcode='42501'; end if;
 if v_campaign.revision is distinct from p_expected_revision then
  raise exception 'Draft revision conflict' using errcode='40001'; end if;
 -- Read actual Storage metadata; never insert/update/delete storage.objects directly.
 -- This checks object existence/size/MIME, NOT the cryptographic digest or decoded pixels.
 select id into v_storage_id from storage.objects where bucket_id='marketing-v2-drafts'
   and name=v_path and metadata->>'size'=p_bytes::text and metadata->>'mimetype'=p_mime for share;
 if v_storage_id is null then raise exception 'Verified private object missing or mismatched' using errcode='22023'; end if;
 insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,
   verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,approved)
 values(p_creative,p_campaign,p_device,p_format,v_path,p_width,p_height,v_alt,p_checksum,
   p_mime,p_bytes,now(),p_actor,p_expected_revision,false);
 update public.marketing_campaigns set revision=p_expected_revision+1,updated_at=now() where id=p_campaign;
 insert into public.marketing_change_log(actor_id,entity,entity_id,action,previous_revision,next_revision,reason)
 values(p_actor,'creative',p_creative::text,'creative_registered',null,1,'Private draft creative registration'),
       (p_actor,'campaign',p_campaign::text,'creative_attached',p_expected_revision,p_expected_revision+1,'Attach unapproved draft creative');
 return jsonb_build_object('id',p_creative,'campaignRevision',p_expected_revision+1,'creativeRevision',1);
end $$;
commit;
