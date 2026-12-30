-- One-time, explicitly authorized production release configuration.
-- Run ONLY after the matching application deployment and both schema migrations
-- have been verified. Not a historical/replay migration. Execute atomically
-- as the database migration operator, NOT by fabricating an authenticated Admin.
-- Zero UUID denotes the deployment operator; audit reason records the human
-- approval and exactly what was enabled. All ordinary admin RPCs remain gated.
lock table private.sharing_admin_audit in access exclusive mode;
alter table private.sharing_admin_audit disable trigger sharing_admin_audit_stamp;
do $launch$
declare
  operator_id constant uuid := '00000000-0000-0000-0000-000000000000';
  new_campaign_id uuid;
  new_version_id uuid;
  core_flags constant text[] := array[
    'engine','campaign_library','channel_enabled','quick_share','copy_message_share',
    'native_share','copy_link','multiple_active_campaigns','personalized_links',
    'affiliate_referral_links','admin_directed_attribution','favorite_channels',
    'share_again','sharing_history','caption_variations','placement_sidebar'
  ];
begin
  -- Never overwrite existing Admin configuration or assignments; make this
  -- deployment fail closed rather than silently resetting another operator's work.
  if exists(select 1 from public.sharing_campaigns)
     or exists(select 1 from public.sharing_feature_overrides)
     or exists(select 1 from private.sharing_assignment_versions)
     or exists(select 1 from private.sharing_admin_audit) then
    raise exception 'Sharing is already configured; use the Admin console';
  end if;
  insert into public.sharing_campaigns(campaign_key,display_name,category,created_by)
  values('member-excitement','Spread the excitement','new_member',operator_id)
  returning id into new_campaign_id;
  insert into public.sharing_campaign_versions(campaign_id,version_no,title,summary,message_snapshot,created_by)
    values(new_campaign_id,1,'Spread the excitement','Explore GYMX2.',
      'I''m excited to be part of GYMX2. Explore a community built around fitness, nutrition and progress. Check it out!',operator_id)
    returning id into new_version_id;
  perform private.sharing_insert_version_content(new_version_id,
    '{"destination_path":"/signup","og_title":"Discover GYMX2","og_description":"Explore a community built around fitness, nutrition and progress."}'::jsonb);
  insert into public.sharing_campaign_audiences(campaign_id,audience_key,effect,updated_by)
    values(new_campaign_id,'member','include',operator_id),
          (new_campaign_id,'coach','exclude',operator_id),
          (new_campaign_id,'nutritionist','exclude',operator_id),
          (new_campaign_id,'dual','exclude',operator_id);
  insert into public.sharing_campaign_channels(campaign_id,channel_key,enabled,quick_share,copy_message_share,native_share,copy_link,updated_by)
    select new_campaign_id,ch.channel_key,true,ch.channel_key not in ('native','copy_link'),
      ch.channel_key not in ('native','copy_link'),ch.channel_key='native',ch.channel_key='copy_link',operator_id
    from public.sharing_channels ch;
  insert into private.sharing_version_reviews(version_id,decision,reviewed_by,reason)
    values(new_version_id,'commission',operator_id,'James Hendrix expressly approved the member starter message and both mandatory commission disclosures for production release.');
  update public.sharing_campaigns c set status='active',published_version_no=1,updated_at=clock_timestamp()
    where c.id=new_campaign_id;
  insert into public.sharing_feature_overrides(flag_key,scope_type,scope_key,enabled,updated_by)
    select f,'global','',true,operator_id from unnest(core_flags) f;
  -- No assignment is created: non-affiliates use unassigned links until an
  -- Admin explicitly chooses an eligible beneficiary.
  insert into private.sharing_admin_audit(actor_id,action_key,object_type,object_id,new_value,reason,internal_note)
    values(operator_id,'release.core.activate','campaign',new_campaign_id::text,
      jsonb_build_object('campaign','member-excitement','version',1,'audience','member-only',
        'review','commission','enabled_flags',core_flags,'channel_count',14,'default_beneficiary','none'),
      'Authorized by James Hendrix for the verified core release on December 29, 2026.',
      'Executed by the database deployment operator (zero UUID, not an authenticated Admin identity). Coach and nutritionist campaigns remain unpublished. Advanced features remain disabled.');
end
$launch$;
alter table private.sharing_admin_audit enable trigger sharing_admin_audit_stamp;
