-- ADR-081: the hotel has twenty rooms. Words already in the content that say ten become twenty.
-- Only whole phrases are replaced, in the tables that hold guest-facing words; nothing else is touched.
DO $$
DECLARE
  t record;
  pairs text[][] := ARRAY[
    ['Ten rooms sleep up to twenty-four people.', 'Twenty rooms can host large groups.'],
    ['Ten rooms', 'Twenty rooms'], ['ten rooms', 'twenty rooms'],
    ['Ten-room', 'Twenty-room'], ['ten-room', 'twenty-room'],
    ['10 rooms', '20 rooms'], ['10-room', '20-room']
  ];
  i int;
BEGIN
  FOR t IN
    SELECT c.table_name, c.column_name, c.data_type
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name IN ('Setting', 'Page', 'PageVersion', 'Destination', 'MessageTemplate', 'Faq', 'FaqItem', 'ProgressUpdate', 'Testimonial', 'Event')
      AND c.data_type IN ('jsonb', 'text')
  LOOP
    FOR i IN 1 .. array_length(pairs, 1) LOOP
      IF t.data_type = 'jsonb' THEN
        EXECUTE format('UPDATE %I SET %I = replace(%I::text, %L, %L)::jsonb WHERE %I::text LIKE %L', t.table_name, t.column_name, t.column_name, pairs[i][1], pairs[i][2], t.column_name, '%' || pairs[i][1] || '%');
      ELSE
        EXECUTE format('UPDATE %I SET %I = replace(%I, %L, %L) WHERE %I LIKE %L', t.table_name, t.column_name, t.column_name, pairs[i][1], pairs[i][2], t.column_name, '%' || pairs[i][1] || '%');
      END IF;
    END LOOP;
  END LOOP;
END $$;
