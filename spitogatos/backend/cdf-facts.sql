-- Compact structured evidence for the current Atlas release.
SELECT json_build_object(
  'snapshot', (SELECT scraped_at FROM atlas.snapshot WHERE singleton),
  'rows', COALESCE(json_object_agg(f.id,json_build_array(f.built,f.penthouse,f.top_floor)), '{}'::json)
)
FROM (
  SELECT d.id, d.data->'detail'->>'year_of_construction' AS built,
         d.data->'detail'->>'penthouse' = '1' AS penthouse,
         d.data->>'description' ~* '(top[- ]floor (apartment|flat)|on the (top|last) floor|διαμέρισμα τελευταίου ορόφου)' AS top_floor
  FROM atlas.listing_details d JOIN atlas.listings l USING (id)
) f WHERE f.built IS NOT NULL OR f.penthouse OR f.top_floor;
