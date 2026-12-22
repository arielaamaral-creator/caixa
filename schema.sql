-- Banco do Caixa. Rode uma vez: npx wrangler d1 execute caixa --remote --file schema.sql

-- Contas que se repetem todo mês (aluguel, internet, assinaturas).
CREATE TABLE IF NOT EXISTS custos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grupo TEXT NOT NULL CHECK (grupo IN ('operacao', 'pessoal')),  -- operacao = trabalho
  item TEXT NOT NULL,
  valor REAL NOT NULL,
  dia INTEGER,                  -- dia de vencimento, 1 a 31
  exemplo INTEGER NOT NULL DEFAULT 0,
  inicio TEXT,                  -- AAAA-MM: só conta a partir deste mês (NULL = sempre)
  fim TEXT,                     -- AAAA-MM: último mês (NULL = sem fim)
  categoria TEXT,               -- NULL = sai do nome
  cartao_id INTEGER,            -- pago no cartão (NULL = Pix, débito, boleto)
  forma TEXT,                   -- sem cartão: boleto, pix ou debito
  conta TEXT                    -- de qual conta saiu (ex.: PicPay)
);

-- Conta fixa marcada como paga num mês.
CREATE TABLE IF NOT EXISTS pagos (
  mes TEXT NOT NULL,
  custo_id INTEGER NOT NULL,
  PRIMARY KEY (mes, custo_id)
);

-- Gasto que aconteceu uma vez.
CREATE TABLE IF NOT EXISTS avulsos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  data TEXT NOT NULL,           -- AAAA-MM-DD
  grupo TEXT NOT NULL CHECK (grupo IN ('operacao', 'pessoal')),
  descricao TEXT NOT NULL,
  valor REAL NOT NULL,
  categoria TEXT,               -- NULL = sai da descrição (src/calc.ts categorizar)
  externo TEXT,                 -- id da transação no banco (Pluggy): evita lançar duas vezes
  cartao_id INTEGER,
  forma TEXT,                   -- sem cartão: boleto, pix ou debito
  conta TEXT                    -- de qual conta saiu (ex.: PicPay)
);

-- Dinheiro que entrou.
CREATE TABLE IF NOT EXISTS entradas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  data TEXT NOT NULL,           -- AAAA-MM-DD
  descricao TEXT NOT NULL,
  valor REAL NOT NULL,
  externo TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS avulsos_externo ON avulsos(externo);
CREATE UNIQUE INDEX IF NOT EXISTS entradas_externo ON entradas(externo);

-- Dívidas e parcelamentos: N parcelas mensais a partir de inicio (AAAA-MM).
-- inicio NULL = ainda sem plano. valor_primeira quando a 1ª parcela é diferente (ex.: entrada de acordo).
CREATE TABLE IF NOT EXISTS parcelamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  descricao TEXT NOT NULL,
  valor_parcela REAL NOT NULL,
  valor_primeira REAL,
  parcelas INTEGER NOT NULL DEFAULT 1,
  inicio TEXT,
  dia INTEGER,
  nota TEXT,
  categoria TEXT,
  cartao_id INTEGER,
  forma TEXT,                   -- sem cartão: boleto, pix ou debito
  conta TEXT,                   -- de qual conta saiu (ex.: PicPay)
  data_compra TEXT              -- dia da compra (AAAA-MM-DD), opcional
);

-- Parcela marcada como paga num mês.
CREATE TABLE IF NOT EXISTS pagos_parc (
  mes TEXT NOT NULL,
  parc_id INTEGER NOT NULL,
  PRIMARY KEY (mes, parc_id)
);

-- Configurações soltas (ex.: resultado da última sincronização com o banco).
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT
);

-- ===== Planejamento (adaptado da Planilha de Orçamento) =====
-- Bancos que já existiam antes disto: rode também migracao-planejamento.sql (uma vez).

-- Cartões de crédito. fechamento e vencimento = dia do mês.
CREATE TABLE IF NOT EXISTS cartoes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  fechamento INTEGER,
  vencimento INTEGER,
  cor TEXT,                     -- cor do quadrado (#rrggbb); NULL = padrão do banco
  cor_texto TEXT                -- cor das letras
);

-- Fatura de um cartão marcada como paga num mês.
CREATE TABLE IF NOT EXISTS faturas_pagas (
  mes TEXT NOT NULL,
  cartao_id INTEGER NOT NULL,
  PRIMARY KEY (mes, cartao_id)
);

-- Orçamento por categoria. Vale do mês definido em diante, até ser trocado. 0 = sem orçamento.
CREATE TABLE IF NOT EXISTS orcamento (
  mes TEXT NOT NULL,
  categoria TEXT NOT NULL,
  valor REAL NOT NULL,
  PRIMARY KEY (mes, categoria)
);

-- Metas de dinheiro guardado (ex.: Casamento, R$ 200.000). alvo NULL = sem valor definido.
CREATE TABLE IF NOT EXISTS metas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  alvo REAL
);

-- Dinheiro guardado (cofrinho, poupança...). Valor negativo = retirada.
CREATE TABLE IF NOT EXISTS reservas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  data TEXT NOT NULL,
  local TEXT NOT NULL,           -- texto que aparece na lista (ex.: "Cofrinho · PicPay")
  valor REAL NOT NULL,
  meta_id INTEGER,
  tipo TEXT,                     -- cofrinho, poupanca, investimento, conta, outro
  banco TEXT,                    -- ex.: PicPay
  aplicacao TEXT,                -- ex.: Tesouro Selic (opcional)
  rendimento INTEGER NOT NULL DEFAULT 0, -- 1 = rendeu (CDI etc.), não é dinheiro tirado do mês
  externo TEXT                           -- id da transação no banco (Pluggy): evita lançar duas vezes
);
CREATE UNIQUE INDEX IF NOT EXISTS reservas_externo ON reservas(externo);

-- Lista de metas do mês (de marcar).
CREATE TABLE IF NOT EXISTS metas_mes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mes TEXT NOT NULL,
  texto TEXT NOT NULL,
  feita INTEGER NOT NULL DEFAULT 0
);

-- Entradas que se repetem todo mês (salários). Contam como previstas; marque quando cair.
CREATE TABLE IF NOT EXISTS entradas_fixas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  descricao TEXT NOT NULL,
  valor REAL NOT NULL,
  dia INTEGER,
  inicio TEXT,                  -- AAAA-MM (NULL = sempre)
  fim TEXT                      -- AAAA-MM (NULL = sem fim)
);

-- Entrada fixa marcada como recebida num mês.
CREATE TABLE IF NOT EXISTS recebidas (
  mes TEXT NOT NULL,
  entrada_id INTEGER NOT NULL,
  PRIMARY KEY (mes, entrada_id)
);

-- Valor exato de uma parcela num mês, quando o banco cobra diferente das outras.
CREATE TABLE IF NOT EXISTS parcelas_valor (
  parc_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  valor REAL NOT NULL,
  PRIMARY KEY (parc_id, mes)
);

-- Quanto prevê guardar no mês, quando diferente dos 10% automáticos do que entra.
CREATE TABLE IF NOT EXISTS reserva_prevista (
  mes TEXT PRIMARY KEY,
  valor REAL NOT NULL
);

-- Lançamentos do banco que você apagou: a sincronização não traz de novo.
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
