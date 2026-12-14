-- Só para quem já usava o Caixa original (pedrenricodev/caixa) antes desta versão.
-- Adiciona as colunas novas. Depois rode também o schema.sql (ele cria as tabelas novas sem mexer nas antigas).
-- Rode uma vez só: se rodar de novo, vai dar erro de "duplicate column", e tudo bem.
ALTER TABLE custos ADD COLUMN categoria TEXT;
ALTER TABLE custos ADD COLUMN cartao_id INTEGER;
ALTER TABLE custos ADD COLUMN fim TEXT;
ALTER TABLE avulsos ADD COLUMN cartao_id INTEGER;
ALTER TABLE parcelamentos ADD COLUMN categoria TEXT;
ALTER TABLE parcelamentos ADD COLUMN cartao_id INTEGER;
ALTER TABLE reservas ADD COLUMN tipo TEXT;
ALTER TABLE reservas ADD COLUMN banco TEXT;
ALTER TABLE reservas ADD COLUMN aplicacao TEXT;
ALTER TABLE custos ADD COLUMN forma TEXT;
ALTER TABLE avulsos ADD COLUMN forma TEXT;
ALTER TABLE parcelamentos ADD COLUMN forma TEXT;
ALTER TABLE custos ADD COLUMN conta TEXT;
ALTER TABLE avulsos ADD COLUMN conta TEXT;
ALTER TABLE parcelamentos ADD COLUMN conta TEXT;
ALTER TABLE parcelamentos ADD COLUMN data_compra TEXT;
ALTER TABLE reservas ADD COLUMN rendimento INTEGER NOT NULL DEFAULT 0;
