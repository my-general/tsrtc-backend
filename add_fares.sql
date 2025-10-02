-- add_fares.sql

CREATE TABLE Fares (
    fare_id SERIAL PRIMARY KEY,
    route_id VARCHAR(10) REFERENCES Routes(route_id),
    from_sequence INT NOT NULL,
    to_sequence INT NOT NULL,
    fare_amount NUMERIC(5, 2) NOT NULL
);

-- Sample fares for route 47L
-- (from_sequence, to_sequence, fare)
INSERT INTO Fares (route_id, from_sequence, to_sequence, fare_amount) VALUES
('47L', 1, 2, 10.00),
('47L', 1, 3, 15.00),
('47L', 1, 4, 20.00),
('47L', 1, 5, 25.00),
('47L', 1, 6, 30.00),
('47L', 1, 7, 35.00),
('47L', 1, 8, 40.00),

('47L', 2, 4, 15.00), -- Paradise to Ameerpet
('47L', 4, 8, 20.00); -- Ameerpet to Hitech City