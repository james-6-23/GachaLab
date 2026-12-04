create or replace function public.get_public_player_archive(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_viewer uuid := (select auth.uid());
  v_is_self boolean;
  v_profile public.profiles%rowtype;
  v_lb public.leaderboard_entries%rowtype;
  v_has_lb boolean := false;
  v_save jsonb;
  v_collection jsonb := null;
begin
  select * into v_profile from public.profiles where id = p_user_id;
  if not found or v_profile.is_banned then
    return null;
  end if;

  v_is_self := (v_viewer is not null and v_viewer = v_profile.id);
  if v_profile.leaderboard_hidden and not v_is_self then
    return null;
  end if;

  select * into v_lb from public.leaderboard_entries where user_id = v_profile.id;
  v_has_lb := found;

  if v_profile.archive_public or v_is_self then
    select save_data into v_save from public.player_saves where user_id = v_profile.id;
    if v_save is not null then
      v_collection := jsonb_build_object(
        'keys', coalesce(v_save -> 'keys', '[]'::jsonb),
        'cardWishes', coalesce(v_save -> 'cardWishes', '{}'::jsonb),
        'nameOverrides', coalesce(v_save -> 'nameOverrides', '{}'::jsonb),
        'favorites', coalesce(v_save -> 'favorites', '[]'::jsonb)
      );
    else
      v_collection := jsonb_build_object(
        'keys', '[]'::jsonb,
        'cardWishes', '{}'::jsonb,
        'nameOverrides', '{}'::jsonb,
        'favorites', '[]'::jsonb
      );
    end if;
  end if;

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'username', v_profile.username,
      'displayName', v_profile.display_name,
      'avatarCardKey', v_profile.avatar_card_key,
      'bio', v_profile.bio,
      'archivePublic', v_profile.archive_public,
      'acceptGifts', v_profile.accept_gifts,
      'createdAt', v_profile.created_at
    ),
    'stats', case when v_has_lb then jsonb_build_object(
      'level', v_lb.level,
      'totalCards', v_lb.total_cards,
      'historicalUnique', v_lb.historical_unique,
      'draws', v_lb.draws,
      'chronicles', v_lb.chronicles,
      'urCount', v_lb.ur_count,
      'ssrCount', v_lb.ssr_count,
      'srCount', v_lb.sr_count,
      'litRegions', v_lb.lit_regions,
      'nationsCount', v_lb.nations_count,
      'timeSpanYears', v_lb.time_span_years,
      'topCardScore', v_lb.top_card_score,
      'topCardTier', v_lb.top_card_tier,
      'topCardKey', v_lb.top_card_key,
      'topCardName', v_lb.top_card_name,
      'luckRateBp', v_lb.luck_rate_bp,
      'luckTitle', v_lb.luck_title,
      'compositeScore', v_lb.composite_score,
      'updatedAt', v_lb.updated_at
    ) else null end,
    'exhibitions', coalesce((select jsonb_agg(jsonb_build_object('week',key,'cards',cards) order by key desc) from (
      select key, value->'cards' as cards from jsonb_each(case when jsonb_typeof(v_save->'gallery'->'shows')='object' then v_save->'gallery'->'shows' else '{}'::jsonb end)
      where key ~ '^\d{4}-\d{2}-\d{2}$' and case when jsonb_typeof(value->'cards')='array' then jsonb_array_length(value->'cards')=3 and (v_collection->'keys') @> (value->'cards')
        and (select count(distinct split_part(k, ':', 1)) from jsonb_array_elements_text(value->'cards') as item(k)
             where k ~ '^\d{1,12}:\d{1,4}$') = 3 else false end order by key desc limit 12
    ) entries),'[]'::jsonb),
    'collection', v_collection
  );
end;
$$;
