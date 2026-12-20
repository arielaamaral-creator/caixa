# Caixa: seu app de finanças pessoais

Um app simples pra saber, todo mês, **quanto entrou, quanto saiu, quanto guardar e quanto ainda dá pra gastar**.
Roda de graça na sua própria conta da Cloudflare, abre no celular como um app de verdade
e só você entra (tem senha).

![Tela do Caixa](docs/tela.jpg)

- **Visão do mês:** quanto entrou, quanto saiu, quanto falta pagar e quanto **posso gastar** depois de separar a reserva.
- **Salários e entradas fixas:** cadastre uma vez e eles entram como previsão todo mês. Marque quando o dinheiro cair.
- **Contas fixas:** aluguel, internet, assinaturas. Você marca como paga e o app avisa o que está atrasado. Cancelou? Diga o último mês.
- **Gastos e entradas:** lança na mão, em segundos, pelo botão **+**.
- **Cartões e faturas:** cada compra cai na fatura certa pelo dia de fechamento do cartão. Cada banco aparece com a sua cor (e dá pra escolher a cor).
- **Orçado x realizado:** quanto pode gastar em cada categoria. Se uma categoria estourar, o app tira a diferença da folga das outras; se não houver folga, tira da reserva.
- **Reserva e metas:** previsão de guardar 10% do que entra (editável mês a mês), cofrinho e metas de longo prazo (ex.: viagem, carro).
- **Metas do mês:** uma listinha do que você quer cumprir no mês.
- **Categorias:** o app adivinha a categoria pela descrição (iFood vira "Delivery e comer fora", Uber vira "Transporte"). Dá pra trocar.
- **Dívidas e parcelamentos:** um quadradinho por parcela (pago ou não), quanto falta e quando termina.
- **Fechamento:** quanto foi trabalho, quanto foi custo de vida, onde dava pra economizar e os gastos "formiguinha".
- **Sua IA lança por você (opcional):** conecte o Caixa ao Claude (ou outra IA) e mande um print do comprovante ou escreva "gastei 80 no posto". Ela lê, confirma e lança. Um botão no topo do app abre a sua IA.
- **Banco automático (opcional):** puxa as transações da sua conta via Open Finance (Meu Pluggy, grátis pra uso pessoal).
- Tema claro e escuro.

Seus dados ficam **no seu banco de dados, na sua conta**. Ninguém mais vê, nem quem fez o app.

