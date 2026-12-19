-- Локальная запись копируется при назначении. Путь больше не участвует в выдаче.
CREATE TABLE delivery_media (
 delivery integer REFERENCES deliveries, path text NOT NULL, content bytea NOT NULL,
 PRIMARY KEY(delivery,path), CHECK(octet_length(content) BETWEEN 1 AND 8388608)
);
