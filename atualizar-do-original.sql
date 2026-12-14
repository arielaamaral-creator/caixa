-- Só para quem já usava o Caixa original (pedrenricodev/caixa) antes desta versão.
-- Adiciona as colunas novas. Depois rode também o schema.sql (ele cria as tabelas novas sem mexer nas antigas).
-- Rode uma vez só: se rodar de novo, vai dar erro de "duplicate column", e tudo bem.
ALTER TABLE custos ADD COLUMN categoria TEXT;
ALTER TABLE custos ADD COLUMN cartao_id INTEGER;
ALTER TABLE custos ADD COLUMN fim TEXT;
ALTER TABLE avulsos ADD COLUMN cartao_id INTEGER;
ALTER TABLE parcelamentos ADD COLUMN categoria TEXT;
ALTER TABLE parcelamentos ADD COLUMN cartao_id INTEGER;
