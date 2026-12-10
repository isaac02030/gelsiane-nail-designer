/* Mostra a duração de um serviço. O valor guardado continua em minutos. */
function formatDuracao(minutes) {
  var n = Math.round(Number(minutes));
  if (!isFinite(n) || n <= 0) return '';
  var h = Math.floor(n / 60);
  var m = n % 60;
  if (h && m) return h + 'h ' + m + 'min';
  if (h) return h + 'h';
  return m + 'min';
}
