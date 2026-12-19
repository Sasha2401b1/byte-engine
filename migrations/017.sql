-- Поиск по короткой карточке, данные и ключи только в неизменяемых редакциях.
CREATE TABLE bank_items (
 id serial PRIMARY KEY, author integer NOT NULL REFERENCES accounts,
 kind text NOT NULL CHECK(kind IN ('question','work')),
 load integer NOT NULL REFERENCES teaching, subject text NOT NULL REFERENCES subjects,
 title text NOT NULL, section text NOT NULL, topics text[] NOT NULL, tags text[] NOT NULL,
 mode text NOT NULL, level integer NOT NULL, points numeric NOT NULL,
 state text NOT NULL CHECK(state IN ('draft','ready','archive','trash')),
 rev integer NOT NULL DEFAULT 1, created timestamptz NOT NULL DEFAULT now(),
 updated timestamptz NOT NULL DEFAULT now(), batch uuid, fingerprint text,
 audience integer REFERENCES accounts, shared boolean NOT NULL DEFAULT false,
 can_copy boolean NOT NULL DEFAULT false, can_edit boolean NOT NULL DEFAULT false
);
CREATE INDEX bank_list ON bank_items(author,kind,subject,state,updated DESC,id DESC);
CREATE INDEX bank_filter ON bank_items(subject,level,mode) WHERE state='ready';
CREATE INDEX bank_topics ON bank_items USING gin(topics);
CREATE INDEX bank_batch ON bank_items(author,batch) WHERE batch IS NOT NULL;
CREATE INDEX bank_duplicates ON bank_items(author,subject,fingerprint);
CREATE TABLE bank_versions (
 item integer REFERENCES bank_items, rev integer NOT NULL, editor integer NOT NULL REFERENCES accounts,
 stamp timestamptz NOT NULL DEFAULT now(), load integer NOT NULL REFERENCES teaching,
 state text NOT NULL, data jsonb NOT NULL, PRIMARY KEY(item,rev)
);
CREATE TABLE bank_tools (
 tool text PRIMARY KEY, enabled boolean NOT NULL DEFAULT true, recommended text[] NOT NULL DEFAULT '{}'
);
