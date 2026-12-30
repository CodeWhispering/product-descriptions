![Gerador de Descrições de Produtos com IA](.github/banner.png)

# Gerador de Descrições de Produtos com IA

[![Testes](https://github.com/CodeWhispering/product-descriptions/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/product-descriptions/actions/workflows/testes.yml)

Gera os textos de uma página de produto a partir dos dados reais dele: **título SEO, meta descrição, descrição, benefícios e etiquetas**. Dá para fazer um produto de cada vez ou **um lote inteiro a partir de um CSV**, com exportação em CSV e JSON. A resposta da IA vem em JSON e é **conferida antes de chegar à tela**: tamanho dos campos e números que não estavam nos dados (que a IA pode ter inventado). Funciona com **Anthropic**, **qualquer API compatível com a da OpenAI** ou **Ollama** local. A interface é JavaScript puro com Vite; o servidor é Node.js com SQLite, sem SDK de IA.

![Textos gerados com prévia do buscador](screenshots/desktop.png)

> As capturas são do **modo demonstração**: um servidor local imita a API e só rearranja os dados do produto, sem IA (a tela avisa numa faixa).

## O que ele faz

- **Um produto**:
  - você informa nome, categoria, características (uma por linha), público, palavras-chave, **tom** (profissional, descontraído, técnico, sofisticado) e **tamanho** da descrição;
  - o resultado mostra uma **prévia de como aparece no Google**;
  - título e meta descrição têm **contador de caracteres** (60 e 155);
  - cada campo tem botão de copiar, e há o **Copiar tudo**;
  - dá para **editar** o texto, com os avisos conferidos de novo, ou **gerar de novo** com outro tom.
- **Honestidade nos textos**:
  - o prompt manda usar **só** o que foi informado;
  - os dados vão entre `<produto>` e são tratados como dados, não como instruções;
  - depois da geração, todo número do texto (medidas, garantias, porcentagens) é comparado com os dados de entrada. O que não estava lá vira um aviso: “Números que não estavam nos dados do produto: 5. Confira antes de publicar.”
- **Resposta em JSON conferida**: o app aceita a resposta com ou sem cerca ` ```json ` e com texto em volta. Se o JSON vier quebrado ou faltando campo, a IA recebe o erro e tem **uma chance de corrigir**. Se falhar de novo, o erro fica claro.
- **Lote por CSV** (até 200 produtos):
  - acha as colunas pelo nome, sem ligar para acento e maiúscula (`nome`/`produto`, `caracteristicas`, `categoria`, `publico`, `palavras_chave`), com separador `;` ou `,`;
  - **valida tudo antes de gastar**: as linhas inválidas são puladas e listadas;
  - gera **2 por vez** (`IA_PARALELO`), com barra de progresso, e o botão **Parar** guarda o que já ficou pronto;
  - erro numa linha não derruba o lote, mas chave recusada ou modelo inexistente param na hora;
  - exporta **CSV** (Excel em português, com fórmulas neutralizadas) e **JSON**.
- **Histórico** dos produtos gerados e dos lotes, com tokens e custo (se você informar o preço do modelo).

| Lote por CSV | Celular |
|---|---|
| ![Lote](screenshots/lote.png) | ![Celular](screenshots/mobile.png) |

## Configurar a IA

Copie `.env.example` para `.env` e escolha **um** provedor:

```ini
IA_PROVEDOR=anthropic        # ou openai (com IA_URL) ou ollama
IA_MODELO=claude-haiku-5-5
IA_CHAVE=sua-chave           # não precisa no Ollama
```

Opcional:
- `IA_PARALELO` (de 1 a 5) controla quantos produtos do lote são gerados ao mesmo tempo. Baixe se o provedor reclamar de limite.
- `IA_PRECO_ENTRADA` e `IA_PRECO_SAIDA` mostram o custo.

Sem configuração, o app abre, mostra o que falta e **não gera nada**.

> **Teste com as APIs reais:** o código foi testado contra um servidor que imita as APIs da Anthropic, da OpenAI e do Ollama. Ele **não foi testado aqui com as APIs reais** (o ambiente não tinha internet). Comece com um produto só. Modelos locais pequenos às vezes erram o JSON; o app tenta corrigir uma vez e avisa se não conseguir.

## Como rodar

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto com os dados de demonstração.

Requer **Node.js 22.13 ou mais novo**. Funciona no Windows, macOS e Linux.

```bash
npm install
npm run dev                    # API na porta 3053 + Vite
npm run build && npm start     # http://127.0.0.1:3053
npm run build && npm run demo  # demonstração sem IA
```

O arquivo `public/exemplo-produtos.csv` (também em “Baixar CSV de exemplo”) tem 6 linhas. Uma delas não tem nome, de propósito, para mostrar a validação.

## Segurança

- A chave da IA fica só no servidor (`.env`, fora do Git). `API_KEY` é obrigatória se o app abrir na rede.
- Limites de tamanho por campo, 200 linhas e 2 MB por CSV, limite de requisições e tempo máximo por chamada.
- Os textos gerados entram na página só como texto, nunca como HTML.

## API

| Método | Rota | O que faz |
|---|---|---|
| GET | `/api/config` | Provedor, modelo, tons, tamanhos e limites |
| POST | `/api/gerar` | `{ nome, categoria, caracteristicas, publico, palavrasChave, tom, tamanho }` → produto com texto e avisos |
| GET / PATCH / DELETE | `/api/itens/:id` | Lê / edita o texto / apaga |
| POST | `/api/itens/:id/regenerar` | Gera de novo (pode mudar tom e tamanho) |
| POST | `/api/lotes?nome=&tom=&tamanho=` | Corpo: o CSV → NDJSON: `start`, `item`…, `end` |
| GET | `/api/lotes` · `/api/lotes/:id` | Lotes / um lote com os itens |
| GET | `/api/lotes/:id/exportar.csv` · `.json` | Exportação |

## Estrutura

```
server/
  ai.js          cliente de IA (o mesmo do ai-chatbot)
  generator.js   prompt, leitura do JSON, correção, avisos de conferência
  store.js       produtos e lotes (SQLite)
  csv.js         leitura (RFC 4180) e escrita de CSV
  app.js         rotas, lote em paralelo com fluxo
src/main.js      interface: um produto, edição, lote com progresso
public/exemplo-produtos.csv
```

## Testes

```bash
npm test
```

São 32 testes:

- **cliente de IA**;
- **prompt e validação**;
- **leitura do JSON**: cerca, texto em volta, campos faltando;
- **avisos**: tamanhos e números inventados;
- **correção de JSON** com a resposta anterior no contexto, e desistência;
- **CSV**: aspas, quebras de linha, separadores, colunas por nome, linhas puladas, limite;
- **API**: edição com avisos recalculados, gerar de novo, lote em paralelo com erro por linha, exportações, parada por chave recusada;
- **interface** (jsdom).

## Licença

MIT
