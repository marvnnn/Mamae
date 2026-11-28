// Testes da regra de horários das visitas. Rodar com: node --test api/
const test = require('node:test');
const assert = require('node:assert');
const { horasDoDia, inicioDe, validarInicio, montarAgenda } = require('./_agenda');

// Sábado, 28/11/2026, 10h30 em Brasília (13h30 UTC).
const AGORA = new Date('2026-11-28T13:30:00Z');

test('horários de atendimento por dia da semana', () => {
  assert.deepStrictEqual(horasDoDia('2026-11-30'), ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00']); // segunda
  assert.deepStrictEqual(horasDoDia('2026-12-04'), ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00']); // sexta
  assert.deepStrictEqual(horasDoDia('2026-11-29'), []); // domingo
  assert.deepStrictEqual(horasDoDia('2026-12-05'), ['09:00', '10:00', '11:00', '12:00']); // sábado
});

test('inicioDe usa o horário de Brasília', () => {
  assert.strictEqual(inicioDe('2026-12-05', '10:00'), '2026-12-05T13:00:00.000Z');
});

test('validarInicio aceita horário de atendimento futuro', () => {
  assert.strictEqual(validarInicio('2026-12-05T13:00:00.000Z', AGORA), '2026-12-05T13:00:00.000Z');
  assert.strictEqual(validarInicio('2026-11-28T12:00:00-03:00', AGORA), '2026-11-28T15:00:00.000Z');
});

test('validarInicio recusa passado, fora do horário, domingo, minuto quebrado e longe demais', () => {
  assert.strictEqual(validarInicio('2026-11-28T10:00:00-03:00', AGORA), null); // já passou
  assert.strictEqual(validarInicio('2026-12-04T17:00:00-03:00', AGORA), null); // depois do expediente
  assert.strictEqual(validarInicio('2026-12-05T13:00:00-03:00', AGORA), null); // sábado depois das 13h
  assert.strictEqual(validarInicio('2026-11-29T10:00:00-03:00', AGORA), null); // domingo
  assert.strictEqual(validarInicio('2026-12-01T10:30:00-03:00', AGORA), null); // meia hora
  assert.strictEqual(validarInicio('2027-01-20T10:00:00-03:00', AGORA), null); // mais de 30 dias
  assert.strictEqual(validarInicio('lixo', AGORA), null);
});

test('montarAgenda tira passado, ocupados, domingos e dias bloqueados', () => {
  const ocupados = ['2026-11-28T14:00:00.000Z']; // sábado 11h
  const agenda = montarAgenda(AGORA, ocupados, ['2026-12-01']);
  const hoje = agenda.find(d => d.dia === '2026-11-28');
  assert.deepStrictEqual(hoje.horas, ['12:00']);
  assert.ok(!agenda.some(d => d.dia === '2026-11-29')); // domingo
  assert.ok(!agenda.some(d => d.dia === '2026-12-01')); // bloqueado
  assert.deepStrictEqual(agenda.find(d => d.dia === '2026-12-05').horas, ['09:00', '10:00', '11:00', '12:00']);
  assert.ok(agenda.every(d => d.dia <= '2026-12-28'));
});

const { janelaDeAmanha } = require('./_agenda');

test('janelaDeAmanha cobre o dia seguinte inteiro no horário de Brasília', () => {
  // Sábado 28/11, 10h em Brasília → domingo 29/11 inteiro.
  assert.deepStrictEqual(janelaDeAmanha(new Date('2026-11-28T13:00:00Z')), { de: '2026-11-29T03:00:00.000Z', ate: '2026-11-30T03:00:00.000Z' });
  // Às 22h30 de Brasília ainda é o mesmo dia lá (já é dia seguinte em UTC).
  assert.deepStrictEqual(janelaDeAmanha(new Date('2026-11-29T01:30:00Z')), { de: '2026-11-29T03:00:00.000Z', ate: '2026-11-30T03:00:00.000Z' });
});

test('rodadaDoLembrete: só a partir das 10h de Brasília, devolvendo o início do dia', () => {
  const { rodadaDoLembrete } = require('./_agenda');
  assert.deepStrictEqual(rodadaDoLembrete(new Date('2026-11-29T12:59:00Z')), { pode: false });
  assert.deepStrictEqual(rodadaDoLembrete(new Date('2026-11-29T13:00:00Z')), { pode: true, inicioDoDia: '2026-11-29T03:00:00.000Z' });
  // 23h30 em Brasília ainda é o mesmo dia (02h30 UTC do dia seguinte)
  assert.deepStrictEqual(rodadaDoLembrete(new Date('2026-11-30T02:30:00Z')), { pode: true, inicioDoDia: '2026-11-29T03:00:00.000Z' });
});
