-- create_tables.sql

CREATE TABLE Routes (
    route_id VARCHAR(10) PRIMARY KEY,
    route_name VARCHAR(255) NOT NULL
);

CREATE TABLE Stops (
    stop_id SERIAL PRIMARY KEY,
    stop_name VARCHAR(255) NOT NULL UNIQUE
);

CREATE TABLE Route_Stops (
    route_stop_id SERIAL PRIMARY KEY,
    route_id VARCHAR(10) REFERENCES Routes(route_id),
    stop_id INT REFERENCES Stops(stop_id),
    stop_sequence INT NOT NULL -- Defines the order of stops in a route
);