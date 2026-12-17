CREATE TABLE IF NOT EXISTS csv_import_rows (
  import_id uuid NOT NULL REFERENCES csv_imports(id) ON DELETE CASCADE,
  row_number integer NOT NULL,
  reason text NOT NULL,
  PRIMARY KEY (import_id, row_number)
);
