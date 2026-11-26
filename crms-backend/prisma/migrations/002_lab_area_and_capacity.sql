-- Lab capacity fix + lab list update from "Institute Labs List - 07-11-2025.xlsx".
--
-- Labs were imported with their floor area (m², from the AICTE master sheet) in
-- capacity_or_area_sqm, which the app reads as seats everywhere (badge, filters,
-- room recommender). This moves the area to its own column and sets real seats:
-- the system count from the "Computer Labs" sheet (dt 16-12-2025) where one is
-- given, otherwise 36.
--
-- Safe to re-run: the area copy only fills rows whose area_sqm is still empty.
-- Run with:  docker exec -i crms-db psql -U postgres -d crms -v ON_ERROR_STOP=1 < this-file

BEGIN;

ALTER TABLE resources ADD COLUMN IF NOT EXISTS area_sqm NUMERIC(10, 2);

-- 0. Keep the area: it is what was in the capacity column for every lab.
UPDATE resources r SET area_sqm = r.capacity_or_area_sqm
  FROM resource_types rt
 WHERE rt.resource_type_id = r.resource_type_id AND rt.type_name = 'Laboratory'
   AND r.area_sqm IS NULL;

-- 1. Seat capacity. Every lab gets 36 (a standard lab batch) unless the sheet gives a system count.
UPDATE resources r SET capacity_or_area_sqm = 36
  FROM resource_types rt
 WHERE rt.resource_type_id = r.resource_type_id AND rt.type_name = 'Laboratory';

UPDATE resources r SET capacity_or_area_sqm = v.seats
  FROM (VALUES
  ('RM-0155', 37),  -- D 215/1
  ('RM-0156', 30),  -- D 215/2
  ('RM-0157', 25),  -- D 217 (CL)
  ('RM-0201', 39),  -- A 306/1
  ('RM-0202', 36),  -- A 306/2
  ('RM-0205', 20),  -- P 209
  ('RM-0199', 36),  -- P 203 (CL)
  ('RM-0200', 40),  -- P 204 (CL)
  ('RM-0176', 18),  -- D 419
  ('RM-0177', 18),  -- D 312
  ('RM-0165', 70),  -- D 319 (CL)
  ('RM-0166', 36),  -- D 320 (CL)
  ('RM-0218', 37),  -- A 206 (CL)
  ('RM-0220', 36),  -- A 208 (CL)
  ('RM-0221', 36),  -- A 209 (CL)
  ('RM-0224', 36),  -- C 208/1 (CL)
  ('RM-0225', 36),  -- C 208/2 (CL)
  ('RM-0226', 33),  -- P 102/1
  ('RM-0223', 36),  -- P 202 (CL)
  ('RM-0228', 19),  -- P 103
  ('RM-0229', 18),  -- P 109
  ('RM-0244', 40),  -- E 001
  ('RM-0245', 40),  -- E 002
  ('RM-0246', 40),  -- E 014
  ('RM-0247', 40),  -- E 015
  ('RM-0248', 40),  -- E 028
  ('RM-0249', 40),  -- E 030
  ('RM-0250', 40),  -- E 031
  ('RM-0263', 40),  -- E 117
  ('RM-0265', 40),  -- E 131
  ('RM-0255', 37),  -- B 316 (CC-2)
  ('RM-0256', 37),  -- B 317 (CC-2)
  ('RM-0258', 20),  -- E 341
  ('RM-0257', 19),  -- E 134
  ('RM-0260', 40),  -- E 103
  ('RM-0261', 41),  -- E 115
  ('RM-0252', 36),  -- E 102
  ('RM-0262', 36),  -- E 116
  ('RM-0264', 40),  -- E 130
  ('RM-0251', 36),  -- E 101
  ('RM-0211', 68),  -- C 204 (CL)
  ('RM-0212', 36),  -- C 205
  ('RM-0215', 18),  -- P 302
  ('RM-0234', 36),  -- A 111
  ('RM-0235', 36),  -- A 112
  ('RM-0236', 36),  -- A 113
  ('RM-0237', 36),  -- A 114
  ('RM-0231', 36),  -- A 108
  ('RM-0239', 36),  -- C 105
  ('RM-0240', 36),  -- C 106
  ('RM-0238', 36),  -- B 116
  ('RM-0230', 28),  -- A 102
  ('RM-0243', 20),  -- E 029 (RL)
  ('RM-0185', 39),  -- D 412/1
  ('RM-0186', 36),  -- D 412/2 (CL)
  ('RM-0270', 40),  -- E 201
  ('RM-0271', 40),  -- E 202
  ('RM-0272', 40),  -- E 203
  ('RM-0273', 40),  -- E 215
  ('RM-0274', 35),  -- E 216
  ('RM-0275', 40),  -- E 217
  ('RM-0277', 40),  -- E 230
  ('RM-0278', 36),  -- E 231
  ('RM-0279', 40),  -- E 301
  ('RM-0280', 40),  -- E 302
  ('RM-0281', 40),  -- E 303
  ('RM-0282', 40),  -- E 306
  ('RM-0253', 37),  -- B 314 (CC-1)
  ('RM-0254', 37),  -- B 315 (CC-1)
  ('RM-0283', 41),  -- E 315
  ('RM-0284', 36),  -- E 316
  ('RM-0285', 36),  -- E 317
  ('RM-0286', 40),  -- E 330
  ('RM-0287', 40),  -- E 331
  ('RM-0288', 32),  -- E 332
  ('RM-0291', 36),  -- E 401
  ('RM-0292', 36),  -- E 402
  ('RM-0293', 40),  -- E 403
  ('RM-0296', 40),  -- E 417
  ('RM-0297', 40),  -- E 430
  ('RM-0299', 36),  -- E 501
  ('RM-0300', 36),  -- E 502
  ('RM-0301', 36),  -- E 503
  ('RM-0302', 36),  -- E 504
  ('RM-0318', 37),  -- A 118 (Language Lab)
  ('RM-0320', 34),  -- B 112/1
  ('RM-0319', 36),  -- B 112/2
  ('RM-0321', 37)   -- P 116 (Language Lab)
) AS v(resource_id, seats)
 WHERE r.resource_id = v.resource_id;

