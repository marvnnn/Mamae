# Agendamento de visitas e retirada — design

## Por quê
Clientes querem ver as peças pessoalmente ou buscar o pedido na casa da Lau, em Brumadinho. Hoje isso é combinado no improviso pelo WhatsApp. O endereço da casa não pode ficar público.

## O que é (aprovado pelo usuário em 2026-11-28)
- **Retirada no checkout:** opção "Retirar com a Lau em Brumadinho", grátis, para qualquer CEP, prazo "Agende o dia e o horário depois do pagamento". Rua/número/bairro deixam de ser obrigatórios nessa opção (site e servidor).
- **Página `agendar.html`:** próximos 30 dias; visitas de 1 hora; segunda a sexta 9h–17h (início 9h…16h), sábado 9h–13h (início 9h…12h), domingo fechado; horário de Brasília. Mostra só horários livres (não passados, não marcados, dia não bloqueado). Cliente informa nome e WhatsApp e toca em "Marcar visita"; o servidor reserva o horário (único) e a página abre o WhatsApp da Lau com a mensagem pronta pedindo o endereço. O endereço nunca aparece no site.
- **Retirada → agendamento:** página do pedido e e-mail de confirmação mostram "Agendar a retirada" (abre `agendar.html?pedido=<id>`), e a visita fica ligada ao pedido.
- **Painel, aba Agenda:** próximas visitas (dia, hora, nome, WhatsApp, pedido nº quando for retirada); cancelar (libera o horário); **"Lembrar"** abre o WhatsApp da cliente com lembrete pronto (a Lau toca em enviar); bloquear/desbloquear dia inteiro.
- **Painel, pedidos de retirada:** rótulo "Retirada"; botão "Retirado pela cliente"; mensagem "Seu pedido #N está pronto para retirar. Qual o melhor horário?".
- Proteções: uma visita futura por WhatsApp; validação de horário no servidor.

## Não-objetivos
- Envio automático de WhatsApp (exige API paga do WhatsApp Business). Lembrete é um toque da Lau.
- Horários editáveis pelo painel (ficam fixos no código; ajuste por pedido).

## Abordagens
1. **API própria na Vercel + tabelas no Supabase** (escolhida): mesmo padrão de `/api/frete` e `/api/checkout`; regra de horário testável num módulo puro; unicidade garantida pelo banco.
2. Google Calendar / serviço de agenda externo: mais contas e chaves, e a cliente sairia do site. Descartada.
3. Só link de WhatsApp sem reserva: não verifica disponibilidade, contra o pedido. Descartada.

## Como
- Banco: `visitas(id, inicio timestamptz, nome, whatsapp, pedido_id null, status 'marcada'|'cancelada', criado_em)` com índice único em `inicio` onde `status='marcada'`; `dias_bloqueados(dia date pk)`. RLS: só admin; a API usa a service role.
- `api/_agenda.js` (puro, testado): `horariosDoDia(dia)`, `horarioValido(inicioISO, agora)`, `diasDisponiveis(agora, ocupados, bloqueados)`.
- `api/agenda.js`: `GET` → dias com horários livres; `POST {inicio, nome, whatsapp, pedido?}` → marca (409 se ocupado).
- Frete: `cotarFrete` inclui a opção `retirada` (preço 0) em todo CEP; `loja.js` também.
