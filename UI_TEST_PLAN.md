# ChronosHistoryDiff — Plano de Testes UI

Alvo: renderer Next.js (App Router, `'use client'`) servido em `https://localhost:3000` durante `npm run dev`, e a app empacotada em Electron.

## Nota técnica importante (ler antes)

O renderer fala com o main process através de `window.electron` (ver `src/lib/electron.ts` → `getIpc()`). Ao abrir `https://localhost:3000` **no Chrome normal** (não dentro do Electron), `getIpc()` devolve `null` — todas as chamadas `fs:*`, `git:*`, `ai:*`, `chronos:*` ficam sem efeito ou dão erro. Consequência prática:

- **No Chrome** só se testa a camada de UI pura: layout, tema, abertura/fecho de diálogos, estados vazios, validação de inputs, atalhos que não dependem de IPC.
- **Testes funcionais reais** (abrir pasta, ler histórico, diffs, git, IA, merge) exigem correr `npm run electron` (Electron), que o Chrome MCP não consegue automatizar. Esses casos ficam marcados como **[Electron]**.

## Ambiente

- `npm run dev` — Next.js HTTPS (`localhost:3000`) + Electron via `concurrently`.
- Certificado local self-signed (aceitar aviso no Chrome).
- Testar em tema claro e escuro.
- Repos de teste sugeridos: (a) um repo Git normal; (b) uma pasta com store `.chronos-history` populado.

---

## 1. Layout & shell da aplicação

| # | Caso | Passos | Resultado esperado |
|---|------|--------|--------------------|
| 1.1 | Carregamento inicial | Abrir a app | Shell renderiza sem erros de consola; logo Chronos visível; estado vazio ("abrir pasta") |
| 1.2 | Toggle de tema | Clicar no botão Sol/Lua | Alterna claro/escuro; contraste legível em ambos; persiste após refresh |
| 1.3 | Responsividade dos painéis | Redimensionar janela / arrastar divisórias | Painéis (explorer, diff, sidebar) reajustam sem overflow nem corte |
| 1.4 | Barra de topo | Inspecionar botões: abrir pasta, refresh, settings, help, about | Todos presentes, com tooltip/aria-label; foco por teclado funciona |

## 2. Explorer / árvore de ficheiros — [Electron]

| # | Caso | Resultado esperado |
|---|------|--------------------|
| 2.1 | Abrir pasta (dialog nativo) | `openDirectoryDialog` abre; após seleção a árvore popula (`ExplorerTree`/`FileTree`) |
| 2.2 | Expandir/colapsar diretórios | Estado de expansão correto; ícones por tipo de ficheiro |
| 2.3 | Selecionar ficheiro | Carrega diff/histórico do ficheiro no painel principal |
| 2.4 | Pasta vazia / sem permissões | Mensagem de estado clara, sem crash |
| 2.5 | Refresh | Reflete alterações no disco sem duplicar nós |

## 3. Histórico Chronos & grafo — [Electron]

| # | Caso | Resultado esperado |
|---|------|--------------------|
| 3.1 | Ler índice `.chronos-history` | `ChronosHistoryList` mostra snapshots ordenados por timestamp |
| 3.2 | Tipos de evento | save/rename/delete/label/manual/selection com ícone/rótulo distintos |
| 3.3 | Snapshots pinned | `Pin/PinOff` alterna e reordena/realça corretamente |
| 3.4 | Grafo interativo (`InteractiveHistoryGraph`) | Nós/arestas renderizam; hover e clique selecionam snapshot |
| 3.5 | Time Machine slider (`TimeMachineSlider`) | Arrastar percorre versões; conteúdo do diff acompanha |
| 3.6 | Histórico vazio | Estado vazio explicativo, sem erro |
| 3.7 | Histórico da seleção | Lista só os commits e snapshots em que as linhas mudaram, com linhas por commitar, renomeações, painel esquerdo e projetos sem Git; o diff mostra só o bloco e "Show Whole File" mostra o ficheiro |

## 4. Diff & Merge (Monaco)

