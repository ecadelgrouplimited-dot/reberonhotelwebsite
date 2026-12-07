-- The hotel opened on 1 December 2026. Words written while it was being built ("opens in 2027",
-- "claim a first stay", the waiting list) become booking language, in the pages, their published
-- versions, the search-result text and the questions. Only exact phrases are replaced.

CREATE FUNCTION pg_temp.opened(v JSONB) RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
    v::text,
    'Reserve your place for our 2027 opening season or speak to our team today. No deposit required for the priority waitlist.',
    'Book your stay with us, or speak to our team today.'),
    'Tell us the room and the dates; we will hold your name for the first calendar.',
    'Tell us the room and the dates and we will confirm your stay.'),
    'Put your name against a room and dates. No payment — we will contact you when the calendar opens.',
    'Choose your room and your dates and book in a few minutes, or ask us a question.'),
    'Claim a first stay. We contact the list before the calendar opens to anyone else.',
    'Book a stay. Twenty rooms are open now.'),
    'These terms apply once bookings open. Until then, joining the first-stay list costs nothing and commits you to nothing.',
    'These terms apply to every booking made with Reberon Hotel.'),
    'To reply to your enquiry, to contact you when the calendar opens if you joined the list, and — once you book — to run your stay.',
    'To reply to your enquiry, to confirm and run your stay once you book.'),
    'Enquiries and waitlist names that do not become bookings are deleted or anonymised after 24 months.',
    'Enquiries that do not become bookings are deleted or anonymised after 24 months.'),
    'A twenty-room hotel in Kapchorwa, above Sipi Falls and among the coffee of Mount Elgon. Opening 2027 — claim a first stay.',
    'A twenty-room hotel in Kapchorwa, above Sipi Falls and among the coffee of Mount Elgon. Open now: book direct.'),
    'Reberon Hotel opens in 2027. Put your name against a room and dates — no payment.',
    'Reberon Hotel is open. Choose your room and dates and book direct.'),
    'We are building now and plan to open in 2027. Claim a first stay and we will contact you when the calendar opens — before anyone else.',
    'Reberon Hotel opened on 1 December 2026. You can book a room online, or ask us on WhatsApp.'),
    'Opening 2027',
    'Open now'),
    'Claim a first stay',
    'Book a stay'),
    '"action": "waitlist"',
    '"action": "book"')::jsonb
$$;

UPDATE "Page" SET "draftBlocks" = pg_temp.opened("draftBlocks"), "draftSeo" = pg_temp.opened("draftSeo")
 WHERE "draftBlocks"::text ~ '2027|first stay|waitlist|calendar opens|bookings open' OR "draftSeo"::text ~ '2027|first stay';
UPDATE "PageVersion" SET blocks = pg_temp.opened(blocks), seo = pg_temp.opened(seo)
 WHERE blocks::text ~ '2027|first stay|waitlist|calendar opens|bookings open' OR seo::text ~ '2027|first stay';
UPDATE "FaqItem" SET answer = pg_temp.opened(answer) WHERE answer::text ~ '2027';

-- The footer link, and the waiting-list page itself: it goes to the booking page.
UPDATE "NavigationItem" SET label = '{"en":"Book a stay"}', url = '/book' WHERE url = '/first-stay';
INSERT INTO "Redirect" (id, "fromPath", "toPath", "statusCode", "createdAt", "updatedAt")
SELECT gen_random_uuid(), '/first-stay', '/book', 301, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "Redirect" WHERE "fromPath" = '/first-stay');
UPDATE "Page" SET status = 'ARCHIVED' WHERE slug = 'first-stay' AND status = 'PUBLISHED';