> Esta é uma versão adaptada do [Caixa original de pedrenricodev](https://github.com/pedrenricodev/caixa),
> com cartões, orçamento por categoria, reserva, metas e salários fixos. Mesma licença (MIT).

---

## Do que você precisa

1. Um computador (Mac, Windows ou Linux).
2. O **Node.js** instalado: baixe a versão LTS em https://nodejs.org e instale como qualquer programa.
3. Uma conta grátis na **Cloudflare**: https://dash.cloudflare.com/sign-up

Não precisa saber programar. São uns 10 comandos copiados e colados, uns 15 minutos.

> **Atalho:** se você usa o Claude Code, abra ele dentro da pasta do projeto e diga:
> *"Leia o README e instale esse app na minha conta da Cloudflare, me guiando nos passos que precisam de mim."*

---

## Instalação, passo a passo

Abra o **Terminal** (no Mac: Cmd + Espaço, digite "Terminal"; no Windows: "PowerShell").
Cada bloco abaixo é um comando: copie, cole no Terminal e aperte Enter.

### 1. Baixe o projeto

Clique no botão verde **Code** aqui no GitHub e depois em **Download ZIP**. Descompacte e entre na pasta pelo Terminal:

```bash
cd ~/Downloads/caixa-main
```

(Se você usa git: `git clone` deste repositório e `cd` na pasta.)

### 2. Instale as dependências

```bash
npm install
```

### 3. Entre na sua conta da Cloudflare

```bash
npx wrangler login
```

Vai abrir o navegador. Clique em **Allow** e volte pro Terminal.

### 4. Crie o banco de dados

```bash
npx wrangler d1 create caixa
```

O comando mostra um bloco com `database_id = "..."`. Copie esse código (um monte de letras e números com traços),
abra o arquivo **wrangler.toml** num editor de texto e cole no lugar de `COLE-AQUI-O-ID-DO-SEU-BANCO`.
Se o comando perguntar se pode adicionar sozinho ao arquivo de configuração, pode dizer que sim, mas confira
se ficou só um bloco `[[d1_databases]]` com o id certo.

Aproveite que o arquivo está aberto e troque `NOME = "Você"` pelo seu nome (é o que aparece em "Boa tarde, ..."). Salve.

### 5. Monte as tabelas (e, se quiser, algumas contas de exemplo)

```bash
npx wrangler d1 execute caixa --remote --file schema.sql
```

Opcional, pra tela não abrir vazia (dá pra apagar tudo depois com um botão no app):

```bash
npx wrangler d1 execute caixa --remote --file seed-exemplo.sql
```

### 6. Publique

```bash
npx wrangler deploy
```

No fim aparece o endereço do seu app, algo como `https://caixa.SEU-USUARIO.workers.dev`. Guarde.

### 7. Crie sua senha

```bash
npx wrangler secret put CAIXA_SENHA
```

Digite a senha que você quer usar pra entrar no app (ela não aparece na tela enquanto digita) e aperte Enter.

Agora a chave que protege o login. Gere um texto aleatório:

```bash
openssl rand -hex 32
```

(No Windows, se não tiver `openssl`, invente um texto longo e aleatório, tipo 40 letras e números misturados.)

E grave:

```bash
npx wrangler secret put SESSAO_SEGREDO
```

Cole o texto gerado e aperte Enter.

### 8. Pronto

Abra o endereço do passo 6, entre com sua senha e siga o roteiro abaixo.

**Instalar no celular:** abra o endereço no celular e entre.
- iPhone (Safari): botão de compartilhar, **Adicionar à Tela de Início**.
- Android (Chrome): menu de três pontinhos, **Instalar app** ou **Adicionar à tela inicial**.

---

## Primeiros passos no app

Faça nessa ordem, uma vez só. Depois, no dia a dia, é só lançar os gastos.

1. **Apague os exemplos** (se carregou): no aviso "Ainda tem contas de exemplo", toque em **Apagar exemplos**.
2. **Cadastre seus cartões** (aba **Cartões**, botão **+ Cartão**): nome do banco, **dia de fechamento** e, se souber, o dia de vencimento.
   O dia de fechamento é o que faz cada compra cair na fatura certa.
3. **Cadastre seus salários** (aba **Lançamentos**, "Salários e entradas fixas", botão **+ Fixa**): nome, valor e o dia que costuma cair.
   Se for algo que acaba (ex.: seguro-desemprego), preencha "Termina em".
4. **Cadastre as contas fixas** (botão **+**, tipo "Conta fixa"): aluguel, internet, assinaturas. Se for no cartão, escolha o cartão em "Pagamento".
5. **Cadastre as dívidas e parcelamentos** (aba **Dívidas**, **+ Dívida**): valor da parcela, quantas são e o mês da primeira.
6. **Defina o orçamento** (aba **Planejamento**, card "Orçado x realizado", botão **Editar**): quanto pode gastar em cada categoria.
   O valor vale do mês escolhido em diante, até você trocar.
7. **Confira a reserva** (mesma aba): o app já prevê guardar 10% do que entra. Toque em **Editar** pra mudar o valor do mês,
   pôr zero ("Não guardar este mês") ou voltar aos 10%.

**No dia a dia:**

- Gastou? Botão **+**, valor, descrição e, se foi no cartão, qual cartão. A data é a da compra: o app sabe em qual fatura ela cai.
- Pagou uma conta ou uma fatura? Toque na bolinha ao lado dela. Marcar a fatura como paga marca junto as contas e parcelas daquele cartão.
- Recebeu o salário? Toque na bolinha dele em **Entradas**.
- Guardou dinheiro? Aba **Planejamento**, **+ Guardar**.
- Quer ver o mês que vem? Use as setas no topo. Salários, contas fixas, parcelas e compras no cartão já aparecem como previsão.

### O que cada tela mostra

- **Visão geral:** posso gastar (o que entrou menos o que saiu menos a reserva prevista), entrou, saiu, falta pagar, o fluxo do mês dia a dia e as contas a pagar.
- **Lançamentos:** tudo do mês (contas fixas, gastos, entradas) e o cadastro de salários.
- **Fechamento do mês:** quanto foi trabalho, quanto foi custo de vida, onde dava pra economizar e os gastos "formiguinha".
- **Dívidas:** as que estão em aberto em cima; as quitadas ficam agrupadas no fim.
- **Planejamento:** orçado x realizado por categoria, reserva, metas e metas do mês.
- **Cartões:** a fatura de cada cartão no mês, com os itens. Toque no cartão para ver os itens, editar ou mudar a cor.
- **Ajustes** (engrenagem): tema claro/escuro, status do banco automático e outras opções.

---

## Já usava o Caixa original?

Seus dados continuam valendo. Baixe esta versão, use o seu `wrangler.toml` antigo (com o seu `database_id` e o seu nome) e rode, uma vez:

```bash
npx wrangler d1 execute caixa --remote --file schema.sql
npx wrangler d1 execute caixa --remote --file atualizar-do-original.sql
npx wrangler deploy
```

As categorias mudaram (por exemplo, "Ferramentas" virou "Trabalho e estudos"). Gastos com categoria antiga ganham uma nova
automaticamente pela descrição; dá pra trocar uma por uma depois.

---

## Extras (opcionais)

### Conectar sua IA (Claude, ChatGPT…)

O Caixa tem um **conector** (MCP): a sua IA passa a enxergar o app e consegue lançar gastos e entradas,
marcar contas pagas e responder com os seus números. Dá pra mandar o **print de um comprovante** que ela
lê valor, data, onde foi e como foi pago, confirma com você e lança. Usa a assinatura que você já tem
(não precisa de chave paga).

Tudo pelo próprio app, em **Ajustes → Sua IA**:

1. Escolha a IA do botão de cima (Claude, ChatGPT, Gemini, assistente interno ou nenhuma). O botão muda na hora.
2. Toque em **Criar endereço do conector** e depois em **Copiar**.
3. Toque em **Abrir no Claude** (ou no ChatGPT) e adicione um conector personalizado com esse endereço.
   No ChatGPT, isso fica no modo desenvolvedor e depende do plano. O Gemini ainda não aceita conectores.

O endereço funciona como senha: quem tiver o link mexe no seu Caixa. Se vazar, toque em **Trocar endereço**
e adicione o novo na sua IA.

### Resumo do mês por email

No dia 1º, às 8h, o Caixa manda pro seu email o resumo do mês que passou (o mesmo da tela, com elogio
ou puxão de orelha). Usa o [Resend](https://resend.com), grátis até 3.000 emails por mês.

Em **Ajustes → Resumo por email**: coloque o seu email e salve, crie uma conta no Resend com esse mesmo
email, gere uma API Key e cole em **Chave do Resend**. Use **Mandar um teste agora** pra conferir.
Sem domínio próprio, o Resend só entrega no email dono da conta (ótimo pra uso pessoal).

### Assistente de dentro do app (alternativa paga)

Se preferir um assistente dentro do próprio Caixa (com voz), use `IA = "interno"` e uma chave da Anthropic
(paga por uso, precisa colocar crédito em https://console.anthropic.com):

```bash
npx wrangler secret put ANTHROPIC_API_KEY
```

Ele lança gastos (também por print), entradas, marca contas como pagas e responde dúvidas. Cada lançamento
tem **Desfazer**. O modelo fica no começo de `src/assistente.ts` (`const MODELO = ...`); um modelo menor gasta menos.

### Banco automático (Open Finance, via Meu Pluggy)

Puxa as transações da sua conta corrente às 8h e às 19h, sem lançar nada duas vezes.
Por enquanto lê **uma conta corrente** (não lê as compras do cartão de crédito).

1. Crie uma conta em https://meu.pluggy.ai e conecte o seu banco.
2. Em https://dashboard.pluggy.ai, crie uma aplicação e pegue o **Client ID**, o **Client Secret**
   e o **Item ID** da conexão do seu banco.
3. Grave os três:

```bash
npx wrangler secret put PLUGGY_CLIENT_ID
npx wrangler secret put PLUGGY_CLIENT_SECRET
npx wrangler secret put PLUGGY_ITEM_ID   # um por banco; vários separados por vírgula
```

Em **Ajustes** aparece o status e o botão **Sincronizar agora**. A primeira vez puxa os últimos 15 dias.

Cada banco escreve o extrato de um jeito. As regras que transformam "PIX ENVIADO PARA FULANO LTDA" em
"Pix Fulano" ficam em `src/pluggy.ts` (função `classificar`) e as categorias em `src/calc.ts` (`REGRAS`).
Ajuste do seu jeito.

### Importar extrato de uma vez

Pra jogar um mês inteiro de uma vez (por exemplo, a partir de um extrato que você pediu pro Claude organizar):

```bash
npx wrangler secret put INGEST_TOKEN
```

Invente um token e mande um POST:

```bash
curl -X POST https://SEU-APP.workers.dev/api/importar \
  -H "content-type: application/json" -H "x-ingest-token: SEU-TOKEN" \
  -d '{"entradas":[{"data":"2026-12-05","descricao":"Salário","valor":5000}],
       "gastos":[{"data":"2026-12-06","descricao":"Mercado","valor":230,"categoria":"mercado"}]}'
```

Até 500 linhas por vez. Não confere repetidos: não mande o mesmo mês duas vezes.
Categorias válidas: `trabalho`, `anuncios`, `casa`, `mercado`, `comida`, `transporte`, `assinaturas`, `saude`,
`cuidados`, `lazer`, `presentes`, `pessoas`, `cartao`, `dividas`, `outros`.

As categorias ficam em `src/calc.ts` (`CATEGORIAS` e `REGRAS`): dá pra renomear, criar ou apagar do seu jeito.

### Domínio próprio

Se você tem um domínio na Cloudflare, adicione no `wrangler.toml`:

```toml
routes = [
  { pattern = "financas.seudominio.com.br", custom_domain = true }
]
```

E rode `npx wrangler deploy` de novo.

---

## Atualizar e mexer

- Mudou algo? `npx wrangler deploy` publica de novo. Seus dados continuam no banco.
- Trocou de computador? Baixe o projeto de novo, rode `npm install` e `npx wrangler login`, e use o mesmo `wrangler.toml` (com o seu `database_id`).
- Vai mexer no código e mandar pro GitHub? Copie o seu `wrangler.toml` para `wrangler.meu.toml` (esse arquivo não sobe pro GitHub)
  e publique com `npm run deploy:meu`. Assim seu nome e o id do seu banco ficam só no seu computador.

**Rodar no seu computador, sem publicar:**

```bash
cp .dev.vars.exemplo .dev.vars
npx wrangler d1 execute caixa --local --file schema.sql
npx wrangler d1 execute caixa --local --file seed-exemplo.sql
npm run dev
```

Abra http://localhost:8787 e entre com a senha `local`. Esse banco local é separado do publicado.

**Testes:** `npm test`.

## Como é feito

- `src/worker.ts`: o servidor (Cloudflare Worker): login, API e as páginas.
- `src/app.html`: a tela inteira, num arquivo só (HTML, CSS e JavaScript, sem framework).
- `src/calc.ts`: a conta do mês, parcelas e categorias.
- `src/planejar.ts`: cartões e faturas, orçamento (com o ajuste automático), reserva, metas e salários fixos.
- `src/assistente.ts`: as ferramentas da IA e o assistente de dentro do app.
- `src/mcp.ts`: o conector para a sua IA (Claude, ChatGPT).
- `src/veredito.ts`: o resumo do mês em linguagem informal.
- `src/email.ts`: o email do resumo (Resend).
- `src/pluggy.ts`: a sincronização com o banco.
- `schema.sql`: as tabelas do banco (Cloudflare D1, que é SQLite).

O plano grátis da Cloudflare dá e sobra pra uso pessoal. Só o assistente de dentro do app custa
(os créditos da Anthropic); o conector usa a assinatura que você já tem na sua IA.

## Segurança

- O app pede senha e guarda o login num cookie assinado por 180 dias. Use uma senha forte.
- Senhas e chaves ficam como *secrets* na Cloudflare, nunca no código. Não coloque nenhuma no `wrangler.toml`.
- O endereço `workers.dev` é público (protegido pela senha). Se quiser, desligue ele depois de pôr um domínio próprio
  (`workers_dev = false` no `wrangler.toml`).

## Licença

MIT. Use, mude e compartilhe à vontade. Baseado no [Caixa de pedrenricodev](https://github.com/pedrenricodev/caixa).
