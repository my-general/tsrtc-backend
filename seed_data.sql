-- seed_data.sql

-- Insert the Route
INSERT INTO Routes (route_id, route_name) VALUES ('47L', 'Secunderabad to Hitech City');

-- Insert the Stops (using ON CONFLICT DO NOTHING to avoid errors if a stop already exists)
INSERT INTO Stops (stop_name) VALUES ('Secunderabad Station') ON CONFLICT (stop_name) DO NOTHING;
INSERT INTO Stops (stop_name) VALUES ('Paradise') ON CONFLICT (stop_name) DO NOTHING;
INSERT INTO Stops (stop_name) VALUES ('Begumpet') ON CONFLICT (stop_name) DO NOTHING;
INSERT INTO Stops (stop_name) VALUES ('Ameerpet') ON CONFLICT (stop_name) DO NOTHING;
INSERT INTO Stops (stop_name) VALUES ('Yousufguda') ON CONFLICT (stop_name) DO NOTHING;
INSERT INTO Stops (stop_name) VALUES ('Jubilee Hills Check Post') ON CONFLICT (stop_name) DO NOTHING;
INSERT INTO Stops (stop_name) VALUES ('Madhapur') ON CONFLICT (stop_name) DO NOTHING;
INSERT INTO Stops (stop_name) VALUES ('Hitech City MMTS') ON CONFLICT (stop_name) DO NOTHING;

-- Link the stops to the route in the correct order
-- We use subqueries to get the stop_id from the stop_name
INSERT INTO Route_Stops (route_id, stop_id, stop_sequence) VALUES
('47L', (SELECT stop_id FROM Stops WHERE stop_name = 'Secunderabad Station'), 1),
('47L', (SELECT stop_id FROM Stops WHERE stop_name = 'Paradise'), 2),
('47L', (SELECT stop_id FROM Stops WHERE stop_name = 'Begumpet'), 3),
('47L', (SELECT stop_id FROM Stops WHERE stop_name = 'Ameerpet'), 4),
('47L', (SELECT stop_id FROM Stops WHERE stop_name = 'Yousufguda'), 5),
('47L', (SELECT stop_id FROM Stops WHERE stop_name = 'Jubilee Hills Check Post'), 6),
('47L', (SELECT stop_id FROM Stops WHERE stop_name = 'Madhapur'), 7),
('47L', (SELECT stop_id FROM Stops WHERE stop_name = 'Hitech City MMTS'), 8);