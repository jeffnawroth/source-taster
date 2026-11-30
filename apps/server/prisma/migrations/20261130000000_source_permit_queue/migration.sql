-- ADR-0029 (#299): first-come first-served permit grants per Data source. A
-- waiter row exists from a caller's first permit poll until its permit is
-- dispatched, released or abandoned; expired rows belong to lost processes.
CREATE TABLE verification.source_waiters (seq BIGSERIAL PRIMARY KEY,id UUID NOT NULL,source TEXT NOT NULL,expires_at TIMESTAMPTZ(3) NOT NULL);
CREATE UNIQUE INDEX source_waiters_id_key ON verification.source_waiters(id);
CREATE INDEX source_waiters_source_seq ON verification.source_waiters(source,seq);
