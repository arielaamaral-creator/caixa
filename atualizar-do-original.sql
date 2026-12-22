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
ALTER TABLE reservas ADD COLUMN externo TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS reservas_externo ON reservas(externo);
CREATE TABLE IF NOT EXISTS ignorados_banco (externo TEXT PRIMARY KEY);

-- Investimentos lidos do banco (fora o Cofrinho, que é Reserva). custo = quanto você pagou (opcional, para o lucro).
CREATE TABLE IF NOT EXISTS investimentos (
  id TEXT PRIMARY KEY, nome TEXT NOT NULL, tipo TEXT, onde TEXT, quantidade REAL, preco REAL,
  saldo REAL NOT NULL, data TEXT NOT NULL, custo REAL, ativo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS invest_hist (inv_id TEXT NOT NULL, data TEXT NOT NULL, saldo REAL NOT NULL, PRIMARY KEY (inv_id, data));

-- Compra parcelada que veio do banco (para não lançar de novo).
ALTER TABLE parcelamentos ADD COLUMN externo TEXT;

-- O que chegou do banco e ainda não foi conferido.
ALTER TABLE avulsos ADD COLUMN revisar INTEGER DEFAULT 0;
ALTER TABLE entradas ADD COLUMN revisar INTEGER DEFAULT 0;
ALTER TABLE parcelamentos ADD COLUMN revisar INTEGER DEFAULT 0;
-- Compras canceladas que o app tirou sozinho (para você conferir).
CREATE TABLE IF NOT EXISTS estornos_banco (externo TEXT PRIMARY KEY, data TEXT, valor REAL, texto TEXT, apagado TEXT, quando TEXT);
-- Categoria que você escolheu para um nome (para os próximos do banco).
CREATE TABLE IF NOT EXISTS cat_aprendida (chave TEXT PRIMARY KEY, categoria TEXT NOT NULL);

-- Conta fixa anual e conta paga com a reserva (devolvida em parcelas no "previsto guardar").
ALTER TABLE custos ADD COLUMN anual INTEGER NOT NULL DEFAULT 0;
ALTER TABLE custos ADD COLUMN res_parcelas INTEGER;
ALTER TABLE custos ADD COLUMN res_inicio TEXT;
