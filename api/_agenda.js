// Regra de horários das visitas à Lau (retirada ou para ver as peças). Puro: sem banco, sem rede.
// Horário de Brasília (UTC-3, sem horário de verão desde 2019). Cada visita dura 1 hora.
const FUSO_MS = 3 * 3600 * 1000;
const DIAS_A_FRENTE = 30;
// Hora de início das visitas por dia da semana (0 = domingo).
const EXPEDIENTE = {
  0: [],
  1: [9, 17], 2: [9, 17], 3: [9, 17], 4: [9, 17], 5: [9, 17],
  6: [9, 13],
};

const dois = (n) => String(n).padStart(2, '0');
// Data (AAAA-MM-DD) e hora de Brasília de um instante.
const local = (d) => new Date(d.getTime() - FUSO_MS);
const diaLocal = (d) => local(d).toISOString().slice(0, 10);

function horasDoDia(dia) {
  const semana = new Date(`${dia}T12:00:00Z`).getUTCDay();
  const faixa = EXPEDIENTE[semana];
  if (!faixa || !faixa.length) return [];
  const horas = [];
  for (let h = faixa[0]; h < faixa[1]; h++) horas.push(`${dois(h)}:00`);
  return horas;
}

const inicioDe = (dia, hora) => new Date(`${dia}T${hora}:00-03:00`).toISOString();

function limite(agora) {
  return diaLocal(new Date(agora.getTime() + DIAS_A_FRENTE * 86400000));
}

// Devolve o início normalizado (ISO em UTC) ou null se não for um horário de atendimento válido.
function validarInicio(valor, agora = new Date()) {
  const d = new Date(valor);
  if (isNaN(d)) return null;
  if (d.getTime() <= agora.getTime()) return null;
  const l = local(d);
  if (l.getUTCMinutes() || l.getUTCSeconds() || l.getUTCMilliseconds()) return null;
  const dia = diaLocal(d);
  if (dia > limite(agora)) return null;
  if (!horasDoDia(dia).includes(`${dois(l.getUTCHours())}:00`)) return null;
  return d.toISOString();
}

// Próximos dias com horários livres: [{ dia, horas: ['09:00', ...] }].
function montarAgenda(agora, ocupados = [], bloqueados = []) {
  const ocup = new Set(ocupados.map(o => new Date(o).toISOString()));
  const bloq = new Set(bloqueados);
  const fim = limite(agora);
  const dias = [];
  for (let i = 0; i <= DIAS_A_FRENTE; i++) {
    const dia = diaLocal(new Date(agora.getTime() + i * 86400000));
    if (dia > fim || bloq.has(dia)) continue;
    const horas = horasDoDia(dia).filter(h => {
      const ini = inicioDe(dia, h);
      return new Date(ini) > agora && !ocup.has(ini);
    });
    if (horas.length) dias.push({ dia, horas });
  }
  return dias;
}

// Intervalo [de, ate) do dia seguinte inteiro, no horário de Brasília (para os lembretes da véspera).
function janelaDeAmanha(agora = new Date()) {
  const hoje = diaLocal(agora);
  const amanha = new Date(`${hoje}T00:00:00-03:00`).getTime() + 86400000;
  return { de: new Date(amanha).toISOString(), ate: new Date(amanha + 86400000).toISOString() };
}

// Tarefa diária dos e-mails (api/lembretes.js): só roda a partir das 10h de Brasília e uma vez por dia.
// Devolve o início do dia em Brasília (em UTC), usado para marcar a rodada no banco.
function rodadaDoLembrete(agora) {
  const br = new Date(agora.getTime() - 3 * 3600e3); // horário de Brasília (UTC-3, sem horário de verão)
  if (br.getUTCHours() < 10) return { pode: false };
  const dia = br.toISOString().slice(0, 10);
  return { pode: true, inicioDoDia: new Date(`${dia}T03:00:00.000Z`).toISOString() };
}

module.exports = { horasDoDia, inicioDe, validarInicio, montarAgenda, janelaDeAmanha, rodadaDoLembrete, DIAS_A_FRENTE };