-- 2. Departments. CE and ME labs had none; others follow the 16-12-2025 sheet.
UPDATE resources SET department_id = (SELECT department_id FROM departments WHERE branch_code = 'CIVIL')
 WHERE resource_id IN ('RM-0147', 'RM-0148', 'RM-0149', 'RM-0150', 'RM-0158', 'RM-0151', 'RM-0159', 'RM-0152', 'RM-0153', 'RM-0154', 'RM-0160', 'RM-0155', 'RM-0156', 'RM-0157', 'RM-0161');

UPDATE resources SET department_id = (SELECT department_id FROM departments WHERE branch_code = 'MEC')
 WHERE resource_id IN ('RM-0162', 'RM-0163', 'RM-0164', 'RM-0165', 'RM-0166', 'RM-0167', 'RM-0168', 'RM-0169', 'RM-0170', 'RM-0171', 'RM-0172', 'RM-0173', 'RM-0174', 'RM-0175', 'RM-0176', 'RM-0177', 'RM-0178', 'RM-0179', 'RM-0180');

-- E 101, E 102 -> CSBS
UPDATE resources SET department_id = (SELECT department_id FROM departments WHERE branch_code = 'CSBS')
 WHERE resource_id IN ('RM-0251', 'RM-0252');

-- E 117, E 131 -> CSE
UPDATE resources SET department_id = (SELECT department_id FROM departments WHERE branch_code = 'CSE')
 WHERE resource_id IN ('RM-0263', 'RM-0265');

-- B 314, B 315, B 321 -> R&AI
UPDATE resources SET department_id = (SELECT department_id FROM departments WHERE branch_code = 'R&AI')
 WHERE resource_id IN ('RM-0253', 'RM-0254', 'RM-0214');

-- A 109, A 110 -> ECE
UPDATE resources SET department_id = (SELECT department_id FROM departments WHERE branch_code = 'ECE')
 WHERE resource_id IN ('RM-0232', 'RM-0233');

-- E 333 -> AIDS
UPDATE resources SET department_id = (SELECT department_id FROM departments WHERE branch_code = 'AIDS')
 WHERE resource_id IN ('RM-0290');

-- P 403, P 404 -> CSE-DS
UPDATE resources SET department_id = (SELECT department_id FROM departments WHERE branch_code = 'CSE-DS')
 WHERE resource_id IN ('RM-0268', 'RM-0269');

-- 3. Labs marked 'Delete' with no classes scheduled: close them (kept for history).
UPDATE resources SET status = 'Inactive' WHERE resource_id IN ('RM-0266', 'RM-0267', 'RM-0289', 'RM-0295');  -- P 401, P 402, E 334, E 416

-- 4. Labs in the 16-12-2025 sheet that were not in CRMS. "TBE" (to be established) ones start closed.
INSERT INTO resources (resource_id, resource_name, resource_type_id, department_id, block_id, floor, capacity_or_area_sqm, allocation_note, status)
SELECT v.id, v.name, rt.resource_type_id, d.department_id, b.block_id, v.floor, 36, v.note, v.status
  FROM (VALUES
  ('RM-0322', 'C 213',              'BIO',  'Block C',              '2', 'UG Labs-1 (to be established)', 'Inactive'),
  ('RM-0323', 'C 214',              'BIO',  'Block C',              '2', 'UG Labs-2 (to be established)', 'Inactive'),
  ('RM-0324', 'E 233',              'R&AI', 'Block E',              '2', 'UG Labs-1',                     'Active'),
  ('RM-0325', 'D 416 (EVT)',        'AE',   'Block D',              '4', 'UG Labs-2 (to be established)', 'Inactive'),
  ('RM-0326', 'SC 113 (WS-4/Chess)','AE',   'Sports Complex / SC Block', '1', 'PG Labs',                  'Active')
) AS v(id, name, branch, block, floor, note, status)
  JOIN resource_types rt ON rt.type_name = 'Laboratory'
  JOIN departments d     ON d.branch_code = v.branch
  JOIN blocks b          ON b.block_name = v.block
ON CONFLICT (resource_id) DO NOTHING;

COMMIT;
