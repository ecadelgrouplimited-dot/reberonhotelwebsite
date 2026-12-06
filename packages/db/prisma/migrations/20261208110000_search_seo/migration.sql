-- ADR-082: search. Default titles and descriptions say what and where we are, the key pages get titles and
-- descriptions where the owner left them empty, "Accomodation" is spelt properly, and four landing pages answer the
-- searches people actually make (hotel in Kapchorwa, hotels in Eastern Uganda, near Sipi Falls, Mount Elgon).
-- Nothing the owner has already written is overwritten.

UPDATE "Setting" SET value = '"%s | Reberon Hotel"'::jsonb WHERE key = 'seo.titleTemplate' AND value::text IN ('"%s · Reberon Hotel, Kapchorwa"', '"%s · Reberon Hotel"');
UPDATE "Setting" SET value = '"Reberon Hotel | Hotel in Kapchorwa, Eastern Uganda"'::jsonb WHERE key = 'seo.defaultTitle' AND value::text LIKE '"Reberon Hotel%';
UPDATE "Setting" SET value = '{"en": "Reberon Hotel is a hotel in Kapchorwa, Eastern Uganda, on Mount Elgon near Sipi Falls. Twenty comfortable rooms, a restaurant and a warm welcome. Book direct."}'::jsonb WHERE key = 'seo.defaultDescription';

-- "Accomodation" → "Accommodation" wherever words are kept.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.table_name, c.column_name, c.data_type FROM information_schema.columns c WHERE c.table_schema = 'public' AND c.table_name IN ('Setting','Page','PageVersion','NavigationItem','RoomType','Facility','Destination','FaqGroup','FaqItem') AND c.data_type IN ('jsonb','text') LOOP
    IF t.data_type = 'jsonb' THEN
      EXECUTE format('UPDATE %I SET %I = replace(replace(%I::text, %L, %L), %L, %L)::jsonb WHERE %I::text LIKE %L', t.table_name, t.column_name, t.column_name, 'Accomodation', 'Accommodation', 'accomodation', 'accommodation', t.column_name, '%omodation%');
    ELSE
      EXECUTE format('UPDATE %I SET %I = replace(replace(%I, %L, %L), %L, %L) WHERE %I LIKE %L', t.table_name, t.column_name, t.column_name, 'Accomodation', 'Accommodation', 'accomodation', 'accommodation', t.column_name, '%omodation%');
    END IF;
  END LOOP;
END $$;

-- Titles and descriptions for the main pages, only where nothing was written yet.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('accommodation', 'Rooms & Accommodation in Kapchorwa', 'Twenty rooms at Reberon Hotel, Kapchorwa, Eastern Uganda: Elgon View King, Sipi Twin, Coffee Terrace Family and the Summit Suite. See photos and book direct.'),
    ('facilities', 'Restaurant & Facilities, Kapchorwa', 'The restaurant, the hall and the rest of Reberon Hotel in Kapchorwa, Eastern Uganda, on the slopes of Mount Elgon.'),
    ('about', 'About Reberon Hotel, Kapchorwa', 'The story of Reberon Hotel: a hotel in Kapchorwa, Eastern Uganda, built on the northern slope of Mount Elgon, above Sipi Falls.'),
    ('contact', 'Contact & Directions, Kapchorwa', 'Call, WhatsApp or email Reberon Hotel in Kapchorwa, Eastern Uganda, and open the map for directions from wherever you are.'),
    ('kapchorwa', 'Things to Do in Kapchorwa & Sipi Falls', 'A guide to Kapchorwa, Sipi Falls and Mount Elgon in Eastern Uganda, from the hotel that knows them best: Reberon Hotel.'),
    ('events', 'Events & Venue in Kapchorwa', 'Events, weddings, meetings and celebrations at Reberon Hotel, Kapchorwa, Eastern Uganda.'),
    ('careers', 'Careers & Jobs in Kapchorwa', 'Work at Reberon Hotel in Kapchorwa, Eastern Uganda. See open roles and apply.'),
    ('rising', 'Watch the Hotel Rise — Reberon Hotel', 'Follow Reberon Hotel being built on Mount Elgon in Kapchorwa, Eastern Uganda, with photos and updates.'),
    ('reviews', 'Guest Reviews, Reberon Hotel Kapchorwa', 'Ratings and reviews from guests who stayed at Reberon Hotel in Kapchorwa, Eastern Uganda.')
  ) AS v(slug, title, descr) LOOP
    UPDATE "Page" SET "draftSeo" = jsonb_set(COALESCE("draftSeo", '{}'::jsonb), '{title}', jsonb_build_object('en', r.title)) WHERE slug = r.slug AND COALESCE("draftSeo"->'title'->>'en', '') = '';
    UPDATE "Page" SET "draftSeo" = jsonb_set(COALESCE("draftSeo", '{}'::jsonb), '{description}', jsonb_build_object('en', r.descr)) WHERE slug = r.slug AND COALESCE("draftSeo"->'description'->>'en', '') = '';
    UPDATE "PageVersion" pv SET seo = jsonb_set(COALESCE(pv.seo, '{}'::jsonb), '{title}', jsonb_build_object('en', r.title)) FROM "Page" p WHERE p."publishedVersionId" = pv.id AND p.slug = r.slug AND COALESCE(pv.seo->'title'->>'en', '') = '';
    UPDATE "PageVersion" pv SET seo = jsonb_set(COALESCE(pv.seo, '{}'::jsonb), '{description}', jsonb_build_object('en', r.descr)) FROM "Page" p WHERE p."publishedVersionId" = pv.id AND p.slug = r.slug AND COALESCE(pv.seo->'description'->>'en', '') = '';
  END LOOP;
