// Настройки страницы. Меняйте только значения в кавычках.
window.HALL_CONFIG = {
  // Ссылка на опубликованный лист «Места» (Файл → Поделиться → Опубликовать в интернете, формат CSV)
  sheetUrl: "https://docs.google.com/spreadsheets/d/e/2PACX-1vRGljD_kX3SF2x_j-smCTyD3h_cl2rNFORA9qwUmGd-unNZeVhHpCw32kMqvvl3AzFRzy53r3utrSXu/pub?gid=865318999&single=true&output=csv",
  // Как часто страница перечитывает таблицу, в секундах
  refreshSec: 60,
  // Необязательно: свой текст вместо даты события (по умолчанию "10 января 2027 г. в 15:00")
  eventTitle: ""
};

// Проверка билетов на входе (не влияет на схему зала и распределение мест).
// См. CHECK.md — как подключить общий учёт через Google Apps Script.
window.CHECK_CONFIG = {
  // Тот же опубликованный CSV листа «Места» (только чтение кодов)
  seatsSheetUrl: "",
  // URL веб-приложения Apps Script после развёртывания (…/exec). Пока пусто — локальный режим на телефоне.
  scriptUrl: "https://script.google.com/macros/s/AKfycbxxkY5UgA2G_L2FqKlYmoeKBnYv6jBCbAp-s3959vMiK-9xlOatKyd9VWJVxUfCrkg/exec",
  // Необязательный пароль только для check-admin.html (оставьте пустым, если не нужен)
  adminPin: ""
};
