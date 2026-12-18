/**
 * Проверка билетов Ёлка 2027
 * -------------------------------------------------
 * ВАЖНО: этот скрипт НЕ меняет лист «Места» и не трогает
 * колонки распределения (Кому отдано / Цвет / Примечание).
 * Пишет только в отдельный лист «Контроль».
 *
 * Установка:
 * 1. Откройте таблицу мест → Расширения → Apps Script
 * 2. Вставьте этот файл целиком
 * 3. Развернуть → Новое развёртывание → Веб-приложение
 *    - Выполнять от имени: меня
 *    - У кого есть доступ: все
 * 4. Скопируйте URL …/exec в config.js → CHECK_CONFIG.scriptUrl
 */

var SEATS_SHEET_NAME = "Места";
var CHECK_SHEET_NAME = "Контроль";

function doPost(e) {
  try {
    var body = {};
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
    var action = String(body.action || "");
    var result;
    if (action === "check") {
      result = checkTicket_(String(body.code || ""));
    } else if (action === "list") {
      result = listTickets_({
        filter: String(body.filter || "all"),
        search: String(body.search || ""),
        page: Number(body.page || 1),
        pageSize: Number(body.pageSize || 50),
      });
    } else if (action === "stats") {
      result = { stats: getStats_() };
    } else {
      result = { error: "unknown_action" };
    }
    return json_(result);
  } catch (err) {
    return json_({ error: String(err && err.message ? err.message : err) });
  }
}

function doGet() {
  return json_({
    ok: true,
    service: "elka2027-checkin",
    hint: "POST JSON {action:'check'|'list', ...}",
  });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function normalizeCode_(value) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

/** Только чтение листа «Места». Никаких setValue. */
function readSeats_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SEATS_SHEET_NAME);
  if (!sheet) {
    // запасной вариант: первый лист, если имя другое
    sheet = ss.getSheets()[0];
  }
  var values = sheet.getDataRange().getDisplayValues();
  if (!values.length) return [];
  var header = values[0].map(function (h) {
    return String(h || "").trim();
  });
  var idx = {
    code: header.indexOf("Код"),
    sector: header.indexOf("Сектор"),
    row: header.indexOf("Ряд"),
    seat: header.indexOf("Место"),
    owner: header.indexOf("Кому отдано"),
    note: header.indexOf("Примечание"),
  };
  if (idx.code < 0) idx.code = 0;
  var seats = [];
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    var code = normalizeCode_(r[idx.code]);
    if (!code || code === "КОД") continue;
    seats.push({
      code: code,
      sector: idx.sector >= 0 ? String(r[idx.sector] || "").trim() : "",
      row: idx.row >= 0 ? String(r[idx.row] || "").trim() : "",
      seat: idx.seat >= 0 ? String(r[idx.seat] || "").trim() : "",
      owner: idx.owner >= 0 ? String(r[idx.owner] || "").trim() : "",
      note: idx.note >= 0 ? String(r[idx.note] || "").trim() : "",
    });
  }
  return seats;
}

function ensureCheckSheet_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(CHECK_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CHECK_SHEET_NAME);
    sheet
      .getRange(1, 1, 1, 5)
      .setValues([
        ["Код", "Статус", "Первый_проход", "Попытки", "Последняя_попытка"],
      ]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function readCheckMap_() {
  var sheet = ensureCheckSheet_();
  var values = sheet.getDataRange().getDisplayValues();
  var map = {};
  for (var i = 1; i < values.length; i++) {
    var code = normalizeCode_(values[i][0]);
    if (!code) continue;
    map[code] = {
      row: i + 1,
      status: String(values[i][1] || "unused"),
      checkedAt: String(values[i][2] || ""),
      attemptCount: Number(values[i][3] || 0),
      lastAttemptAt: String(values[i][4] || ""),
    };
  }
  return { sheet: sheet, map: map };
}

function checkTicket_(rawCode) {
  var code = normalizeCode_(rawCode);
  if (!code) return { outcome: "invalid", ticket: null };

  var seats = readSeats_();
  var seat = null;
  for (var i = 0; i < seats.length; i++) {
    if (seats[i].code === code) {
      seat = seats[i];
      break;
    }
  }
  if (!seat) return { outcome: "invalid", ticket: null };

  var lock = LockService.getDocumentLock();
  lock.waitLock(10000);
  try {
    var check = readCheckMap_();
    var sheet = check.sheet;
    var prev = check.map[code];
    var now = new Date();
    var iso = Utilities.formatDate(
      now,
      Session.getScriptTimeZone(),
      "yyyy-MM-dd'T'HH:mm:ssXXX"
    );

    if (!prev || prev.status !== "used") {
      if (prev && prev.row) {
        sheet
          .getRange(prev.row, 1, 1, 5)
          .setValues([[code, "used", iso, 1, iso]]);
      } else {
        sheet.appendRow([code, "used", iso, 1, iso]);
      }
      return {
        outcome: "ok",
        ticket: {
          code: seat.code,
          sector: seat.sector,
          row: seat.row,
          seat: seat.seat,
          owner: seat.owner,
          note: seat.note,
          status: "used",
          checkedAt: iso,
          attemptCount: 1,
        },
      };
    }

    var attempts = (prev.attemptCount || 1) + 1;
    sheet.getRange(prev.row, 4, 1, 2).setValues([[attempts, iso]]);
    return {
      outcome: "reuse",
      ticket: {
        code: seat.code,
        sector: seat.sector,
        row: seat.row,
        seat: seat.seat,
        owner: seat.owner,
        note: seat.note,
        status: "used",
        checkedAt: prev.checkedAt || iso,
        attemptCount: attempts,
      },
    };
  } finally {
    lock.releaseLock();
  }
}

function getStats_() {
  var seats = readSeats_();
  var check = readCheckMap_().map;
  var unused = 0;
  var used = 0;
  var repeats = 0;
  seats.forEach(function (seat) {
    var st = check[seat.code];
    if (!st || st.status !== "used") unused++;
    else {
      used++;
      if ((st.attemptCount || 0) > 1) repeats++;
    }
  });
  return {
    total: seats.length,
    unused: unused,
    used: used,
    repeats: repeats,
  };
}

function listTickets_(options) {
  var seats = readSeats_();
  var check = readCheckMap_().map;
  var filter = options.filter || "all";
  var search = normalizeCode_(options.search || "");
  var page = Math.max(1, options.page || 1);
  var pageSize = Math.min(100, Math.max(10, options.pageSize || 50));

  var rows = seats.map(function (seat) {
    var st = check[seat.code] || {};
    var attemptCount = Number(st.attemptCount || 0);
    var status = st.status === "used" ? "used" : "unused";
    return {
      code: seat.code,
      sector: seat.sector,
      row: seat.row,
      seat: seat.seat,
      owner: seat.owner,
      note: seat.note,
      status: status,
      checkedAt: st.checkedAt || null,
      attemptCount: attemptCount,
    };
  });

  var filtered = rows.filter(function (row) {
    if (filter === "unused" && row.status !== "unused") return false;
    if (filter === "used" && row.status !== "used") return false;
    if (filter === "repeats" && !(row.attemptCount > 1)) return false;
    if (search) {
      var hay = normalizeCode_(
        row.code + " " + row.owner + " " + row.sector + " " + row.note
      );
      if (hay.indexOf(search) < 0) return false;
    }
    return true;
  });

  var start = (page - 1) * pageSize;
  return {
    tickets: filtered.slice(start, start + pageSize),
    total: filtered.length,
    stats: getStats_(),
    mode: "script",
  };
}
