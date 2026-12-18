CREATE FUNCTION cloud_filter_field_names(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(regexp_replace(regexp_replace(regexp_replace(value,
    '(?<![A-Za-z])pullRequest(?![A-Za-z])', 'pull_request', 'g'),
    '(?<![A-Za-z])hasParent(?![A-Za-z])', 'has_parent', 'g'),
    '(?<![A-Za-z])hasSubIssues(?![A-Za-z])', 'has_sub_issues', 'g'),
    '(?<![A-Za-z])releasedIn(?![A-Za-z])', 'released_in', 'g')
$$;
CREATE FUNCTION cloud_condition_field_names(value jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(replace(replace(replace(value::text,
    '"field": "pullRequest"', '"field": "pull_request"'),
    '"field": "hasParent"', '"field": "has_parent"'),
    '"field": "hasSubIssues"', '"field": "has_sub_issues"'),
    '"field": "releasedIn"', '"field": "released_in"')::jsonb
$$;
UPDATE cloud_automations
SET conditions = cloud_condition_field_names(conditions), actions = cloud_condition_field_names(actions);
UPDATE cloud_loop_context_sources SET filter = cloud_condition_field_names(filter) WHERE filter IS NOT NULL;
UPDATE cloud_loop_revisions SET snapshot = cloud_condition_field_names(snapshot);
UPDATE cloud_loop_trials SET candidate = cloud_condition_field_names(candidate);
UPDATE cloud_saved_views v
SET filters = (
  SELECT jsonb_object_agg(
    cloud_filter_field_names(entry.key),
    CASE WHEN entry.key = 'filter' AND jsonb_typeof(entry.value) = 'string'
      THEN to_jsonb(cloud_filter_field_names(entry.value #>> '{}'))
      ELSE entry.value END)
  FROM jsonb_each(v.filters) entry)
WHERE filters <> '{}'::jsonb;
DROP FUNCTION cloud_condition_field_names(jsonb);
DROP FUNCTION cloud_filter_field_names(text);
