INSERT INTO facilities (id, name)
VALUES ('ea7a411a-e748-49e6-92de-e86b050da367', 'South browser rehearsal garage');

INSERT INTO parking_floors (id, facility_id, floor_number)
VALUES ('671426f4-1bbf-45f8-a452-c3e4db0cfcac', 'ea7a411a-e748-49e6-92de-e86b050da367', 1);

INSERT INTO parking_zones (id, floor_id, code)
VALUES ('7550f569-e06a-42cf-a9e2-ee3927d8ac43', '671426f4-1bbf-45f8-a452-c3e4db0cfcac', 'A');

INSERT INTO parking_spaces (id, zone_id, space_number, size_class, operational_state)
VALUES ('a08b7da0-54aa-445b-9c53-d86104d4cf29', '7550f569-e06a-42cf-a9e2-ee3927d8ac43', 1, 'SMALL', 'ACTIVE');
