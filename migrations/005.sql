CREATE TABLE reading_pages (
 material_id text REFERENCES imports, number integer CHECK(number>0),
 transcript text, layout jsonb, PRIMARY KEY(material_id,number)
);