END $$;

-- hotel-in-kapchorwa
DO $$
DECLARE pid UUID := gen_random_uuid(); vid UUID := gen_random_uuid(); gid UUID; parent UUID;
  blocks_t TEXT := $j1$[{"id":"hero-hotel-in-kapchorwa","type":"hero","data":{"eyebrow":{"en":"Hotel in Kapchorwa"},"heading":{"en":"Reberon Hotel — the hotel in Kapchorwa, Eastern Uganda"},"sub":{"en":"Twenty rooms on the northern slope of Mount Elgon, a restaurant that opens early for walkers, and a front desk that answers every message."},"media":[],"ctas":[{"label":{"en":"Check rooms and prices"},"action":"book","style":"primary"},{"label":{"en":"WhatsApp us"},"action":"whatsapp","style":"secondary"}]},"variant":"compact"},{"id":"text-hotel-in-kapchorwa","type":"richText","data":{"heading":{"en":"Hotel in Kapchorwa"},"body":{"en":{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"A hotel at the foot of the mountain"}]},{"type":"paragraph","content":[{"type":"text","text":"Reberon Hotel","marks":[{"type":"bold"}]},{"type":"text","text":" is a hotel in Kapchorwa town, in the Eastern Region of Uganda, on the northern slope of Mount Elgon. The air is cool, the hills are green, and coffee grows within sight of the windows."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Why stay in Kapchorwa"}]},{"type":"paragraph","content":[{"type":"text","text":"Kapchorwa is the gateway to Sipi Falls and the quiet side of Mount Elgon: cool highland weather, walking trails, coffee farms and long views over the plains. It is a place to slow down, and Reberon Hotel is where to do it comfortably."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Rooms at Reberon Hotel"}]},{"type":"paragraph","content":[{"type":"text","text":"We have "},{"type":"text","text":"twenty rooms","marks":[{"type":"bold"}]},{"type":"text","text":" in four kinds — Elgon View King, Sipi Twin, Coffee Terrace Family and the Summit Suite — for couples, families and groups. Each room has its own page with photos, bed layout and what is included."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Eat, rest and gather"}]},{"type":"paragraph","content":[{"type":"text","text":"The restaurant opens early so walkers can eat before the trail, and the hall is there for meetings, celebrations and events."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Book direct"}]},{"type":"paragraph","content":[{"type":"text","text":"Book on this website and you deal with the hotel itself: a person reads every message, and your room is confirmed by email straight away. Check-in is from 14:00 and check-out is by 10:30."}]}]}}},"variant":"prose"},{"id":"rooms-hotel-in-kapchorwa","type":"roomGrid","data":{"eyebrow":{"en":"Accommodation"},"heading":{"en":"Rooms in Kapchorwa"},"roomTypeIds":[],"showFromPrice":true}},{"id":"dest-hotel-in-kapchorwa","type":"destinationCards","data":{"eyebrow":{"en":"Kapchorwa"},"heading":{"en":"Close to the hotel"},"destinationIds":[]}},{"id":"faq-hotel-in-kapchorwa","type":"faq","data":{"eyebrow":{"en":"Good to know"},"heading":{"en":"Questions about staying in Kapchorwa"},"faqGroupId":"__FAQ__"}},{"id":"map-hotel-in-kapchorwa","type":"map","data":{"eyebrow":{"en":"Find us"},"heading":{"en":"Find Reberon Hotel"},"directions":{"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Open Reberon Hotel in Google Maps and follow the route from wherever you are. If you would like help with the last stretch, call or WhatsApp us and we will guide you in."}]}]}},"zoom":13}},{"id":"cta-hotel-in-kapchorwa","type":"ctaBand","data":{"heading":{"en":"Reserve your room at Reberon Hotel"},"sub":{"en":"Twenty rooms on Mount Elgon, in Kapchorwa. Book direct and a person looks after you."},"ctas":[{"label":{"en":"Book your stay"},"action":"book","style":"primary"},{"label":{"en":"Ask us anything"},"action":"whatsapp","style":"secondary"}]}}]$j1$;
  seo JSONB := $j1s${"title":{"en":"Hotel in Kapchorwa, Eastern Uganda"},"description":{"en":"Reberon Hotel is the hotel in Kapchorwa, Eastern Uganda, on the northern slope of Mount Elgon. Twenty rooms, a restaurant and direct booking."}}$j1s$::jsonb;
  title JSONB := '{"en":"Hotel in Kapchorwa"}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Page" WHERE slug = 'hotel-in-kapchorwa') THEN
    INSERT INTO "FaqGroup" (id, key, title, "updatedAt") VALUES (gen_random_uuid(), 'seo-hotel-kapchorwa', '{"en":"Questions about staying in Kapchorwa"}', now()) ON CONFLICT (key) DO NOTHING;
    SELECT id INTO gid FROM "FaqGroup" WHERE key = 'seo-hotel-kapchorwa';
    IF NOT EXISTS (SELECT 1 FROM "FaqItem" WHERE "groupId" = gid) THEN
      INSERT INTO "FaqItem" (id, "groupId", question, answer, "order", "updatedAt") VALUES
        (gen_random_uuid(), gid, '{"en":"Where is Reberon Hotel?"}', $j1a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Reberon Hotel is in Kapchorwa, Eastern Uganda, on the northern slope of Mount Elgon. Open it in Google Maps from the “Find Reberon Hotel” section on this page for directions from wherever you are."}]}]}}$j1a$::jsonb, 0, now()),
        (gen_random_uuid(), gid, '{"en":"How many rooms does Reberon Hotel have?"}', $j1a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Twenty rooms, in four kinds: Elgon View King, Sipi Twin, Coffee Terrace Family and the Summit Suite."}]}]}}$j1a$::jsonb, 1, now()),
        (gen_random_uuid(), gid, '{"en":"What time are check-in and check-out?"}', $j1a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Check-in is from 14:00 and check-out is by 10:30. If you will arrive earlier or leave later, tell us and we will do our best."}]}]}}$j1a$::jsonb, 2, now()),
        (gen_random_uuid(), gid, '{"en":"How do I book a room?"}', $j1a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Choose your dates on the booking page, pick a room and confirm. You get an email straight away. For groups or events, message us on WhatsApp and we will prepare a quote."}]}]}}$j1a$::jsonb, 3, now()),
        (gen_random_uuid(), gid, '{"en":"Is Reberon Hotel close to Sipi Falls?"}', $j1a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Yes. Kapchorwa and Sipi Falls are neighbours on the same side of Mount Elgon. Sipi Falls is a short drive from the hotel, and we are happy to help you plan the visit."}]}]}}$j1a$::jsonb, 4, now()),
        (gen_random_uuid(), gid, '{"en":"Can you arrange pick-ups and special requests?"}', $j1a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Yes, where we can. Tell us when you book, or message us on WhatsApp, and we will arrange pick-ups, early check-in, celebrations or dietary needs."}]}]}}$j1a$::jsonb, 5, now());
    END IF;
    INSERT INTO "Page" (id, slug, kind, title, status, "draftBlocks", "draftSeo", "draftVersion", "createdAt", "updatedAt")
    VALUES (pid, 'hotel-in-kapchorwa', 'STANDARD', title, 'PUBLISHED', replace(blocks_t, '__FAQ__', gid::text)::jsonb, seo, 1, now(), now());
    INSERT INTO "PageVersion" (id, "pageId", version, title, blocks, seo, "publishedAt")
    VALUES (vid, pid, 1, title, replace(blocks_t, '__FAQ__', gid::text)::jsonb, seo, now());
    UPDATE "Page" SET "publishedVersionId" = vid WHERE id = pid;
    -- A link in the footer's "Stay" column, so the page is reachable from every page.
    SELECT id INTO parent FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NULL
      ORDER BY (label->>'en' = 'Stay') DESC, (url = '/accommodation') DESC, "order" LIMIT 1;
    INSERT INTO "NavigationItem" (id, menu, "parentId", label, target, "targetId", "order", "isVisible", "createdAt", "updatedAt")
    VALUES (gen_random_uuid(), 'FOOTER_PRIMARY', parent, '{"en":"Hotel in Kapchorwa"}', 'PAGE', pid,
            COALESCE((SELECT max("order") + 1 FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NOT DISTINCT FROM parent), 0), true, now(), now());
  END IF;
END $$;

-- hotels-in-eastern-uganda
DO $$
DECLARE pid UUID := gen_random_uuid(); vid UUID := gen_random_uuid(); gid UUID; parent UUID;
  blocks_t TEXT := $j2$[{"id":"hero-hotels-in-eastern-uganda","type":"hero","data":{"eyebrow":{"en":"Eastern Uganda"},"heading":{"en":"A hotel in Eastern Uganda, high on Mount Elgon"},"sub":{"en":"Among the hotels of Eastern Uganda, Reberon Hotel is the one in the cool green highlands of Kapchorwa."},"media":[],"ctas":[{"label":{"en":"Check rooms and prices"},"action":"book","style":"primary"},{"label":{"en":"WhatsApp us"},"action":"whatsapp","style":"secondary"}]},"variant":"compact"},{"id":"text-hotels-in-eastern-uganda","type":"richText","data":{"heading":{"en":"Hotels in Eastern Uganda"},"body":{"en":{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Eastern Uganda, from the mountain side"}]},{"type":"paragraph","content":[{"type":"text","text":"Eastern Uganda runs from the plains around Mbale up onto the slopes of Mount Elgon. "},{"type":"text","text":"Reberon Hotel","marks":[{"type":"bold"}]},{"type":"text","text":" is at the top of that climb, in Kapchorwa, where the road reaches cool air, coffee farms and views that open across the region."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Why a highland hotel"}]},{"type":"paragraph","content":[{"type":"text","text":"A hotel in Kapchorwa is a different stay from a hotel in a lowland town: cooler nights, quiet mornings, walking from the door and the mountain always in view. If you are travelling through Eastern Uganda and want somewhere to stop properly, this is it."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"What you find at Reberon Hotel"}]},{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Twenty rooms in four kinds, from the Elgon View King to the Summit Suite"}]}]},{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"A restaurant that opens early for walkers"}]}]},{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"A hall for meetings, celebrations and events"}]}]},{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Direct booking, with UGX and USD prices and a person who answers every message"}]}]}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Groups and events"}]},{"type":"paragraph","content":[{"type":"text","text":"With twenty rooms, Reberon Hotel suits family gatherings, tour groups, retreats and weddings in Eastern Uganda. Message us on WhatsApp and we will prepare a group quote."}]}]}}},"variant":"prose"},{"id":"rooms-hotels-in-eastern-uganda","type":"roomGrid","data":{"eyebrow":{"en":"Accommodation"},"heading":{"en":"Rooms at Reberon Hotel"},"roomTypeIds":[],"showFromPrice":true}},{"id":"dest-hotels-in-eastern-uganda","type":"destinationCards","data":{"eyebrow":{"en":"Kapchorwa"},"heading":{"en":"Around Kapchorwa"},"destinationIds":[]}},{"id":"faq-hotels-in-eastern-uganda","type":"faq","data":{"eyebrow":{"en":"Good to know"},"heading":{"en":"Questions about hotels in Eastern Uganda"},"faqGroupId":"__FAQ__"}},{"id":"map-hotels-in-eastern-uganda","type":"map","data":{"eyebrow":{"en":"Find us"},"heading":{"en":"Find Reberon Hotel"},"directions":{"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Open Reberon Hotel in Google Maps and follow the route from wherever you are. If you would like help with the last stretch, call or WhatsApp us and we will guide you in."}]}]}},"zoom":13}},{"id":"cta-hotels-in-eastern-uganda","type":"ctaBand","data":{"heading":{"en":"Stay at Reberon Hotel, Eastern Uganda"},"sub":{"en":"Cool air, a warm welcome and twenty rooms on Mount Elgon."},"ctas":[{"label":{"en":"Book your stay"},"action":"book","style":"primary"},{"label":{"en":"Ask us anything"},"action":"whatsapp","style":"secondary"}]}}]$j2$;
  seo JSONB := $j2s${"title":{"en":"Hotels in Eastern Uganda — Mount Elgon"},"description":{"en":"Looking for hotels in Eastern Uganda? Reberon Hotel, in Kapchorwa on Mount Elgon, has twenty rooms, a restaurant and cool highland air. Book direct."}}$j2s$::jsonb;
  title JSONB := '{"en":"Hotels in Eastern Uganda"}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Page" WHERE slug = 'hotels-in-eastern-uganda') THEN
    INSERT INTO "FaqGroup" (id, key, title, "updatedAt") VALUES (gen_random_uuid(), 'seo-hotels-eastern-uganda', '{"en":"Questions about hotels in Eastern Uganda"}', now()) ON CONFLICT (key) DO NOTHING;
    SELECT id INTO gid FROM "FaqGroup" WHERE key = 'seo-hotels-eastern-uganda';
    IF NOT EXISTS (SELECT 1 FROM "FaqItem" WHERE "groupId" = gid) THEN
      INSERT INTO "FaqItem" (id, "groupId", question, answer, "order", "updatedAt") VALUES
        (gen_random_uuid(), gid, '{"en":"Where is Reberon Hotel in Uganda?"}', $j2a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Reberon Hotel is in Kapchorwa, in the Eastern Region of Uganda, on the northern slope of Mount Elgon."}]}]}}$j2a$::jsonb, 0, now()),
        (gen_random_uuid(), gid, '{"en":"What is the weather like at Reberon Hotel?"}', $j2a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Kapchorwa is in the highlands, so days are mild and mornings and evenings are cool. Bring a warm layer."}]}]}}$j2a$::jsonb, 1, now()),
        (gen_random_uuid(), gid, '{"en":"Why choose a highland hotel in Eastern Uganda?"}', $j2a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"For cool air, quiet, mountain views and walks from the door. It is a place to rest between longer journeys or to stay for the mountain itself."}]}]}}$j2a$::jsonb, 2, now()),
        (gen_random_uuid(), gid, '{"en":"Does Reberon Hotel host groups and events?"}', $j2a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Yes. Twenty rooms and a hall make it suitable for family gatherings, tour groups, retreats and celebrations. Message us for a group quote."}]}]}}$j2a$::jsonb, 3, now()),
        (gen_random_uuid(), gid, '{"en":"Can I pay in Uganda shillings or US dollars?"}', $j2a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Prices are shown in UGX and USD, and the two are never silently converted: you see and pay in the currency you choose."}]}]}}$j2a$::jsonb, 4, now());
    END IF;
    INSERT INTO "Page" (id, slug, kind, title, status, "draftBlocks", "draftSeo", "draftVersion", "createdAt", "updatedAt")
    VALUES (pid, 'hotels-in-eastern-uganda', 'STANDARD', title, 'PUBLISHED', replace(blocks_t, '__FAQ__', gid::text)::jsonb, seo, 1, now(), now());
    INSERT INTO "PageVersion" (id, "pageId", version, title, blocks, seo, "publishedAt")
    VALUES (vid, pid, 1, title, replace(blocks_t, '__FAQ__', gid::text)::jsonb, seo, now());
    UPDATE "Page" SET "publishedVersionId" = vid WHERE id = pid;
    -- A link in the footer's "Stay" column, so the page is reachable from every page.
    SELECT id INTO parent FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NULL
      ORDER BY (label->>'en' = 'Stay') DESC, (url = '/accommodation') DESC, "order" LIMIT 1;
    INSERT INTO "NavigationItem" (id, menu, "parentId", label, target, "targetId", "order", "isVisible", "createdAt", "updatedAt")
    VALUES (gen_random_uuid(), 'FOOTER_PRIMARY', parent, '{"en":"Hotels in Eastern Uganda"}', 'PAGE', pid,
            COALESCE((SELECT max("order") + 1 FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NOT DISTINCT FROM parent), 0), true, now(), now());
  END IF;
END $$;

-- where-to-stay-near-sipi-falls
DO $$
DECLARE pid UUID := gen_random_uuid(); vid UUID := gen_random_uuid(); gid UUID; parent UUID;
  blocks_t TEXT := $j3$[{"id":"hero-where-to-stay-near-sipi-falls","type":"hero","data":{"eyebrow":{"en":"Sipi Falls"},"heading":{"en":"Where to stay near Sipi Falls"},"sub":{"en":"Reberon Hotel is in Kapchorwa, on the same side of Mount Elgon as Sipi Falls, a short drive from the water."},"media":[],"ctas":[{"label":{"en":"Check rooms and prices"},"action":"book","style":"primary"},{"label":{"en":"WhatsApp us"},"action":"whatsapp","style":"secondary"}]},"variant":"compact"},{"id":"text-where-to-stay-near-sipi-falls","type":"richText","data":{"heading":{"en":"Where to stay near Sipi Falls"},"body":{"en":{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"A comfortable base for Sipi Falls"}]},{"type":"paragraph","content":[{"type":"text","text":"Sipi Falls is a set of waterfalls on the slopes of Mount Elgon, in the coffee country of Eastern Uganda. "},{"type":"text","text":"Reberon Hotel","marks":[{"type":"bold"}]},{"type":"text","text":", in Kapchorwa, is a short drive away, so you can see the falls in the morning light and be back for a proper dinner and a proper bed."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"What to do around Sipi Falls"}]},{"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Walk to the falls and the viewpoints"}]}]},{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Visit coffee farms on the slopes"}]}]},{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Take a day on Mount Elgon"}]}]},{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Come back to the restaurant and rest"}]}]}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Why stay in Kapchorwa"}]},{"type":"paragraph","content":[{"type":"text","text":"Kapchorwa has the services a stay needs — a town, a road, a hotel with a front desk that answers — close to the mountain. Staying at Reberon Hotel means you spend your day outside and your evening warm."}]}]}}},"variant":"prose"},{"id":"rooms-where-to-stay-near-sipi-falls","type":"roomGrid","data":{"eyebrow":{"en":"Accommodation"},"heading":{"en":"Rooms near Sipi Falls"},"roomTypeIds":[],"showFromPrice":true}},{"id":"dest-where-to-stay-near-sipi-falls","type":"destinationCards","data":{"eyebrow":{"en":"Kapchorwa"},"heading":{"en":"Sipi Falls and the mountain"},"destinationIds":[]}},{"id":"faq-where-to-stay-near-sipi-falls","type":"faq","data":{"eyebrow":{"en":"Good to know"},"heading":{"en":"Questions about Sipi Falls and where to stay"},"faqGroupId":"__FAQ__"}},{"id":"map-where-to-stay-near-sipi-falls","type":"map","data":{"eyebrow":{"en":"Find us"},"heading":{"en":"Find Reberon Hotel"},"directions":{"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Open Reberon Hotel in Google Maps and follow the route from wherever you are. If you would like help with the last stretch, call or WhatsApp us and we will guide you in."}]}]}},"zoom":13}},{"id":"cta-where-to-stay-near-sipi-falls","type":"ctaBand","data":{"heading":{"en":"Stay near Sipi Falls"},"sub":{"en":"Twenty rooms in Kapchorwa, close to the falls and the mountain."},"ctas":[{"label":{"en":"Book your stay"},"action":"book","style":"primary"},{"label":{"en":"Ask us anything"},"action":"whatsapp","style":"secondary"}]}}]$j3$;
  seo JSONB := $j3s${"title":{"en":"Where to Stay near Sipi Falls, Kapchorwa"},"description":{"en":"Where to stay near Sipi Falls? Reberon Hotel in Kapchorwa, Eastern Uganda, is a short drive away: twenty rooms, a restaurant and mountain views."}}$j3s$::jsonb;
  title JSONB := '{"en":"Where to stay near Sipi Falls"}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Page" WHERE slug = 'where-to-stay-near-sipi-falls') THEN
    INSERT INTO "FaqGroup" (id, key, title, "updatedAt") VALUES (gen_random_uuid(), 'seo-near-sipi-falls', '{"en":"Questions about Sipi Falls and where to stay"}', now()) ON CONFLICT (key) DO NOTHING;
    SELECT id INTO gid FROM "FaqGroup" WHERE key = 'seo-near-sipi-falls';
    IF NOT EXISTS (SELECT 1 FROM "FaqItem" WHERE "groupId" = gid) THEN
      INSERT INTO "FaqItem" (id, "groupId", question, answer, "order", "updatedAt") VALUES
        (gen_random_uuid(), gid, '{"en":"Where should I stay for Sipi Falls?"}', $j3a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Reberon Hotel in Kapchorwa is on the same side of Mount Elgon as Sipi Falls and a short drive from them, with twenty rooms and a restaurant."}]}]}}$j3a$::jsonb, 0, now()),
        (gen_random_uuid(), gid, '{"en":"How far is Sipi Falls from Reberon Hotel?"}', $j3a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"A short drive. Tell us your plans and the desk will suggest the best time of day and the easiest way to go."}]}]}}$j3a$::jsonb, 1, now()),
        (gen_random_uuid(), gid, '{"en":"Can I visit Sipi Falls as a day trip from the hotel?"}', $j3a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Yes. Many guests go in the morning and return to the hotel for lunch or the afternoon. Ask us when you book."}]}]}}$j3a$::jsonb, 2, now()),
        (gen_random_uuid(), gid, '{"en":"What else is there to do near Sipi Falls?"}', $j3a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Waterfall walks, coffee farm visits and time on Mount Elgon. The Kapchorwa guide on this website lists the places we recommend."}]}]}}$j3a$::jsonb, 3, now()),
        (gen_random_uuid(), gid, '{"en":"How do I book a room near Sipi Falls?"}', $j3a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Pick your dates on the booking page. You get an email straight away. For help planning the stay, message us on WhatsApp."}]}]}}$j3a$::jsonb, 4, now());
    END IF;
    INSERT INTO "Page" (id, slug, kind, title, status, "draftBlocks", "draftSeo", "draftVersion", "createdAt", "updatedAt")
    VALUES (pid, 'where-to-stay-near-sipi-falls', 'STANDARD', title, 'PUBLISHED', replace(blocks_t, '__FAQ__', gid::text)::jsonb, seo, 1, now(), now());
    INSERT INTO "PageVersion" (id, "pageId", version, title, blocks, seo, "publishedAt")
    VALUES (vid, pid, 1, title, replace(blocks_t, '__FAQ__', gid::text)::jsonb, seo, now());
    UPDATE "Page" SET "publishedVersionId" = vid WHERE id = pid;
    -- A link in the footer's "Stay" column, so the page is reachable from every page.
    SELECT id INTO parent FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NULL
      ORDER BY (label->>'en' = 'Stay') DESC, (url = '/accommodation') DESC, "order" LIMIT 1;
    INSERT INTO "NavigationItem" (id, menu, "parentId", label, target, "targetId", "order", "isVisible", "createdAt", "updatedAt")
    VALUES (gen_random_uuid(), 'FOOTER_PRIMARY', parent, '{"en":"Where to stay near Sipi Falls"}', 'PAGE', pid,
            COALESCE((SELECT max("order") + 1 FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NOT DISTINCT FROM parent), 0), true, now(), now());
  END IF;
END $$;

-- mount-elgon-accommodation
DO $$
DECLARE pid UUID := gen_random_uuid(); vid UUID := gen_random_uuid(); gid UUID; parent UUID;
  blocks_t TEXT := $j4$[{"id":"hero-mount-elgon-accommodation","type":"hero","data":{"eyebrow":{"en":"Mount Elgon"},"heading":{"en":"Mount Elgon accommodation, in Kapchorwa"},"sub":{"en":"A comfortable hotel on the northern slope of Mount Elgon, in Eastern Uganda."},"media":[],"ctas":[{"label":{"en":"Check rooms and prices"},"action":"book","style":"primary"},{"label":{"en":"WhatsApp us"},"action":"whatsapp","style":"secondary"}]},"variant":"compact"},{"id":"text-mount-elgon-accommodation","type":"richText","data":{"heading":{"en":"Mount Elgon accommodation"},"body":{"en":{"type":"doc","content":[{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"A hotel on the mountain"}]},{"type":"paragraph","content":[{"type":"text","text":"Mount Elgon is an ancient volcano on the Uganda–Kenya border, and Kapchorwa is one of the gateways to it. "},{"type":"text","text":"Reberon Hotel","marks":[{"type":"bold"}]},{"type":"text","text":" sits on the northern slope, so the mountain is outside the door and a comfortable bed is never far from it."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"A base for walks and coffee country"}]},{"type":"paragraph","content":[{"type":"text","text":"Guests use Reberon Hotel as a base for walks on Mount Elgon, for Sipi Falls and for the coffee farms of the slopes. Tell us what you have in mind and we will help you plan the days around it."}]},{"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Come back to comfort"}]},{"type":"paragraph","content":[{"type":"text","text":"Twenty rooms in four kinds, a restaurant that opens early, and a hall for gatherings. Mornings and evenings on the mountain are cool, so a warm room and a good meal matter."}]}]}}},"variant":"prose"},{"id":"rooms-mount-elgon-accommodation","type":"roomGrid","data":{"eyebrow":{"en":"Accommodation"},"heading":{"en":"Rooms on Mount Elgon"},"roomTypeIds":[],"showFromPrice":true}},{"id":"dest-mount-elgon-accommodation","type":"destinationCards","data":{"eyebrow":{"en":"Kapchorwa"},"heading":{"en":"The mountain and what is near it"},"destinationIds":[]}},{"id":"faq-mount-elgon-accommodation","type":"faq","data":{"eyebrow":{"en":"Good to know"},"heading":{"en":"Questions about staying on Mount Elgon"},"faqGroupId":"__FAQ__"}},{"id":"map-mount-elgon-accommodation","type":"map","data":{"eyebrow":{"en":"Find us"},"heading":{"en":"Find Reberon Hotel"},"directions":{"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Open Reberon Hotel in Google Maps and follow the route from wherever you are. If you would like help with the last stretch, call or WhatsApp us and we will guide you in."}]}]}},"zoom":13}},{"id":"cta-mount-elgon-accommodation","type":"ctaBand","data":{"heading":{"en":"Stay on Mount Elgon"},"sub":{"en":"Reberon Hotel, Kapchorwa: twenty rooms on the northern slope."},"ctas":[{"label":{"en":"Book your stay"},"action":"book","style":"primary"},{"label":{"en":"Ask us anything"},"action":"whatsapp","style":"secondary"}]}}]$j4$;
  seo JSONB := $j4s${"title":{"en":"Mount Elgon Accommodation — Kapchorwa Hotel"},"description":{"en":"Accommodation on Mount Elgon: Reberon Hotel in Kapchorwa has twenty rooms on the northern slope, close to Sipi Falls. A comfortable base for the mountain."}}$j4s$::jsonb;
  title JSONB := '{"en":"Mount Elgon accommodation"}';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Page" WHERE slug = 'mount-elgon-accommodation') THEN
    INSERT INTO "FaqGroup" (id, key, title, "updatedAt") VALUES (gen_random_uuid(), 'seo-mount-elgon', '{"en":"Questions about staying on Mount Elgon"}', now()) ON CONFLICT (key) DO NOTHING;
    SELECT id INTO gid FROM "FaqGroup" WHERE key = 'seo-mount-elgon';
    IF NOT EXISTS (SELECT 1 FROM "FaqItem" WHERE "groupId" = gid) THEN
      INSERT INTO "FaqItem" (id, "groupId", question, answer, "order", "updatedAt") VALUES
        (gen_random_uuid(), gid, '{"en":"Where can I stay on Mount Elgon?"}', $j4a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Reberon Hotel in Kapchorwa is on the northern slope of Mount Elgon, with twenty rooms, a restaurant and mountain views."}]}]}}$j4a$::jsonb, 0, now()),
        (gen_random_uuid(), gid, '{"en":"Is Reberon Hotel on Mount Elgon?"}', $j4a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Yes, on its northern slope, in Kapchorwa, Eastern Uganda."}]}]}}$j4a$::jsonb, 1, now()),
        (gen_random_uuid(), gid, '{"en":"What should I bring for the mountain?"}', $j4a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Layers and walking shoes. Days are mild and mornings and evenings are cool."}]}]}}$j4a$::jsonb, 2, now()),
        (gen_random_uuid(), gid, '{"en":"Can the hotel help plan walks on Mount Elgon?"}', $j4a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Tell us what you would like to do and for how long, and we will help you plan it. Message us on WhatsApp before you come."}]}]}}$j4a$::jsonb, 3, now()),
        (gen_random_uuid(), gid, '{"en":"How do I get to Reberon Hotel?"}', $j4a${"en":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Open the hotel in Google Maps for directions from wherever you are. If you would like help with the last stretch, call or WhatsApp us."}]}]}}$j4a$::jsonb, 4, now());
    END IF;
    INSERT INTO "Page" (id, slug, kind, title, status, "draftBlocks", "draftSeo", "draftVersion", "createdAt", "updatedAt")
    VALUES (pid, 'mount-elgon-accommodation', 'STANDARD', title, 'PUBLISHED', replace(blocks_t, '__FAQ__', gid::text)::jsonb, seo, 1, now(), now());
    INSERT INTO "PageVersion" (id, "pageId", version, title, blocks, seo, "publishedAt")
    VALUES (vid, pid, 1, title, replace(blocks_t, '__FAQ__', gid::text)::jsonb, seo, now());
    UPDATE "Page" SET "publishedVersionId" = vid WHERE id = pid;
    -- A link in the footer's "Stay" column, so the page is reachable from every page.
    SELECT id INTO parent FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NULL
      ORDER BY (label->>'en' = 'Stay') DESC, (url = '/accommodation') DESC, "order" LIMIT 1;
    INSERT INTO "NavigationItem" (id, menu, "parentId", label, target, "targetId", "order", "isVisible", "createdAt", "updatedAt")
    VALUES (gen_random_uuid(), 'FOOTER_PRIMARY', parent, '{"en":"Mount Elgon accommodation"}', 'PAGE', pid,
            COALESCE((SELECT max("order") + 1 FROM "NavigationItem" WHERE menu = 'FOOTER_PRIMARY' AND "parentId" IS NOT DISTINCT FROM parent), 0), true, now(), now());
  END IF;
END $$;

