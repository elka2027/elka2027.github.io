(function () {
  "use strict";

  var HALL = window.HALL_CONFIG || {};
  var CFG = window.CHECK_CONFIG || {};
  var STORAGE_KEY = "elka2027-checkin-v1";

  function seatsUrl() {
    return (CFG.seatsSheetUrl || HALL.sheetUrl || "").trim();
  }

  function scriptUrl() {
    return (CFG.scriptUrl || "").trim();
  }

  function normalizeCode(value) {
    return String(value || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "");
  }

  function parseCSV(text) {
    var rows = [];
    var row = [];
    var field = "";
    var quoted = false;
    var i;
    var c;
    for (i = 0; i < text.length; i++) {
      c = text[i];
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            quoted = false;
          }
        } else {
          field += c;
        }
      } else if (c === '"') {
        quoted = true;
      } else if (c === ",") {
        row.push(field);
        field = "";
      } else if (c === "\n") {
        row.push(field);
        rows.push(row);
        row = [];
        field = "";
      } else if (c !== "\r") {
        field += c;
      }
    }
    if (field.length || row.length) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function loadLocalState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveLocalState(state) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  async function loadSeats() {
    var url = seatsUrl();
    if (!url) throw new Error("Не задан seatsSheetUrl / sheetUrl");
    var response = await fetch(
      url + (url.indexOf("?") >= 0 ? "&" : "?") + "_=" + Date.now(),
      { cache: "no-store" }
    );
    if (!response.ok) throw new Error("Не удалось загрузить лист «Места»");
    var text = await response.text();
    var rows = parseCSV(text);
    if (!rows.length) return [];
    var header = rows[0].map(function (h) {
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
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      if (!r || !r.length) continue;
      var code = normalizeCode(r[idx.code]);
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

  function isHealthOnly_(data) {
    return !!(data && data.ok === true && data.service && data.actions && data.outcome == null && data.checked == null && data.stats == null && data.groups == null && data.tickets == null && !data.error);
  }

  async function callScriptGet_(url, payload) {
    var params = new URLSearchParams();
    Object.keys(payload || {}).forEach(function (key) {
      if (payload[key] !== undefined && payload[key] !== null) {
        params.set(key, String(payload[key]));
      }
    });
    var response = await fetch(url + (url.indexOf("?") >= 0 ? "&" : "?") + params.toString(), {
      method: "GET",
      cache: "no-store",
    });
    if (!response.ok) throw new Error("script-http-" + response.status);
    return response.json();
  }

  async function callScriptPost_(url, payload) {
    var response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error("script-http-" + response.status);
    var text = await response.text();
    try {
      return JSON.parse(text);
    } catch (err) {
      throw new Error("script-not-json");
    }
  }

  async function callScript(payload) {
    var url = scriptUrl();
    if (!url) throw new Error("no-script");
    // Сначала GET (после обновления скрипта), иначе POST (старое развёртывание)
    try {
      var viaGet = await callScriptGet_(url, payload);
      if (!isHealthOnly_(viaGet)) return viaGet;
    } catch (err) {
      /* fall through to POST */
    }
    return callScriptPost_(url, payload);
  }

  function localCheck(seatsByCode, code) {
    var seat = seatsByCode[code];
    if (!seat) return { outcome: "invalid", ticket: null };
    var state = loadLocalState();
    var prev = state[code];
    if (!prev || prev.status !== "used") {
      var first = {
        status: "used",
        checkedAt: new Date().toISOString(),
        attemptCount: 1,
      };
      state[code] = first;
      saveLocalState(state);
      return {
        outcome: "ok",
        ticket: Object.assign({}, seat, first),
      };
    }
    prev.attemptCount = (prev.attemptCount || 1) + 1;
    prev.lastAttemptAt = new Date().toISOString();
    state[code] = prev;
    saveLocalState(state);
    return {
      outcome: "reuse",
      ticket: Object.assign({}, seat, prev),
    };
  }

  async function checkCode(seatsByCode, rawCode) {
    var code = normalizeCode(rawCode);
    if (!code) return { outcome: "invalid", ticket: null };
    if (scriptUrl()) {
      var remote = await callScript({ action: "check", code: code });
      return remote;
    }
    return localCheck(seatsByCode, code);
  }

  async function listStatus(options) {
    options = options || {};
    if (scriptUrl()) {
      return callScript({
        action: "list",
        filter: options.filter || "all",
        search: options.search || "",
        page: options.page || 1,
        pageSize: options.pageSize || 50,
      });
    }
    var seats = options.seats || (await loadSeats());
    var state = loadLocalState();
    var rows = seats.map(function (seat) {
      var st = state[seat.code] || {};
      var attemptCount = Number(st.attemptCount || 0);
      var status = st.status === "used" ? "used" : "unused";
      return Object.assign({}, seat, {
        status: status,
        checkedAt: st.checkedAt || null,
        attemptCount: attemptCount,
      });
    });
    var filter = options.filter || "all";
    var search = normalizeCode(options.search || "");
    var filtered = rows.filter(function (row) {
      if (filter === "unused" && row.status !== "unused") return false;
      if (filter === "used" && row.status !== "used") return false;
      if (filter === "repeats" && !(row.attemptCount > 1)) return false;
      if (search) {
        var hay = normalizeCode(
          row.code + " " + row.owner + " " + row.sector + " " + row.note
        );
        if (hay.indexOf(search) < 0) return false;
      }
      return true;
    });
    var page = Math.max(1, options.page || 1);
    var pageSize = Math.min(100, Math.max(10, options.pageSize || 50));
    var start = (page - 1) * pageSize;
    var stats = {
      total: rows.length,
      unused: rows.filter(function (r) {
        return r.status === "unused";
      }).length,
      used: rows.filter(function (r) {
        return r.status === "used";
      }).length,
      repeats: rows.filter(function (r) {
        return r.attemptCount > 1;
      }).length,
    };
    var groupsMap = {};
    rows.forEach(function (row) {
      var name = row.owner || "";
      if (!name) return;
      if (!groupsMap[name]) {
        groupsMap[name] = { group: name, assigned: 0, passed: 0, left: 0 };
      }
      groupsMap[name].assigned++;
      if (row.status === "used") groupsMap[name].passed++;
    });
    var groups = Object.keys(groupsMap)
      .map(function (k) {
        var g = groupsMap[k];
        g.left = g.assigned - g.passed;
        return g;
      })
      .sort(function (a, b) {
        return b.assigned - a.assigned || a.group.localeCompare(b.group, "ru");
      });
    return {
      tickets: filtered.slice(start, start + pageSize),
      total: filtered.length,
      stats: stats,
      groups: groups,
      mode: "local",
    };
  }

  async function groupStats(seats) {
    if (scriptUrl()) {
      return callScript({ action: "groupStats" });
    }
    var data = await listStatus({ seats: seats, page: 1, pageSize: 50 });
    return { groups: data.groups || [], stats: data.stats, free: null };
  }

  function isSecureCameraContext() {
    return (
      window.isSecureContext ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1"
    );
  }

  async function createDetector() {
    if (!("BarcodeDetector" in window)) return null;
    try {
      var formats = await window.BarcodeDetector.getSupportedFormats();
      var preferred = [
        "qr_code",
        "ean_13",
        "ean_8",
        "code_128",
        "code_39",
        "upc_a",
        "upc_e",
        "data_matrix",
      ].filter(function (f) {
        return formats.indexOf(f) >= 0;
      });
      return new window.BarcodeDetector(
        preferred.length ? { formats: preferred } : undefined
      );
    } catch (e) {
      try {
        return new window.BarcodeDetector();
      } catch (e2) {
        return null;
      }
    }
  }

  function el(id) {
    return document.getElementById(id);
  }

  function formatPlace(ticket) {
    if (!ticket) return "";
    var parts = [];
    if (ticket.sector) parts.push(ticket.sector);
    if (ticket.row) parts.push("ряд " + ticket.row);
    if (ticket.seat) parts.push("место " + ticket.seat);
    return parts.join(", ");
  }

  function showResult(box, data) {
    if (!box) return;
    var outcome = data.outcome;
    var ticket = data.ticket;
    var title =
      outcome === "ok"
        ? "Билет действителен"
        : outcome === "reuse"
          ? "Уже проходил"
          : "Билет не найден";
    var mark =
      outcome === "ok" ? "✓" : outcome === "reuse" ? "!" : "✕";
    var place = formatPlace(ticket);
    var owner = ticket && ticket.owner ? ticket.owner : "";
    var extra = "";
    if (outcome === "reuse" && ticket && ticket.checkedAt) {
      extra =
        '<div style="margin-top:0.45rem;color:var(--warn);font-size:0.85rem">Первый проход: ' +
        new Date(ticket.checkedAt).toLocaleString("ru-RU") +
        (ticket.attemptCount > 1
          ? " · попыток: " + ticket.attemptCount
          : "") +
        "</div>";
    }
    box.className = "result " + (outcome === "ok" ? "ok" : outcome === "reuse" ? "reuse" : "bad");
    box.hidden = false;
    box.innerHTML =
      '<div class="result-top"><button type="button" id="resultClose" aria-label="Закрыть">✕</button></div>' +
      '<div class="mark ' +
      (outcome === "ok" ? "ok" : outcome === "reuse" ? "reuse" : "bad") +
      '" aria-hidden="true">' +
      mark +
      "</div>" +
      "<h2>" +
      title +
      "</h2>" +
      '<p class="code">' +
      (data.code || "") +
      "</p>" +
      (ticket
        ? '<div class="meta"><strong>' +
          (owner || place || "Место найдено") +
          "</strong>" +
          (owner && place ? "<span>" + place + "</span>" : "") +
          (ticket.note ? "<div><span>" + ticket.note + "</span></div>" : "") +
          extra +
          "</div>"
        : "");
    var closeBtn = el("resultClose");
    if (closeBtn) {
      closeBtn.onclick = function () {
        box.hidden = true;
        box.innerHTML = "";
        document.dispatchEvent(new CustomEvent("elka-check-closed"));
      };
    }
  }

  window.ElkaCheck = {
    CFG: CFG,
    seatsUrl: seatsUrl,
    scriptUrl: scriptUrl,
    normalizeCode: normalizeCode,
    loadSeats: loadSeats,
    checkCode: checkCode,
    listStatus: listStatus,
    groupStats: groupStats,
    createDetector: createDetector,
    isSecureCameraContext: isSecureCameraContext,
    showResult: showResult,
    formatPlace: formatPlace,
    el: el,
  };
})();
