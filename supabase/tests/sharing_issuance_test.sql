-- Full integration test: run on a complete empty clone with the current account access gates.
-- Every synthetic account, grant, assignment and receipt rolls back. No commissions are created.
begin;
set local search_path=public,extensions;
select no_plan();
insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
 ('e9300000-0000-4000-8000-000000000001','sharing-release-admin@test.invalid',now(),'{}'),
 ('e9300000-0000-4000-8000-000000000002','sharing-release-member@test.invalid',now(),'{}'),
 ('e9300000-0000-4000-8000-000000000003','sharing-release-affiliate@test.invalid',now(),'{}'),
 ('e9300000-0000-4000-8000-000000000004','sharing-release-beneficiary@test.invalid',now(),'{}'),
 ('e9300000-0000-4000-8000-000000000005','sharing-release-unpaid@test.invalid',now(),'{}');
update public.profiles set role='admin' where id='e9300000-0000-4000-8000-000000000001';
insert into public.gymx2_house_accounts(member_id,tier,grant_reason) values
 ('e9300000-0000-4000-8000-000000000002','regular','synthetic issuance fixture'),
 ('e9300000-0000-4000-8000-000000000003','regular','synthetic issuance fixture'),
 ('e9300000-0000-4000-8000-000000000004','regular','synthetic issuance fixture');
insert into public.affiliates(user_id,code,status) values
 ('e9300000-0000-4000-8000-000000000003','release-own','approved'),
 ('e9300000-0000-4000-8000-000000000004','release-assigned','approved');
insert into public.sharing_campaigns(id,campaign_key,display_name,created_by)
values('e9310000-0000-4000-8000-000000000001','release-test-member','Fixture','e9300000-0000-4000-8000-000000000001');
insert into public.sharing_campaign_versions(id,campaign_id,version_no,title,message_snapshot,created_by)
values('e9320000-0000-4000-8000-000000000001','e9310000-0000-4000-8000-000000000001',1,'Fixture','Synthetic caption','e9300000-0000-4000-8000-000000000001');
insert into public.sharing_campaign_version_content(campaign_version_id,destination_path,og_title)
values('e9320000-0000-4000-8000-000000000001','/signup','Fixture Title');
insert into public.sharing_campaign_audiences(campaign_id,audience_key,effect,updated_by)
values('e9310000-0000-4000-8000-000000000001','member','include','e9300000-0000-4000-8000-000000000001');
insert into public.sharing_campaign_channels(campaign_id,channel_key,enabled,quick_share,copy_message_share,updated_by)
values('e9310000-0000-4000-8000-000000000001','facebook',true,true,true,'e9300000-0000-4000-8000-000000000001');
update public.sharing_campaigns set status='active',published_version_no=1 where id='e9310000-0000-4000-8000-000000000001';
insert into public.sharing_feature_overrides(flag_key,scope_type,scope_key,enabled,updated_by)
select f,'global','',true,'e9300000-0000-4000-8000-000000000001'
from unnest(array['engine','channel_enabled','quick_share','copy_message_share','personalized_links','affiliate_referral_links','admin_directed_attribution']) f;

set local role authenticated;
set local request.jwt.claims='{"sub":"e9300000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.issue_my_share_link('e9310000-0000-4000-8000-000000000001','e9320000-0000-4000-8000-000000000001','facebook','quick_share')$$,'42501','Campaign or sharing method unavailable','unreviewed campaign blocked');
select throws_ok($$select public.admin_sharing_review_version('e9310000-0000-4000-8000-000000000001',1,'commission','malicious')$$,'42501','Admin access required','member cannot approve a campaign');
select throws_ok($$select public.admin_sharing_set_assignment('global','','affiliate','e9300000-0000-4000-8000-000000000002','malicious')$$,'42501','Admin access required','member cannot choose a beneficiary');
reset role;

set local role authenticated;
set local request.jwt.claims='{"sub":"e9300000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$select public.admin_sharing_review_version('e9310000-0000-4000-8000-000000000001',1,'commission','synthetic test approval')$$,'admin can review version');
select lives_ok($$select public.admin_sharing_set_assignment('global','','affiliate','e9300000-0000-4000-8000-000000000004','synthetic test assignment')$$,'admin can assign eligible affiliate');
reset role;

