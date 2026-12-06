-- docs/planning/15 C.1 (ADR-078): where the guest is travelling from, their one-tap requests,
-- and the owner-editable travel routes used by every guest message.
ALTER TABLE "Reservation" ADD COLUMN "comingFrom" TEXT;
ALTER TABLE "Reservation" ADD COLUMN "requestTags" TEXT[] DEFAULT ARRAY[]::TEXT[];

INSERT INTO "Setting" ("key", "group", "value", "updatedAt")
VALUES ('travel.routes', 'CONTACT', '[
  {"name":"Kampala","aliases":["kla","entebbe road","mukono","wakiso"],"distanceKm":290,"driveTime":"6–7 hours","leaveBy":"06:30","advice":"Take the Jinja road (beat the Mukono traffic before 7), then Iganga, Tororo and Mbale. Lunch in Mbale, then the Kapchorwa road climbs for the last 60 km.","roadNotes":"Tarmac all the way to Kapchorwa town; the last kilometre to the hotel is murram — slow down after rain.","stops":"Jinja (Nile bridge), Mbale for lunch and fuel","transport":"Buses and taxis to Mbale from the Old Taxi Park; we can arrange a pick-up from Mbale."},
  {"name":"Entebbe airport","aliases":["entebbe","ebb","airport"],"distanceKm":330,"driveTime":"7–8 hours","leaveBy":"06:00","advice":"Use the Entebbe Expressway and the Northern Bypass to the Jinja road, then follow the Kampala route through Mbale.","roadNotes":"Long day after a flight — we can arrange a driver from the airport.","stops":"Jinja, Mbale","transport":"Ask us for an airport pick-up when you book."},
  {"name":"Jinja","aliases":["njeru","bugembe"],"distanceKm":210,"driveTime":"4–5 hours","leaveBy":"08:00","advice":"East through Iganga and Tororo to Mbale, then up the Kapchorwa road.","roadNotes":"Good tarmac; the climb after Mbale is steep and winding.","stops":"Iganga, Mbale","transport":null},
  {"name":"Mbale","aliases":["mbale town"],"distanceKm":65,"driveTime":"about 1.5 hours","leaveBy":null,"advice":"Take the Kapchorwa road north-east past Sipi Falls; the hotel is just before Kapchorwa town.","roadNotes":"Winding mountain road with great views — stop at Sipi for photos.","stops":"Sipi Falls viewpoints","transport":"Taxis to Kapchorwa leave Mbale taxi park all day; we can collect you from Mbale."},
  {"name":"Soroti","aliases":[],"distanceKm":170,"driveTime":"about 3.5 hours","leaveBy":"09:00","advice":"South to Mbale via Kumi, then the Kapchorwa road.","roadNotes":null,"stops":"Kumi, Mbale","transport":null},
  {"name":"Nairobi","aliases":["kenya","busia","malaba"],"distanceKm":500,"driveTime":"9–10 hours","leaveBy":"05:30","advice":"Cross at Malaba or Busia, then Tororo and Mbale. Bring your passport and allow time at the border.","roadNotes":"Border crossing can take an hour or more.","stops":"Eldoret, the border, Tororo","transport":null},
  {"name":"Kapchorwa town","aliases":["kapchorwa"],"distanceKm":3,"driveTime":"a few minutes","leaveBy":null,"advice":"We are on the Mbale–Kapchorwa road just before town — ask any boda rider for Reberon.","roadNotes":null,"stops":null,"transport":"Boda bodas and special hires from the town centre."},
  {"name":"Sipi","aliases":["sipi falls"],"distanceKm":15,"driveTime":"about 25 minutes","leaveBy":null,"advice":"Up the Kapchorwa road towards town.","roadNotes":null,"stops":null,"transport":null}
]'::jsonb, NOW())
ON CONFLICT ("key") DO NOTHING;