| # | Caso | Tipo | Resultado esperado |
|---|------|------|--------------------|
| 4.1 | `DiffView` lado a lado | [Electron] | Original vs modificado; realce de add/del correto |
| 4.2 | Contagem linhas +/- | [Electron] | `linesAdded`/`linesDeleted` batem com o diff |
| 4.3 | Diff de imagem (`isImage`) | [Electron] | Renderiza comparação visual, não texto |
| 4.4 | Editar no diff e guardar (`writeFile`) | [Electron] | Alterações persistem; confirmação de gravação |
| 4.5 | `MergeEditor` / resolução de conflitos | [Electron] | 3 painéis; escolher lado; resultado coerente |
| 4.6 | Toggle maximizar/minimizar painel | UI | `Maximize2/Minimize2` expande/recolhe o editor |
| 4.7 | Monaco carrega tema | UI | Editor respeita tema claro/escuro da app |

## 5. Diálogos (abertura/validação/fecho)

Testar para cada um: abre via botão/menu, faz foco no primeiro campo, fecha por X / Esc / clique fora, sem erros de consola.

| # | Diálogo | Verificação chave |
|---|---------|-------------------|
| 5.1 | `SettingsDialog` | Guardar/ler settings; campo da API key (Gemini/OpenAI) mascarado; validação |
| 5.2 | `CompareFilesDialog` | Escolher 2 ficheiros → dispara `compareFiles` [Electron] |
| 5.3 | `FileHistoryDialog` | Lista histórico do ficheiro selecionado [Electron] |
| 5.4 | `FileSearchDialog` | Filtragem por nome, navegação por teclado |
| 5.5 | `GrepSearchDialog` | Query → resultados `search:*` [Electron]; realce do termo |
| 5.6 | `MilestoneDialog` | Criar/rotular milestone (`Flag`) |
| 5.7 | `DailyBriefDialog` | Gera brief via IA (Gemini/OpenAI) [Electron]; estado de loading |
| 5.8 | `HelpDialog` | Conteúdo e atalhos listados |
| 5.9 | `AboutDialog` | Versão igual à do `package.json`, autor, links |

## 6. Sidebars

| # | Caso | Resultado esperado |
|---|------|--------------------|
| 6.1 | `BlameSidebar` | Blame por linha [Electron]; alinhado com o editor |
| 6.2 | `SidebarPRSection` / `SidebarIssuesSection` | Secções colapsáveis; estado vazio; carregamento |
| 6.3 | `SidebarSection` genérica | Expand/collapse persistente |

## 7. Funcionalidades IA (Gemini/OpenAI) — [Electron]

| # | Caso | Resultado esperado |
|---|------|--------------------|
| 7.1 | Sem API key | Mensagem a pedir configuração em Settings; sem crash |
| 7.2 | Resumo de diff (`Sparkles`) | Devolve resumo; estado loading; trata erro de rede |
| 7.3 | Pesquisa semântica | Resultados relevantes; timeout tratado |
| 7.4 | Resolução de merge por IA | Sugestão coerente; utilizador pode aceitar/rejeitar |

## 8. Interações globais & robustez

| # | Caso | Resultado esperado |
|---|------|--------------------|
| 8.1 | `GlobalLoader` | Aparece em operações longas; desaparece no fim |
| 8.2 | Atalhos de teclado | Documentados no Help funcionam (abrir, pesquisar, tema…) |
| 8.3 | Menus nativos (`onMenuOpenFolder/File`) | [Electron] disparam ações corretas |
| 8.4 | Erros de IPC | Falha graciosa com mensagem, sem ecrã branco |
| 8.5 | Consola limpa | Sem erros/warnings React ou 404 de assets |
| 8.6 | Estados vazios em toda a app | Todos os painéis têm empty state claro |

## 9. Regressão automatizada

- `npm test` (Vitest) verde — foco em `simpleDiff`, wrappers de `electron.ts`, componentes com cobertura em `__tests__/`.
- `npm run lint` sem erros.
- `npm run build` (webpack) conclui sem falhas.

---

## Prioridade sugerida

1. **P0 (smoke):** 1.1, 1.2, 2.1, 3.1, 4.1, 5.1 — app abre, pasta+histórico+diff funcionam.
2. **P1:** restantes diffs/merge (secção 4), diálogos (5), grafo/time machine (3).
3. **P2:** IA (7), blame/sidebars (6), robustez (8).

## Como vou executar via Chrome

Com o dev server a correr, o Chrome MCP consegue automatizar as secções marcadas **UI** (1, 4.6/4.7, 5 abertura/fecho, 6.2/6.3, 8.1/8.5/8.6). As marcadas **[Electron]** requerem a app em Electron e/ou verificação manual, ou testes Vitest.
