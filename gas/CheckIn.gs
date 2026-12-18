/**
 * Проверка билетов Ёлка 2027 — общий учёт для контролёров
 * ---------------------------------------------------------
 * ВАЖНО: НЕ меняет лист «Места» и колонки распределения
 * (Кому отдано / Цвет / Примечание). Пишет только в «Контроль».
 *
 * Установка:
 * 1. Таблица мест → Расширения → Apps Script
 * 2. Вставьте этот код
 * 3. Развернуть → Новое развёртывание → Веб-приложение
 *    - от имени: меня
 *    - доступ: все
 * 4. URL …/exec → config.js → CHECK_CONFIG.scriptUrl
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
    } else if (action === "checkedMap") {
      result = { checked: checkedMap_() };
    } else if (action === "groupStats") {
      result = groupStats_();
    } else     if (action === "stats") {
      result = { stats: getStats_() };
    } else if (action === "reset") {
      result = resetAllPasses_();
    } else {
      result = { error: "unknown_action" };
    }
    return json_(result);
  } catch (err) {
    return json_({ error: String(err && err.message ? err.message : err) });
  }
}

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    var action = String(p.action || "");
    if (!action) {
      return json_({
        ok: true,
        service: "elka2027-checkin",
        actions: ["check", "list", "checkedMap", "groupStats", "stats", "reset"],
      });
    }
    // GET удобнее для вызовов с сайта (меньше проблем с редиректами Apps Script)
    if (action === "check") {
      return json_(checkTicket_(String(p.code || "")));
    }
    if (action === "list") {
      return json_(
        listTickets_({
          filter: String(p.filter || "all"),
          search: String(p.search || ""),
          page: Number(p.page || 1),
          pageSize: Number(p.pageSize || 50),
        })
      );
    }
    if (action === "checkedMap") {
      return json_({ checked: checkedMap_() });
    }
    if (action === "groupStats") {
      return json_(groupStats_());
    }
    if (action === "stats") {
      return json_({ stats: getStats_() });
    }
    if (action === "reset") {
      return json_(resetAllPasses_());
    }
    return json_({ error: "unknown_action" });
  } catch (err) {
    return json_({ error: String(err && err.message ? err.message : err) });
  }
}

/** Сброс всех проходов: очищает лист «Контроль», «Места» не трогает.
 *  Можно запустить вручную в редакторе: выбрать resetAllPasses → Выполнить.
 */
function resetAllPasses() {
  return resetAllPasses_();
}

function resetAllPasses_() {
  var sheet = ensureCheckSheet_();
  var last = sheet.getLastRow();
  var cleared = 0;
  if (last > 1) {
    cleared = last - 1;
    sheet.getRange(2, 1, last, 5).clearContent();
  }
  return { ok: true, cleared: cleared, sheet: CHECK_SHEET_NAME };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function normalizeCode_(value) {
  var code = String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[–—]/g, "-");
  // QR печатаем латиницей (P-1-1); в таблице кириллица (П-1-1)
  var map = [
    ["POV", "ПОВ"],
    ["BC", "БЦ"],
    ["BA", "БА"],
    ["BB", "ББ"],
    ["LA", "ЛА"],
    ["LB", "ЛБ"],
    ["P", "П"],
  ];
  var i;
  for (i = 0; i < map.length; i++) {
    var lat = map[i][0];
    var cyr = map[i][1];
    if (code === lat || code.indexOf(lat + "-") === 0) {
      return cyr + code.slice(lat.length);
    }
  }
  return code;
}

function getSpreadsheet_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

/** Только чтение листа «Места». Никаких setValue. */
function readSeats_() {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(SEATS_SHEET_NAME);
  if (!sheet) sheet = ss.getSheets()[0];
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

function checkedMap_() {
  var check = readCheckMap_().map;
  var out = {};
  Object.keys(check).forEach(function (code) {
    var st = check[code];
    if (st.status === "used") {
      out[code] = {
        checkedAt: st.checkedAt || null,
        attemptCount: Number(st.attemptCount || 0),
      };
    }
  });
  return out;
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
        ticket: ticketPayload_(seat, "used", iso, 1),
      };
    }

    var attempts = (prev.attemptCount || 1) + 1;
    sheet.getRange(prev.row, 4, 1, 2).setValues([[attempts, iso]]);
    return {
      outcome: "reuse",
      ticket: ticketPayload_(seat, "used", prev.checkedAt || iso, attempts),
    };
  } finally {
    lock.releaseLock();
  }
}

function ticketPayload_(seat, status, checkedAt, attemptCount) {
  return {
    code: seat.code,
    sector: seat.sector,
    row: seat.row,
    seat: seat.seat,
    owner: seat.owner,
    note: seat.note,
    status: status,
    checkedAt: checkedAt,
    attemptCount: attemptCount,
  };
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

function groupStats_() {
  var seats = readSeats_();
  var check = readCheckMap_().map;
  var groups = {};
  var free = 0;
  var freePassed = 0;

  seats.forEach(function (seat) {
    var passed = !!(check[seat.code] && check[seat.code].status === "used");
    var name = seat.owner || "";
    if (!name) {
      free++;
      if (passed) freePassed++;
      return;
    }
    if (!groups[name]) {
      groups[name] = { group: name, assigned: 0, passed: 0, left: 0 };
    }
    groups[name].assigned++;
    if (passed) groups[name].passed++;
  });

  var list = Object.keys(groups)
    .map(function (k) {
      var g = groups[k];
      g.left = g.assigned - g.passed;
      return g;
    })
    .sort(function (a, b) {
      return b.assigned - a.assigned || a.group.localeCompare(b.group, "ru");
    });

  return {
    groups: list,
    free: { assigned: free, passed: freePassed, left: free - freePassed },
    stats: getStats_(),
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
    groups: groupStats_().groups,
    mode: "script",
  };
}
