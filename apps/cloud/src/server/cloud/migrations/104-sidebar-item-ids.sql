UPDATE cloud_sidebar_preferences
SET preferences = jsonb_set(
  preferences,
  '{items}',
  COALESCE(
    (SELECT jsonb_agg(
       CASE item->>'id'
         WHEN 'my-issues' THEN jsonb_set(item, '{id}', '"my_issues"')
         WHEN 'pull-requests' THEN jsonb_set(item, '{id}', '"pull_requests"')
         ELSE item
       END ORDER BY position)
     FROM jsonb_array_elements(preferences->'items') WITH ORDINALITY AS entries(item, position)),
    '[]'::jsonb
  )
)
WHERE preferences->'items' @> '[{"id":"my-issues"}]' OR preferences->'items' @> '[{"id":"pull-requests"}]';
