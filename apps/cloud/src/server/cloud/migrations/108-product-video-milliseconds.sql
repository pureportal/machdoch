UPDATE cloud_products SET definition = definition || jsonb_build_object('video', jsonb_build_object(
  'introMs', round(coalesce((definition #>> '{video,introSeconds}')::numeric, 2.5) * 1000)::integer,
  'outroMs', round(coalesce((definition #>> '{video,outroSeconds}')::numeric, 3) * 1000)::integer
));