set local role authenticated;
set local request.jwt.claims='{"sub":"e9300000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$select public.issue_my_share_link('e9310000-0000-4000-8000-000000000001','e9320000-0000-4000-8000-000000000001','facebook','quick_share')$$,'42501','Use approved message sharing for a commission-bearing link','link-only commission methods blocked');
select is((public.my_sharing_experience('e9310000-0000-4000-8000-000000000001')->>'requires_disclosure')::boolean,true,'assigned affiliate share UI requires disclosure');
select set_config('test.assigned_token',(public.issue_my_share_link('e9310000-0000-4000-8000-000000000001','e9320000-0000-4000-8000-000000000001','facebook','copy_message_share')->>'token'),true);
reset role;

set local role authenticated;
set local request.jwt.claims='{"sub":"e9300000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((public.my_sharing_experience('e9310000-0000-4000-8000-000000000001')->>'requires_disclosure')::boolean,true,'own affiliate share UI requires disclosure');
select set_config('test.own_token',(public.issue_my_share_link('e9310000-0000-4000-8000-000000000001','e9320000-0000-4000-8000-000000000001','facebook','copy_message_share')->>'token'),true);
reset role;
select is((select beneficiary_id from private.sharing_issued_links where token=current_setting('test.assigned_token')::uuid),'e9300000-0000-4000-8000-000000000004'::uuid,'nonaffiliate uses assigned beneficiary');
select is((select beneficiary_id from private.sharing_issued_links where token=current_setting('test.own_token')::uuid),'e9300000-0000-4000-8000-000000000003'::uuid,'affiliate uses own beneficiary despite global designation');
select is((select disclosure from private.sharing_issued_links where token=current_setting('test.own_token')::uuid),'I may earn a commission if you sign up or make a qualifying purchase through my link.','own disclosure included');
select is((select disclosure from private.sharing_issued_links where token=current_setting('test.assigned_token')::uuid),'A GYMX2 affiliate may earn a commission if you sign up or make a qualifying purchase through this link.','assigned disclosure included');
select is(public.service_read_share_link(current_setting('test.own_token')::uuid)->>'affiliate_code','release-own','existing referral code from snapshot beneficiary');
select is(public.service_read_share_link(current_setting('test.assigned_token')::uuid)->>'affiliate_code','release-assigned','assigned beneficiary referral code');

set local role authenticated;
set local request.jwt.claims='{"sub":"e9300000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$select public.admin_sharing_set_assignment('individual','e9300000-0000-4000-8000-000000000002','none',null,'explicit none')$$,'admin can explicitly assign no affiliate');
reset role;
set local role authenticated;
set local request.jwt.claims='{"sub":"e9300000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((public.my_sharing_experience('e9310000-0000-4000-8000-000000000001')->>'requires_disclosure')::boolean,false,'unassigned share does not require a commission disclosure');
select set_config('test.none_token',(public.issue_my_share_link('e9310000-0000-4000-8000-000000000001','e9320000-0000-4000-8000-000000000001','facebook','quick_share')->>'token'),true);
reset role;
select is((select beneficiary_id from private.sharing_issued_links where token=current_setting('test.none_token')::uuid),null::uuid,'explicit none stops global inheritance');
select is(public.service_read_share_link(current_setting('test.assigned_token')::uuid)->>'affiliate_code','release-assigned','assignment changes do not rewrite older links');

set local role authenticated;
set local request.jwt.claims='{"sub":"e9300000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok($$select public.issue_my_share_link('e9310000-0000-4000-8000-000000000001','e9320000-0000-4000-8000-000000000001','facebook','quick_share')$$,'42501','Authentication required','unpaid user cannot issue link');
reset role;
select is((select count(*) from public.referrals where affiliate_id in ('e9300000-0000-4000-8000-000000000003','e9300000-0000-4000-8000-000000000004')),0::bigint,'issuing links does not create referrals');
select is((select count(*) from public.commissions where affiliate_id in ('e9300000-0000-4000-8000-000000000003','e9300000-0000-4000-8000-000000000004')),0::bigint,'issuing links does not create commissions');
select * from finish();
rollback;
