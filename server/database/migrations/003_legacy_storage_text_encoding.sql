-- SQLite text uses Unicode scalars. Browser storage strings can contain isolated UTF-16 surrogates.
ALTER TABLE legacy_storage_entries
    ADD COLUMN storage_key_encoding TEXT NOT NULL DEFAULT 'plain'
        CHECK (storage_key_encoding IN ('plain', 'json-string'));

ALTER TABLE legacy_storage_entries
    ADD COLUMN raw_value_encoding TEXT NOT NULL DEFAULT 'plain'
        CHECK (raw_value_encoding IN ('plain', 'json-string'));
