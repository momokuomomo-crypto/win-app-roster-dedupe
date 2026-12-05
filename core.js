// 名簿の重複チェック・表記ゆれ統一 - コアロジック（ブラウザ / Node 共通）
(function (global) {
  'use strict';

  var MAX_FILE_BYTES = 50 * 1024 * 1024;
  var PREVIEW_MAX_ROWS = 50;
  var PREVIEW_MAX_COLS = 20;
  var PREVIEW_MAX_CELL_LENGTH = 200;

  function startsWith(bytes, prefix) {
    if (bytes.length < prefix.length) return false;
    for (var i = 0; i < prefix.length; i++) {
      if (bytes[i] !== prefix[i]) return false;
    }
    return true;
  }

  function isBomOnly(bytes) {
    return (bytes.length === 3 && startsWith(bytes, [0xef, 0xbb, 0xbf])) ||
      (bytes.length === 2 && (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])));
  }

  function isProbablyBinary(bytes) {
    if (!bytes || bytes.length === 0) return false;
    if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return false;
    var sampleLength = Math.min(bytes.length, 8192);
    var nul = 0;
    var control = 0;
    for (var i = 0; i < sampleLength; i++) {
      var b = bytes[i];
      if (b === 0x00) nul++;
      else if ((b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d && b !== 0x1b) || b === 0x7f) control++;
    }
    return nul > 0 || control / sampleLength > 0.02;
  }

  // 対応する文字コードは Shift_JIS と UTF-8（BOM有無）のみ。
  // 戻り値: { encoding: 'shift_jis'|'utf-8', bom }
  function detectEncoding(bytes) {
    if (startsWith(bytes, [0xef, 0xbb, 0xbf])) {
      return { encoding: 'utf-8', bom: true };
    }
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { encoding: 'utf-8', bom: false };
    } catch (e) {
      return { encoding: 'shift_jis', bom: false };
    }
  }

  function decode(bytes, encoding) {
    var text = new TextDecoder(encoding).decode(bytes);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return text;
  }

  function encodeUtf8(text, withBom) {
    var body = new TextEncoder().encode(text);
    if (!withBom) return body;
    var out = new Uint8Array(body.length + 3);
    out[0] = 0xef; out[1] = 0xbb; out[2] = 0xbf;
    out.set(body, 3);
    return out;
  }

  function detectDelimiter(text) {
    var firstLine = text.split(/\r\n|\r|\n/)[0] || '';
    var counts = { ',': 0, '\t': 0, ';': 0 };
    var inQuote = false;
    for (var i = 0; i < firstLine.length; i++) {
      var c = firstLine[i];
      if (c === '"') inQuote = !inQuote;
      else if (!inQuote && counts.hasOwnProperty(c)) counts[c]++;
    }
    var best = ',', bestN = -1;
    for (var k in counts) { if (counts[k] > bestN) { bestN = counts[k]; best = k; } }
    return best;
  }

  // 引用符対応のCSVパーサ。全行を配列の配列で返す（末尾の空行は落とす）。
  function parseCsv(text, delimiter) {
    delimiter = delimiter || detectDelimiter(text);
    var rows = [], row = [], cell = '', inQuote = false;
    function pushCell() { row.push(cell); cell = ''; }
    function pushRow() { pushCell(); rows.push(row); row = []; }
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (inQuote) {
        if (c === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else inQuote = false;
        } else cell += c;
      } else if (c === '"' && cell === '') {
        inQuote = true;
      } else if (c === delimiter) {
        pushCell();
      } else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        pushRow();
      } else cell += c;
    }
    if (cell !== '' || row.length > 0) pushRow();
    while (rows.length > 0) {
      var last = rows[rows.length - 1];
      if (last.length === 1 && last[0] === '') rows.pop();
      else break;
    }
    return rows;
  }

  function escapeCell(value, delimiter) {
    var s = value == null ? '' : String(value);
    if (s.indexOf(delimiter) >= 0 || s.indexOf('"') >= 0 || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function serializeCsv(rows, delimiter) {
    delimiter = delimiter || ',';
    return rows.map(function (r) {
      return r.map(function (c) { return escapeCell(c, delimiter); }).join(delimiter);
    }).join('\r\n') + '\r\n';
  }

  // ---- 列の種類の推定 ----

  var HEADER_KINDS = [
    { kind: 'kana', patterns: ['フリガナ', 'ふりがな', 'カナ', 'kana', 'よみ', 'ヨミ'] },
    { kind: 'name', patterns: ['氏名', '名前', 'お名前', 'name', '姓名'] },
    { kind: 'phone', patterns: ['電話', 'tel', 'phone', '携帯', '連絡先'] },
    { kind: 'email', patterns: ['メール', 'mail', 'email', 'e-mail'] },
    { kind: 'postal', patterns: ['郵便', '〒', 'zip', 'postal'] },
    { kind: 'address', patterns: ['住所', 'address', '所在地'] },
    { kind: 'company', patterns: ['会社', '勤務先', '所属', '団体', '法人'] }
  ];

  function classifyHeader(header) {
    var h = String(header || '').toLowerCase();
    for (var i = 0; i < HEADER_KINDS.length; i++) {
      var patterns = HEADER_KINDS[i].patterns;
      for (var j = 0; j < patterns.length; j++) {
        if (h.indexOf(patterns[j].toLowerCase()) >= 0) return HEADER_KINDS[i].kind;
      }
    }
    return 'other';
  }

  // 重複判定キーとして初期選択する列（氏名・電話・メールを優先）。
  function suggestKeyColumns(headers) {
    var kinds = headers.map(classifyHeader);
    var keys = [];
    ['name', 'phone', 'email'].forEach(function (kind) {
      var idx = kinds.indexOf(kind);
      if (idx >= 0) keys.push(idx);
    });
    return keys;
  }

  // ---- 表記ゆれ統一 ----

  var DASH_CHARS = /[‐−―ー－–—]/g;

  function toHalfWidthAlnum(text) {
    // NFKCで全角英数・半角カタカナなどを統一する。
    return String(text == null ? '' : text).normalize('NFKC');
  }

  function collapseSpaces(text) {
    return String(text).replace(/[\s　]+/g, ' ').replace(/^\s+|\s+$/g, '');
  }

  function hiraganaToKatakana(text) {
    return String(text).replace(/[ぁ-ゖ]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) + 0x60);
    });
  }

  // 電話番号の比較用キー：数字だけにする（国際形式 +81 は先頭0へ寄せる）。
  function normalizePhoneDigits(value) {
    var digits = toHalfWidthAlnum(value).replace(/[^0-9]/g, '');
    if (digits.indexOf('81') === 0 && digits.length >= 11) {
      digits = '0' + digits.slice(2);
    }
    return digits;
  }

  // 電話番号の表示統一：桁数と先頭番号からハイフン区切りを作る。
  function formatPhone(value) {
    var d = normalizePhoneDigits(value);
    if (d.length === 11 && /^0[5789]0/.test(d)) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
    if (d.length === 10 && /^(03|06)/.test(d)) return d.slice(0, 2) + '-' + d.slice(2, 6) + '-' + d.slice(6);
    if (d.length === 10 && /^0120/.test(d)) return d.slice(0, 4) + '-' + d.slice(4, 7) + '-' + d.slice(7);
    if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
    return d;
  }

  // 種類ごとの「比較用キー」。
  function normalizeKey(value, kind) {
    var v = value == null ? '' : String(value);
    switch (kind) {
      case 'name':
        return collapseSpaces(toHalfWidthAlnum(v)).replace(/ /g, '');
      case 'kana':
        return hiraganaToKatakana(collapseSpaces(toHalfWidthAlnum(v))).replace(/ /g, '');
      case 'phone':
        return normalizePhoneDigits(v);
      case 'email':
        return collapseSpaces(toHalfWidthAlnum(v)).toLowerCase();
      case 'postal':
        return toHalfWidthAlnum(v).replace(/[^0-9]/g, '');
      default:
        return collapseSpaces(toHalfWidthAlnum(v)).toLowerCase();
    }
  }

  // 種類ごとの「表示統一」（保存用）。
  function unifyValue(value, kind) {
    var v = value == null ? '' : String(value);
    switch (kind) {
      case 'name':
        // 姓名の間の空白は1つに寄せる（全角空白も半角1つへ）。
        return collapseSpaces(toHalfWidthAlnum(v));
      case 'kana':
        return hiraganaToKatakana(collapseSpaces(toHalfWidthAlnum(v)));
      case 'phone':
        return formatPhone(v);
      case 'email':
        return collapseSpaces(toHalfWidthAlnum(v)).toLowerCase();
      case 'postal': {
        var d = toHalfWidthAlnum(v).replace(/[^0-9]/g, '');
        return d.length === 7 ? d.slice(0, 3) + '-' + d.slice(3) : collapseSpaces(toHalfWidthAlnum(v));
      }
      default:
        return collapseSpaces(toHalfWidthAlnum(v).replace(DASH_CHARS, '-'));
    }
  }

  // ---- 重複検出 ----

  function buildKey(row, keyColumns, kinds) {
    var parts = [];
    for (var i = 0; i < keyColumns.length; i++) {
      var col = keyColumns[i];
      var part = normalizeKey(row[col], kinds[col] || 'other');
      if (part === '') return null; // キーが空の行は重複判定から外す
      parts.push(part);
    }
    return parts.join('\u0001');
  }

  // dataRows: ヘッダを除いた行配列。戻り値の rowIndex は元のCSVの行番号（ヘッダ=1行目）。
  function findDuplicates(dataRows, keyColumns, kinds) {
    kinds = kinds || [];
    var map = new Map();
    var skipped = 0;
    dataRows.forEach(function (row, i) {
      var key = buildKey(row, keyColumns, kinds);
      if (key === null) { skipped++; return; }
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(i);
    });
    var groups = [];
    map.forEach(function (indices, key) {
      if (indices.length < 2) return;
      groups.push({
        key: key.split('\u0001'),
        rows: indices.map(function (i) { return { index: i, rowNumber: i + 2 }; })
      });
    });
    groups.sort(function (a, b) { return b.rows.length - a.rows.length || a.rows[0].index - b.rows[0].index; });
    var duplicateRowCount = groups.reduce(function (n, g) { return n + g.rows.length; }, 0);
    return {
      groups: groups,
      groupCount: groups.length,
      duplicateRowCount: duplicateRowCount,
      extraRowCount: duplicateRowCount - groups.length,
      skippedKeyRows: skipped
    };
  }

  // ---- 出力CSVの生成 ----

  // options: { unify: boolean, removeDuplicates: boolean, keyColumns: number[] }
  function buildOutput(headers, dataRows, kinds, options) {
    options = options || {};
    var outRows = dataRows.map(function (row) {
      return row.map(function (cell, col) {
        return options.unify ? unifyValue(cell, kinds[col] || 'other') : (cell == null ? '' : String(cell));
      });
    });
    var removed = 0;
    if (options.removeDuplicates && options.keyColumns && options.keyColumns.length > 0) {
      var seen = new Set();
      outRows = outRows.filter(function (row) {
        var key = buildKey(row, options.keyColumns, kinds);
        if (key === null) return true; // キーが空の行は残す
        if (seen.has(key)) { removed++; return false; }
        seen.add(key);
        return true;
      });
    }
    return {
      rows: [headers.slice()].concat(outRows),
      removedCount: removed,
      outputRowCount: outRows.length
    };
  }

  function previewRows(rows, maxRows, maxCols, maxCellLength) {
    maxRows = maxRows || PREVIEW_MAX_ROWS;
    maxCols = maxCols || PREVIEW_MAX_COLS;
    maxCellLength = maxCellLength || PREVIEW_MAX_CELL_LENGTH;
    return rows.slice(0, maxRows).map(function (row) {
      return row.slice(0, maxCols).map(function (cell) {
        var s = cell == null ? '' : String(cell);
        return s.length > maxCellLength ? s.slice(0, maxCellLength) + '…' : s;
      });
    });
  }

  var api = {
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    PREVIEW_MAX_ROWS: PREVIEW_MAX_ROWS,
    PREVIEW_MAX_COLS: PREVIEW_MAX_COLS,
    PREVIEW_MAX_CELL_LENGTH: PREVIEW_MAX_CELL_LENGTH,
    detectEncoding: detectEncoding,
    decode: decode,
    encodeUtf8: encodeUtf8,
    detectDelimiter: detectDelimiter,
    parseCsv: parseCsv,
    serializeCsv: serializeCsv,
    classifyHeader: classifyHeader,
    suggestKeyColumns: suggestKeyColumns,
    normalizeKey: normalizeKey,
    unifyValue: unifyValue,
    normalizePhoneDigits: normalizePhoneDigits,
    formatPhone: formatPhone,
    hiraganaToKatakana: hiraganaToKatakana,
    findDuplicates: findDuplicates,
    buildOutput: buildOutput,
    previewRows: previewRows,
    isBomOnly: isBomOnly,
    isProbablyBinary: isProbablyBinary
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.RosterDedupeCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
